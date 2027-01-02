import { Color3 } from "@babylonjs/core/Maths/math.color";
import { createEnginePlane, topLeftVertexData } from "./engine-primitives";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateDiscVertexData } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { CreatePlaneVertexData } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { FrameSet, parseUIControl2DProperties, TEXT2D_LINE_WRAP_KEY, text2DCharacters, uiControl2DDisplayText, uiControl2DFraction, uiControl2DPartAssets, uiControl2DThumb, type SceneLayerHitTest, type UIControl2DProperties } from "@haptic/core";
import { applyAlbedoTexture, restoreAlbedoMaterial, type MeshAssetContext } from "./mesh-assets";
import { childrenOf } from "./node-children";
import { drawUnclipped } from "./overlay-layout-render";
import { applyUserInterfaceFallback, type OverlayUnlitFallback } from "./overlay-texture-quad";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { sceneOverlayPaintOrder } from "./overlay-paint-order";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { copyMaterialOf } from "./unlit-material";
import { updateUnlitBinding } from "./unlit-material-blocks";
import { createText2DMesh, text2DMeshLayout, text2DRedraw } from "./text2d-mesh";
import { VisualBundle } from "./visual-bundle";

type Surface = { mesh: Mesh; role: "background" | "track" | "fill" | "thumb" | "indicator"; fallback: OverlayUnlitFallback };
export type UIControl2DSource = { classId: string; properties: Record<string, unknown> | UIControl2DProperties };
export interface UIControl2DList { first: number; count: number; up: boolean }
export interface UIControl2DMesh {
  mesh: Mesh;
  classId: string;
  properties: UIControl2DProperties;
  surfaces: Surface[];
  expanded: boolean;
  /** An open Dropdown list: which options show (`count` from `first` on), and whether it stands above the control. */
  readonly list: Readonly<UIControl2DList>;
  focused: boolean;
  /** False while its Visibility, or that of something holding it, is Not Hit-Testable: pointers pass it. */
  hitTestable: boolean;
  /** Whether it is on: no Enabled turns it off, neither its own nor that of a 2D Button that holds it. One that is off shows its disabled look. */
  readonly enabled: boolean;
  update(source: UIControl2DSource): void;
  /** Opens the list where `room` says, all options below the control without it, at the selected one. */
  setExpanded(expanded: boolean, room?: Pick<UIControl2DList, "count" | "up">): void;
  /** Shows the options of an open list from `first` on, as far as it has more. */
  scrollList(first: number): void;
  /** The option an open list shows at `y` from the control's middle; null beside it. */
  optionAt(y: number): number | null;
  setFocused(focused: boolean): void;
  /** `button`: the Hit Test of the 2D Button that takes the pointer in its place, for a control in one that is off. */
  setHitTestable(hitTestable: boolean, button?: SceneLayerHitTest): void;
  /** Whether a 2D Button that holds it is off, which turns it off too. */
  setTurnedOff(turnedOff: boolean): void;
  setEditing(text: string | null, start?: number, end?: number): void;
  textOffsetAt(x: number, y: number): number;
}

/** The options a list that is not open shows. */
const NO_LIST: Readonly<UIControl2DList> = { first: 0, count: 0, up: false };

/** A text of a control, and what it was last drawn with. */
type LabelFit = "wrap" | "shrink" | "ellipsis";
interface Label { mesh: Mesh; text: string; width: number; height: number; fontSize: number; textColor: string; fit: LabelFit }

/** A control's background, at rest and with focus. */
const BACKGROUND_HEX = "#272b35";
const BACKGROUND = Color3.FromHexString(BACKGROUND_HEX).asArray() as [number, number, number];
const BACKGROUND_FOCUSED = Color3.FromHexString("#3a485d").asArray() as [number, number, number];

/** What marks selected text, and the selected option of an open Dropdown. */
const SELECTION_HEX = "#539ce3";
const SELECTION_ALPHA = 0.4;

