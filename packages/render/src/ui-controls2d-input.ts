import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { UIControl2DProperties, UITextInputType } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { clampUIControl2DValue, stepUIControl2DValue, normalizeUIControl2DText, sceneLayerCanvasToLayer, uiControl2DValueAt, type OverlayPointerHit } from "@haptic/core";
import { uiControl2DMesh, type UIControl2DMesh } from "./ui-controls2d-mesh";
import type { SceneLayerView } from "./scene-layer-compositor";

/** The on-screen keyboard each Input Type asks for. */
const TEXT_INPUT_MODES: Record<UITextInputType, string> = {
  text: "text", number: "decimal", integer: "numeric", email: "email", password: "text", url: "url", phone: "tel",
};

export type SceneLayerControlEvent = {
  layerId: string; actorGuid: string; componentId: string;
  action: "change" | "commit" | "focus" | "blur" | "activate" | "expand" | "collapse";
  value?: number | boolean | string; secondaryValue?: number;
  /** Numbers a value, a text or a `blur`, so the simulation's answer to it can be told from an earlier one. */
  serial?: number;
  /** With a `blur`: the newest focus the simulation gave a control that the view had heard of. */
  focusCount?: number;
};
type Target = { visual: UIControl2DMesh; layer: SceneLayerView; actorGuid: string; componentId: string };
type Capture = Target & { rangeThumb: "lower" | "upper" | null; interaction: "press" | "drag" | "edit"; x: number; y: number; startX: number; startY: number; selectionAnchor?: number;
  /** A press on an open list that has more options than it shows: a drag of half a row or more scrolls it, and then picks none. */
  list?: { y: number; first: number; scrolled: boolean } };

/** SceneLayer control capture plus an invisible native editor for IME/mobile keyboards. */
export class UIControls2DInput {
  private readonly captures = new Map<number, Capture>();
  private readonly ignoredPointers = new Set<number>();
  /** The control last pressed or focused: its list or editor is the one that is open. */
  private focused: Target | null = null;
  /** Whether `focused` has the simulation's focus, so it draws as focused and takes keys. A press assumes so until the simulation refuses (`refuseFocus`). */
  private holdsFocus = false;
  /** Controls whose last press the simulation gave no focus: the next one waits for its answer, so that they never flash as focused. */
  private readonly refused = new WeakSet<UIControl2DMesh>();
  /**
   * Controls the player left, with the number of their `blur`: what the simulation says of their focus until it answers
   * is older. `editing`: how it asked to edit one meanwhile, for when its answer says that the control still has the focus.
   */
  private left = new WeakMap<UIControl2DMesh, { serial: number; editing?: "select" | "caret" }>();
  /** The newest focus the simulation gave a control, as far as the view has heard (`setUIControl2D.focusCount`). */
  private heardFocusCount = 0;
  private editor: HTMLInputElement | null = null;
  private composing = false;
  /** The text the native editor and the field last agreed on: what the editor holds outside a composition. */
  private editorText = "";
  /** Something was typed since the field of a number opened. The simulation hears of it only as the edit ends. */
  private numberTyped = false;
  /** The simulation gave the field another text during a composition, which nothing may write into. */
  private overruled = false;
  private serial = 0;
  /** The focused field's newest sent text while the simulation has not answered it: anything it says until then is older. */
  private unanswered: { serial: number; text: string } | null = null;
  /** The same for every other control's newest sent value, as the properties it shows. */
  private proposed = new WeakMap<UIControl2DMesh, { serial: number; shown: Partial<UIControl2DProperties> }>();
  /** The controls `left` and `proposed` wait for an answer about, by their visual, so that a new visual goes on waiting (`renew`). */
  private readonly waiting = new Map<UIControl2DMesh, Target>();
  private editorValue = "";
  private removeSelectionListener: (() => void) | null = null;
  private synchronizingFocus = false;
  /** Rows the wheel has turned of an open list, less than one. */
  private listWheel = 0;
  /** Whether something on a layer has the focus, a 2D Button included, as the simulation last said (`sceneLayerFocusHeld`). */
  focusHeld = false;
  /** Whether the press of the Tab now held was the game's: its repeats go where it went. */
  private tabIsGames = false;
  /** The keys held since a press that Scene Layers heard, on the canvas or in the native editor: no other key's repeats reach them. */
  readonly heldKeys = new Set<string>();
  private readonly layers: () => readonly SceneLayerView[];
  private readonly size: () => { width: number; height: number };
  private readonly emit: (event: SceneLayerControlEvent) => void;
  private readonly canvas?: HTMLCanvasElement;
  private readonly navigate?: (reverse: boolean) => void;
  /** Whether a layer is in the picture. What the game does to a control of one that is not yet shows with it. */
  private readonly shown: (layerId: string) => boolean;
  /** The edit the game opened on the focused control while its layer was not in the picture. */
  private pendingEdit: "select" | "caret" | null = null;
  /**
   * The control the simulation left the focus as the player went on to another. Should that one be refused, as in a
   * pause, the view goes back to this one.
   */
  private kept: Target | null = null;

  constructor(
    layers: () => readonly SceneLayerView[],
    size: () => { width: number; height: number },
    emit: (event: SceneLayerControlEvent) => void,
    canvas?: HTMLCanvasElement,
    navigate?: (reverse: boolean) => void,
    shown: (layerId: string) => boolean = () => true,
  ) { this.shown = shown; this.layers = layers; this.size = size; this.emit = emit; this.canvas = canvas; this.navigate = navigate; }

