/** Code asset header type (`.code.hasset`): a TypeScript class the editor compiles into a project class. */
export const CODE_ASSET_TYPE = "Code";

/** File suffix New Asset writes a Code asset with. */
export const CODE_ASSET_FILE_SUFFIX = ".code.hasset";

/** Extension of a Code asset's source file, `<Name>.ts` beside `<Name>.code.hasset`. */
export const CODE_SOURCE_FILE_EXTENSION = ".ts";

/** Whether a path names a Code asset's `.code.hasset` (by its suffix, case-insensitively). */
export function isCodeAssetPath(path: string): boolean {
  return path.toLowerCase().endsWith(CODE_ASSET_FILE_SUFFIX);
}

/**
 * The source file of the Code asset at `assetPath`: `<Name>.ts` in the same folder, `<Name>` being the
 * asset file's base name. The `.ts` file is the asset's only copy of its source.
 */
export function codeSourcePathFor(assetPath: string): string {
  const stem = isCodeAssetPath(assetPath)
    ? assetPath.slice(0, assetPath.length - CODE_ASSET_FILE_SUFFIX.length)
    : assetPath.replace(/\.hasset$/i, "");
  return `${stem}${CODE_SOURCE_FILE_EXTENSION}`;
}

/** The `.code.hasset` a `.ts` file would be the source of, or null for any other path. */
export function codeAssetPathForSource(sourcePath: string): string | null {
  if (!sourcePath.endsWith(CODE_SOURCE_FILE_EXTENSION) || sourcePath.endsWith(".d.ts")) return null;
  return `${sourcePath.slice(0, sourcePath.length - CODE_SOURCE_FILE_EXTENSION.length)}${CODE_ASSET_FILE_SUFFIX}`;
}

/** The source file's name (`assets/Code/Mover.code.hasset` → `Mover.ts`), as messages name it. */
export function codeSourceFileName(assetPath: string): string {
  const path = codeSourcePathFor(assetPath);
  return path.slice(path.lastIndexOf("/") + 1);
}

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
 * A Code asset's payload. The class's identity is the asset (its class id is the file stem); everything
 * about the class (its name, its parent through `extends`, its fields' starting values and its Tick
 * settings, set in its constructor) is written in its source.
 */
export interface CodeAssetPayload {
  /**
   * TypeScript (or plain JavaScript) module text with one `export default class … extends …`. Stored in
   * the asset's `.ts` file (`codeSourcePathFor`), never in the `.code.hasset`; documents carry it in memory.
   */
  source: string;
  /** In memory only: the `.ts` file was missing when the document was read, so `source` is empty. */
  sourceMissing?: true;
}

/** What a `.code.hasset` stores in its document chunk: nothing (its header carries what readers need). */
export type CodeAssetSettings = Record<string, never>;

/** The stored part of a Code payload: empty. */
export function codeAssetSettings(value: unknown): CodeAssetSettings {
  void value;
  return {};
}

export function createDefaultCodeAsset(source = ""): CodeAssetPayload {
  return { source };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every Code payload reader goes through here: anything but the source (and its missing mark) is dropped. */
export function normalizeCodeAsset(value: unknown): CodeAssetPayload {
  const record = isRecord(value) ? value : {};
  return {
    source: typeof record.source === "string" ? record.source : "",
    ...(record.sourceMissing === true ? { sourceMissing: true as const } : {}),
  };
}

/** The source text of a Code payload, as the import disclosure and the trust gate read it. */
export function codeAssetSourceText(value: unknown): string {
  return isRecord(value) && typeof value.source === "string" ? value.source : "";
}
