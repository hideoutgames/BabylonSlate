import { FrameDeltaSmoother, PLAY_FRAME_PACING, type FramePacing } from "@haptic/bridge";
import { RefreshEstimator } from "./refresh-estimator";

export type InvalidationReason =
  | "snapshot"
  | "camera"
  | "gizmo"
  | "selection"
  | "asset"
  | "play"
  | "manual";

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * A rendered frame whose next callback comes this long after its work ended held the main thread past its own work: on
 * software GL with software compositing the browser waits there for the GPU to finish the frame (seconds for a large
 * world). A frame on a 60 Hz display is well under it. One such frame may be a long task after it; two in a row hold
 * frames back.
 */
const HELD_THREAD_MS = 500;
/** The most time a drawn frame is given for the ones before it that were not drawn: `Scene.MaxDeltaTime`, Babylon's own limit. */
const MAX_FRAME_DELTA_MS = 1000;
/** The most a held frame leaves the main thread free for, so a suspension read as a held frame costs one short pause. */
const HELD_THREAD_YIELD_MAX_MS = 1000;

/**
 * Under timer pacing the next animation frame is asked for this part of a refresh interval after the refresh before the
 * slot (`nextAnimationFrameAt`). The first half is for that refresh, whose animation frames WebKit may run up to about
 * half an interval late and which would answer the request; the second for the timer, which comes up to some 2 ms late
 * and has 8.3 ms at 60 Hz and 4.2 at 120.
 */
const REQUEST_MARGIN = 0.5;
/** How early for a refresh, in intervals, an animation frame's time still counts as that refresh's; later ones count for the one before. */
const EARLY_REFRESH = 0.25;
/** Refresh times start from a frame this close, in milliseconds, to whole intervals after the last: neither is likely late. */
const ON_REFRESH_MS = 1.1;
/** Under timer pacing, how many frames the refresh times are corrected over (`refreshPhase`). */
const REFRESH_WINDOW = 16;
/**
 * The frame interval a cap of `capFps` paces at on a display measured at `refreshIntervalMs`: the shortest whole
 * number of refresh intervals at or above the cap's own interval, so frames are evenly spaced and every frame's Delta
 * Seconds is the same (a cap of 60 runs at 48 on a 144 Hz display and 60 on a 120 Hz one). A display rate the cap
 * does not exceed runs every refresh. Without a measurement (0) or a cap (not finite), the cap's own interval: 0 for
 * no cap.
 */
export function pacedFrameIntervalMs(capFps: number, refreshIntervalMs: number): number {
  if (!(capFps > 0) || !Number.isFinite(capFps)) return 0;
  const capMs = 1000 / capFps;
  if (!(refreshIntervalMs > 0)) return capMs;
  // A refresh rate within 0.1% of a whole multiple of the cap (59.94 Hz for 60) counts as that multiple.
  return Math.max(1, Math.ceil(capMs / refreshIntervalMs - 1e-3)) * refreshIntervalMs;
}

/**
 * With Half Rate When Idle on (`setIdleHalfRate`), a view draws at half its frame cap once this long has passed
 * without activity. Long enough that a pause between two gestures or edits stays at the full cap.
 */
export const IDLE_HALF_RATE_DELAY_MS = 1000;

/**
 * Dirty-driven render scheduler with refcounted continuous-render leases.
 * Visible editor viewports always render continuously plus a frame cap, at half
 * the cap while idle when Half Rate When Idle is on; freeze when paused, not
 * visible, obstructed, or resizing.
 *
 * Activity, for Half Rate When Idle, is any signal the scheduler receives:
 * `invalidate`, `noteActivity`, `requestPausedFrame`, a held render lease and its
 * release, `setPaused`, `setResizing`, `setObstructed`, the view being shown
 * again, and turning the setting on. A signal raised while a frame draws (between
 * the `shouldRender` that admitted it and `noteRendered`) is that frame's own
 * animation, such as editor cables stepping, and is not activity.
 *
 * A view that notes its animation frames (`noteDisplayFrame`, `noteViewFrame`) paces
 * its cap on whole refreshes of the display and names the time it wants its next one
 * (`nextAnimationFrameAt`), which is the slot `shouldRender` then admits, at half rate
 * too. `onPacingChanged` tells when that time may have come nearer.
 */
