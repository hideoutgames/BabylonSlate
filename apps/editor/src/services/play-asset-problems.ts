import {
  assetTypeLabel, documentId, documentKindForAssetType, humanizePropertyLabel,
  type ProjectDocument,
} from "@haptic/core";
import { AssetLoadError, sceneLayerPostProcessAssetGuids, UnreadableAssetError, type AssetRegistry } from "@haptic/assets";
import { diagnostic, isBlockingError, type Diagnostic } from "@haptic/scripting";
import { PROJECT_SETTINGS_GRAPH_ID } from "../lib/graph-diagnostics-scope";
import { componentTypeLabel } from "../panels/add-component-catalog";
import type { OffExtension } from "./editor-extension-service";

/** A required asset Play cannot find. */
export const PLAY_MISSING_ASSET_CODE = "play.missing_asset";
/** A required asset saved in a format this engine does not read. */
export const PLAY_UNSUPPORTED_ASSET_FORMAT_CODE = "play.unsupported_asset_format";
/** A required asset storage could not read, or that changed while Play read it. */
export const PLAY_UNREADABLE_ASSET_CODE = "play.unreadable_asset";

export type PlayAssetProblemCode =
  | typeof PLAY_MISSING_ASSET_CODE
  | typeof PLAY_UNSUPPORTED_ASSET_FORMAT_CODE
  | typeof PLAY_UNREADABLE_ASSET_CODE;

/** An asset as the catalog indexes it; empty name, type and path when it does not. */
export interface PlayAssetDescription {
  guid: string;
  name: string;
  type: string;
  path: string;
}

/** Where a referrer's document holds the failing id; fields are present only where they apply. */
export interface PlayAssetReferenceLocation {
  actorId?: string;
  actorName?: string;
  componentId?: string;
  componentClassId?: string;
  componentName?: string;
  nodeId?: string;
  /** The property key under the component's or Actor's properties, else the key that holds the id. */
  property?: string;
}

export interface PlayAssetProblem {
  code: PlayAssetProblemCode;
  /** The id Play could not resolve. */
  guid: string;
  /** From the Play root down to the asset that names `guid`; empty when `guid` is itself a root. */
  referrers: PlayAssetDescription[];
  location: PlayAssetReferenceLocation | null;
  message: string;
  diagnostic: Diagnostic;
}

/**
 * Required assets Play could not resolve, each with what names it and where. `code`, `guid`,
 * `referrers` and `location` are the first problem's; `cause` is the first underlying error, so a
 * source revision change still reads as one to the retry.
 */
export class PlayRequiredAssetError extends Error {
  override readonly name = "PlayRequiredAssetError";
  readonly code: PlayAssetProblemCode;
  readonly guid: string;
  readonly referrers: PlayAssetDescription[];
  readonly location: PlayAssetReferenceLocation | null;
  readonly problems: readonly PlayAssetProblem[];

  constructor(problems: readonly PlayAssetProblem[], cause?: unknown) {
    super(problems.map((problem) => problem.message).join(" "), cause === undefined ? undefined : { cause });
    this.problems = problems;
    const first = problems[0]!;
    this.code = first.code;
    this.guid = first.guid;
    this.referrers = first.referrers;
    this.location = first.location;
  }

  get diagnostics(): Diagnostic[] {
    return this.problems.map((problem) => problem.diagnostic);
  }
}

/** The PlayRequiredAssetError an error is, or was caused by. */
export function playRequiredAssetErrorOf(error: unknown): PlayRequiredAssetError | null {
  const seen = new Set<unknown>();
  for (let cause = error; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
    if (cause instanceof PlayRequiredAssetError) return cause;
    seen.add(cause);
  }
  return null;
}

/** A sentence ends with one period. */
const sentence = (text: string) => /[.!?]$/.test(text) ? text : `${text}.`;

/**
 * A diagnostic's first sentence, its cause: what a report quoting it carries. The advice after it belongs where the
 * row leads, the node, whose Compiler Results row shows the whole message.
 */