const controls = new WeakMap<AbstractMesh, UIControl2DMesh>();
export function uiControl2DMesh(mesh: AbstractMesh): UIControl2DMesh | undefined { return controls.get(mesh); }

/** Authored materials are borrowed. Texture bindings retain and release their own leases. */
export function refreshUIControl2DMaterials(root: Mesh, assets?: MeshAssetContext): void {
  refreshControl(root, assets);
  refreshControlsBelow(root, assets);
}

/** The meshes below `node`, parents first, as `getChildMeshes` lists them: a control asks for each new value. */
function refreshControlsBelow(node: Node, assets?: MeshAssetContext): void {
  const children = childrenOf(node);
  if (children) for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    if (child instanceof AbstractMesh) refreshControl(child, assets);
    refreshControlsBelow(child, assets);
  }
}

/** What `refreshControl` last asked for: read at once, one part after the other. */
const partAssets = { materialGuid: null, textureGuid: null };

function refreshControl(mesh: AbstractMesh, assets?: MeshAssetContext): void {
  const visual = controls.get(mesh);
  if (!visual) return;
  for (let at = 0; at < visual.surfaces.length; at += 1) {
    const surface = visual.surfaces[at]!;
    const { materialGuid, textureGuid } = uiControl2DPartAssets(visual.properties, surface.role, visual.enabled, partAssets);
    const resolved = materialGuid ? assets?.resolveMaterial?.(materialGuid, { scene: mesh.getScene(), unlit: true }) : null;
    // Only a User Interface Material; any other leaves the part as a missing one does.
    const material = acceptsUserInterfaceMaterial(resolved) ? resolved : null;
    if (textureGuid && !materialGuid) {
      if (!restoreAlbedoMaterial(surface.mesh)) surface.fallback.apply();
      applyAlbedoTexture(surface.mesh, mesh.getScene(), textureGuid, assets, { alwaysBlend: true });
    } else {
      applyAlbedoTexture(surface.mesh, mesh.getScene(), null, assets);
      // A part that draws its Material keeps it: every changed value comes through here, and a swap to the fallback and
      // back would have the layer check all it draws for readiness again.
      if (material) surface.mesh.material = material;
      else surface.fallback.apply();
    }
    if (surface.role === "background") {
      const children = childrenOf(mesh);
      // The option rows of an open list are its own children.
      if (children) for (let index = 0; index < children.length; index += 1) if (children[index]!.metadata?.uiControl2DOption) copyMaterialOf(children[index] as AbstractMesh, surface.mesh);
    }
  }
}

/** Writes `vector` where it differs: Babylon marks one written with the values it has as changed, and its mesh is posed again. */
function setVector(vector: Vector3, x: number, y: number, z: number): void {
  if (vector.x !== x || vector.y !== y || vector.z !== z) vector.set(x, y, z);
}

