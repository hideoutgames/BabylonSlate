import { ENGINE_COMPONENT_CLASS_IDS } from "./engine-components";
import { parseText2DProperties } from "./text2d";

/** How a text draws its Font: 3D Text's facetype glyphs, MSDF 2D Text's atlas, or Bitmap 2D Text's FontFace. */
export type TextFontMode = "facetype" | "msdf" | "bitmap";

/** A Font a text asks for. `null` is a 2D Text without a Font of its own: it asks for the project Default Font. */
export type DocumentTextFont = readonly [guid: string | null, mode: TextFontMode];

const TEXT_2D_CLASS_IDS: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent"]);
const ENGINE_COMPONENTS: ReadonlySet<string> = new Set(ENGINE_COMPONENT_CLASS_IDS);
const documentTextFontsCache = new WeakMap<object, readonly DocumentTextFont[]>();

/**
 * The Fonts the texts anywhere in `document` (a Scene, Scene Layer, Class graph, Prefab or any payload) ask for, by a
 * deep walk for text component rows. 3D Text without a Font draws the bundled face, never the Default Font, so it asks
 * for nothing. The exported player selects what to load with it and export decides whether the Default Font ships with
 * it, so the two cannot disagree. Cached by document identity: a published document is never edited in place.
 */
export function documentTextFonts(document: unknown): readonly DocumentTextFont[] {
  if (!document || typeof document !== "object") return [];
  const cached = documentTextFontsCache.get(document);
  if (cached) return cached;
  const fonts: DocumentTextFont[] = [];
  const inspect = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const child of value) inspect(child); return; }
    const row = value as Record<string, unknown>;
    const properties = row.properties as Record<string, unknown> | undefined;
    if (row.classId === "Text3DComponent") {
      if (typeof properties?.fontAssetGuid === "string" && properties.fontAssetGuid) fonts.push([properties.fontAssetGuid, "facetype"]);
    } else if (typeof row.classId === "string" && TEXT_2D_CLASS_IDS.has(row.classId)) {
      const text = parseText2DProperties(properties);
      fonts.push([text.fontAssetGuid, text.renderer === "msdf" ? "msdf" : "bitmap"]);
    }
    for (const child of Object.values(row)) if (child && typeof child === "object") inspect(child);
  };
  inspect(document);
  documentTextFontsCache.set(document, fonts);
  return fonts;
}

type GraphNodeLike = { id?: unknown; type?: unknown; data?: Record<string, unknown> };
type GraphSliceLike = { nodes?: readonly GraphNodeLike[]; edges?: ReadonlyArray<{ target?: unknown; targetHandle?: unknown }> };

/**
 * Whether a Class graph may add a 2D Text at runtime, which then asks for the Default Font: an Add Component node whose
 * Class is wired from another node, names a text component, or names anything but an engine component (a component
 * Class may derive from a text one). Conservative: a false "may" only ships a Font the game does not draw.
 */
export function graphMayAddTextComponents(graph: unknown): boolean {
  if (!graph || typeof graph !== "object") return false;
  const root = graph as GraphSliceLike & { functionGraphs?: Record<string, GraphSliceLike> };
  for (const slice of [root, ...Object.values(root.functionGraphs ?? {})]) {
    const wired = new Set((slice.edges ?? []).filter((edge) => edge.targetHandle === "classId").map((edge) => edge.target));
    for (const node of slice.nodes ?? []) {
      if (node.type !== "component.add") continue;
      if (wired.has(node.id)) return true;
      const classId = node.data?.["default:classId"];
      const literal = typeof classId === "string" ? classId.trim() : "";
      if (!literal) continue;
      if (TEXT_2D_CLASS_IDS.has(literal) || !ENGINE_COMPONENTS.has(literal)) return true;
    }
  }
  return false;
}

/**
 * Whether anything in `document` draws with, or may create text that draws with, the project Default Font: a 2D Text
 * or 2D Rich Text without a Font of its own, or (for a Class graph) a runtime Add Component that may add one.
 */
export function documentMayUseDefaultFont(document: unknown): boolean {
  return documentTextFonts(document).some(([guid]) => !guid) || graphMayAddTextComponents(document);
}