const causeSentence = (text: string) => {
  const end = text.search(/[.!?] /);
  return sentence(end === -1 ? text : text.slice(0, end + 1));
};

/** An asset a diagnostic names by path (a graph or content document) or guid (a Code class), as messages name it. */
function diagnosticAssetWords(registry: Pick<AssetRegistry, "getByGuid" | "getByPath">, ref: string): string {
  const asset = registry.getByPath(ref) ?? registry.getByGuid(ref);
  return asset && !asset.placeholder ? formatPlayAsset(describePlayAsset(registry, asset.header.guid)) : `Script "${ref}"`;
}

/**
 * A content check's error (`contentDiagnostics`: a Timeline Clip's, a track's, a stored value's) as a Play preparation
 * reports it: the document, then the check's own message: `Scene "Arena": Intro: "On Finished" is the name of a built-in
 * Timeline Clip event.` Never worded as a compile error: nothing failed to compile.
 */
export function playContentProblemMessage(registry: Pick<AssetRegistry, "getByGuid" | "getByPath">, entry: Diagnostic): string {
  return `${diagnosticAssetWords(registry, entry.assetGuid)}: ${sentence(entry.message)}`;
}

/** "1 more error", "2 more compile errors". */
const moreErrors = (count: number, kind: string) => count ? ` ${count} more ${kind}error${count === 1 ? "" : "s"}.` : "";

/**
 * Scripts of the assets a Play preparation needs do not compile. `diagnostics` are the compile errors, each at its
 * own node, with its message naming its asset and the error's cause (`causeSentence`): `Class "Widget" does not compile.
 * Widget no longer has the function Go.`, then the content checks' errors of the same preparation, if any, worded as
 * such (`playContentProblemMessage`). The message is the first, and how many more there are.
 */
export class PlayScriptCompileError extends Error {
  override readonly name = "PlayScriptCompileError";
  readonly diagnostics: readonly Diagnostic[];

  constructor(registry: Pick<AssetRegistry, "getByGuid" | "getByPath">, errors: readonly Diagnostic[], contentErrors: readonly Diagnostic[] = []) {
    const diagnostics = [
      ...errors.map((entry) => ({ ...entry, message: `${diagnosticAssetWords(registry, entry.assetGuid)} does not compile. ${causeSentence(entry.message)}` })),
      ...contentErrors.map((entry) => ({ ...entry, message: playContentProblemMessage(registry, entry) })),
    ];
    super(`${diagnostics[0]!.message}${moreErrors(errors.length - 1, "compile ")}${moreErrors(contentErrors.length, "")}`);
    this.diagnostics = diagnostics;
  }
}

/**
 * The documents a Play preparation needs fail its content checks (a Timeline Clip whose Custom Event Track has a
 * built-in event's name, say), while every script compiles. `diagnostics` are the errors, each worded by
 * `playContentProblemMessage`; the message is the first, and how many more there are.
 */
export class PlayContentError extends Error {
  override readonly name = "PlayContentError";
  readonly diagnostics: readonly Diagnostic[];

  constructor(registry: Pick<AssetRegistry, "getByGuid" | "getByPath">, errors: readonly Diagnostic[]) {
    const diagnostics = errors.map((entry) => ({ ...entry, message: playContentProblemMessage(registry, entry) }));
    super(`${diagnostics[0]!.message}${moreErrors(diagnostics.length - 1, "")}`);
    this.diagnostics = diagnostics;
  }
}

/** An asset, or a node of one, that keeps Play from starting. */
export const PLAY_FAILURE_SOURCE_CODE = "play.failure_source";

/** Where in the project a Play failure comes from: an asset by guid or path, and the node in it, if one. */
export interface PlayFailureSource {
  assetGuid: string;
  nodeId?: string;
}

const sourceDiagnostic = (message: string, { assetGuid, nodeId }: PlayFailureSource): Diagnostic =>
  diagnostic({ code: PLAY_FAILURE_SOURCE_CODE, message, assetGuid, graphId: "", ...(nodeId ? { nodeId } : {}) });