  /** The native text editor is part of the game surface; focusing it is not leaving the canvas. */
  ownsElement(element: EventTarget | null): boolean { return element !== null && element === this.editor; }
  /** Whether Escape on the canvas would close something: a native editor or an expanded Dropdown. */
  escapeCloses(): boolean {
    const target = this.focused;
    return target !== null && this.usable(target) && (this.editor !== null || this.holdsFocus && target.visual.expanded);
  }

  owns(pointerId: number): boolean { return this.captures.has(pointerId) || this.ignoredPointers.has(pointerId); }

  /** Press controls yield touch drags to a containing scroll view; value drags and text selection keep ownership. */
  allowsScroll(pointerId: number): boolean { return this.captures.get(pointerId)?.interaction === "press"; }

  cancelForScroll(pointerId: number): boolean {
    const capture = this.captures.get(pointerId);
    if (!capture || capture.interaction !== "press") return false;
    this.expand(capture, false);
    return this.release(pointerId, true);
  }

  /**
   * Goes on with the visuals that took the place of those the player is at. A control is made anew with all its actor
   * draws when another of the actor's components changes, and knows nothing of what the player does to it.
   */
  renew(): void {
    if (this.focused) this.renewTarget(this.focused);
    if (this.kept) this.renewTarget(this.kept);
    for (const capture of this.captures.values()) this.renewTarget(capture);
    for (const [visual, target] of this.waiting) {
      if (!this.left.has(visual) && !this.proposed.has(visual)) { this.waiting.delete(visual); continue; }
      this.renewTarget(target);
      if (!visual.mesh.isDisposed()) continue;
      this.waiting.delete(visual);
      if (target.visual !== visual) this.waiting.set(target.visual, target);
    }
  }

  private renewTarget(target: Target): void {
    const old = target.visual;
    if (!old.mesh.isDisposed()) return;
    const mesh = target.layer.scene.getMeshByName(old.mesh.name), visual = mesh && uiControl2DMesh(mesh);
    // Its actor may be gone and another have its place.
    if (!visual || mesh.metadata?.overlayActorGuid !== target.actorGuid || mesh.metadata?.overlayControlComponentId !== target.componentId) return;
    target.visual = visual;
    const left = this.left.get(old), proposed = this.proposed.get(old), focused = target === this.focused;
    if (left) this.left.set(visual, left);
    if (proposed) this.proposed.set(visual, proposed);
    if (this.refused.has(old)) this.refused.add(visual);
    const text = focused ? this.unanswered?.text : undefined;
    if (proposed || text !== undefined) {
      visual.update({ classId: visual.classId, properties: { ...visual.properties, ...proposed?.shown, ...(text !== undefined ? { text } : {}) } });
    }
    if (!focused) return;
    visual.setExpanded(old.expanded, old.list);
    visual.scrollList(old.list.first);
    visual.setFocused(this.holdsFocus);
    if (this.editor) this.showEditing(visual, this.editor);
  }

  private usable(target: Target): boolean { return this.shown(target.layer.layerId) && this.live(target); }

  /** Whether the control can have the focus, also while its layer is not in the picture yet. */
  private live(target: Target): boolean {
    const { mesh, properties } = target.visual;
    // A faded one still can, at Opacity 0 too, as a button or a control that its box fades: Visibility is what takes input away.
    return properties.enabled && target.visual.hitTestable && !mesh.isDisposed() && mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0
      && this.layers().includes(target.layer);
  }

  private local(target: Target, x: number, y: number): Vector3 | null {
    const size = this.size();
    const matrix = target.visual.mesh.computeWorldMatrix(true);
    if (Math.abs(matrix.determinant()) < 1e-12) return null;
    // A World Layer Component's layer maps the pointer through its quad in the world.
    const point = target.layer.canvasToLayer
      ? target.layer.canvasToLayer(x, y, size.width, size.height)
      : sceneLayerCanvasToLayer(x, y, size.width, size.height, target.layer.viewBounds, target.layer.cameraState);
    if (!point) return null;
    const world = new Vector3(point.x, point.y, matrix.getTranslation().z);
    return Vector3.TransformCoordinates(world, Matrix.Invert(matrix));
  }

  private event(target: Target, action: SceneLayerControlEvent["action"], value?: SceneLayerControlEvent["value"], secondaryValue?: number): void {
    const numbered = value !== undefined || action === "blur";
    if (numbered) this.serial += 1;
    if (numbered) this.waiting.set(target.visual, { ...target });
    if (action === "blur") this.left.set(target.visual, { serial: this.serial });
    if (typeof value === "string") this.unanswered = { serial: this.serial, text: value };
    else if (value !== undefined) {
      const { value: number, lowerValue, upperValue, checked, selectedIndex } = target.visual.properties;
      this.proposed.set(target.visual, { serial: this.serial, shown: { value: number, lowerValue, upperValue, checked, selectedIndex } });
    }
    this.emit({ layerId: target.layer.layerId, actorGuid: target.actorGuid, componentId: target.componentId, action,
      ...(value !== undefined ? { value } : {}), ...(secondaryValue !== undefined ? { secondaryValue } : {}),
      ...(numbered ? { serial: this.serial } : {}), ...(action === "blur" ? { focusCount: this.heardFocusCount } : {}) });
  }

