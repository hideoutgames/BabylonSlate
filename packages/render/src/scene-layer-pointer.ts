import type { OverlayPointerHit } from "@haptic/core";

export type OverlayPointerPhase = "move" | "down" | "up" | "cancel";

export type OverlayPointerDispatch = {
  layerId: string;
  actorGuid: string;
  event:
    | "onMouseEnter"
    | "onMouseLeave"
    | "onClick"
    | "onPressStart"
    | "onPressEnd";
  componentId?: string;
};

/** The buttons one pointer (a mouse, a finger, a pen) is over and the ones it holds down, by button key. */
type OverlayPointerTrack = {
  hovered: Map<string, OverlayPointerHit>;
  pressed: Map<string, OverlayPointerHit>;
};

/**
 * Hover and press per pointer id, so fingers on different buttons never end
 * each other's presses. A button's events follow all pointers together: it is
 * hovered while any pointer is over it and pressed while any pointer holds it.
 */
export type OverlayPointerState = {
  pointers: Map<number, OverlayPointerTrack>;
};

/** The pointer a caller that names none drives: the browser's mouse pointer id. */
export const PRIMARY_OVERLAY_POINTER_ID = 1;

export function createOverlayPointerState(): OverlayPointerState {
  return { pointers: new Map() };
}

function buttonHits(
  hits: readonly OverlayPointerHit[],
): OverlayPointerHit[] {
  return hits.filter((hit) => hit.hasButton && hit.actorGuid);
}

function keyOf(hit: OverlayPointerHit): string {
  return hit.componentId
    ? `${hit.actorGuid}:${hit.componentId}`
    : hit.actorGuid;
}

function dispatchOf(
  hit: OverlayPointerHit,
  event: OverlayPointerDispatch["event"],
): OverlayPointerDispatch {
  return {
    layerId: hit.layerId,
    actorGuid: hit.actorGuid,
    event,
    ...(hit.componentId ? { componentId: hit.componentId } : {}),
  };
}

function trackOf(state: OverlayPointerState, pointerId: number): OverlayPointerTrack {
  let track = state.pointers.get(pointerId);
  if (!track) {
    track = { hovered: new Map(), pressed: new Map() };
    state.pointers.set(pointerId, track);
  }
  return track;
}

function othersHold(state: OverlayPointerState, pointerId: number, key: string, field: keyof OverlayPointerTrack): boolean {
  for (const [id, track] of state.pointers) if (id !== pointerId && track[field].has(key)) return true;
  return false;
}

function updateHover(
  state: OverlayPointerState,
  pointerId: number,
  nextHovered: Map<string, OverlayPointerHit>,
  out: OverlayPointerDispatch[],
): void {
  const track = trackOf(state, pointerId);
  for (const [key, hit] of track.hovered) {
    if (!nextHovered.has(key) && !othersHold(state, pointerId, key, "hovered")) out.push(dispatchOf(hit, "onMouseLeave"));
  }
  for (const [key, hit] of nextHovered) {
    if (!track.hovered.has(key) && !othersHold(state, pointerId, key, "hovered")) out.push(dispatchOf(hit, "onMouseEnter"));
  }
  track.hovered = nextHovered;
}

/** Forget a pointer that is over nothing and holds nothing. */
function prune(state: OverlayPointerState, pointerId: number): void {
  const track = state.pointers.get(pointerId);
  if (track && track.hovered.size === 0 && track.pressed.size === 0) state.pointers.delete(pointerId);
}

/**
 * Hover / press state machine for overlay 2DButton actors, for one pointer.
 * A button runs On Mouse Enter when the first pointer comes over it and On
 * Mouse Leave when the last one leaves; On Press Start when the first pointer
 * presses it; On Press End when the last pointer holding it lets go, then On
 * Click if that pointer let go over it. So a press shared by several fingers
 * clicks at most once.
 */
export function applyOverlayPointer(
  state: OverlayPointerState,
  phase: OverlayPointerPhase,
  hits: readonly OverlayPointerHit[],
  pointerId: number = PRIMARY_OVERLAY_POINTER_ID,
): OverlayPointerDispatch[] {
  const buttons = buttonHits(hits);
  const nextHovered = new Map<string, OverlayPointerHit>();
  for (const hit of buttons) nextHovered.set(keyOf(hit), hit);
  const out: OverlayPointerDispatch[] = [];

  if (phase === "move") {
    updateHover(state, pointerId, nextHovered, out);
    prune(state, pointerId);
    return out;
  }

  if (phase === "down") {
    updateHover(state, pointerId, nextHovered, out);
    const track = trackOf(state, pointerId);
    for (const hit of buttons) {
      const key = keyOf(hit);
      if (track.pressed.has(key)) continue;
      if (!othersHold(state, pointerId, key, "pressed")) out.push(dispatchOf(hit, "onPressStart"));
      track.pressed.set(key, hit);
    }
    return out;
  }

  const track = state.pointers.get(pointerId);
  if (!track) return out;
  const released = [...track.pressed].filter(([key]) => !othersHold(state, pointerId, key, "pressed"));
  for (const [, hit] of released) out.push(dispatchOf(hit, "onPressEnd"));
  // Button by button: a tap may hit one twice, by itself and by something it holds that leaves its taps to it.
  for (const [key, hit] of nextHovered) {
    if (released.some(([pressed]) => pressed === key)) out.push(dispatchOf(hit, "onClick"));
  }
  track.pressed.clear();
  prune(state, pointerId);
  return out;
}

/**
 * Every pointer lets go of everything, as a cancel: On Press End for each held
 * button and On Mouse Leave for each hovered one, once per button.
 */
export function releaseOverlayPointers(state: OverlayPointerState): OverlayPointerDispatch[] {
  const ids = [...state.pointers.keys()];
  return [
    ...ids.flatMap((id) => applyOverlayPointer(state, "cancel", [], id)),
    ...ids.flatMap((id) => applyOverlayPointer(state, "move", [], id)),
  ];
}