/** A Play preparation failure that knows its place in the project: `diagnostics`, one for each asset or node to go to. */
export class PlaySourceError extends Error {
  override readonly name = "PlaySourceError";
  readonly diagnostics: readonly Diagnostic[];

  constructor(message: string, sources: readonly PlayFailureSource[], cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.diagnostics = sources.map((source) => sourceDiagnostic(message, source));
  }
}

/**
 * Where a failed Play preparation leads, one entry per asset or node, in the order they were found: what its first
 * cause that names a place says (`diagnostics`), else the asset a loader could not read. Empty when the failure lies
 * in no asset, such as a storage or a session error.
 */
export function playFailureDiagnostics(error: unknown, registry: Pick<AssetRegistry, "getByGuid" | "getByPath">): Diagnostic[] {
  const seen = new Set<unknown>();
  for (let cause = error; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
    seen.add(cause);
    const known = (cause as { diagnostics?: unknown }).diagnostics;
    const ref = cause instanceof AssetLoadError ? cause.assetId : cause instanceof UnreadableAssetError ? cause.path : null;
    const found = Array.isArray(known) ? known as readonly Diagnostic[] : ref ? [sourceDiagnostic(cause.message, { assetGuid: ref })] : [];
    const inProject = ({ assetGuid }: Diagnostic) => {
      const asset = registry.getByGuid(assetGuid) ?? registry.getByPath(assetGuid);
      return asset !== undefined && !asset.placeholder;
    };
    const places = new Map(found.filter(inProject)
      .map((entry) => [[entry.assetGuid, entry.nodeId, entry.actorId, entry.componentId, entry.memberId, entry.bodyLine].join("\n"), entry]));
    if (places.size > 0) return [...places.values()];
  }
  return [];
}

/**
 * A Play preparation that failed, for the consumer that asked. `assets` names the requested assets as the editor
 * does (`Scene Layer "HUD"`), `reason` says what went wrong without the consumer, and `diagnostics` are where its
 * cause lies in the project (compile errors, missing assets' references), for a runtime consumer to report there.
 */
export class PlayAssetPreparationError extends Error {
  override readonly name = "PlayAssetPreparationError";
  readonly assets: string;
  readonly reason: string;
  readonly diagnostics: readonly Diagnostic[];

  constructor(message: string, init: { assets: string; reason: string; cause: unknown }) {
    super(message, { cause: init.cause });
    this.assets = init.assets;
    this.reason = init.reason;
    let diagnostics: readonly Diagnostic[] = [];
    const seen = new Set<unknown>();
    for (let cause = init.cause; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
      if (cause instanceof PlayScriptCompileError || cause instanceof PlayContentError || cause instanceof PlayRequiredAssetError) { diagnostics = cause.diagnostics; break; }
      seen.add(cause);
    }
    this.diagnostics = diagnostics;
  }
}

/** The PlayAssetPreparationError an error is, or was caused by. */
export function playAssetPreparationErrorOf(error: unknown): PlayAssetPreparationError | null {
  const seen = new Set<unknown>();
  for (let cause = error; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
    if (cause instanceof PlayAssetPreparationError) return cause;
    seen.add(cause);
  }
  return null;
}

/** Requested assets for a message: `Scene Layer "HUD"`, `Class "Boss", Texture "Bricks"`. */
export function describePlayAssetsForMessage(registry: Pick<AssetRegistry, "getByGuid">, guids: readonly string[]): string {
  return guids.map((guid) => formatPlayAsset(describePlayAsset(registry, guid))).join(", ");
}

export function describePlayAsset(registry: Pick<AssetRegistry, "getByGuid">, guid: string): PlayAssetDescription {
  const asset = registry.getByGuid(guid);
  return asset && !asset.placeholder
    ? { guid, name: asset.header.name, type: asset.header.type, path: asset.path }
    : { guid, name: "", type: "", path: "" };
}

/** `Scene Layer "HUD"`, with ` (path)` when asked; an id the catalog does not index reads `asset <id>`. */
export function formatPlayAsset(asset: PlayAssetDescription, withPath = false): string {
  if (!asset.type) return `asset ${asset.guid}`;
  return `${assetTypeLabel(asset.type)} "${asset.name}"${withPath ? ` (${asset.path})` : ""}`;
}

