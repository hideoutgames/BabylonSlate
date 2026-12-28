import {
  OVERLAY_CLIPPING_MODES,
  OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS,
  OVERLAY_SLOT_VERTICAL_ALIGNMENTS,
  OVERLAY_VISIBILITY_STATES,
} from "@haptic/core";
import {
  diagnostic,
  listValidationRules,
  pin,
  readPinDefault,
  registerValidationRule,
  type Diagnostic,
  type GraphPin,
  type LogicGraph,
  type NodeDefinition,
  type PinType,
  type TypeContext,
  BOOL,
  EXEC,
  FLOAT,
  INT,
  STRING,
  VEC2,
  VEC3,
  VEC4,
  assetRef,
  objectRef,
} from "@haptic/scripting";
import { withPick } from "./picked-input";
import { SCENE_LAYER_ELEMENT_CLASSES, selfActorPin, selfPin, subject } from "./self-pin";
import { pinDefaultSceneLayerClassId } from "./selector-typed-output";

const LAYER = objectRef("SceneLayer");
const SCENE_LAYER_ASSET = assetRef("SceneLayer");
const MATERIAL_ASSET = assetRef("Material");
const ELEMENT = objectRef("Object");
/** The element a layout node reads or writes: a Scene Layer actor or a 2D component, Self when unwired. */
const elementPin = () => selfPin("target", "Target", ELEMENT);
/** A Canvas slot node's subject: a Scene Layer actor. */
const CANVAS_CLASSES: readonly string[] = ["SceneLayerActor"];
const canvasActorPin = () => selfPin("target", "Target", objectRef("Actor"));
const canvasSetter = (id: string, title: string, inputs: Array<[string, string]>): NodeDefinition => ({
  id: `scene-layer.${id}`, title, category: "scene-layer", targetClasses: CANVAS_CLASSES,
  pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC), canvasActorPin(), ...inputs.map(([pinId, name]) => pin(pinId, name, "in", VEC2))],
  codegen: (ctx) => {
    ctx.emit(`ctx.setLayoutBlock(${ctx.input("target")}, "canvas", { ${inputs.map(([pinId]) => `${pinId}: ${ctx.input(pinId)}`).join(", ")} });`);
  },
});
const canvasConverter = (id: string, title: string, from: string, to: string): NodeDefinition => ({
  id: `scene-layer.${id}`, title, category: "scene-layer", pure: true, targetClasses: CANVAS_CLASSES,
  pins: () => [canvasActorPin(), pin("location", from, "in", VEC3), pin("out", to, "out", VEC3)],
  codegen: (ctx) => ({ out: `ctx.${id}(${ctx.input("target")}, ${ctx.input("location")})` }),
});
const block = (ctx: { input(id: string): string }, name: string) => `ctx.getLayoutBlock(${ctx.input("target")}, "${name}")`;
/** A Scene Layer actor or one of its components; unwired, the object running the graph. */
const renderTarget = (): GraphPin => selfPin("target", "Target", objectRef("Object"));
const RENDER_TRANSFORM_VALUES = [
  { channel: "translation", id: "Translation", title: "Translation", type: VEC2, fallback: { x: 0, y: 0 } },
  { channel: "rotation", id: "Rotation", title: "Rotation", type: FLOAT, fallback: 0 },
  { channel: "scale", id: "Scale", title: "Scale", type: VEC2, fallback: { x: 1, y: 1 } },
  { channel: "shear", id: "Shear", title: "Shear", type: VEC2, fallback: { x: 0, y: 0 } },
  { channel: "pivot", id: "Pivot", title: "Pivot", type: VEC2, fallback: { x: 0.5, y: 0.5 } },
] as const;

