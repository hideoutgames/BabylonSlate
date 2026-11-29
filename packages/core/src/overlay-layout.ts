import { overlayComponentPaddingOf, overlayComponentSlotOf, overlayLayoutPaddingOf, overlayLayoutSlotOf, overlaySlotAlignmentFromBox, overlaySlotParent, overlaySlotParentComponent, overlaySlotParentUsesPadding, isOverlaySlotParentClass, isOverlayScaleSizedClass, type OverlaySlotHorizontalAlignment, type OverlaySlotVerticalAlignment } from "./overlay-slot";
import { identitySerializedTransform, isSceneLayerAnchorActor, type SerializedActor, type SerializedComponent, type SerializedTransform } from "./scene";
import { parseJoystick2DProperties } from "./joystick2d";
import { parsePainter2DProperties } from "./painter2d";
import { parseText2DProperties } from "./text2d";
import { parseRichText } from "./rich-text";
import { isUIControl2DClass, parseUIControl2DProperties, UI_CONTROL_2D_CLASS_IDS } from "./ui-controls2d";
import { OVERLAY_CONTAINER_CLASSES, isVirtualizedOverlayClass, isOverlayScrollClass, parseOverlayContainerProperties, virtualizedOverlayWindow, type OverlaySafeAreaInsets, type VirtualizedItem, type VirtualizedOverlayWindow } from "./overlay-containers";