  /** Opens or closes a Dropdown's list, and tells the simulation, whose focus navigation walks an open one. */
  private expand(target: Target, expanded: boolean): void {
    if (target.visual.mesh.isDisposed() || target.visual.expanded === expanded) return;
    target.visual.setExpanded(expanded, this.listRoom(target));
    this.event(target, expanded ? "expand" : "collapse");
  }

  /**
   * Where a Dropdown's list opens, as Unreal's combo box: below the control, or above where that has more room for a list
   * that does not fit below; as many options as fit there show.
   */
  private listRoom(target: Target): { count: number; up: boolean } {
    const { layer, visual: { mesh, properties: { height, options } } } = target;
    const world = mesh.computeWorldMatrix(true), at = (y: number) => Vector3.TransformCoordinates(new Vector3(0, y, 0), world).y;
    const row = Math.abs(at(height) - at(0)), size = this.size(), { viewBounds: view } = layer;
    // A control turned on its side opens to the left or right, where nothing is measured.
    if (row < height * 1e-3) return { count: options.length, up: false };
    // What the player sees of the layer: a panel in the world shows its canvas, any other the screen through its camera.
    const edges = layer.canvasToLayer ? [view.center[1] - view.height / 2, view.center[1] + view.height / 2]
      : [[0, 0], [size.width, 0], [0, size.height], [size.width, size.height]].map(([x, y]) => sceneLayerCanvasToLayer(x!, y!, size.width, size.height, view, layer.cameraState).y);
    const ends = [at(height / 2), at(-height / 2)], below = Math.min(...ends) - Math.min(...edges), above = Math.max(...edges) - Math.max(...ends);
    const up = options.length * row > below + row * 1e-3 && above > below;
    return { up, count: Math.max(1, Math.floor((up ? above : below) / row + 1e-3)) };
  }

  /**
   * The wheel, `delta` canvas pixels down, over the open list: whether it has more options than it shows, and so takes
   * the wheel from what is behind it. `front` names the control whose part keeps the wheel there, or another element that
   * covers the list.
   */
  scrollList(x: number, y: number, delta: number, front: () => { layerId: string; controlMeshName?: string } | undefined): boolean {
    const target = this.focused, visual = target?.visual;
    if (!visual?.expanded || !this.usable(target!)) return false;
    const local = this.local(target!, x, y), { width, height, options } = visual.properties;
    if (!local || Math.abs(local.x) > width / 2 || visual.optionAt(local.y) === null || options.length <= visual.list.count) return false;
    const blocker = front();
    if (blocker?.layerId !== target!.layer.layerId || blocker.controlMeshName !== visual.mesh.name) return false;
    const down = this.local(target!, x, y + 1);
    this.listWheel += down ? (local.y - down.y) * delta / height : 0;
    const rows = Math.trunc(this.listWheel + Math.sign(this.listWheel) * 1e-6);
    this.listWheel -= rows;
    visual.scrollList(visual.list.first + rows);
    return true;
  }

  private value(target: Target): { value: number | boolean | string; secondaryValue?: number } {
    const p = target.visual.properties;
    switch (target.visual.classId) {
      case "2DCheckboxComponent": case "2DRadioButtonComponent": case "2DToggleComponent": return { value: p.checked };
      case "2DTextInputComponent": return { value: p.text };
      case "2DDropdownComponent": return { value: p.selectedIndex };
      case "2DRangeSliderComponent": return { value: p.lowerValue, secondaryValue: p.upperValue };
      default: return { value: p.value };
    }
  }

  private change(target: Target, value: number | boolean | string, secondaryValue?: number): void {
    if (target.visual.properties.readOnly) return;
    const before = this.value(target);
    if (before.value === value && before.secondaryValue === secondaryValue) return;
    const p = { ...target.visual.properties };
    switch (target.visual.classId) {
      case "2DCheckboxComponent": case "2DRadioButtonComponent": case "2DToggleComponent": p.checked = value === true; break;
      case "2DTextInputComponent": p.text = String(value); break;
      case "2DDropdownComponent": p.selectedIndex = Number(value); break;
      case "2DRangeSliderComponent": p.lowerValue = Number(value); p.upperValue = secondaryValue ?? p.upperValue; break;
      default: p.value = Number(value);
    }
    target.visual.update({ classId: target.visual.classId, properties: p });
    this.event(target, "change", value, secondaryValue);
  }

  private commit(target: Target): void { const value = this.value(target); this.event(target, "commit", value.value, value.secondaryValue); }