/** The registry's description of an asset, for messages: `Texture "Bricks" (assets/Bricks.hasset)`. */
export function describePlayAssetForMessage(registry: Pick<AssetRegistry, "getByGuid">, guid: string): string {
  return formatPlayAsset(describePlayAsset(registry, guid), true);
}

/** `textureGuid` reads Texture, as its Inspector row does. */
function propertyLabel(key: string): string {
  return humanizePropertyLabel(key).replace(/ GUID$/, "") || key;
}

type Json = unknown;
type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string | undefined => typeof value === "string" && value ? value : undefined;

/**
 * Where `payload` names `guid`: the first string that is the id or holds it as a token (`[img=ID size=8]`,
 * `class:ID`), with the Actor (an entry of an `actors` list), component (an entry of a `components` list),
 * graph node (an entry of a `nodes` list) and property around it. Generic over Scene, Scene Layer, Class,
 * Prefab and plain payloads; null when the document does not hold it.
 *
 * With `className`, `guid` is a Class's name, an ordinary word: only a whole value outside a `name` is one, and the
 * key that holds it (`classId`) says nothing a component's or Actor's property does not.
 */
export function findAssetReference(payload: Json, guid: string, className = false): PlayAssetReferenceLocation | null {
  const token = new RegExp(`(^|[^\\w-])${guid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`);
  const visit = (value: Json, at: PlayAssetReferenceLocation, key: string | undefined, depth: number): PlayAssetReferenceLocation | null => {
    if (typeof value === "string") {
      if (className) return value === guid && key !== "name" ? at : null;
      return value === guid || token.test(value) ? { ...at, property: at.property ?? key } : null;
    }
    if (depth > 64 || !value || typeof value !== "object") return null;
    if (Array.isArray(value)) {
      for (const entry of value) {
        let next = at;
        if (isRow(entry) && text(entry.id)) {
          if (key === "actors") next = { actorId: text(entry.id), actorName: text(entry.name) };
          else if (key === "components" && text(entry.classId)) {
            next = { ...at, componentId: text(entry.id), componentClassId: text(entry.classId), componentName: text(entry.name),
              property: undefined };
          } else if (key === "nodes") next = { ...at, nodeId: text(entry.id), property: undefined };
        }
        const found = visit(entry, next, key, depth + 1);
        if (found) return found;
      }
      return null;
    }
    for (const [childKey, child] of Object.entries(value)) {
      // The key directly under an Actor's or component's `properties` names the property.
      const property = key === "properties" && (at.componentId || at.actorId) && at.property === undefined ? childKey : at.property;
      const found = visit(child, { ...at, property }, childKey, depth + 1);
      if (found) return found;
    }
    return null;
  };
  const found = visit(payload, {}, undefined, 0);
  if (!found) return null;
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)) as PlayAssetReferenceLocation;
}

/**
 * The Project Settings row that names a root of Play or an export, when one does. `lutShown`: the project or a Scene of
 * the game has Color Grading on with the project's LUT, without which that row means nothing.
 */
export function projectSettingNaming(project: ProjectDocument, guid: string, lutShown = true): { label: string; what: string } | null {
  const { settings } = project;
  if (settings.startupSceneGuid === guid) return { label: "Startup Scene", what: "an asset" };
  if (settings.gameInstanceClass === guid) return { label: "Game Instance", what: "a Class" };
  if (settings.audio.audioMixerGuid === guid) return { label: "Audio Mixer", what: "an asset" };
  if (settings.fonts.defaultFontGuid === guid) return { label: "Default Font", what: "an asset" };
  if (settings.saveGame.definitionGuid === guid) return { label: "Default Definition", what: "an asset" };
  // Also with the project's Color Grading off: a Scene that turns it on takes the project's LUT.
  if (lutShown && settings.render.effects?.colorGrading.lutTextureGuid === guid) return { label: "LUT Texture", what: "an asset" };
  if (sceneLayerPostProcessAssetGuids(settings.sceneLayerPostProcessStack).includes(guid))
    return { label: "Scene Layer Post-Processing", what: "an asset" };
  return null;
}