/** Render Transform: what a Scene Layer actor or component draws, never its layout or hit area (`ctx.*RenderTransform*`). */
const renderTransformNodes: NodeDefinition[] = [
  {
    id: "scene-layer.getRenderTransform",
    title: "Get Render Transform",
    category: "scene-layer",
    pure: true,
    targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
    pins: () => [renderTarget(), ...RENDER_TRANSFORM_VALUES.map((entry) => pin(entry.channel, entry.title, "out", entry.type))],
    emptySubjectOutputs: Object.fromEntries(RENDER_TRANSFORM_VALUES.map((entry) => [entry.channel, entry.fallback])),
    codegen: (ctx) => Object.fromEntries(RENDER_TRANSFORM_VALUES.map((entry) =>
      [entry.channel, `ctx.getRenderTransform(${ctx.input("target")}).${entry.channel}`])),
  },
  {
    id: "scene-layer.setRenderTransform",
    title: "Set Render Transform",
    category: "scene-layer",
    targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      renderTarget(),
      ...RENDER_TRANSFORM_VALUES.map((entry) => pin(entry.channel, entry.title, "in", entry.type, "data", true, entry.fallback)),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setRenderTransform(${ctx.input("target")}, ${RENDER_TRANSFORM_VALUES.map((entry) => ctx.input(entry.channel)).join(", ")});`);
    },
  },
  ...RENDER_TRANSFORM_VALUES.map((entry): NodeDefinition => ({
    id: `scene-layer.setRenderTransform${entry.id}`,
    title: `Set Render Transform ${entry.title}`,
    category: "scene-layer",
    targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      renderTarget(),
      pin("value", `New ${entry.title}`, "in", entry.type, "data", true, entry.fallback),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setRenderTransformValue(${ctx.input("target")}, ${JSON.stringify(entry.channel)}, ${ctx.input("value")});`);
    },
  })),
];

export const sceneLayerNodes: NodeDefinition[] = [
  ...renderTransformNodes,
  {
    id: "scene-layer.create",
    title: "Create Scene Layer",
    category: "scene-layer",
    latent: true,
    // Layer is typed as the picked asset's Scene Layer class (`SceneLayer:<guid>`), a subclass of SceneLayer.
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // With no asset the node creates nothing and its Layer is None.
      { ...pin("asset", "Asset", "in", SCENE_LAYER_ASSET), requiredToRun: "create a Scene Layer" },
      pin("zOrder", "Z-Order", "in", INT),
      pin("out", "Layer", "out", objectRef(pinDefaultSceneLayerClassId(properties, "asset"))),
    ],
    codegen: (ctx) => {
      const out = ctx.output("out");
      ctx.emit(withPick(ctx, "asset", "created nothing", (asset) =>
        `${out} = (yield ctx.createSceneLayerAsync(${asset}, ${ctx.input("zOrder")}));`, { name: out, label: "Layer" }));
    },
  },
  {
    id: "scene-layer.remove",
    title: "Remove Scene Layer",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("layer", "Target", "in", LAYER)),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.removeSceneLayer(${ctx.input("layer")});`);
    },
  },
  {
    id: "scene-layer.clear",
    title: "Clear Scene Layer",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.clearSceneLayers();`);
    },
  },
  {
    id: "scene-layer.registerPostProcess",
    title: "Register Scene Layer Post-Processing",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      { ...pin("material", "Material", "in", MATERIAL_ASSET), requiredToRun: "register a pass" },
      pin("pass", "Pass", "out", objectRef("MaterialObject")),
    ],
    codegen: (ctx) => {
      const pass = ctx.output("pass");
      ctx.emit(withPick(ctx, "material", "registered nothing", (material) => `${pass} = ctx.registerSceneLayerPostProcess(${material});`,
        { name: pass, label: "Pass" }));
    },
  },
  {
    id: "scene-layer.unregisterPostProcess",
    title: "Unregister Scene Layer Post-Processing",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      { ...pin("material", "Material", "in", MATERIAL_ASSET), whenEmpty: "removes nothing" },
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.unregisterSceneLayerPostProcess(${ctx.input("material")});`,
      );
    },
  },
  {
    id: "scene-layer.getOwningSceneLayer",
    title: "Get Owning Scene Layer",
    category: "scene-layer",
    pure: true,
    pins: () => [
      selfActorPin("actor", "Target"),
      pin("out", "Layer", "out", LAYER),
    ],
    codegen: (ctx) => ({
      out: `ctx.getOwningSceneLayer(${ctx.input("actor")})`,
    }),
  },
  ...zOrderNodes(),
  ...layoutNodes(),
];

/**
 * Z-Order from scripts. An actor's Z-Order is its draw order in a 2D view (the Details panel's Z-Order row: its negated
 * local Z), for any actor in or outside a Scene Layer, slotted or not; a layer's is its order among the live layers.
 * A higher order draws in front; equal orders keep their tie rule.
 */
function zOrderNodes(): NodeDefinition[] {
  const exec = () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
  return [
    {
      id: "scene-layer.getActorZOrder",
      title: "Get Actor Z-Order",
      category: "scene-layer",
      pure: true,
      pins: () => [selfActorPin("actor", "Target"), pin("zOrder", "Z-Order", "out", INT)],
      codegen: (ctx) => ({ zOrder: `ctx.getActorZOrder(${ctx.input("actor")})` }),
    },
    {
      id: "scene-layer.setActorZOrder",
      title: "Set Actor Z-Order",
      category: "scene-layer",
      pins: () => [...exec(), selfActorPin("actor", "Target"), pin("zOrder", "Z-Order", "in", INT)],
      codegen: (ctx) => {
        ctx.emit(`ctx.setActorZOrder(${ctx.input("actor")}, ${ctx.input("zOrder")});`);
      },
    },
    {
      id: "scene-layer.getSceneLayerZOrder",
      title: "Get Scene Layer Z-Order",
      category: "scene-layer",
      pure: true,
      pins: () => [subject(pin("layer", "Target", "in", LAYER)), pin("zOrder", "Z-Order", "out", INT)],
      codegen: (ctx) => ({ zOrder: `ctx.getSceneLayerZOrder(${ctx.input("layer")})` }),
    },
    {
      id: "scene-layer.setSceneLayerZOrder",
      title: "Set Scene Layer Z-Order",
      category: "scene-layer",
      pins: () => [...exec(), subject(pin("layer", "Target", "in", LAYER)), pin("zOrder", "Z-Order", "in", INT)],
      codegen: (ctx) => {
        ctx.emit(`ctx.setSceneLayerZOrder(${ctx.input("layer")}, ${ctx.input("zOrder")});`);
      },
    },
  ];
}

/** The option names each layout and visibility setter's String inputs take; anything else changes nothing. */
const OPTION_INPUTS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  "scene-layer.setVisibility": { visibility: OVERLAY_VISIBILITY_STATES },
  "scene-layer.setSlotAlignment": { horizontalAlignment: OVERLAY_SLOT_HORIZONTAL_ALIGNMENTS, verticalAlignment: OVERLAY_SLOT_VERTICAL_ALIGNMENTS },
  "scene-layer.setSlotSize": { size: ["auto", "fill"] },
  "scene-layer.setClipping": { clipping: OVERLAY_CLIPPING_MODES },
};

/** "a, b or c". */
function optionList(options: readonly string[]): string {
  return options.length < 2 ? options.join("") : `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;
}