  down(pointerId: number, hits: readonly OverlayPointerHit[], x: number, y: number): boolean {
    if (this.owns(pointerId)) return true;
    for (const hit of hits) {
      // One that is off, or that a disabled button holds, is part of the button that takes its taps.
      if (!hit.controlMeshName || !hit.componentId || hit.hasButton) continue;
      const layer = this.layers().find(entry => entry.layerId === hit.layerId);
      const mesh = layer?.scene.getMeshByName(hit.controlMeshName);
      const pressed = mesh && uiControl2DMesh(mesh);
      if (!layer || !pressed) continue;
      const target: Target = { visual: pressed, layer, actorGuid: hit.actorGuid, componentId: hit.componentId };
      if (!this.usable(target)) continue;
      if ([...this.captures.values()].some(capture => capture.visual === pressed)) {
        this.ignoredPointers.add(pointerId); return true;
      }
      this.focus(target);
      // A game in the page may have had the actor drawn anew for it.
      this.renewTarget(target);
      if (!this.usable(target)) return true;
      const local = this.local(target, x, y);
      if (!local) return true;
      const { visual } = target;
      const p = visual.properties;
      const sampled = uiControl2DValueAt(local.x, local.y, p);
      // Coincident handles have no nearest thumb. Leave an exact hit undecided
      // until movement establishes which side of the interval should expand.
      const rangeThumb = p.lowerValue === p.upperValue
        ? sampled > p.upperValue ? "upper" : sampled < p.lowerValue ? "lower" : null
        : Math.abs(sampled - p.lowerValue) <= Math.abs(sampled - p.upperValue) ? "lower" : "upper";
      const drag = visual.classId === "2DSliderComponent" || visual.classId === "2DRangeSliderComponent";
      const edit = visual.classId === "2DTextInputComponent" || (visual.classId === "2DNumericInputComponent" && local.x < p.width * 0.3);
      const list = visual.optionAt(local.y) !== null && p.options.length > visual.list.count ? { y: local.y, first: visual.list.first, scrolled: false } : undefined;
      const capture: Capture = { ...target, rangeThumb, interaction: list ? "drag" : p.readOnly ? "press" : drag ? "drag" : edit ? "edit" : "press", x, y, startX: x, startY: y, ...(list ? { list } : {}) };
      this.captures.set(pointerId, capture);
      if (drag) this.move(pointerId, x, y);
      const focused = this.focused?.visual === capture.visual ? this.focused : null;
      if (edit && focused) {
        this.openEditor(focused);
        if (this.editor) {
          capture.selectionAnchor = capture.visual.textOffsetAt(local.x, local.y);
          this.editor.setSelectionRange(capture.selectionAnchor, capture.selectionAnchor);
          this.updateEditing(focused);
        }
      } else if (focused) this.closeEditor("commit"); // A Numeric Input's step buttons change the value being typed.
      return true;
    }
    this.focus(null);
    return false;
  }

  move(pointerId: number, x: number, y: number): boolean {
    if (this.ignoredPointers.has(pointerId)) return true;
    const capture = this.captures.get(pointerId);
    if (!capture) return false;
    if (!this.usable(capture)) { this.release(pointerId, true); return true; }
    capture.x = x; capture.y = y;
    const local = this.local(capture, x, y);
    if (!local) { this.release(pointerId, true); return true; }
    const p = capture.visual.properties;
    if (capture.list) {
      const rows = Math.round((local.y - capture.list.y) / p.height);
      if (rows !== 0) capture.list.scrolled = true;
      if (capture.list.scrolled) capture.visual.scrollList(capture.list.first + rows);
      return true;
    }
    if (this.editor && this.focused?.visual === capture.visual && capture.selectionAnchor !== undefined) {
      const offset = capture.visual.textOffsetAt(local.x, local.y);
      this.editor.setSelectionRange(Math.min(offset, capture.selectionAnchor), Math.max(offset, capture.selectionAnchor), offset < capture.selectionAnchor ? "backward" : "forward");
      this.updateEditing(capture);
      return true;
    }
    const value = uiControl2DValueAt(local.x, local.y, p);
    if (capture.visual.classId === "2DSliderComponent") this.change(capture, value);
    else if (capture.visual.classId === "2DRangeSliderComponent") {
      if (capture.rangeThumb === null) {
        if (value === p.lowerValue) return true;
        capture.rangeThumb = value > p.upperValue ? "upper" : "lower";
      }
      this.change(capture, capture.rangeThumb === "lower" ? Math.min(value, p.upperValue) : p.lowerValue,
        capture.rangeThumb === "upper" ? Math.max(value, p.lowerValue) : p.upperValue);
    }
    return true;
  }

  release(pointerId: number, cancelled = false, x?: number, y?: number): boolean {
    if (this.ignoredPointers.delete(pointerId)) return true;
    const capture = this.captures.get(pointerId);
    if (!capture) return false;
    if (cancelled || !this.usable(capture)) { this.captures.delete(pointerId); return true; }
    // Held until it is over, as a game in the page may have the actor drawn anew for what it hears (`renew`).
    try { this.finish(capture, x ?? capture.x, y ?? capture.y); } finally { this.captures.delete(pointerId); }
    return true;
  }

