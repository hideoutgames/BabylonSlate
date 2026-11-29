/** Code asset header type (`.code.hasset`): a TypeScript class the editor compiles into a project class. */
export const CODE_ASSET_TYPE = "Code";

/** File suffix New Asset writes a Code asset with. */
export const CODE_ASSET_FILE_SUFFIX = ".code.hasset";

/** The engine component that runs a Code asset's class on any actor. */
export const CODE_COMPONENT_CLASS_ID = "CodeComponent";
/** The Code Component's asset property: the Code asset whose class it runs. */
export const CODE_COMPONENT_CODE_PROPERTY = "codeGuid";
/**
 * The class id the runtime resolves a Code Component's Code asset to when it realizes the component, so
 * the component's script hooks and `this.ctx` reach that class. Runtime only; never authored or saved.
 */
export const CODE_COMPONENT_CLASS_PROPERTY = "codeClassId";

/**
 * Header types whose asset is a project class: a graph Class or a Code class. Both have a class id
 * (the file stem), a header parent class, and compile to a script the runtime registers.
 */
export const CLASS_ASSET_TYPES = ["Class", CODE_ASSET_TYPE] as const;
export type ClassAssetType = (typeof CLASS_ASSET_TYPES)[number];

/** Whether an asset of this header type is a project class (Class or Code). */
export function isClassAssetType(type: string | null | undefined): type is ClassAssetType {
  return type === "Class" || type === CODE_ASSET_TYPE;
}

/**
 * A Code asset's payload. The class's identity is the asset (its class id is the file stem);
 * the default-exported class name in `source` is cosmetic.
 */
export interface CodeAssetPayload {
  /** TypeScript (or plain JavaScript) module text with one `export default class … extends …`. */
  source: string;
  /** Whether the class's `tick` runs. */
  tickEnabled: boolean;
  /** Seconds of game time between ticks; 0 ticks every frame. */
  tickInterval: number;
  /** Class field values that replace the initialisers in `source`, by field name. */
  defaults: Record<string, unknown>;
}

/** The longest Tick Interval a Code class takes, as for Actor Defaults. */
export const MAX_CODE_TICK_INTERVAL_SECONDS = 3600;

export function createDefaultCodeAsset(source = ""): CodeAssetPayload {
  return { source, tickEnabled: true, tickInterval: 0, defaults: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every Code payload reader goes through here: missing or wrong fields read as their defaults. */
export function normalizeCodeAsset(value: unknown): CodeAssetPayload {
  const record = isRecord(value) ? value : {};
  const interval = typeof record.tickInterval === "number" && Number.isFinite(record.tickInterval)
    ? Math.min(MAX_CODE_TICK_INTERVAL_SECONDS, Math.max(0, record.tickInterval))
    : 0;
  return {
    source: typeof record.source === "string" ? record.source : "",
    tickEnabled: record.tickEnabled !== false,
    tickInterval: interval,
    defaults: isRecord(record.defaults) ? { ...record.defaults } : {},
  };
}

/** The source text of a Code payload, as the import disclosure and the trust gate read it. */
export function codeAssetSourceText(value: unknown): string {
  return isRecord(value) && typeof value.source === "string" ? value.source : "";
}