/**
 * A typed option the setter does not know changes nothing at run time. An empty value is "leave as it was" and a
 * wired value is checked when it runs, so only a typed, unknown name is reported.
 */
function validateSceneLayerOptions(graphs: readonly LogicGraph[], ctx: TypeContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const graph of graphs) {
    const wired = new Set(graph.edges.map((edge) => `${edge.targetNodeId}\t${edge.targetPinId}`));
    for (const node of graph.nodes) {
      const inputs = OPTION_INPUTS[node.typeId];
      if (!inputs) continue;
      for (const [pinId, options] of Object.entries(inputs)) {
        const value = readPinDefault(node.properties, pinId);
        if (wired.has(`${node.id}\t${pinId}`) || typeof value !== "string" || value === "" || options.includes(value)) continue;
        const name = node.pins.find((entry) => entry.id === pinId)?.name ?? pinId;
        const title = typeof node.properties.title === "string" && node.properties.title ? node.properties.title : sceneLayerNodeTitle(node.typeId);
        out.push(diagnostic({
          severity: "warning",
          code: "sceneLayer.unknown_option",
          message: `"${name}" on ${title} is "${value}", which it does not know, so the node changes nothing. Use ${optionList(options)}.`,
          assetGuid: ctx.assetGuid,
          graphId: graph.id,
          nodeId: node.id,
          pinId,
        }));
      }
    }
  }
  return out;
}

function sceneLayerNodeTitle(typeId: string): string {
  return layoutNodes().find((definition) => definition.id === typeId)?.title ?? typeId;
}

/** Register the check of typed Scene Layer layout and visibility options. */
export function registerSceneLayerValidationRules(): void {
  if (listValidationRules().some((rule) => rule.id === "sceneLayer.option")) return;
  registerValidationRule({ id: "sceneLayer.option", run: validateSceneLayerOptions });
}