  /** What letting go of `capture` at a place on the canvas does. */
  private finish(capture: Capture, x: number, y: number): void {
    const { visual } = capture;
    const p = visual.properties;
    const local = this.local(capture, x, y);
    if (!local) return;
    if (visual.classId === "2DSliderComponent" || visual.classId === "2DRangeSliderComponent") { this.commit(capture); return; }
    const inside = (Math.abs(local.x) <= p.width / 2 && Math.abs(local.y) <= p.height / 2) || Math.hypot(x - capture.startX, y - capture.startY) < 8;
    if (capture.list?.scrolled) return;
    const option = visual.classId === "2DDropdownComponent" && Math.abs(local.x) <= p.width / 2 ? visual.optionAt(local.y) : null;
    // Closed first, so that what the game makes of the choice finds it closed.
    if (option !== null) { this.expand(capture, false); this.change(capture, option); this.commit(capture); } else if (inside) {
      if (visual.classId === "2DCheckboxComponent" || visual.classId === "2DToggleComponent" || visual.classId === "2DRadioButtonComponent") {
        this.change(capture, visual.classId === "2DRadioButtonComponent" ? true : !p.checked); this.commit(capture);
      } else if (visual.classId === "2DDropdownComponent") {
        // The focus may have left it since the finger went down (`refuseFocus`): only the focused control's list closes again.
        this.expand(capture, !visual.expanded && this.focused?.visual === visual);
      } else if (visual.classId === "2DNumericInputComponent" && local.x >= p.width * 0.3 && !p.readOnly) {
        this.change(capture, stepUIControl2DValue(p.value, local.y >= 0 ? 1 : -1, p, p.step || 1)); this.commit(capture);
      }
    }
  }

  private focus(target: Target | null): void {
    if (this.focused?.visual === target?.visual) {
      // What kept it from the focus may be gone.
      if (target && !this.holdsFocus) this.event(target, "focus");
      return;
    }
    this.pendingEdit = null;
    this.leaveEditor();
    const left = this.focused;
    if (left && !left.visual.mesh.isDisposed()) { this.expand(left, false); left.visual.setFocused(false); }
    // Before the `blur`: a game in the page answers it within the call, and may give that control the focus again.
    this.focused = target; this.unanswered = this.kept = null;
    this.holdsFocus = target !== null && !this.refused.has(target.visual);
    if (left) this.event(left, "blur");
    if (target) { target.visual.setFocused(this.holdsFocus && this.focused === target); this.event(target, "focus"); this.focusCanvas(); }
  }

  /** What the simulation says of `mesh`'s control. `takesInput`: the view takes input for the game now, so a field may open. */
  receive(mesh: Mesh, said: Extract<CommandMessage, { type: "setUIControl2D" }>, takesInput: boolean): void {
    const visual = uiControl2DMesh(mesh), left = visual && this.left.get(visual);
    // One that waited for its layer to load may bring an older count.
    if (said.focusCount !== undefined) this.heardFocusCount = Math.max(this.heardFocusCount, said.focusCount);
    this.syncValue(mesh, said.answers);
    if (said.focusRefused) this.refuseFocus(mesh);
    const open = this.editor !== null && this.focused?.visual === visual;
    const editing = said.editing === "toggle" ? open ? "end" : "select" : said.editing;
    if (editing === "end") this.endEditing(mesh);
    else if (said.focused !== undefined) {
      const kept = left !== undefined && left.serial === said.answers;
      // It kept the focus the player left. The view goes back to it, but not from what the player has gone on to since,
      // unless that is refused too (`refuseFocus`).
      if (!kept || !this.focused) this.syncFocus(mesh, said.focused, takesInput ? editing ?? (kept ? left.editing : undefined) : undefined);
      else if (said.focused && this.focused.visual !== visual) { this.kept = this.targetOf(mesh); visual!.setFocused(false); }
    }
    if (said.expanded !== undefined) this.syncExpanded(mesh, said.expanded);
  }

  /** Graph/gamepad focus is authoritative and must not echo another focus event. */
  syncFocus(mesh: Mesh, focused: boolean, editing?: "select" | "caret"): void {
    if (this.synchronizingFocus) return;
    const target = this.targetOf(mesh), visual = target?.visual;
    const left = visual && this.left.get(visual);
    if (left) {
      left.editing = focused ? editing ?? left.editing : undefined;
      // The command drew it as the simulation has it.
      visual.setFocused(this.holdsFocus && this.focused?.visual === visual);
      return;
    }
    if (!target || !visual) return;
    if (focused) { this.refused.delete(visual); this.kept = null; }
    if (focused === (this.focused?.visual === visual)) {
      if (focused) { this.holdsFocus = true; visual.setFocused(true); this.syncEditing(this.focused!, editing); }
      return;
    }
    if (!focused && this.focused?.visual !== visual) return;
    this.pendingEdit = null;
    this.synchronizingFocus = true;
    try {
      this.closeEditor("commit");
      if (this.focused && !this.focused.visual.mesh.isDisposed()) {
        this.expand(this.focused, false); this.focused.visual.setFocused(false);
      }
      this.focused = focused ? target : null;
      this.unanswered = null; this.holdsFocus = focused;
      visual.setFocused(focused);
      if (this.focused) this.syncEditing(this.focused, editing);
    } finally { this.synchronizingFocus = false; }
  }

  /** The simulation gave a pressed control no focus: the press, its open list and its editor go on, but the keys are the game's. */
  refuseFocus(mesh: Mesh): void {
    const visual = uiControl2DMesh(mesh);
    if (!visual) return;
    this.refused.add(visual);
    visual.setFocused(false);
    if (this.focused?.visual !== visual) return;
    this.holdsFocus = false;
    if (this.kept && this.live(this.kept)) this.syncFocus(this.kept.visual.mesh, true);
  }

  /** `mesh`'s control on the layer that draws it, or null when it is none. */
  private targetOf(mesh: Mesh): Target | null {
    const visual = uiControl2DMesh(mesh), layer = this.layers().find(entry => entry.scene === mesh.getScene());
    return visual && layer ? { visual, layer, actorGuid: String(mesh.metadata?.overlayActorGuid ?? ""), componentId: String(mesh.metadata?.overlayControlComponentId ?? "") } : null;
  }