export const OVERLAY_LAYOUT_CLASSES = ["2DScrollBoxComponent", "2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent", "2DSpacerComponent", ...OVERLAY_CONTAINER_CLASSES] as const;
export function isOverlayLayoutClass(classId: string): boolean { return (OVERLAY_LAYOUT_CLASSES as readonly string[]).includes(classId); }
export type OverlayLayoutRect = { x: number; y: number; width: number; height: number };
export type OverlayLayoutMode = "fixed" | "content" | "fill";
export type OverlayLayoutProperties = {
  width: number; height: number; widthMode: OverlayLayoutMode; heightMode: OverlayLayoutMode; fillWeight: number;
  gap: number; horizontalAlignment: "start" | "center" | "end" | "stretch"; verticalAlignment: "start" | "center" | "end" | "stretch";
  paddingLeft: number; paddingRight: number; paddingTop: number; paddingBottom: number;
  scrollX: number; scrollY: number; scrollAxis: "vertical" | "horizontal" | "both";
};
const finite = (v: unknown, fallback = 0) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positive = (v: unknown, fallback = 0) => Math.max(0, finite(v, fallback));
const mode = (v: unknown, fallback: OverlayLayoutMode): OverlayLayoutMode => v === "fixed" || v === "fill" || v === "content" ? v : fallback;
const alignment = (v: unknown): OverlayLayoutProperties["horizontalAlignment"] => v === "center" || v === "end" || v === "stretch" ? v : "start";
export function parseOverlayLayoutProperties(value: Record<string, unknown> = {}, classId = "2DOverlayBoxComponent"): OverlayLayoutProperties {
  const spacer = classId === "2DSpacerComponent";
  const box = isOverlayLayoutClass(classId) && !spacer;
  return {
    width: positive(value.width, box ? 4 : 1), height: positive(value.height, box ? 4 : 1),
    widthMode: mode(value.widthMode, spacer ? "fill" : box ? "fixed" : "content"),
    heightMode: mode(value.heightMode, spacer ? "fill" : box ? "fixed" : "content"), fillWeight: positive(value.fillWeight, 1),
    gap: positive(value.gap), horizontalAlignment: alignment(value.horizontalAlignment), verticalAlignment: alignment(value.verticalAlignment),
    paddingLeft: positive(value.paddingLeft), paddingRight: positive(value.paddingRight), paddingTop: positive(value.paddingTop), paddingBottom: positive(value.paddingBottom),
    scrollX: positive(value.scrollX), scrollY: positive(value.scrollY), scrollAxis: value.scrollAxis === "horizontal" || value.scrollAxis === "both" ? value.scrollAxis : "vertical",
  };
}
export type OverlayLayoutEntry = {
  actorId: string; componentId?: string; rect: OverlayLayoutRect; clip: OverlayLayoutRect | null;
  /** False when this element or an actor/component ancestor is hidden or disabled. */
  interactive?: boolean;
  /** Virtual items outside the viewport and overscan are neither drawn nor picked. */
  realized?: boolean;
  virtual?: VirtualizedOverlayWindow;
  scrollAncestors: string[]; scroll?: { x: number; y: number; maxX: number; maxY: number; axis: OverlayLayoutProperties["scrollAxis"]; viewport: OverlayLayoutRect; scaleX: number; scaleY: number };
};
export type OverlayLayoutResult = { actors: SerializedActor[]; entries: Map<string, OverlayLayoutEntry> };
export type OverlayLayoutOptions = { safeAreaInsets?: Partial<OverlaySafeAreaInsets>; virtualItems?: Readonly<Record<string, VirtualizedItem>>; pixelsPerUnit?: number; textureSize?: (guid: string) => { width: number; height: number } | undefined; /** Measure authored bounds even without layout components. */ includeUnmanagedBounds?: boolean };
export const overlayLayoutKey = (actorId: string, componentId?: string): string => componentId ? `${actorId}/${componentId}` : actorId;
function intersectOverlayRects(a: OverlayLayoutRect | null, b: OverlayLayoutRect): OverlayLayoutRect {
  if (!a) return { ...b };
  const left = Math.max(a.x - a.width / 2, b.x - b.width / 2), right = Math.min(a.x + a.width / 2, b.x + b.width / 2);
  const bottom = Math.max(a.y - a.height / 2, b.y - b.height / 2), top = Math.min(a.y + a.height / 2, b.y + b.height / 2);
  return { x: (left + right) / 2, y: (bottom + top) / 2, width: Math.max(0, right - left), height: Math.max(0, top - bottom) };
}
export function overlayRectContains(rect: OverlayLayoutRect, x: number, y: number): boolean {
  return rect.width > 0 && rect.height > 0 && Math.abs(x - rect.x) <= rect.width / 2 && Math.abs(y - rect.y) <= rect.height / 2;
}
type Pose = { x: number; y: number; angle: number; sx: number; sy: number };
const origin: Pose = { x: 0, y: 0, angle: 0, sx: 1, sy: 1 };
function pose(t: SerializedTransform): Pose {
  const [x, y, z, w] = t.rotation;
  return { x: t.position[0], y: t.position[1], sx: t.scale[0], sy: t.scale[1], angle: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) };
}
function compose(a: Pose, b: Pose): Pose {
  const c = Math.cos(a.angle), s = Math.sin(a.angle);
  return { x: a.x + c * b.x * a.sx - s * b.y * a.sy, y: a.y + s * b.x * a.sx + c * b.y * a.sy, angle: a.angle + b.angle, sx: a.sx * b.sx, sy: a.sy * b.sy };
}
function relative(a: Pose, world: Pose): Pose {
  const c = Math.cos(a.angle), s = Math.sin(a.angle), x = world.x - a.x, y = world.y - a.y;
  return { x: (c * x + s * y) / (a.sx || 1), y: (-s * x + c * y) / (a.sy || 1), angle: world.angle - a.angle, sx: world.sx / (a.sx || 1), sy: world.sy / (a.sy || 1) };
}
/** An independent copy of a transform's position, rotation and scale. */
function copyTransform(t: SerializedTransform): SerializedTransform {
  return { position: [...t.position], rotation: [...t.rotation], scale: [...t.scale] };
}
function rectAt(world: Pose, width: number, height: number): OverlayLayoutRect {
  const c = Math.abs(Math.cos(world.angle)), s = Math.abs(Math.sin(world.angle));
  return { x: world.x, y: world.y, width: c * width * Math.abs(world.sx) + s * height * Math.abs(world.sy), height: s * width * Math.abs(world.sx) + c * height * Math.abs(world.sy) };
}
type Node = {
  key: string; actor: SerializedActor; component?: SerializedComponent; classId: string; props: OverlayLayoutProperties;
  local: SerializedTransform; parent: Node | null; actualParent: Node | null; children: Node[]; proxy?: Node;
  native: [number, number]; desired: [number, number]; size: [number, number]; world?: Pose; managed: boolean;
  /** A node placed by its slot parent (`overlaySlotParent`, `overlaySlotParentComponent`): it never inherits that parent's scale. */
  slotted: boolean;
};
function nativeSize(component: SerializedComponent, options: OverlayLayoutOptions): [number, number] {
  const p = component.properties, ppu = positive(options.pixelsPerUnit, 100) || 100;
  if (component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent") {
    const rich = component.classId === "2DRichTextComponent", text = parseText2DProperties(p, { rich });
    const spans = rich ? parseRichText(text.text, text) : [{ kind: "text" as const, text: text.text, style: text }];
    let width = 0, height = 0, lineWidth = 0, lineHeight = 0;
    const finishLine = () => { width = Math.max(width, lineWidth); height += lineHeight || text.size * 1.2; lineWidth = 0; lineHeight = 0; };
    for (const span of spans) {
      if (span.kind === "image") { lineWidth += span.size; lineHeight = Math.max(lineHeight, span.size); continue; }
      for (const character of span.text) {
        if (character === "\n") { finishLine(); continue; }
        lineWidth += span.style.size * 0.6; lineHeight = Math.max(lineHeight, span.style.size * 1.2);
      }
    }
    finishLine();
    return [(text.wrapWidth || Math.max(text.size, width)) / ppu, (text.wrapHeight || height) / ppu];
  }
  if (component.classId === "2DTextureComponent") {
    const size = options.textureSize?.(String(p.textureGuid ?? ""));
    if (size) return [size.width / ppu, size.height / ppu];
  }
  if (isUIControl2DClass(component.classId)) { const control = parseUIControl2DProperties(component.classId, p); return [control.width, control.height]; }
  if (component.classId === "2DJoystickComponent") { const joystick = parseJoystick2DProperties(p); return [joystick.radius * 2, joystick.radius * 2]; }
  if (component.classId === "2DPainterComponent") { const painter = parsePainter2DProperties(p); return [painter.width, painter.height]; }
  return [1, 1];
}