export class RenderScheduler {
  private dirty = false;
  private continuous = 0;
  private alwaysRender = false;
  private paused = false;
  private pausedFrameRequested = false;
  private documentVisible = true;
  private visible = true;
  private obstructed = false;
  private obstructionLeases = 0;
  private resizing = false;
  private frameCap = Number.POSITIVE_INFINITY;
  private framePacing: FramePacing = PLAY_FRAME_PACING;
  /**
   * The display's refresh interval, measured from every animation frame a view sees (`noteDisplayFrame`) with the same
   * smoother that gives the game its Delta Seconds. Until it is measured a cap paces at its own interval.
   */
  private readonly display = new FrameDeltaSmoother();
  /** The same for a frame cap, however unevenly the animation frames come; `framepacing everyframe` paces by `display`. */
  private readonly refresh = new RefreshEstimator();
  private lastDisplayFrameAt: number | null = null;
  /** Under timer pacing, the refresh the last animation frame belongs to (`noteTimedFrame`). */
  private refreshAt: number | null = null;
  /** How far after `refreshAt`'s refreshes the last frames came, in parts of an interval from 0 to 1. */
  private readonly phases = new Float64Array(REFRESH_WINDOW);
  private lateFrames = 0;
  private lastRenderAt: number | null = null;
  /** The slot time (`slotTime`) of the last drawn frame, which half rate counts from. */
  private lastSlotAt: number | null = null;
  private nextRenderAt: number | null = null;
  /** The game-frame cadence (`shouldRunGameFrame`): its last tick and when the next is due. */
  private lastGameFrameAt: number | null = null;
  private nextGameFrameAt: number | null = null;
  /** When the last frame ended and how long it took, for ready owners' yield under a load. */
  private lastFrameEndedAt: number | null = null;
  private lastFrameMs = 0;
  /** A frame rendered since the last gate check: the next check reads how long the thread was held after it. */
  private awaitingNextCheck = false;
  /** Frames in a row that held the main thread past their own work. */
  private heldFrames = 0;
  /** Until when frames hold back after a frame held the main thread (`HELD_THREAD_MS`). */
  private heldYieldUntil = 0;
  /** Engine time since this view's last drawn frame that it sat out (`noteUndrawnFrame`). */
  private undrawnMs = 0;
  /** The page was just shown again: the next Engine frame's delta is the time it was hidden. */
  private resumedPage = false;
  /** The last gate check was for ready owners, which draw under a loading blocker (`shouldRenderReadyOwners`). */
  private loadingOwners = false;
  /** Half Rate When Idle; only editor viewports turn it on (`viewport-render-gate.ts`). */
  private idleHalfRate = false;
  /** Activity since the last gate check, which timestamps it on the caller's clock. */
  private activityPending = true;
  private lastActivityAt: number | null = null;
  /** Told of each drawn frame with its animation frame's time: a sampler's that must ask for no animation frames itself. */
  onDrawn: ((time: number) => void) | null = null;
  /**
   * Told when `nextAnimationFrameAt` may answer an earlier time than before, or whether the view wants frames at all
   * changed; never for a signal that leaves both as they were, which most of a drag's do. The view ends its Engine's
   * wait with it.
   */
  onPacingChanged: (() => void) | null = null;
  private renderedFrames = 0;
  private invalidations = 0;
  private lastSecond = nowMs();
  private renderedThisSecond = 0;
  private invalidationsThisSecond = 0;
  private renderedFps = 0;
  private invalidationsPerSecond = 0;

  invalidate(_reason: InvalidationReason): void {
    void _reason;
    const before = this.demand();
    this.rollStats();
    this.dirty = true;
    this.activityPending = true;
    this.invalidations += 1;
    this.invalidationsThisSecond += 1;
    this.tellDemand(before);
  }