  /** End Editing: confirms the edit of `mesh`'s field as Enter does, whether or not the field has the focus. */
  endEditing(mesh: Mesh): void {
    if (this.focused?.visual.mesh !== mesh) return;
    this.pendingEdit = null;
    this.closeEditor("commit");
  }

  /** The keys go to the canvas after an edit, but for one that a game in the page began anew within the call. */
  private focusCanvas(): void { if (!this.editor) this.canvas?.focus({ preventScroll: true }); }

  /** The simulation opened or closed the focused Dropdown's list. */
  syncExpanded(mesh: Mesh, expanded: boolean): void {
    if (this.focused?.visual.mesh === mesh && this.live(this.focused)) this.focused.visual.setExpanded(expanded, this.listRoom(this.focused));
  }

  /** The simulation sent `mesh`'s control state; `answers` is the serial of the value, text or `blur` it replies to. */
  syncValue(mesh: Mesh, answers?: number): void {
    const visual = uiControl2DMesh(mesh), proposed = visual && this.proposed.get(visual);
    if (visual && answers !== undefined && answers === this.left.get(visual)?.serial) this.left.delete(visual);
    if (proposed) {
      if (answers === proposed.serial) this.proposed.delete(visual);
      // It had not heard the newest value yet: the control keeps showing it, and the next key steps from it.
      else visual.update({ classId: visual.classId, properties: { ...visual.properties, ...proposed.shown } });
    }
    const target = this.focused;
    if (target?.visual.mesh !== mesh) return;
    if (target.visual.classId === "2DNumericInputComponent") {
      const text = String(target.visual.properties.value);
      if (this.editor && !this.typedNumber(this.editor) && text !== this.editorText) this.writeEditor(target, text);
      return;
    }
    if (target.visual.classId !== "2DTextInputComponent") return;
    const { properties } = target.visual;
    const reply = this.unanswered !== null;
    if (this.unanswered?.serial === answers) this.unanswered = null;
    if (this.unanswered) { properties.text = this.unanswered.text; return; }
    if (!this.editor) return;
    this.overruled = this.composing && properties.text !== this.editorText;
    if (properties.text === this.editorText) return;
    // What a graph makes of the typed text is part of the edit; any other text replaces what Escape puts back.
    if (!reply) this.editorValue = properties.text;
    if (!this.composing) this.writeEditor(target, properties.text);
  }

  /** A caret or selection edge at the end stays at the end; any other keeps its place. */
  private writeEditor(target: Target, text: string): void {
    const input = this.editor!, length = input.value.length;
    const place = (offset: number | null) => offset === null || offset === length ? text.length : Math.min(offset, text.length);
    const start = place(input.selectionStart), end = place(input.selectionEnd), direction = input.selectionDirection;
    input.value = this.editorText = text;
    input.setSelectionRange(start, end, direction ?? undefined);
    this.updateEditing(target);
  }

  /** What the simulation asks of the focused field's editor: Tab opens it with the text selected, a script with the caret at the end. */
  private syncEditing(target: Target, editing?: "select" | "caret"): void {
    if (!editing || !["2DTextInputComponent", "2DNumericInputComponent"].includes(target.visual.classId)) return;
    this.pendingEdit = null;
    if (this.editor || !this.live(target)) return;
    if (!this.shown(target.layer.layerId)) { this.pendingEdit = editing; return; }
    this.openEditor(target);
    const editor = this.editor as HTMLInputElement | null;
    if (editing === "caret" && editor) { editor.setSelectionRange(editor.value.length, editor.value.length); this.updateEditing(target); }
  }