/** Native SceneLayer surfaces and Text2D glyphs, shared by authoring and Play. */
export function createUIControl2DMesh(scene: Scene, name: string, source: UIControl2DSource, assets?: MeshAssetContext, componentId?: string): Mesh {
  const bundle = new VisualBundle();
  const surfaces: Surface[] = [];
  const labels = new Map<string, Label>();
  const surface = (role: Surface["role"], suffix: string, color: string, alpha = 1): Mesh => {
    const mesh = bundle.ownRenderUser(createEnginePlane(suffix, { size: 1 }, scene));
    const fallback = applyUserInterfaceFallback(mesh, Color3.FromHexString(color).asArray() as [number, number, number], alpha);
    mesh.isPickable = false;
    mesh.alphaIndex = surfaces.length;
    surfaces.push({ mesh, role, fallback });
    return mesh;
  };
  // A layer draws in paint order, a control's parts by their `alphaIndex` (`overlay-paint-order.ts`): there they lie at the
  // control's own depth, since a nearer one would draw over what comes after the control. Any other scene tells them apart by depth.
  const lift = (z: number) => sceneOverlayPaintOrder(scene) ? 0 : z;
  try {
    const mesh = surface("background", name, BACKGROUND_HEX);
    const background = surfaces[0]!;
    const track = surface("track", `${name}:track`, "#525968");
    const fill = surface("fill", `${name}:fill`, "#539ce3");
    const thumb = surface("thumb", `${name}:thumb`, "#eeeeee");
    const upperThumb = surface("thumb", `${name}:upper-thumb`, "#eeeeee");
    const indicator = surface("indicator", `${name}:indicator`, "#539ce3");
    const caret = surface("indicator", `${name}:caret`, "#eeeeee");
    const selection = surface("indicator", `${name}:selection`, SELECTION_HEX, SELECTION_ALPHA);
    for (const [index, child] of [track, fill, thumb, upperThumb, indicator, caret, selection].entries()) {
      child.parent = mesh;
      child.position.z = lift(-0.002 * (index + 1));
      child.metadata = { uiControl2DDecoration: true };
    }
    // Keep the parent at unit scale: component transforms and authored layout
    // apply to it, while vertex dimensions provide its intrinsic hit rectangle.
    // Over the selected option's row in an open list, as selected text is marked: any row look shows through it.
    const selectedOption = bundle.ownRenderUser(createEnginePlane(`${name}:selected-option`, { size: 1 }, scene));
    applyUserInterfaceFallback(selectedOption, Color3.FromHexString(SELECTION_HEX).asArray() as [number, number, number], SELECTION_ALPHA);
    selectedOption.parent = mesh;
    selectedOption.isPickable = false;
    selectedOption.alphaIndex = 31;
    selectedOption.metadata = { uiControl2DDecoration: true };
    selectedOption.setEnabled(false);
    let dimensions = "";
    let editingText: string | null = null;
    let selectionStart = 0;
    let selectionEnd = 0;
    let menu: Mesh[] = [];
    let menuKey = "";
    /** Marks how much of a long list shows, and where. */
    const listBar = bundle.ownRenderUser(createEnginePlane(`${name}:list-bar`, { size: 1 }, scene));
    applyUserInterfaceFallback(listBar, Color3.White().asArray() as [number, number, number], 0.5);
    listBar.parent = mesh;
    listBar.isPickable = false;
    listBar.alphaIndex = 33;
    listBar.metadata = { uiControl2DDecoration: true };
    listBar.setEnabled(false);
    drawUnclipped(listBar); drawUnclipped(selectedOption);
    /** The options an open list shows, kept inside what there is. */
    const shownList = (): UIControl2DList => {
      const { list, properties: { options } } = visual, count = Math.min(list.count, options.length);
      return { up: list.up, count, first: Math.max(0, Math.min(options.length - count, list.first)) };
    };
    /** Scrolls an open list to the selected option. */
    const revealSelected = () => {
      const { first, count } = shownList(), { selectedIndex } = visual.properties;
      if (selectedIndex >= 0) list.first = Math.max(selectedIndex - count + 1, Math.min(selectedIndex, first));
    };
    /** The middle of an open list's row, `row` counted from its top. */
    const rowY = (row: number) => (list.up ? shownList().count - row : -(row + 1)) * visual.properties.height;
    /**
     * The parts and labels the render under way shows: switched once they are all known, and only where that differs, so
     * a value a game moves every frame leaves the parts that stay shown unasked (each switch has a mesh's readiness
     * asked again).
     */
    const shown = new FrameSet<Mesh>();
    const writeLabel = (id: string, held: Label | undefined, text: string, width: number, height: number, fit: LabelFit): Label => {
      const { fontSize, textColor } = visual.properties;
      // Font Size, the control's size and a 2D Text's Size and Wrap are all layer units (design pixels).
      const properties = {
        text, renderer: "bitmap", size: fontSize, color: Color3.FromHexString(textColor).asArray(),
        alignment: "center", verticalAlignment: "center", wrapWidth: fit === "shrink" ? 0 : width, wrapHeight: height, hitTest: "ignore",
        ...(fit === "ellipsis" ? { overflowPolicy: "ellipsis", [TEXT2D_LINE_WRAP_KEY]: 0 } : {}),
      };
      // With the meshes it has where it can, as a 2D Text that a game rewrites: one made anew has the layer ask each
      // visual in it for its readiness again.
      const redraw = held && text2DRedraw(held.mesh, properties, assets);
      if (held && redraw) {
        redraw.apply();
        return Object.assign(held, { text, width, height, fontSize, textColor, fit });
      }
      held?.mesh.dispose();
      const next = createText2DMesh(scene, `${name}:${id}`, properties, assets, { parent: mesh });
      for (const child of [next, ...next.getChildMeshes()]) {
        child.isPickable = false;
        child.metadata = { ...child.metadata, uiControl2DDecoration: true };
        child.alphaIndex = 20;
      }
      const entry: Label = { mesh: next, text, width, height, fontSize, textColor, fit };
      labels.set(id, entry);
      return entry;
    };
    const label = (id: string, text: string, width: number, height: number, x = 0, y = 0, fit: LabelFit = "wrap", z = lift(-0.02)) => {
      const p = visual.properties;
      let entry = labels.get(id);
      if (!entry || entry.text !== text || entry.width !== width || entry.height !== height || entry.fontSize !== p.fontSize || entry.textColor !== p.textColor || entry.fit !== fit)
        entry = writeLabel(id, entry, text, width, height, fit);
      setVector(entry.mesh.position, x, y, z);
      const measured = text2DMeshLayout(entry.mesh);
      const scale = fit === "shrink" && measured && measured.width > width ? width / measured.width : 1;
      setVector(entry.mesh.scaling, scale, scale, scale);
      shown.add(entry.mesh);
      applyOverlayVisualStyle(entry.mesh, p);
    };
    const place = (part: Mesh, width: number, height: number, x = 0, y = 0, z = part.position.z) => {
      if (width > 0 && height > 0) shown.add(part);
      setVector(part.scaling, Math.max(width, 0.0001), Math.max(height, 0.0001), 1);
      setVector(part.position, x, y, z);
    };
    /** Places a part `size` long and `thickness` wide, `offset` from the control's middle, along the way it runs. */
    const placeAlong = (part: Mesh, vertical: boolean, size: number, thickness: number, offset = 0) => {
      if (vertical) place(part, thickness, size, 0, offset);
      else place(part, size, thickness, offset, 0);
    };
    const parts = [track, fill, thumb, upperThumb, indicator, caret, selection, selectedOption, listBar];
    const showPart = (part: Mesh) => { if (part.isEnabled(false) !== shown.has(part)) part.setEnabled(shown.has(part)); };
    const showLabel = ({ mesh: text }: { mesh: Mesh }) => { showPart(text); };
    const showParts = () => {
      for (let index = 0; index < parts.length; index += 1) showPart(parts[index]!);
      labels.forEach(showLabel);
    };
    /**
     * Whether pointers find the control now, written on its mesh, where the assignment's stamp may have put its actor's.
     * A disabled one takes none of them and lets none through (`UIControls2DInput.live`), as a disabled 2D Button; one in
     * a 2D Button gives them to that button, as Unreal cuts a disabled widget from the path and goes on with its parents.
     */
    let button: SceneLayerHitTest | undefined;
    let turnedOff = false;
    const stampPick = () => {
      const interactive = visual.hitTestable && visual.classId !== "2DProgressBarComponent";
      mesh.isPickable = interactive;
      const overlayHitTest = interactive ? button ?? "block" : "ignore", overlayHasButton = button !== undefined, stamped = mesh.metadata;
      if (stamped?.overlayControlMeshName !== name || stamped.overlayControlComponentId !== componentId || stamped.overlayHitTest !== overlayHitTest || stamped.overlayHasButton !== overlayHasButton)
        mesh.metadata = { ...stamped, overlayControlMeshName: name, overlayControlComponentId: componentId, overlayHitTest, overlayHasButton };
      return interactive;
    };
    const render = () => {
      const p = visual.properties;
      const kind = visual.classId;
      const radio = kind === "2DRadioButtonComponent";
      const { materialGuid: backgroundMaterial, textureGuid: backgroundTexture } = uiControl2DPartAssets(p, "background", visual.enabled, partAssets);
      const discBackground = radio && !backgroundMaterial && !backgroundTexture;
      const discIndicator = radio && !p.indicatorMaterialGuid && !p.indicatorTextureGuid;
      const shapeKey = `${p.width}:${p.height}:${discBackground}:${discIndicator}`;
      if (dimensions !== shapeKey) {
        // V = 0 at the top of each part, as every engine surface: a Material or texture on it reads upright.
        const geometry = topLeftVertexData(discBackground ? CreateDiscVertexData({ radius: 0.5, tessellation: 48 }) : CreatePlaneVertexData({ size: 1 }));
        if (geometry.positions) for (let index = 0; index < geometry.positions.length; index += 3) {
          geometry.positions[index] = geometry.positions[index]! * p.width;
          geometry.positions[index + 1] = geometry.positions[index + 1]! * p.height;
        }
        geometry.applyToMesh(mesh);
        topLeftVertexData(discIndicator ? CreateDiscVertexData({ radius: 0.5, tessellation: 48 }) : CreatePlaneVertexData({ size: 1 })).applyToMesh(indicator);
        dimensions = shapeKey;
      }
      shown.clear();
      const interactive = stampPick();
      // The background and its option rows draw this binding: the colour reaches them at their next draws.
      // Written only when focus changes it.
      const backgroundColor = visual.focused ? BACKGROUND_FOCUSED : BACKGROUND;
      if (background.fallback.binding.color !== backgroundColor) updateUnlitBinding(background.fallback.binding, { color: backgroundColor });
      if (kind === "2DSliderComponent" || kind === "2DRangeSliderComponent" || kind === "2DProgressBarComponent") {
        const vertical = p.orientation === "vertical";
        const length = vertical ? p.height : p.width;
        const cross = vertical ? p.width : p.height;
        const lower = kind === "2DRangeSliderComponent" ? uiControl2DFraction(p.lowerValue, p) : 0;
        const upper = uiControl2DFraction(kind === "2DRangeSliderComponent" ? p.upperValue : p.value, p);
        placeAlong(track, vertical, length, cross * 0.24);
        const range = kind === "2DRangeSliderComponent", slid = kind === "2DProgressBarComponent" ? null : uiControl2DThumb(p);
        // A slider's fill ends under its thumb, whose center stops short of the track's ends.
        const reach = slid ? slid.travel : length, to = (upper - 0.5) * reach, from = range ? (lower - 0.5) * reach : -length / 2;
        placeAlong(fill, vertical, to - from, cross * 0.24, (from + to) / 2);
        if (slid) placeAlong(thumb, vertical, slid.size, cross * 0.8, range ? from : to);
        if (slid && range) placeAlong(upperThumb, vertical, slid.size, cross * 0.8, to);
      } else if (kind === "2DCheckboxComponent" || kind === "2DRadioButtonComponent") {
        if (p.checked) place(indicator, p.width * 0.6, p.height * 0.6);
      } else if (kind === "2DToggleComponent") {
        place(track, p.width * 0.9, p.height * 0.7);
        if (p.checked) place(fill, p.width * 0.9, p.height * 0.7);
        // As far from the end of the track however long a slot stretches it, and never wider than a narrow one.
        const thumbSize = Math.min(p.width, p.height) * 0.65;
        place(thumb, thumbSize, thumbSize, (p.checked ? 1 : -1) * Math.max(0, p.width * 0.45 - p.height * 0.5));
      } else if (kind === "2DTextInputComponent") {
        const text = editingText ?? p.text;
        label("label", text || editingText !== null ? uiControl2DDisplayText(text, p.inputType) : p.placeholder, p.width * 0.94, p.height * 0.9, 0, 0, "shrink");
      } else if (kind === "2DNumericInputComponent") {
        label("label", editingText ?? String(p.value), p.width * 0.78, p.height * 0.9, -p.width * 0.1, 0, "shrink");
        label("increment", "+", p.width * 0.2, p.height * 0.45, p.width * 0.4, p.height * 0.25);
        label("decrement", "−", p.width * 0.2, p.height * 0.45, p.width * 0.4, -p.height * 0.25);
      } else if (kind === "2DDropdownComponent") {
        label("label", p.options[p.selectedIndex] ?? p.placeholder, p.width * 0.85, p.height * 0.9, -p.width * 0.05, 0, "ellipsis");
        if (p.indicatorMaterialGuid || p.indicatorTextureGuid) {
          const size = Math.min(p.width * 0.14, p.height * 0.7);
          place(indicator, size, size, p.width * 0.42);
        } else label("arrow", visual.expanded ? "−" : "+", p.width * 0.15, p.height * 0.8, p.width * 0.42);
      }
      if (editingText !== null) {
        const textMesh = labels.get("label")?.mesh;
        const items = textMesh && text2DMeshLayout(textMesh)?.items.filter(item => item.kind === "glyph");
        if (textMesh && items) {
          // The label draws a glyph per character (`text2DCharacters`), so its items are the text's characters in order.
          const startIndex = text2DCharacters(editingText.slice(0, selectionStart)).length;
          const endIndex = text2DCharacters(editingText.slice(0, selectionEnd)).length;
          const point = (index: number) => {
            // The pen before the glyph, or after the last one: a glyph's quad is its padded cell, wider than its advance.
            const item = items[index]; const last = items.at(-1);
            return item ? item.penX : last ? last.penX + last.advance : 0;
          };
          const start = point(startIndex) * textMesh.scaling.x + textMesh.position.x;
          const end = point(endIndex) * textMesh.scaling.x + textMesh.position.x;
          const height = Math.min(p.fontSize * 1.2, p.height * 0.85);
          if (selectionStart === selectionEnd) place(caret, Math.max(1.2, p.fontSize * 0.045), height, start);
          else place(selection, Math.max(0.1, end - start), height, (start + end) / 2);
          setVector(caret.position, caret.position.x, caret.position.y, lift(-0.06));
          setVector(selection.position, selection.position.x, selection.position.y, lift(-0.025));
          caret.alphaIndex = 24; selection.alphaIndex = 21; // Over the label's glyphs.
        }
      }
      const open = visual.expanded && kind === "2DDropdownComponent", { first, count } = open ? shownList() : NO_LIST;
      const nextMenuKey = open ? JSON.stringify([p.options, p.width, p.height, p.fontSize, p.textColor, first, count, list.up]) : "";
      if (nextMenuKey !== menuKey) {
        for (const part of menu) part.dispose();
        menu = []; menuKey = nextMenuKey;
        for (let at = 0; open && at < count; at++) {
          const index = first + at;
          const row = createEnginePlane(`${name}:option:${index}`, { width: p.width, height: p.height }, scene);
          row.parent = mesh; background.fallback.apply(row);
          drawUnclipped(row);
          // An open list is nearer than the layer's elements at its Z-Order: it stays above those placed after the control.
          row.position.set(0, rowY(at), -0.04);
          row.alphaIndex = 30;
          row.isPickable = interactive;
          row.metadata = { ...mesh.metadata, uiControl2DOption: true };
          applyOverlayVisualStyle(row, p);
          menu.push(row);
        }
      }
      for (let at = 0; open && at < count; at++) {
        const index = first + at;
        label(`option-label:${index}`, p.options[index]!, p.width * 0.94, p.height * 0.9, 0, rowY(at), "ellipsis", -0.05);
        const text = labels.get(`option-label:${index}`)!.mesh;
        drawUnclipped(text);
        for (const child of text.getChildMeshes()) child.alphaIndex = 32;
      }
      const selectedRow = menu[p.selectedIndex - first];
      if (selectedRow) {
        place(selectedOption, p.width, p.height, 0, selectedRow.position.y, -0.045);
        applyOverlayVisualStyle(selectedOption, p);
      }
      if (open && count < p.options.length) {
        const width = Math.min(p.width * 0.03, p.height * 0.12), whole = count * p.height, share = whole / p.options.length;
        place(listBar, width, share * count, p.width / 2 - width, rowY(0) + p.height / 2 - share * (first + count / 2), -0.055);
        applyOverlayVisualStyle(listBar, p);
      }
      showParts();
      for (let at = 0; at < menu.length; at += 1) {
        const row = menu[at]!;
        row.isPickable = interactive;
        row.metadata = { ...row.metadata, overlayHitTest: interactive ? "block" : "ignore" };
        applyOverlayVisualStyle(row, p);
      }
      applyOverlayVisualStyle(mesh, p);
      refreshUIControl2DMaterials(mesh, assets);
    };
    const list: UIControl2DList = { first: 0, count: Number.POSITIVE_INFINITY, up: false };
    const visual: UIControl2DMesh = {
      mesh, classId: source.classId, properties: parseUIControl2DProperties(source.classId, source.properties), surfaces,
      expanded: false, list, focused: false, hitTestable: true,
      get enabled() { return visual.properties.enabled && !turnedOff; },
      update(next) {
        const { selectedIndex } = visual.properties;
        visual.classId = next.classId; visual.properties = parseUIControl2DProperties(next.classId, next.properties);
        if (visual.expanded && visual.properties.selectedIndex !== selectedIndex) revealSelected();
        render();
      },
      setExpanded(expanded, room = { count: Number.POSITIVE_INFINITY, up: false }) {
        if (visual.expanded === expanded) return;
        visual.expanded = expanded;
        if (expanded) { Object.assign(list, room, { first: 0 }); revealSelected(); }
        render();
      },
      scrollList(first) {
        const before = shownList().first;
        list.first = first; list.first = shownList().first;
        if (visual.expanded && list.first !== before) render();
      },
      optionAt(y) {
        const { height } = visual.properties, { first, count, up } = shownList();
        const row = Math.floor(up ? count + 0.5 - y / height : -y / height - 0.5);
        return visual.expanded && row >= 0 && row < count ? first + row : null;
      },
      setFocused(focused) { if (visual.focused !== focused) { visual.focused = focused; render(); } },
      setHitTestable(hitTestable, inButton) { visual.hitTestable = hitTestable; button = inButton; stampPick(); },
      setTurnedOff(off) { if (turnedOff !== off) { turnedOff = off; render(); } },
      setEditing(text, start = 0, end = start) {
        if (editingText === text && selectionStart === start && selectionEnd === end) return;
        editingText = text; selectionStart = start; selectionEnd = end; render();
      },
      textOffsetAt(x) {
        const entry = labels.get("label");
        const text = editingText ?? (visual.classId === "2DNumericInputComponent" ? String(visual.properties.value) : visual.properties.text);
        const items = entry && text2DMeshLayout(entry.mesh)?.items.filter(item => item.kind === "glyph");
        if (!entry || !items) return text.length;
        const local = (x - entry.mesh.position.x) / entry.mesh.scaling.x;
        const index = items.findIndex(item => local < item.penX + item.advance / 2);
        return text2DCharacters(text)[index]?.start ?? text.length;
      },
    };
    controls.set(mesh, visual);
    mesh.onDisposeObservable.addOnce(() => { controls.delete(mesh); for (const entry of labels.values()) entry.mesh.dispose(); bundle.dispose(); });
    render();
    return mesh;
  } catch (error) { bundle.dispose(); throw error; }
}