  /** What the view wants of the next slots, for `onPacingChanged`: nothing, every other one or each; none without a listener. */
  private demand(): number {
    if (!this.onPacingChanged) return 0;
    if (!this.documentVisible) return 3;
    if (!this.wantsDraw(this.loadingOwners)) return 0;
    return this.skipsNextSlot() ? 1 : 2;
  }

  private tellDemand(before: number): void {
    if (this.onPacingChanged && this.demand() !== before) this.onPacingChanged();
  }

  /**
   * Activity that needs no redraw of its own but must not be met at half rate: input over the view, camera motion,
   * loading, held frames, captures and readbacks. See `setIdleHalfRate`.
   */
  noteActivity(): void {
    const before = this.demand();
    this.activityPending = true;
    this.tellDemand(before);
  }

  acquireContinuous(_reason: string): () => void {
    void _reason;
    const before = this.demand();
    this.continuous += 1;
    this.activityPending = true;
    this.tellDemand(before);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const held = this.demand();
      this.continuous = Math.max(0, this.continuous - 1);
      this.activityPending = true;
      this.tellDemand(held);
    };
  }

  setAlwaysRender(value: boolean): void {
    const before = this.demand();
    this.alwaysRender = value;
    this.tellDemand(before);
  }

  /**
   * Half Rate When Idle: after `IDLE_HALF_RATE_DELAY_MS` without activity the view draws at half its frame cap, and the
   * first activity returns it to the full cap at its next full-rate slot. A held render lease never idles.
   */
  setIdleHalfRate(value: boolean): void {
    const before = this.demand();
    if (value !== this.idleHalfRate) this.activityPending = true;
    this.idleHalfRate = value;
    this.tellDemand(before);
  }

  setPaused(value: boolean): void {
    const changed = value !== this.paused;
    if (changed) {
      this.lastRenderAt = null;
      this.lastSlotAt = null;
      this.nextRenderAt = null;
      this.undrawnMs = 0;
      this.forgetHeldThread();
      this.activityPending = true;
    }
    this.paused = value;
    // The cadence starts again, so the next slot is due now.
    if (changed) this.onPacingChanged?.();
  }

  setVisible(value: boolean): void {
    const before = this.demand();
    if (value !== this.visible) {
      this.undrawnMs = 0;
      this.forgetHeldThread();
      this.activityPending = true;
    }
    this.visible = value;
    this.tellDemand(before);
  }

  setDocumentVisible(value: boolean): void {
    const before = this.demand();
    if (value !== this.documentVisible) {
      this.forgetHeldThread();
      this.activityPending = true;
      this.lastGameFrameAt = this.nextGameFrameAt = null;
      // A hidden page gets no animation frames: the gap is no refresh interval.
      this.lastDisplayFrameAt = this.refreshAt = null;
      this.display.reset();
      this.undrawnMs = 0;
      this.resumedPage = value;
    }
    this.documentVisible = value;
    this.tellDemand(before);
  }

  /** Present a completed simulation step without resuming continuous drawing. */
  requestPausedFrame(): void {
    const before = this.demand();
    this.pausedFrameRequested = true;
    this.dirty = true;
    this.activityPending = true;
    this.tellDemand(before);
  }

  /** Whether the view's canvas is on screen, so it may draw into its Engine's frames. */
  isShown(): boolean {
    return this.documentVisible && this.visible;
  }

  /** A loading transaction may draw under its modal, but never a hidden view. */
  canPresentLoadingFrame(): boolean {
    return this.isShown() && !this.resizing;
  }

  /** Loading owns a blocker independently of other modal observers. */
  acquireObstruction(): () => void {
    const before = this.demand();
    this.obstructionLeases++;
    this.tellDemand(before);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const held = this.demand();
      this.obstructionLeases--;
      this.tellDemand(held);
    };
  }

  setObstructed(value: boolean): void {
    const before = this.demand();
    if (value !== this.obstructed) this.activityPending = true;
    this.obstructed = value;
    this.tellDemand(before);
  }

  setResizing(value: boolean): void {
    const before = this.demand();
    if (value !== this.resizing) this.activityPending = true;
    this.resizing = value;
    this.tellDemand(before);
  }

  /**
   * Frames per second at most; 0 (or anything not positive) is no cap: Play's Display Refresh Rate, a frame on every
   * animation frame. A view that notes its animation frames paces a cap at an even division of the display
   * (`pacedFrameIntervalMs`).
   */
  setFrameCap(fps: number): void {
    const cap = fps > 0 ? fps : Number.POSITIVE_INFINITY;
    if (cap !== this.frameCap) {
      this.frameCap = cap;
      const interval = this.frameIntervalMs();
      this.nextRenderAt =
        this.lastRenderAt === null ? null : this.lastRenderAt + interval;
      this.nextGameFrameAt =
        this.lastGameFrameAt === null ? null : this.lastGameFrameAt + interval;
      this.onPacingChanged?.();
    }
  }

  /**
   * `noteDisplayFrame` for a view without game frames, at each frame of its Engine. One that draws nothing measures
   * nothing: the frames it sees are those other views asked for, which a view paced at every second refresh makes look
   * like a display of half the rate.
   */
  noteViewFrame(now: number): void {
    if (this.wantsDraw(false)) this.noteDisplayFrame(now);
    else this.lastDisplayFrameAt = this.refreshAt = null;
  }

  /**
   * An animation frame began at `now` (every one the view's Engine runs, before admission): measures the display's
   * refresh interval, which paces a frame cap at an even division of it. Allocates nothing.
   */
  noteDisplayFrame(now: number): void {
    const last = this.lastDisplayFrameAt;
    this.lastDisplayFrameAt = now;
    if (last === null || now <= last) return;
    this.display.next(now - last);
    const replaced = this.refresh.note(now - last);
    if (this.activeFramePacing() !== "timer" || replaced) this.refreshAt = null;
    else this.followRefreshes(now, last);
  }

  /**
   * An animation frame under timer pacing. WebKit may stamp one with when it runs, many milliseconds after its refresh:
   * slots counted from such a time would put the next request past its refresh, so they are counted from the refresh
   * itself (`refreshAt`), carried on in whole intervals and corrected by every `REFRESH_WINDOW` frames.
   */
  private followRefreshes(now: number, last: number): void {
    const interval = this.refresh.intervalMs;
    if (this.refreshAt === null) {
      const gap = now - last, spans = Math.round(gap / interval);
      if (spans < 1 || Math.abs(gap - spans * interval) > ON_REFRESH_MS) return;
      this.refreshAt = now;
      this.lateFrames = 0;
      return;
    }
    const spans = Math.max(1, Math.floor((now - this.refreshAt) / interval + EARLY_REFRESH));
    const late = now - this.refreshAt - spans * interval;
    this.refreshAt = Math.min(now, this.refreshAt + spans * interval);
    if (late < 0) {
      // The refresh was earlier than thought: so were those the kept phases are counted from.
      for (let index = 0; index < this.lateFrames; index++) this.phases[index] = (this.phases[index]! - late / interval) % 1;
    }
    this.phases[this.lateFrames] = Math.max(0, late / interval) % 1;
    if (++this.lateFrames < REFRESH_WINDOW) return;
    this.lateFrames = 0;
    this.refreshAt += this.refreshPhase() * interval;
  }

  /**
   * Where in the interval the refreshes are, from the kept phases, as a part of it from -0.5 to 0.5: frames come from their
   * refresh to about half an interval after it, never before, so the widest stretch without one ends at the refresh.
   */
  private refreshPhase(): number {
    const phases = this.phases.sort();
    let widest = phases[0]! + 1 - phases[phases.length - 1]!, at = phases[0]!;
    for (let index = 1; index < phases.length; index++) {
      const width = phases[index]! - phases[index - 1]!;
      if (width > widest) { widest = width; at = phases[index]!; }
    }
    return at > 0.5 ? at - 1 : at;
  }

  /** The refresh interval a cap paces on. */
  private get pacedRefreshMs(): number {
    return this.framePacing === "timer" ? this.refresh.intervalMs : this.display.intervalMs;
  }

  /** The time a frame at `now` counts its slots from: its refresh's under timer pacing, else its own. */
  private slotTime(now: number): number {
    // The frame clock gives an animation frame's time back to within rounding.
    return this.refreshAt !== null && this.lastDisplayFrameAt !== null && Math.abs(now - this.lastDisplayFrameAt) < 0.5 ? this.refreshAt : now;
  }

  /** Debug (`framepacing`): how the view waits for its next slot; null: Play's own. */
  setFramePacing(pacing: FramePacing | null): void {
    const next = pacing ?? PLAY_FRAME_PACING;
    if (next === this.framePacing) return;
    this.framePacing = next;
    this.onPacingChanged?.();
  }

  /** How a view that notes its animation frames waits for its next slot now: a timer only where a cap, or half of it while idle, leaves refreshes out. */
  activeFramePacing(): FramePacing {
    const refresh = this.pacedRefreshMs;
    return this.framePacing === "timer" && refresh > 0 && Number.isFinite(this.frameCap) &&
      this.frameIntervalMs() * (this.skipsNextSlot() ? 2 : 1) > refresh * 1.5
      ? "timer" : "everyFrame";
  }

  /**
   * Whether half rate skips the full-rate slot after the last drawn frame: the view will have been idle long enough by
   * then, unless something happens first. Decided for that slot, not for the time it is asked at, so the time named
   * while waiting is the one `shouldRender` admits.
   */
  private skipsNextSlot(): boolean {
    return this.idleHalfRate && this.lastSlotAt !== null && this.isIdle(this.lastSlotAt + this.frameIntervalMs());
  }

  /** The slot the view draws at next. */
  private nextDrawSlot(): number {
    const full = this.nextRenderAt ?? 0;
    return this.skipsNextSlot() ? Math.max(full, this.lastSlotAt! + 2 * this.frameIntervalMs()) : full;
  }

  /**
   * The time (frame clock) from which the view's Engine should ask for its next animation frame: `REQUEST_MARGIN` past
   * the refresh before the next slot, so that animation frame is the slot's own and none in between is asked for. Zero
   * asks at once: without timer pacing, and for a hidden page (whose request waits until it is shown). Infinity wants
   * none: the game does not tick and the view draws nothing. The slot is the game frame's while the game `ticks`, or
   * the drawing's if that comes first; a slot already due (a draw the GPU held back) lies in the past.
   */
  nextAnimationFrameAt(ticks: boolean): number {
    if (!this.documentVisible) return 0;
    const draws = this.wantsDraw(this.loadingOwners);
    if (!ticks && !draws) return Number.POSITIVE_INFINITY;
    if (this.activeFramePacing() !== "timer") return 0;
    const tick = ticks ? this.nextGameFrameAt ?? 0 : Number.POSITIVE_INFINITY;
    const draw = draws ? this.nextDrawSlot() : Number.POSITIVE_INFINITY;
    return Math.min(tick, draw) - this.pacedRefreshMs * (1 - REQUEST_MARGIN);
  }

  /** The measured display refresh interval in milliseconds; 0 until measured, and for views that note no frames. */
  get displayRefreshIntervalMs(): number {
    return Number.isFinite(this.frameCap) ? this.pacedRefreshMs : this.display.intervalMs;
  }

  /** How often the interval a cap paces on was replaced by another. */
  get refreshReplacements(): number {
    return this.refresh.replaced;
  }

  /** The interval frames are paced at: the cap's, on whole refresh intervals once the display is measured; 0 uncapped. */
  frameIntervalMs(): number {
    return pacedFrameIntervalMs(this.frameCap, this.pacedRefreshMs);
  }

  /**
   * The interval Play's game frames run at (`shouldRunGameFrame`): the paced cap's (`frameIntervalMs`), else every
   * refresh; 0 while uncapped and the display is not measured yet. What the frame budget is judged against.
   */
  gameFrameIntervalMs(): number {
    const paced = this.frameIntervalMs();
    return paced > 0 ? paced : this.display.intervalMs;
  }

  /**
   * How early a frame may come for its slot. Paced on refresh intervals, half of one: a slot always lands on a vsync,
   * and callbacks jitter by far less. Otherwise 5% of the interval, at most 1 ms, so callbacks jittering around
   * fractional boundaries do not drift.
   */
  private slotTolerance(interval: number): number {
    const refresh = this.pacedRefreshMs;
    if (refresh > 0 && Number.isFinite(this.frameCap)) return refresh / 2;
    return Math.min(1, interval * 0.05);
  }

  /**
   * Ready owners may continue under a loading blocker, respecting Pause and cadence. Each of their frames then leaves
   * the main thread free for as long as it took, so a slow frame (a large world on a slow GPU or software GL) cannot
   * starve the load's own work of the thread; a frame that fits its cadence is not held back.
   */
  shouldRenderReadyOwners(now: number = nowMs(), at: number = now): boolean {
    this.readHeldThread(at);
    if (this.lastFrameEndedAt !== null && at < this.lastFrameEndedAt + this.lastFrameMs) return false;
    return this.shouldRender(now, true, at);
  }

  /**
   * `now` is the frame's own time (`frameClockMs`), which its cadence follows; `at` the moment of the check, which says
   * how long the thread was held: a frame that runs in a task after its animation frame can come long after its time.
   */
  shouldRender(now: number = nowMs(), loadingOwners = false, at: number = now): boolean {
    this.readHeldThread(at);
    this.loadingOwners = loadingOwners;
    if (this.activityPending) {
      this.activityPending = false;
      this.lastActivityAt = now;
    }
    if (at < this.heldYieldUntil) return false;
    if (!this.wantsDraw(loadingOwners)) return false;
    if (this.nextRenderAt !== null) {
      // Browser callbacks jitter around refresh boundaries: permit a little early (`slotTolerance`) without letting
      // that tolerance accumulate as drift.
      if (this.slotTime(now) + this.slotTolerance(this.frameIntervalMs()) < this.nextRenderAt) return false;
    }
    // Half rate keeps the full-rate cadence (`nextRenderAt`) and skips the slot after each frame, so the first activity
    // draws at the next full-rate slot instead of waiting for a half-rate one. On a measured display the slot after it
    // sits on a refresh, as any; before that a quarter-slot tolerance absorbs callback jitter and a frame that began
    // after its admission check, while still skipping the in-between callback of a display faster than the cap.
    if (this.skipsNextSlot()) {
      const minDelta = this.frameIntervalMs(), refresh = this.pacedRefreshMs;
      if (this.slotTime(now) + (refresh > 0 ? refresh / 2 : minDelta / 4) < this.lastSlotAt! + 2 * minDelta) return false;
    }
    return true;
  }

  /** Whether the view draws at its next slot: it is on screen, runs (or presents a paused frame) and has something to draw. */
  private wantsDraw(loadingOwners: boolean): boolean {
    if (this.paused && !this.pausedFrameRequested) return false;
    if (!this.documentVisible || !this.visible || this.resizing) return false;
    if (!loadingOwners && (this.obstructed || this.obstructionLeases > 0)) return false;
    return this.alwaysRender || this.continuous > 0 || this.dirty;
  }

  /**
   * Whether Play's game frame is due at `now` (the frame clock): the game-frame cadence runs at the frame cap (paced
   * on whole refresh intervals, `frameIntervalMs`), or on every animation frame without one, while the page is
   * visible, apart from draw admission, so a Play view that is paused, obstructed, held or not shown keeps its game
   * running. A hidden page runs none; its first tick after showing again rebases the cadence.
   */
  shouldRunGameFrame(now: number = nowMs()): boolean {
    if (!this.documentVisible) return false;
    if (this.nextGameFrameAt === null) return true;
    return this.slotTime(now) + this.slotTolerance(this.frameIntervalMs()) >= this.nextGameFrameAt;
  }

  /** A game frame ran at `now`: the next is due one paced interval on, rebased after a long gap as draws are. */
  noteGameFrame(now: number = nowMs()): void {
    this.nextGameFrameAt = this.nextSlot(this.nextGameFrameAt, this.slotTime(now));
    this.lastGameFrameAt = now;
  }

  /**
   * The slot after a frame that ran at `now` for slot `next`. Paced on refresh intervals, one paced interval after the
   * vsync it ran on: a slot then always sits on a vsync, half a refresh from the callbacks around it, so timestamp
   * jitter (whole-millisecond timers) cannot tip a frame onto a neighbouring vsync; a cap at or above the display rate
   * (one refresh per frame) leaves the next animation frame due whenever it comes. Otherwise the slot keeps its
   * cadence when a callback is slightly late, and rebases after a long suspension instead of catching up.
   */
  private nextSlot(next: number | null, now: number): number {
    const minDelta = this.frameIntervalMs();
    const refresh = this.pacedRefreshMs;
    // A cap at or above the display rate runs once per refresh, like no cap: every animation frame is due, so a
    // callback that comes early after a late one (a long frame) is not held to a refresh after it.
    if (refresh > 0 && Number.isFinite(this.frameCap)) return minDelta <= refresh ? now : now + minDelta;
    const tolerance = this.slotTolerance(minDelta);
    return next !== null && now - next < minDelta - tolerance ? next + minDelta : now + minDelta;
  }

  /**
   * An Engine frame of `deltaMs` ended without this view drawing. While the view runs (a frame cap, GPU backpressure or
   * a load skipped it), its next drawn frame is given that time (`takeFrameDelta`); a view that is paused, not shown,
   * obstructed, idle or `held` by its owner stands still, so nothing is kept for it.
   */
  noteUndrawnFrame(deltaMs: number, held = false): void {
    const obstructed = (this.obstructed || this.obstructionLeases > 0) && !this.loadingOwners;
    const runs = !held && !this.paused && this.isShown() && !obstructed &&
      (this.alwaysRender || this.continuous > 0 || this.dirty);
    this.undrawnMs = runs ? this.undrawnMs + this.shownDelta(deltaMs) : 0;
    this.resumedPage = false;
  }

  /** The time since this view's last drawn frame, for the frame it draws in an Engine frame of `deltaMs`. */
  takeFrameDelta(deltaMs: number): number {
    const delta = Math.min(MAX_FRAME_DELTA_MS, this.undrawnMs + this.shownDelta(deltaMs));
    this.undrawnMs = 0;
    this.resumedPage = false;
    return delta;
  }

  private shownDelta(deltaMs: number): number {
    return this.resumedPage ? 0 : deltaMs;
  }

  /** Whether the view is drawing at half its frame cap: Half Rate When Idle is on and it has been idle long enough. */
  isHalfRate(now: number = nowMs()): boolean {
    return this.idleHalfRate && this.isIdle(now);
  }

  /**
   * Whether nothing has asked for the view since its last frame was admitted: no input, camera motion, edit, load or
   * held render lease. Read after a drawn frame, for work that must yield to all of them (`SelectionWarmUp`).
   */
  isUntouched(): boolean {
    return this.continuous === 0 && !this.activityPending && !this.pausedFrameRequested;
  }

  /** Whether nothing has asked for the view for a second (see the class comment for what does), whatever Half Rate When Idle says. */
  isIdle(now: number = nowMs()): boolean {
    if (this.continuous > 0 || this.activityPending || this.pausedFrameRequested) return false;
    return this.lastActivityAt !== null && now - this.lastActivityAt >= IDLE_HALF_RATE_DELAY_MS;
  }

  /**
   * Frames that hold the main thread after their own work (software GL with software compositing waits there for the
   * GPU to finish each frame), back to back, starve every other task of the page (input, timers, worker replies, a test
   * driver's commands): from the second in a row, each leaves the thread free for as long, up to a limit, before the
   * next frame. Read once, at the first check after the frame.
   */
  private readHeldThread(now: number): void {
    if (!this.awaitingNextCheck || this.lastFrameEndedAt === null) return;
    this.awaitingNextCheck = false;
    const held = now - this.lastFrameEndedAt;
    this.heldFrames = held >= HELD_THREAD_MS ? this.heldFrames + 1 : 0;
    if (this.heldFrames >= 2) this.heldYieldUntil = now + Math.min(held, HELD_THREAD_YIELD_MAX_MS);
  }

  /**
   * Under timer pacing, draws share the game frames' refreshes. A draw that once came between two game frames (a load's
   * first, or one the GPU held back) would stay between them, so the view would need an animation frame for each: the
   * next draw then waits for the game frame after next, once, for it may not come sooner than the cap. Only after a draw
   * that came on time for its `slot`: while the GPU keeps holding draws back they run as soon as they can.
   */
  private joinGameFrames(slot: number, now: number): void {
    const tick = this.nextGameFrameAt, draw = this.nextRenderAt;
    if (tick === null || draw === null || this.activeFramePacing() !== "timer") return;
    const half = this.pacedRefreshMs / 2;
    if (now - slot < half && tick > now + half && tick < draw - half) this.nextRenderAt = tick + this.frameIntervalMs();
  }

  private forgetHeldThread(): void {
    this.awaitingNextCheck = false;
    this.heldFrames = 0;
  }

  /** `now` is the frame's own time (its cadence slot); its work ran from `startedAt` to `endedAt`. */
  noteRendered(now: number = nowMs(), endedAt: number = now, startedAt: number = now): void {
    this.lastFrameEndedAt = endedAt;
    this.lastFrameMs = Math.max(0, endedAt - startedAt);
    this.awaitingNextCheck = true;
    this.rollStats();
    this.dirty = false;
    this.pausedFrameRequested = false;
    // Raised by this frame's own drawing, not by the user (see the class comment).
    this.activityPending = false;
    if (this.continuous > 0 || this.lastActivityAt === null) this.lastActivityAt = now;
    const slot = this.nextRenderAt;
    this.nextRenderAt = this.nextSlot(slot, this.slotTime(now));
    if (slot !== null) this.joinGameFrames(slot, this.slotTime(now));
    this.lastRenderAt = now;
    this.lastSlotAt = this.slotTime(now);
    this.onDrawn?.(now);
    this.renderedFrames += 1;
    this.renderedThisSecond += 1;
  }

  stats(): {
    renderedFrames: number;
    invalidations: number;
    renderedFps: number;
    invalidationsPerSecond: number;
  } {
    this.rollStats();
    return {
      renderedFrames: this.renderedFrames,
      invalidations: this.invalidations,
      renderedFps: this.renderedFps,
      invalidationsPerSecond: this.invalidationsPerSecond,
    };
  }

  /** Snapshot the gates that can hold a ready viewport without drawing. `frameCap` is the configured cap; `halfRate` says whether it is halved now. */
  gateState(now: number = nowMs()) {
    return {
      idleHalfRate: this.idleHalfRate,
      halfRate: this.isHalfRate(now),
      paused: this.paused,
      pausedFrameRequested: this.pausedFrameRequested,
      documentVisible: this.documentVisible,
      visible: this.visible,
      obstructed: this.obstructed,
      obstructionLeases: this.obstructionLeases,
      resizing: this.resizing,
      alwaysRender: this.alwaysRender,
      continuous: this.continuous,
      dirty: this.dirty,
      frameCap: this.frameCap,
      nextRenderAt: this.nextRenderAt,
      lastRenderAt: this.lastRenderAt,
      /** How long frames still hold back, in ms, after frames that held the main thread (`HELD_THREAD_MS`). */
      heldThreadMs: Math.max(0, this.heldYieldUntil - now),
    };
  }

  private rollStats(): void {
    const now = nowMs();
    const elapsed = now - this.lastSecond;
    if (elapsed >= 1000) {
      this.renderedFps = Math.round((this.renderedThisSecond * 1000) / elapsed);
      this.invalidationsPerSecond = Math.round(
        (this.invalidationsThisSecond * 1000) / elapsed,
      );
      this.renderedThisSecond = 0;
      this.invalidationsThisSecond = 0;
      this.lastSecond = now;
    }
  }
}