export interface PlayAssetFailure {
  /** The id Play could not resolve: an asset's, or a Class's name as a document writes it (`unresolvedClass`). */
  guid: string;
  code: PlayAssetProblemCode;
  cause?: unknown;
  /** `guid` names a Class no asset is, or that several are. */
  unresolvedClass?: "missing" | "ambiguous";
}

export interface PlayAssetProblemContext {
  registry: AssetRegistry;
  project: ProjectDocument;
  /** First asset that named each id the walk discovered; roots have none. */
  referrers: ReadonlyMap<string, string>;
  /** The open working document of an asset, when one replaces its stored payload. */
  workingPayload: (guid: string) => Record<string, unknown> | undefined;
  /** An installed extension that does not run and has the missing Class or Enum (`EditorExtensionService.offExtensionWith`). */
  offExtensionWith?: (ref: string) => OffExtension | null;
  signal?: AbortSignal;
}

/**
 * The underlying error's own words, without the closing period the problem's sentence adds. A loader
 * failure's own cause, since its message repeats the asset id and the consumer.
 */
const causeText = (cause: unknown) => {
  const error = cause instanceof AssetLoadError && cause.cause instanceof Error ? cause.cause : cause;
  return (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");
};

/**
 * The typed failure for what a Play closure walk could not resolve. Runs only after a failure: it reads
 * each referrer's document (its working copy, else its stored payload) to find the reference.
 */
export async function playRequiredAssetError(context: PlayAssetProblemContext, failures: readonly PlayAssetFailure[]): Promise<PlayRequiredAssetError> {
  const { registry } = context;
  const payloads = new Map<string, Promise<Json>>();
  const payloadOf = (guid: string): Promise<Json> => {
    let payload = payloads.get(guid);
    if (!payload) {
      const working = context.workingPayload(guid);
      payload = working ? Promise.resolve(working) : (async () => {
        const asset = registry.getByGuid(guid);
        if (!asset || asset.placeholder) return null;
        // A catalog that carries its payload inline needs no read.
        if (!asset.header.chunks.some((chunk) => chunk.id === "document")) return asset.header.payload;
        try { return (await registry.readAssetDocument(guid, { signal: context.signal })).payload; }
        catch { return null; }
      })();
      payloads.set(guid, payload);
    }
    return payload;
  };
  const problems: PlayAssetProblem[] = [];
  for (const failure of failures) {
    const chain: PlayAssetDescription[] = [];
    const seen = new Set([failure.guid]);
    for (let referrer = context.referrers.get(failure.guid); referrer && !seen.has(referrer); referrer = context.referrers.get(referrer)) {
      seen.add(referrer);
      chain.unshift(describePlayAsset(registry, referrer));
    }
    const referrer = chain.at(-1);
    const location = referrer ? findAssetReference(await payloadOf(referrer.guid), failure.guid, failure.unresolvedClass !== undefined) : null;
    // A text without a Font asks for the Default Font, which its document does not name: the setting is what to change.
    const setting = location ? null : projectSettingNaming(context.project, failure.guid);
    const owner = setting ? undefined : referrer;
    const message = problemMessage(context, failure, setting, owner, location);
    const kind = owner && documentKindForAssetType(owner.type);
    problems.push({
      code: failure.code, guid: failure.guid, referrers: chain, location, message,
      diagnostic: diagnostic({
        code: failure.code, message,
        assetGuid: owner?.guid ?? "",
        graphId: owner ? kind ? documentId({ kind, path: owner.path }) : owner.path : PROJECT_SETTINGS_GRAPH_ID,
        nodeId: location?.nodeId, actorId: location?.actorId, componentId: location?.componentId,
        source: "play",
      }),
    });
  }
  return new PlayRequiredAssetError(problems, failures.find((failure) => failure.cause !== undefined)?.cause);
}

function problemMessage(context: PlayAssetProblemContext, failure: PlayAssetFailure, setting: ReturnType<typeof projectSettingNaming>,
  owner: PlayAssetDescription | undefined, location: PlayAssetReferenceLocation | null): string {
  const failing = describePlayAsset(context.registry, failure.guid);
  const ambiguous = failure.unresolvedClass === "ambiguous";
  const extension = failure.code === PLAY_MISSING_ASSET_CODE && !ambiguous ? context.offExtensionWith?.(failure.guid) : null;
  const advice = ambiguous ? " Give them distinct names." : extension ? ` ${offExtensionSentence(extension)}` : "";
  const what = failure.code === PLAY_MISSING_ASSET_CODE
    ? `${failure.unresolvedClass ? "a Class" : "an asset"} that ${ambiguous ? "several assets are" : "does not exist"}: ${failure.guid}`
    : failure.code === PLAY_UNSUPPORTED_ASSET_FORMAT_CODE
      ? `${formatPlayAsset(failing, true)}, which is saved in a format Play cannot read: ${causeText(failure.cause)}`
      : `${formatPlayAsset(failing, true)}, which could not be read: ${causeText(failure.cause)}`;
  if (setting) {
    const named = failure.code === PLAY_MISSING_ASSET_CODE ? `${setting.what} that does not exist: ${failure.guid}` : what;
    return `Project Settings > ${setting.label} names ${named}.${advice}`;
  }
  if (!owner) return `Play needs ${what}.${advice}`;
  const component = location?.componentClassId ? location.componentName || componentTypeLabel(location.componentClassId) : undefined;
  const actor = location?.actorName ?? location?.actorId;
  const subject = [
    component, actor ? `${component ? "on " : ""}"${actor}"` : undefined, `${component || actor ? "in " : ""}${formatPlayAsset(owner)}`,
  ].filter(Boolean).join(" ");
  const property = location?.property ? ` (${propertyLabel(location.property)})` : "";
  return failure.code === PLAY_MISSING_ASSET_CODE ? `${subject} uses ${what}${property}.${advice}` : `${subject}${property} uses ${what}.`;
}

/** What to do about a Class or Enum of an extension that does not run. */
export function offExtensionSentence({ name, on }: OffExtension): string {
  return on ? `It belongs to the extension "${name}", which could not start. Project Settings > Project Extensions says why.`
    : `It belongs to the extension "${name}", which is off. Turn it on in Project Settings > Project Extensions.`;
}

/**
 * How Play's blocked dialog and Simulation's names the errors that stop them: compile errors, content errors (rows the
 * content checks made, `contentDiagnostics`), or both. Each row keeps its own message.
 */
export function playBlockedWording(diagnostics: readonly Diagnostic[], contentDiagnostics: readonly Diagnostic[]): {
  title: string; description: string; simulationDescription: string; simulationLog: string;
} {
  const content = new Set(contentDiagnostics);
  // Only the errors that stop Play, as the dialog lists them (`isBlockingError`).
  const errors = diagnostics.filter(isBlockingError);
  const contentCount = errors.filter((entry) => content.has(entry)).length;
  const kind = contentCount === 0 ? "compile" : contentCount === errors.length ? "content" : "both";
  return {
    title: kind === "compile" ? "Compile Errors" : kind === "content" ? "Content Errors" : "Compile and Content Errors",
    description: kind === "content"
      ? "Fix these problems in the game's Scenes, Timeline Clips, Behaviour Trees or values before Play, or play anyway. Choose a row to go to it."
      : "Fix errors before Play, or play anyway. Choose a row to go to it.",
    simulationDescription: kind === "content"
      ? "Simulation runs only when the game's content has no errors. Fix these problems, then press Simulate again. Choose a row to go to it."
      : "Simulation runs only when every Class and Animation Graph compiles and the game's content has no errors. Fix these errors, then press Simulate again. Choose a row to go to it.",
    simulationLog: `Simulation could not start because the project has ${kind === "compile" ? "compile errors" : kind === "content" ? "content errors" : "compile and content errors"}.`,
  };
}