/**
 * Scene Layer layout from scripts, on a Scene Layer actor or a 2D component alike (`scriptLayoutBlock` in the runtime):
 * the slot its parent places it by, its container settings and its size limits. Slot and container padding are a Vector 4
 * (x Left, y Top, z Right, w Bottom) in pixels, as are size limits; alignments are the names `left`, `center`, `right`, `fill` and
 * `top`, `center`, `bottom`, `fill`; Row and Column count from 0 and spans from 1 (a negative Row or Column, or a span below 1,
 * leaves it as it was); Clipping is `inherit`, `overflow` (Allow Overflow) or `clip`; a size limit of -1 is none, and a pin without a value writes what an element without the setting has. Every write lays the layer out again.
 */
function layoutNodes(): NodeDefinition[] {
  const setter = (id: string, title: string, blockName: string, inputs: Array<[string, string, PinType, unset?: number]>, fields: string[]): NodeDefinition => ({
    id: `scene-layer.${id}`, title, category: "scene-layer", targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
    pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC), elementPin(),
      ...inputs.map(([pinId, name, type, unset]) => pin(pinId, name, "in", type, "data", unset !== undefined, unset))],
    codegen: (ctx) => {
      ctx.emit(`ctx.setLayoutBlock(${ctx.input("target")}, "${blockName}", { ${fields.map((field, index) => `${field}: ${ctx.input(inputs[index]![0])}`).join(", ")} });`);
    },
  });
  return [
    {
      id: "scene-layer.getLayoutSlot", title: "Get Layout Slot", category: "scene-layer", pure: true, targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
      pins: () => [elementPin(), pin("horizontalAlignment", "Horizontal Alignment", "out", STRING), pin("verticalAlignment", "Vertical Alignment", "out", STRING),
        pin("padding", "Padding", "out", VEC4), pin("size", "Size", "out", STRING), pin("fillWeight", "Fill Weight", "out", FLOAT),
        pin("fillEmptySpace", "Fill Empty Space", "out", BOOL), pin("row", "Row", "out", INT), pin("column", "Column", "out", INT),
        pin("rowSpan", "Row Span", "out", INT), pin("columnSpan", "Column Span", "out", INT), pin("slotName", "Slot Name", "out", STRING)],
      codegen: (ctx) => ({
        horizontalAlignment: `${block(ctx, "slot")}.horizontalAlignment`, verticalAlignment: `${block(ctx, "slot")}.verticalAlignment`,
        padding: `${block(ctx, "slot")}.padding`, size: `${block(ctx, "slot")}.size`, fillWeight: `${block(ctx, "slot")}.fillWeight`,
        fillEmptySpace: `${block(ctx, "slot")}.fillEmptySpace`, row: `${block(ctx, "slot")}.row`, column: `${block(ctx, "slot")}.column`,
        rowSpan: `${block(ctx, "slot")}.rowSpan`, columnSpan: `${block(ctx, "slot")}.columnSpan`, slotName: `${block(ctx, "slot")}.slotName`,
      }),
    },
    setter("setSlotAlignment", "Set Slot Alignment", "slot", [["horizontalAlignment", "Horizontal Alignment", STRING], ["verticalAlignment", "Vertical Alignment", STRING]], ["horizontalAlignment", "verticalAlignment"]),
    setter("setSlotPadding", "Set Slot Padding", "slot", [["padding", "Padding", VEC4]], ["padding"]),
    setter("setSlotSize", "Set Slot Size", "slot", [["size", "Size", STRING], ["fillWeight", "Fill Weight", FLOAT, 1]], ["size", "fillWeight"]),
    setter("setSlotFillEmptySpace", "Set Slot Fill Empty Space", "slot", [["fillEmptySpace", "Fill Empty Space", BOOL]], ["fillEmptySpace"]),
    setter("setSlotName", "Set Slot Name", "slot", [["slotName", "Slot Name", STRING]], ["slotName"]),
    setter("setSlotCell", "Set Slot Cell", "slot", [["row", "Row", INT], ["column", "Column", INT], ["rowSpan", "Row Span", INT], ["columnSpan", "Column Span", INT]],
      ["row", "column", "rowSpan", "columnSpan"]),
    {
      id: "scene-layer.getLayoutContainer", title: "Get Layout Container", category: "scene-layer", pure: true, targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
      pins: () => [elementPin(), pin("padding", "Padding", "out", VEC4), pin("sizeToContent", "Size to Content", "out", BOOL), pin("clipping", "Clipping", "out", STRING)],
      codegen: (ctx) => ({ padding: `${block(ctx, "container")}.padding`, sizeToContent: `${block(ctx, "container")}.sizeToContent`, clipping: `${block(ctx, "container")}.clipping` }),
    },
    setter("setContainerPadding", "Set Container Padding", "container", [["padding", "Padding", VEC4]], ["padding"]),
    setter("setSizeToContent", "Set Size to Content", "container", [["sizeToContent", "Size to Content", BOOL]], ["sizeToContent"]),
    setter("setClipping", "Set Clipping", "container", [["clipping", "Clipping", STRING]], ["clipping"]),
    // Visibility (`overlay-visibility.ts`): visible, collapsed, hidden, hitTestInvisible or selfHitTestInvisible.
    {
      id: "scene-layer.getVisibility", title: "Get Element Visibility", category: "scene-layer", pure: true, targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
      pins: () => [elementPin(), pin("visibility", "Visibility", "out", STRING)],
      codegen: (ctx) => ({ visibility: `ctx.getElementVisibility(${ctx.input("target")})` }),
    },
    {
      id: "scene-layer.setVisibility", title: "Set Element Visibility", category: "scene-layer", targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
      pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC), elementPin(), pin("visibility", "Visibility", "in", STRING)],
      codegen: (ctx) => { ctx.emit(`ctx.setElementVisibility(${ctx.input("target")}, ${ctx.input("visibility")});`); },
    },
    {
      id: "scene-layer.getSizeLimits", title: "Get Size Limits", category: "scene-layer", pure: true, targetClasses: SCENE_LAYER_ELEMENT_CLASSES,
      pins: () => [elementPin(), pin("minWidth", "Min Width", "out", FLOAT), pin("maxWidth", "Max Width", "out", FLOAT),
        pin("minHeight", "Min Height", "out", FLOAT), pin("maxHeight", "Max Height", "out", FLOAT)],
      codegen: (ctx) => ({
        minWidth: `${block(ctx, "size")}.minWidth`, maxWidth: `${block(ctx, "size")}.maxWidth`,
        minHeight: `${block(ctx, "size")}.minHeight`, maxHeight: `${block(ctx, "size")}.maxHeight`,
      }),
    },
    setter("setSizeLimits", "Set Size Limits", "size", [["minWidth", "Min Width", FLOAT, -1], ["maxWidth", "Max Width", FLOAT, -1], ["minHeight", "Min Height", FLOAT, -1], ["maxHeight", "Max Height", FLOAT, -1]],
      ["minWidth", "maxWidth", "minHeight", "maxHeight"]),
    // A top-level Scene Layer actor's Canvas slot: anchors and Alignment as 0–1 fractions, X from the left, Y from the top.
    {
      id: "scene-layer.getCanvasSlot", title: "Get Canvas Slot", category: "scene-layer", pure: true, targetClasses: CANVAS_CLASSES,
      pins: () => [canvasActorPin(), pin("anchorMin", "Anchor Min", "out", VEC2), pin("anchorMax", "Anchor Max", "out", VEC2), pin("alignment", "Alignment", "out", VEC2)],
      codegen: (ctx) => ({ anchorMin: `${block(ctx, "canvas")}.anchorMin`, anchorMax: `${block(ctx, "canvas")}.anchorMax`, alignment: `${block(ctx, "canvas")}.alignment` }),
    },
    // Where layout placed a Scene Layer actor for the current view (anchors applied), in layer units: Get Actor Location
    // reads a top-level actor's design pose instead.
    {
      id: "scene-layer.getCanvasPosition", title: "Get Canvas Position", category: "scene-layer", pure: true, targetClasses: CANVAS_CLASSES,
      pins: () => [canvasActorPin(), pin("position", "Position", "out", VEC2), pin("size", "Size", "out", VEC2)],
      codegen: (ctx) => ({ position: `ctx.getCanvasPosition(${ctx.input("target")}).position`, size: `ctx.getCanvasPosition(${ctx.input("target")}).size` }),
    },
    // Between the two spaces of a top-level actor: the design canvas its own location names, and where the view draws it,
    // which is where bodies, traces, distances, children and component world locations are.
    canvasConverter("canvasToDrawnLocation", "Canvas to Drawn Location", "Canvas Location", "Drawn Location"),
    canvasConverter("drawnToCanvasLocation", "Drawn to Canvas Location", "Drawn Location", "Canvas Location"),
    canvasSetter("setCanvasAnchors", "Set Canvas Anchors", [["anchorMin", "Anchor Min"], ["anchorMax", "Anchor Max"]]),
    canvasSetter("setCanvasAlignment", "Set Canvas Alignment", [["alignment", "Alignment"]]),
  ];
}