  keyDown(event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault" | "stopPropagation"> & { readonly repeat?: boolean }): boolean {
    if (event.key === "Tab") {
      if (!this.navigate) return false;
      const unfocused = !this.holdsFocus && !this.editor && !this.focusHeld;
      if (!event.repeat) this.tabIsGames = unfocused || this.layers().some(layer => !this.shown(layer.layerId));
      else if (!this.tabIsGames && unfocused) { event.preventDefault(); event.stopPropagation(); return true; }
      if (this.tabIsGames) {
        // Nothing has the focus, or the simulation could give it to a control that is not in the picture yet, so Tab is a
        // key of the game like any other. The page must still not move its focus off the canvas.
        event.preventDefault();
        return false;
      }
      this.leaveEditor();
      if (this.focused && !this.focused.visual.mesh.isDisposed()) {
        this.expand(this.focused, false); this.focused.visual.setFocused(false);
      }
      // Keep the simulation's current candidate for ordered navigation, while
      // withholding local edits until its authoritative focus response arrives.
      this.focused = null; this.holdsFocus = false;
      this.canvas?.focus({ preventScroll: true });
      // Until the answer says otherwise (`sceneLayerFocusHeld`): a second Tab on its heels steps on.
      this.focusHeld = true;
      this.navigate(event.shiftKey);
    } else {
      const target = this.focused;
      if (!target || !this.usable(target) || !this.holdsFocus && !this.editor) return false;
      const { visual } = target; const p = visual.properties;
      if (event.key === "Escape") { this.closeEditor("restore"); this.expand(target, false); }
      else if (this.editor) return false;
      else if (event.key === " " || event.key === "Enter") {
        // A held key acts once, as a held gamepad button does.
        if (event.repeat) { event.preventDefault(); event.stopPropagation(); return true; }
        if (["2DCheckboxComponent", "2DToggleComponent", "2DRadioButtonComponent"].includes(visual.classId)) {
          this.change(target, visual.classId === "2DRadioButtonComponent" ? true : !p.checked); this.commit(target);
        } else if (visual.classId === "2DDropdownComponent") this.expand(target, !visual.expanded);
        else if (["2DTextInputComponent", "2DNumericInputComponent"].includes(visual.classId)) this.openEditor(target);
        // The key stops here, so focus navigation never hears it: the simulation runs On Focus Activate for it.
        this.event(target, "activate");
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
        const vertical = event.key === "ArrowUp" || event.key === "ArrowDown", arrow = vertical || event.key === "ArrowLeft" || event.key === "ArrowRight";
        // The arrows across a control's own axis are focus navigation's, as a gamepad's are (`UIControls2D.adjust`).
        if (arrow && !visual.expanded && vertical !== (p.orientation === "vertical")) return false;
        if (visual.classId === "2DDropdownComponent") {
          // An open list goes up and down; a closed one steps through its options with Left and Right.
          const step = visual.expanded ? vertical ? -direction : 0 : direction;
          const index = event.key === "Home" ? 0 : event.key === "End" ? p.options.length - 1 : p.selectedIndex + step;
          this.change(target, Math.max(Math.min(0, p.selectedIndex), Math.min(p.options.length - 1, index))); this.commit(target);
        } else if (["2DSliderComponent", "2DRangeSliderComponent", "2DNumericInputComponent"].includes(visual.classId) && !p.readOnly) {
          const range = visual.classId === "2DRangeSliderComponent";
          const value = range ? event.shiftKey ? p.upperValue : p.lowerValue : p.value;
          const next = event.key === "Home" ? p.min : event.key === "End" ? p.max : stepUIControl2DValue(value, direction, p, p.step || (p.max - p.min) / 100);
          this.change(target, range ? event.shiftKey ? p.lowerValue : Math.min(next, p.upperValue) : next,
            range ? event.shiftKey ? Math.max(next, p.lowerValue) : p.upperValue : undefined);
          this.commit(target);
        } else return false;
      } else return false;
    }
    event.preventDefault(); event.stopPropagation(); return true;
  }