const TEXT_CLASSES: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent"]);
/** Resize a sized component (text box, UI control, Painter) on one axis to `size` local units; false for any other. */
function resizeComponent(component: SerializedComponent, axis: 0 | 1, size: number, ppu: number): boolean {
  if (TEXT_CLASSES.has(component.classId)) { component.properties[axis ? "wrapHeight" : "wrapWidth"] = Math.max(1, size * ppu); return true; }
  if (isUIControl2DClass(component.classId) || component.classId === "2DPainterComponent") { component.properties[axis ? "height" : "width"] = Math.max(0.001, size); return true; }
  return false;
}

/** Measure then arrange the two authored hierarchies without changing source data.
 * Dimensions/gaps/padding/margins/scroll are SceneLayer world units. Array order is layout order.
 * Slotted actors (`overlaySlotParent`) are placed from their slot data inside their parent's rectangle and keep their
 * own drawn size: their laid-out local scale cancels the parent's, and Fill resizes them (text wrap, control size,
 * the scale of a scale-sized surface) rather than scaling their content.
 */
export function resolveOverlayLayout(source: readonly SerializedActor[], options: OverlayLayoutOptions = {}): OverlayLayoutResult {
  const ppu = positive(options.pixelsPerUnit, 100) || 100;
  const sourceById = new Map<string, SerializedActor>();
  for (const actor of source) if (!sourceById.has(actor.id)) sourceById.set(actor.id, actor);
  // Slotted actors by id, slotted components by layout key.
  const slotted = new Set<string>();
  for (const actor of source) {
    if (overlaySlotParent(actor, id => sourceById.get(id))) slotted.add(actor.id);
    const componentById = new Map(actor.components.map(c => [c.id, c]));
    for (const component of actor.components) if (overlaySlotParentComponent(component, id => componentById.get(id))) slotted.add(overlayLayoutKey(actor.id, component.id));
  }
  const hasLayout = slotted.size > 0 || source.some(a => a.components.some(c => isOverlayLayoutClass(c.classId)));
  if (!hasLayout && !options.includeUnmanagedBounds) return { actors: source as SerializedActor[], entries: new Map() };
  const anchorActors = new Set(source.filter(isSceneLayerAnchorActor).map(actor => actor.id));
  const actors = source.map(a => ({ ...a, transform: anchorActors.has(a.id) ? identitySerializedTransform() : copyTransform(a.transform), components: a.components.map(c => ({ ...c, properties: { ...c.properties }, transform: c.transform ? copyTransform(c.transform) : identitySerializedTransform() })) }));
  const nodes = new Map<string, Node>(), actorNodes = new Map<string, Node>();
  for (const actor of actors) {
    const node: Node = { key: actor.id, actor, classId: "actor", props: parseOverlayLayoutProperties({}, "actor"), local: actor.transform, parent: null, actualParent: null, children: [], native: [1, 1], desired: [1, 1], size: [1, 1], managed: false, slotted: slotted.has(actor.id) };
    nodes.set(node.key, node); actorNodes.set(actor.id, node);
    for (const component of actor.components) {
      const key = overlayLayoutKey(actor.id, component.id);
      nodes.set(key, { key, actor, component, classId: component.classId, props: parseOverlayLayoutProperties(component.properties, component.classId), local: component.transform!, parent: node, actualParent: node, children: [], native: nativeSize(component, options), desired: [1, 1], size: [1, 1], managed: false, slotted: slotted.has(key) });
    }
  }
  // Anchor carriers are Outliner-only. Their descendants use the nearest
  // spatial actor's coordinates, matching editor renderer parenting.
  const spatialParent = (actor: SerializedActor): Node | null => {
    const seen = new Set([actor.id]);
    let parentId = actor.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = actorNodes.get(parentId);
      if (!parent) return null;
      if (!anchorActors.has(parentId)) return parent;
      parentId = parent.actor.parentId;
    }
    return null;
  };
  for (const node of nodes.values()) {
    if (node.component) {
      const parent = node.component.parentId ? nodes.get(overlayLayoutKey(node.actor.id, node.component.parentId)) : undefined;
      node.parent = node.actualParent = parent ?? actorNodes.get(node.actor.id)!;
    } else {
      node.parent = node.actualParent = spatialParent(node.actor);
      node.proxy = node.actor.components.map(c => nodes.get(overlayLayoutKey(node.actor.id, c.id))!).find(c => !c.component?.parentId && isOverlayLayoutClass(c.classId) && c.classId !== "2DMaskComponent");
      if (node.proxy) node.props = node.proxy.props;
    }
  }
  // Outliner children belong to their parent's root box, just like explicit component children.
  for (const node of actorNodes.values()) {
    const virtual = options.virtualItems?.[node.actor.id];
    const virtualParent = virtual && node.parent ? nodes.get(overlayLayoutKey(node.parent.actor.id, virtual.containerId)) : undefined;
    if (virtualParent) node.parent = virtualParent;
    else if (!anchorActors.has(node.actor.id) && node.parent?.proxy) node.parent = node.parent.proxy;
  }
  for (const node of nodes.values()) {
    const seen = new Set([node.key]); let parent = node.parent;
    while (parent && !seen.has(parent.key)) { seen.add(parent.key); parent = parent.parent; }
    if (parent) node.parent = null; // Malformed cyclic documents remain finite.
    node.parent?.children.push(node);
  }
  const surfaceClasses = new Set<string>([...UI_CONTROL_2D_CLASS_IDS, "2DJoystickComponent", "2DTextureComponent", "2DMaterialComponent", "2DPanelComponent", "2DTextComponent", "2DRichTextComponent", "2DPainterComponent", "SpriteComponent", "MeshComponent"]);
  const interactionOnly = (n: Node) => n.classId === "2DMaskComponent" || n.classId === "2DAnchorComponent" || n.classId === "2DFocusTargetComponent" || n.classId === "2DButtonComponent" && (
    n.actor.components.some(c => surfaceClasses.has(c.classId)) || (n.actor.parentId ? sourceById.get(n.actor.parentId)?.components.some(c => surfaceClasses.has(c.classId)) : false)
  );
  // Helper actors (only masks, anchors, focus targets or an interaction-only button) decorate their parent and occupy no slot.
  const helperOnly = (n: Node) => n.classId === "actor" && n.children.length > 0 && n.children.every(interactionOnly);
  const visible = (n: Node) => n.actor.visible !== false && n.component?.properties.visible !== false && n.component?.properties.enabled !== false;
  function participates(n: Node): boolean {
    if (!visible(n) || helperOnly(n) || interactionOnly(n) || !n.component && anchorActors.has(n.actor.id)) return false;
    if (n.classId === "actor") return n.children.some(participates);
    return isOverlayLayoutClass(n.classId) || surfaceClasses.has(n.classId) || n.classId === "2DButtonComponent";
  }
  const items = (n: Node) => n.children.filter(participates);
  // World scale as arrange composes it: a slotted actor drops its parent's scale.
  const scales = new Map<Node, [number, number]>();
  const worldScale = (n: Node): [number, number] => {
    const known = scales.get(n);
    if (known) return known;
    const own: [number, number] = [Math.abs(n.local.scale[0]), Math.abs(n.local.scale[1])];
    const parent = n.slotted || !n.parent ? [1, 1] : worldScale(n.parent);
    const scale: [number, number] = [parent[0]! * own[0], parent[1]! * own[1]];
    scales.set(n, scale);
    return scale;
  };
  // A non-box slot parent's rectangle is what its own components draw; its child actors never size it.
  const ownRectActor = (n: Node) => n.classId === "actor" && !n.proxy && overlaySlotParentUsesPadding(n.actor);
  // An interaction-only 2D Button draws nothing but still has its rectangle to place children in.
  const ownRectParts = (n: Node) => n.children.filter(c => c.component && (participates(c) || visible(c) && isOverlaySlotParentClass(c.classId)));
  const inset = (n: Node) => {
    // A root component box lends its dimensions to its actor, but owns padding once.
    if (n.proxy) return { left: 0, right: 0, top: 0, bottom: 0 };
    const p = { left: n.props.paddingLeft, right: n.props.paddingRight, top: n.props.paddingTop, bottom: n.props.paddingBottom };
    if (n.classId === "2DSafeAreaComponent") {
      const safe = parseOverlayContainerProperties(n.component?.properties);
      const [scaleX, scaleY] = worldScale(n);
      for (const side of ["left", "right", "top", "bottom"] as const) {
        const enabled = { left: safe.safeLeft, right: safe.safeRight, top: safe.safeTop, bottom: safe.safeBottom }[side];
        const manual = { left: safe.insetLeft, right: safe.insetRight, top: safe.insetTop, bottom: safe.insetBottom }[side];
        // Device insets arrive in world units; account for scaled safe-area actors.
        const scale = side === "left" || side === "right" ? scaleX : scaleY;
        p[side] += manual + (safe.useSafeArea && enabled ? positive(options.safeAreaInsets?.[side]) / (scale || 1) : 0);
      }
    }
    return p;
  };
  const slotDefaults = (box: Node): [OverlaySlotHorizontalAlignment, OverlaySlotVerticalAlignment] =>
    isVirtualizedOverlayClass(box.classId) || !isOverlayLayoutClass(box.classId) ? ["center", "center"]
      : [overlaySlotAlignmentFromBox("horizontal", box.props.horizontalAlignment), overlaySlotAlignmentFromBox("vertical", box.props.verticalAlignment)];
  const slotOf = (n: Node) => n.component ? overlayComponentSlotOf(n.component) : overlayLayoutSlotOf(n.actor);
  const measured = new Set<string>();
  /** What a child takes in `parent`'s local units: a slotted child's own world size plus margins, unscaled by the parent. */
  function extent(parent: Node, child: Node): [number, number] {
    const size = measure(child);
    if (!child.slotted) return size;
    const slot = slotOf(child), [sx, sy] = worldScale(parent);
    return [(size[0] + slot.marginLeft + slot.marginRight) / (sx || 1), (size[1] + slot.marginTop + slot.marginBottom) / (sy || 1)];
  }
  function measure(n: Node): [number, number] {
    if (measured.has(n.key)) return n.desired;
    measured.add(n.key);
    const children = ownRectActor(n) ? ownRectParts(n) : items(n), sizes = children.map(c => extent(n, c)), padding = inset(n);
    let content: [number, number] = n.component ? n.native : [0, 0];
    if (isOverlayLayoutClass(n.classId) || n.classId === "actor") {
      const vertical = n.classId === "2DVerticalBoxComponent", horizontal = n.classId === "2DHorizontalBoxComponent";
      content = [horizontal ? sizes.reduce((s, v) => s + v[0], 0) + n.props.gap * Math.max(0, sizes.length - 1) : Math.max(0, ...sizes.map(s => s[0])), vertical ? sizes.reduce((s, v) => s + v[1], 0) + n.props.gap * Math.max(0, sizes.length - 1) : Math.max(0, ...sizes.map(s => s[1]))];
      content[0] += padding.left + padding.right; content[1] += padding.top + padding.bottom;
      if (n.classId === "2DSpacerComponent") content = [n.props.width, n.props.height];
    }
    if (n.proxy) content = measure(n.proxy).slice() as [number, number];
    const w = n.props.widthMode === "fixed" && n.classId !== "actor" ? n.props.width : content[0];
    const h = n.props.heightMode === "fixed" && n.classId !== "actor" ? n.props.height : content[1];
    n.size = [w, h];
    n.desired = [w * Math.abs(n.local.scale[0]), h * Math.abs(n.local.scale[1])];
    return n.desired;
  }
  for (const node of nodes.values()) measure(node);
  const entries = new Map<string, OverlayLayoutEntry>();
  const arranged = new Set<string>();
  /** Fill one axis of a slotted actor by resizing what it draws; false when nothing on it takes a size. */
  function fillOwnComponents(n: Node, axis: 0 | 1, size: number): boolean {
    let resized = false;
    for (const child of n.children) {
      if (!child.component || !participates(child)) continue;
      const scale = Math.abs(n.local.scale[axis]) * Math.abs(child.local.scale[axis]) || 1;
      if (!resizeComponent(child.component, axis, size / scale, ppu)) continue;
      child.native = nativeSize(child.component, options);
      child.size = [child.props.widthMode === "fixed" ? child.props.width : child.native[0], child.props.heightMode === "fixed" ? child.props.height : child.native[1]];
      child.desired = [child.size[0] * Math.abs(child.local.scale[0]), child.size[1] * Math.abs(child.local.scale[1])];
      resized = true;
    }
    if (resized) {
      const parts = ownRectParts(n);
      n.size = [Math.max(0, ...parts.map(c => c.desired[0])), Math.max(0, ...parts.map(c => c.desired[1]))];
      n.desired = [n.size[0] * Math.abs(n.local.scale[0]), n.size[1] * Math.abs(n.local.scale[1])];
    }
    return resized;
  }
  /** Fill one axis of a slotted component by its size (text box, control, Painter); false when it takes none. */
  function fillComponent(n: Node, axis: 0 | 1, size: number): boolean {
    if (!n.component || !resizeComponent(n.component, axis, size / (Math.abs(n.local.scale[axis]) || 1), ppu)) return false;
    n.native = nativeSize(n.component, options);
    n.size = [n.props.widthMode === "fixed" ? n.props.width : n.native[0], n.props.heightMode === "fixed" ? n.props.height : n.native[1]];
    n.desired = [n.size[0] * Math.abs(n.local.scale[0]), n.size[1] * Math.abs(n.local.scale[1])];
    return true;
  }
  /** Place a slotted actor or component inside `cell` (centre and size in `parent`'s local units) by its slot data. */
  function arrangeSlotted(n: Node, parent: Node, center: [number, number], cell: [number, number], defaults: [OverlaySlotHorizontalAlignment, OverlaySlotVerticalAlignment],
    clip: OverlayLayoutRect | null, scrollAncestors: string[], realized: boolean) {
    if (arranged.has(n.key)) return;
    const P = parent.world ?? origin, psx = P.sx || 1, psy = P.sy || 1;
    const slot = slotOf(n);
    const h = slot.horizontalAlignment ?? defaults[0], v = slot.verticalAlignment ?? defaults[1];
    const availW = Math.max(0, cell[0] * Math.abs(psx) - slot.marginLeft - slot.marginRight);
    const availH = Math.max(0, cell[1] * Math.abs(psy) - slot.marginTop - slot.marginBottom);
    const own = pose(n.local);
    const fill = [h === "fill" || n.props.widthMode === "fill", v === "fill" || n.props.heightMode === "fill"] as const;
    const target = [fill[0] ? availW : n.desired[0], fill[1] ? availH : n.desired[1]] as const;
    let allocation: [number, number] | undefined;
    const scaled = n.component ? isOverlayScaleSizedClass(n.classId) : n.actor.components.some(c => isOverlayScaleSizedClass(c.classId));
    const box = !!n.proxy || !!n.component && isOverlayLayoutClass(n.classId);
    // What a component draws at scale 1 is its native size; an actor's is its own rectangle.
    const base = () => n.component && !box ? n.native : n.size;
    for (const axis of [0, 1] as const) {
      if (!fill[axis]) {
        // A scale-sized component with a Fixed width or height draws at that size.
        if (n.component && !box && scaled && n.native[axis] > 0 && n.size[axis] !== n.native[axis]) { if (axis) own.sy *= n.size[1] / n.native[1]; else own.sx *= n.size[0] / n.native[0]; }
        continue;
      }
      if (box) { allocation = [target[0], target[1]]; continue; }
      if (!scaled && (n.component ? fillComponent(n, axis, target[axis]) : fillOwnComponents(n, axis, target[axis]))) continue;
      const size = base()[axis];
      if (size > 0) { const scale = target[axis] / size * (Math.sign(axis ? own.sy : own.sx) || 1); if (axis) own.sy = scale; else own.sx = scale; }
    }
    const w = allocation ? allocation[0] : base()[0] * Math.abs(own.sx), hh = allocation ? allocation[1] : base()[1] * Math.abs(own.sy);
    const ox = (slot.marginLeft - slot.marginRight) / 2 + (h === "left" ? (w - availW) / 2 : h === "right" ? (availW - w) / 2 : 0);
    const oy = (slot.marginBottom - slot.marginTop) / 2 + (v === "top" ? (availH - hh) / 2 : v === "bottom" ? (hh - availH) / 2 : 0);
    const at = compose(P, { ...origin, x: center[0] + ox / psx, y: center[1] + oy / psy });
    arrange(n, P, allocation, undefined, clip, scrollAncestors, realized, { x: at.x, y: at.y, angle: P.angle + own.angle, sx: own.sx, sy: own.sy });
  }
  /** A non-box slot parent's (actor or component) rectangle less its padding, in its local units. */
  function paddedOwnCell(n: Node): { center: [number, number]; size: [number, number] } {
    const pad = n.component ? overlayComponentPaddingOf(n.component) : overlayLayoutPaddingOf(n.actor);
    const size = n.component ? n.native : n.size, sx = Math.abs(n.world?.sx ?? 1) || 1, sy = Math.abs(n.world?.sy ?? 1) || 1;
    return { center: [(pad.left - pad.right) / 2 / sx, (pad.bottom - pad.top) / 2 / sy],
      size: [Math.max(0, size[0] - (pad.left + pad.right) / sx), Math.max(0, size[1] - (pad.top + pad.bottom) / sy)] };
  }
  function arrange(n: Node, parentPose: Pose, allocation?: [number, number], center?: [number, number], clip: OverlayLayoutRect | null = null, scrollAncestors: string[] = [], realized = true, slotWorld?: Pose) {
    if (arranged.has(n.key)) return;
    arranged.add(n.key);
    const local = pose(n.local);
    const scaleX = Math.abs(slotWorld ? slotWorld.sx : local.sx) || 1, scaleY = Math.abs(slotWorld ? slotWorld.sy : local.sy) || 1;
    let width = allocation ? allocation[0] / scaleX : n.size[0], height = allocation ? allocation[1] / scaleY : n.size[1];
    if (center) { local.x = center[0]; local.y = center[1]; n.managed = true; }
    const container = isOverlayLayoutClass(n.classId) || n.classId === "actor";
    if (!container && allocation && n.component) {
      // Text, controls and Painters take an allocated size as their own size; other surfaces are sized by scale.
      let resized = false;
      for (const axis of [0, 1] as const) {
        const want = axis ? height : width, have = n.native[axis];
        if (Math.abs(want - have) <= 1e-9) continue;
        if (resizeComponent(n.component, axis, want, ppu)) { resized = true; continue; }
        if (have > 0) { if (axis) local.sy *= want / have; else local.sx *= want / have; }
      }
      if (resized) n.native = nativeSize(n.component, options);
      width = n.native[0]; height = n.native[1];
    }
    n.world = slotWorld ?? compose(parentPose, local);
    if (slotWorld) n.managed = true;
    const rect = rectAt(n.world, container ? width : n.native[0], container ? height : n.native[1]);
    const entry: OverlayLayoutEntry = { actorId: n.actor.id, ...(n.component ? { componentId: n.component.id } : {}), rect, clip, scrollAncestors, realized,
      interactive: realized && visible(n) && (!n.parent || entries.get(n.parent.key)?.interactive !== false) };
    entries.set(n.key, entry);
    if (n.component && isOverlayLayoutClass(n.classId)) { n.component.properties.layoutResolvedWidth = width; n.component.properties.layoutResolvedHeight = height; }
    const padding = inset(n), innerW = Math.max(0, width - padding.left - padding.right), innerH = Math.max(0, height - padding.top - padding.bottom);
    const children = items(n), vertical = n.classId === "2DVerticalBoxComponent", horizontal = n.classId === "2DHorizontalBoxComponent", scroll = isOverlayScrollClass(n.classId), virtual = isVirtualizedOverlayClass(n.classId);
    const innerX = (padding.left - padding.right) / 2, innerY = (padding.bottom - padding.top) / 2;
    let childClip = clip, ancestors = scrollAncestors;
    let scrollX = 0, scrollY = 0;
    const virtualWindow = virtual ? virtualizedOverlayWindow(n.classId, n.component?.properties ?? {}, innerW, innerH, children.length) : undefined;
    if (virtualWindow) entry.virtual = virtualWindow;
    if (scroll) {
      const contentW = virtualWindow ? virtualWindow.contentWidth : Math.max(innerW, ...children.map(c => extent(n, c)[0])), contentH = virtualWindow ? virtualWindow.contentHeight : Math.max(innerH, ...children.map(c => extent(n, c)[1]));
      const axis = n.classId === "2DVirtualizedGridComponent" ? "vertical" : n.props.scrollAxis;
      const maxX = axis === "vertical" ? 0 : Math.max(0, contentW - innerW), maxY = axis === "horizontal" ? 0 : Math.max(0, contentH - innerH);
      scrollX = Math.min(n.props.scrollX, maxX); scrollY = Math.min(n.props.scrollY, maxY);
      const viewport = rectAt(compose(n.world, { ...origin, x: innerX, y: innerY }), innerW, innerH);
      entry.scroll = { x: scrollX, y: scrollY, maxX, maxY, axis, viewport, scaleX: Math.abs(n.world.sx), scaleY: Math.abs(n.world.sy) };
      childClip = intersectOverlayRects(clip, viewport);
      ancestors = [...ancestors, n.key];
    }
    if (n.classId === "2DMaskPanelComponent") {
      childClip = intersectOverlayRects(clip, rectAt(compose(n.world, { ...origin, x: innerX, y: innerY }), innerW, innerH));
    }
    const defaults = slotDefaults(n);
    const mainFill = (c: Node) => c.slotted
      ? (horizontal ? (slotOf(c).horizontalAlignment ?? defaults[0]) === "fill" || c.props.widthMode === "fill"
        : (slotOf(c).verticalAlignment ?? defaults[1]) === "fill" || c.props.heightMode === "fill")
      : (horizontal ? c.props.widthMode : c.props.heightMode) === "fill";
    const main = horizontal ? 0 : 1, mainSize = horizontal ? innerW : innerH;
    const fixed = children.reduce((sum, c) => sum + (mainFill(c) ? 0 : extent(n, c)[main]), 0);
    const weight = children.reduce((sum, c) => sum + (mainFill(c) ? c.props.fillWeight : 0), 0);
    const available = Math.max(0, mainSize - fixed - n.props.gap * Math.max(0, children.length - 1));
    const total = fixed + (weight ? available : 0) + n.props.gap * Math.max(0, children.length - 1);
    const mainAlign = horizontal ? n.props.horizontalAlignment : n.props.verticalAlignment;
    let cursor = Math.max(0, mainSize - total) * (mainAlign === "end" ? 1 : mainAlign === "center" ? 0.5 : 0);
    let childIndex: Map<Node, number> | undefined; // Position among the participating children; each node has one parent, so entries are unique.
    const free = (child: Node) => arrange(child, n.world!, undefined, undefined, childClip, ancestors, realized);
    for (const child of n.children) {
      if (!hasLayout) { free(child); continue; }
      if (!childIndex) { childIndex = new Map(); for (let i = 0; i < children.length; i++) childIndex.set(children[i]!, i); }
      const flows = childIndex.has(child);
      if (child.slotted && (!flows || n.classId === "actor" || !container || n.classId === "2DSpacerComponent")) {
        // Outside a box's flow (a plain slot parent, or a child that takes no flow slot): the whole content rectangle.
        const cell = n.classId === "actor" && !n.proxy || n.component && !container ? paddedOwnCell(n) : { center: [innerX - scrollX, innerY + scrollY] as [number, number], size: [innerW, innerH] as [number, number] };
        arrangeSlotted(child, n, cell.center, cell.size, defaults, childClip, ancestors, realized);
        continue;
      }
      if (!flows || n.classId === "actor" && !n.proxy || !container || n.classId === "2DSpacerComponent") { free(child); continue; }
      if (virtualWindow) {
        const index = options.virtualItems?.[child.actor.id]?.index ?? childIndex.get(child)!;
        const p = parseOverlayContainerProperties(n.component?.properties);
        const column = index % virtualWindow.columns, row = Math.floor(index / virtualWindow.columns), gap = Math.min(1_000_000, n.props.gap);
        const x = -innerW / 2 + column * (p.itemWidth + gap) + p.itemWidth / 2;
        const y = innerH / 2 - row * (p.itemHeight + gap) - p.itemHeight / 2;
        const itemRealized = realized && index >= virtualWindow.first && index < virtualWindow.end;
        if (child.slotted) arrangeSlotted(child, n, [x + innerX - scrollX, y + innerY + scrollY], [p.itemWidth, p.itemHeight], defaults, childClip, ancestors, itemRealized);
        else arrange(child, n.world, [p.itemWidth, p.itemHeight], [x + innerX - scrollX, y + innerY + scrollY], childClip, ancestors, itemRealized);
        continue;
      }
      if (child.slotted) {
        const size = extent(n, child);
        let cw = innerW, ch = innerH, cx = 0, cy = 0;
        if (horizontal) { cw = mainFill(child) ? (weight ? available * child.props.fillWeight / weight : 0) : size[0]; cx = -innerW / 2 + cursor + cw / 2; cursor += cw + n.props.gap; }
        if (vertical) { ch = mainFill(child) ? (weight ? available * child.props.fillWeight / weight : 0) : size[1]; cy = innerH / 2 - cursor - ch / 2; cursor += ch + n.props.gap; }
        if (scroll) {
          if (!horizontal && n.props.scrollAxis !== "vertical") { cw = Math.max(cw, size[0]); cx = -innerW / 2 + cw / 2; }
          if (!vertical && n.props.scrollAxis !== "horizontal") { ch = Math.max(ch, size[1]); cy = innerH / 2 - ch / 2; }
        }
        arrangeSlotted(child, n, [cx + innerX - scrollX, cy + innerY + scrollY], [Math.max(0, cw), Math.max(0, ch)], defaults, childClip, ancestors, realized);
        continue;
      }
      let w = child.desired[0], h = child.desired[1];
      const proxy = child === n.proxy;
      if (proxy || child.props.widthMode === "fill" || n.props.horizontalAlignment === "stretch") w = innerW;
      if (proxy || child.props.heightMode === "fill" || n.props.verticalAlignment === "stretch") h = innerH;
      if (horizontal && child.props.widthMode === "fill") w = weight ? available * child.props.fillWeight / weight : 0;
      if (vertical && child.props.heightMode === "fill") h = weight ? available * child.props.fillWeight / weight : 0;
      if (scroll) { if (n.props.scrollAxis !== "vertical") w = Math.max(w, child.desired[0]); if (n.props.scrollAxis !== "horizontal") h = Math.max(h, child.desired[1]); }
      const alignOffset = (space: number, size: number, align: string) => (space - size) * (align === "end" ? 1 : align === "center" ? 0.5 : 0);
      let x = -innerW / 2 + w / 2 + alignOffset(innerW, w, n.props.horizontalAlignment), y = innerH / 2 - h / 2 - alignOffset(innerH, h, n.props.verticalAlignment);
      if (horizontal) { x = -innerW / 2 + cursor + w / 2; cursor += w + n.props.gap; }
      if (vertical) { y = innerH / 2 - cursor - h / 2; cursor += h + n.props.gap; }
      if (n.classId === "actor" && n.proxy) { x = child.local.position[0]; y = child.local.position[1]; }
      arrange(child, n.world, [Math.max(0, w), Math.max(0, h)], [x + innerX - scrollX, y + innerY + scrollY], childClip, ancestors, realized);
    }
  }
  for (const node of nodes.values()) if (!node.parent) arrange(node, origin);
  // A Mask is an actor decorator: its authored rect clips the owning actor,
  // sibling components and actor descendants without changing their layout.
  for (const mask of nodes.values()) {
    if (mask.classId !== "2DMaskComponent" || !visible(mask)) continue;
    const bounds = entries.get(mask.key)?.rect;
    let owner = actorNodes.get(mask.actor.id);
    // A mask-only helper actor decorates its spatial parent.
    if (owner && helperOnly(owner) && owner.actualParent) owner = owner.actualParent;
    if (!bounds || !owner) continue;
    for (const node of nodes.values()) {
      let ancestor: Node | null = node;
      const seen = new Set<string>();
      while (ancestor && ancestor !== owner && !seen.has(ancestor.key)) { seen.add(ancestor.key); ancestor = ancestor.actualParent; }
      if (ancestor !== owner) continue;
      const entry = entries.get(node.key);
      if (entry) entry.clip = intersectOverlayRects(entry.clip, bounds);
    }
  }
  for (const node of nodes.values()) {
    if (!node.world || !node.managed) continue;
    const local = relative(node.actualParent?.world ?? origin, node.world);
    node.local.position[0] = local.x; node.local.position[1] = local.y;
    node.local.scale[0] = local.sx; node.local.scale[1] = local.sy;
    // Layout preserves authored rotation; the logical parent may be a component proxy.
    if (node.parent !== node.actualParent) node.local.rotation = [0, 0, Math.sin(local.angle / 2), Math.cos(local.angle / 2)];
    // A slotted 2D Panel slices for the size it draws, not its local scale, which cancels its parent's. Components follow
    // their actor here, so a slotted panel component, listed after it, takes its own size.
    if (!node.slotted) continue;
    for (const component of node.component ? [node.component] : node.actor.components) {
      if (component.classId !== "2DPanelComponent") continue;
      component.properties.layoutDestWidth = Math.abs(node.world.sx);
      component.properties.layoutDestHeight = Math.abs(node.world.sy);
    }
  }
  return { actors: hasLayout ? actors : source as SerializedActor[], entries };
}