  private openEditor(target: Target): void {
    if (!this.canvas || this.editor || target.visual.properties.readOnly) return;
    const doc = this.canvas.ownerDocument as Document | null | undefined;
    if (!doc) return; // An offscreen or stub canvas has no page to edit in.
    const input = doc.createElement("input");
    const inputType = target.visual.classId === "2DTextInputComponent" ? target.visual.properties.inputType : "text";
    // A password field keeps the platform's secure entry; every other type stays a text field so selection can be read.
    input.type = inputType === "password" ? "password" : "text";
    const number = target.visual.classId === "2DNumericInputComponent";
    // An iPhone's decimal pad has no minus key: a range that goes below 0 gets the whole keyboard.
    input.inputMode = number ? target.visual.properties.min < 0 ? "text" : "decimal" : TEXT_INPUT_MODES[inputType];
    if (inputType !== "text") input.autocapitalize = "off";
    input.value = String(this.value(target).value);
    input.dataset.testid = "scene-layer-native-input";
    input.setAttribute("aria-label", target.visual.properties.placeholder || (number ? "Numeric Input" : "Text Input"));
    input.autocomplete = "off";
    input.spellcheck = false;
    input.style.cssText = "position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;font-size:16px;border:0;padding:0;";
    const rect = this.canvas.getBoundingClientRect();
    input.style.left = `${rect.left}px`; input.style.top = `${rect.top}px`;
    this.editor = input; this.editorValue = this.editorText = input.value; this.numberTyped = false;
    input.addEventListener("compositionstart", () => { this.composing = true; });
    input.addEventListener("compositionend", event => {
      this.composing = false;
      // The composed characters go on from the text the field was given meanwhile.
      if (this.overruled && this.editor === input) this.writeEditor(target, target.visual.properties.text + (event.data ?? ""));
      this.overruled = false;
      this.edit(target); this.updateEditing(target);
    });
    input.addEventListener("input", () => { if (!this.composing) this.edit(target); this.updateEditing(target); });
    input.addEventListener("select", () => this.updateEditing(target));
    input.addEventListener("keyup", event => { this.heldKeys.delete(event.code || event.key); this.updateEditing(target); });
    const onSelection = () => { if (doc.activeElement === input) this.updateEditing(target); };
    doc.addEventListener("selectionchange", onSelection);
    this.removeSelectionListener = () => doc.removeEventListener("selectionchange", onSelection);
    /** The keys pressed since the field opened. */
    const pressed = new Set<string>();
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (this.composing || event.isComposing) return;
      const key = event.code || event.key;
      if (!event.repeat) pressed.add(key);
      // Held since before, as the key that opened the field or a composition it confirmed: it types and submits nothing
      // until it is pressed again. A held Tab still goes from field to field.
      else if (!pressed.has(key) && event.key !== "Tab") { event.preventDefault(); return; }
      if (event.key === "Enter") { event.preventDefault(); this.closeEditor("commit"); }
      else if (event.key === "Escape") { event.preventDefault(); this.closeEditor("restore"); }
      // The editor closes, and the canvas hears its repeats and its release.
      else if (event.key === "Tab") { this.heldKeys.add(key); this.keyDown(event); }
    });
    input.addEventListener("blur", (event) => {
      if (this.editor !== input) return;
      this.deactivate();
      // Nothing else on the page took the focus (another app or tab, a dismissed on-screen keyboard): the keys are the game's again.
      if (!event.relatedTarget) this.focusCanvas();
    });
    doc.body.append(input);
    input.focus({ preventScroll: true });
    input.select();
    this.updateEditing(target);
  }

  private updateEditing(target: Target): void {
    if (this.editor && this.usable(target)) this.showEditing(target.visual, this.editor);
  }

  private showEditing(visual: UIControl2DMesh, editor: HTMLInputElement): void {
    visual.setEditing(editor.value, editor.selectionStart ?? 0, editor.selectionEnd ?? 0);
  }

  private edit(target: Target): void {
    if (!this.editor || !this.usable(target)) return;
    if (target.visual.classId === "2DTextInputComponent") {
      const text = normalizeUIControl2DText(this.editor.value, target.visual.properties);
      if (text !== this.editor.value) this.editor.value = text;
      this.editorText = text;
      this.change(target, text);
    } else this.numberTyped = true;
  }

  /** Whether the player typed a number, also one an input method still composes. */
  private typedNumber(editor: HTMLInputElement): boolean { return this.numberTyped || editor.value !== this.editorText; }

  /**
   * Ends the edit: `commit` gives the simulation what was typed, `restore` what the field held before; `keep` says nothing
   * more. Where the field had the page's focus, the keys go to the canvas again.
   */
  private closeEditor(end: "commit" | "restore" | "keep"): void {
    const input = this.editor; const target = this.focused;
    if (!input) return;
    const typing = input.ownerDocument.activeElement === input;
    const overruled = this.overruled;
    this.editor = null; this.composing = this.overruled = false;
    this.removeSelectionListener?.(); this.removeSelectionListener = null;
    // Before the simulation hears of it: one in the page may begin the next edit within the call.
    if (target && !target.visual.mesh.isDisposed()) target.visual.setEditing(null);
    input.remove();
    const number = target?.visual.classId === "2DNumericInputComponent";
    // The simulation has its own number still, perhaps a newer one: without one typed there is nothing to say.
    if (target && this.usable(target) && (number ? end === "commit" && this.typedNumber(input) : end !== "keep")) {
      const text = end === "restore" ? this.editorValue : overruled ? target.visual.properties.text : input.value;
      if (number) {
        const value = Number(text.replace(",", ".")); // Many phone keyboards offer a comma and no point.
        // An emptied field, or text that is no number, says nothing: the simulation has its own number still.
        if (text.trim() && Number.isFinite(value)) { this.change(target, clampUIControl2DValue(value, target.visual.properties)); this.commit(target); }
      } else {
        this.change(target, normalizeUIControl2DText(text, target.visual.properties));
        if (end === "commit") this.commit(target);
      }
    }
    if (typing) this.focusCanvas();
  }

  /** Confirms the edit as the player goes elsewhere, and ends one that a game in the page began again as it heard the text. */
  private leaveEditor(): void { this.closeEditor("commit"); this.closeEditor("keep"); }

  refresh(): void {
    this.renew();
    for (const [id, target] of this.captures) if (!this.usable(target)) this.release(id, true);
    if (this.focused && !this.live(this.focused)) this.focus(null);
    // A Read Only field has no editor. What was typed since the simulation made it one is not taken.
    if (this.editor && this.focused?.visual.properties.readOnly) this.closeEditor("keep");
    if (this.focused && this.pendingEdit && this.shown(this.focused.layer.layerId)) this.syncEditing(this.focused, this.pendingEdit);
  }

  /**
   * The game stopped getting input (another app, tab or part of the page has it, or it is paused): drags let go, an open
   * list closes and an edit is confirmed, as a tap outside does. The focused control stays focused, so the next key goes on from it.
   */
  deactivate(): void {
    for (const id of this.captures.keys()) this.release(id, true);
    this.ignoredPointers.clear(); this.closeEditor("commit");
    if (this.focused) this.expand(this.focused, false);
  }

  /**
   * Scene Layers lost the input (Scene Only), or the view ends: what is held lets go, an edit ends and nothing keeps the
   * focus. A text stays as far as it was typed, which the simulation has heard key by key, and is not submitted; a number
   * being typed, which it has not, is dropped. The simulation takes the focus away itself, so it hears of no `blur`.
   * Nothing waits for an answer any more, as all it says from now on is newer than what was sent.
   */
  reset(): void {
    for (const id of this.captures.keys()) this.release(id, true);
    this.ignoredPointers.clear(); this.closeEditor("keep");
    if (this.focused && !this.focused.visual.mesh.isDisposed()) { this.expand(this.focused, false); this.focused.visual.setFocused(false); }
    this.focused = this.unanswered = this.pendingEdit = this.kept = null; this.holdsFocus = false;
    this.left = new WeakMap(); this.proposed = new WeakMap();
    this.waiting.clear();
  }
}
