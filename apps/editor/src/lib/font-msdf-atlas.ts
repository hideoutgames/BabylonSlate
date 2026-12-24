/**
 * Generating a Font's MSDF atlas in the editor: reads its source chunk, runs the generator in its worker (loaded on
 * first use, never at boot) and attaches the JSON + PNG pair the way an imported pair attaches, so saving, export
 * and Play treat it as any MSDF atlas.
 */
import { normalizeFontPayload, type AssetRegistry, type FontPayload } from "@haptic/assets";
import {
  fontWeightNumber,
  type MsdfAtlasOptions,
  type MsdfAtlasProgress,
  type MsdfAtlasReport,
} from "@haptic/assets/msdf-atlas-options";

import { lockedWriteRefusal, type LockLookup } from "./locked-writes";

/** Why a Font cannot have a generated atlas, or null when it can. */
export function msdfGenerationBlocker(font: Pick<FontPayload, "pixelSize" | "representations">): string | null {
  if (font.pixelSize > 0) return "Pixel fonts draw their own bitmap glyphs, so they have no MSDF atlas.";
  if (!font.representations.source) return "Generating an MSDF atlas needs the Font's source font file.";
  return null;
}

/**
 * Why the Font's MSDF atlas cannot be generated, imported or removed where it lives, or null when it can: a Font in a
 * read-only content root (Engine Content, an engine plugin or extension) never takes a write, nor does one someone else
 * has locked: an atlas goes into the Font's file at once, not with Save All. Names the root as the Content Browser does.
 */
export function msdfAtlasWriteBlocker(assetRegistry: Pick<AssetRegistry, "getByGuid" | "getRoot">, fontGuid: string, sourceControl: LockLookup): string | null {
  const asset = assetRegistry.getByGuid(fontGuid);
  if (!asset) return null;
  const root = assetRegistry.getRoot(asset.rootId);
  if (root?.readOnly) return `${root.label ?? "This Font's content"} is read-only, so this Font's MSDF atlas cannot change.`;
  return lockedWriteRefusal(sourceControl, asset.path);
}

/** Rejects a write of the Font's atlas that `msdfAtlasWriteBlocker` refuses now: a lock can arrive after it was offered. */
export function assertMsdfAtlasWritable(...args: Parameters<typeof msdfAtlasWriteBlocker>): void {
  const blocker = msdfAtlasWriteBlocker(...args);
  if (blocker) throw new Error(blocker);
}

/** The names a generated atlas attaches under: `<Family>-msdf.json`, whose page is `<Family>-msdf.png`. */
export function msdfAtlasFileNames(family: string): { json: string; png: string } {
  const stem = `${family.replace(/[^a-zA-Z0-9_.-]+/g, "_") || "Font"}-msdf`;
  return { json: `${stem}.json`, png: `${stem}.png` };
}

/**
 * Generates the Font's atlas with `options` and attaches it, replacing any atlas it had. `payload` is the Font as the
 * caller edits it (an open Font document), else its indexed header. Rejects with the generator's error, or the
 * signal's reason once cancelled; nothing is attached then.
 */
export async function generateAndAttachMsdfAtlas(
  assetRegistry: AssetRegistry,
  fontGuid: string,
  options: MsdfAtlasOptions,
  context: { sourceControl: LockLookup; payload?: unknown; signal?: AbortSignal; onProgress?: (progress: MsdfAtlasProgress) => void },
): Promise<MsdfAtlasReport> {
  const asset = assetRegistry.getByGuid(fontGuid);
  if (!asset || asset.header.type !== "Font") throw new Error("The Font no longer exists.");
  const font = normalizeFontPayload(context.payload ?? asset.header.payload, asset.header.name);
  const blocker = msdfGenerationBlocker(font);
  if (blocker) throw new Error(blocker);
  const source = await assetRegistry.readChunk(fontGuid, "source");
  context.signal?.throwIfAborted();
  const names = msdfAtlasFileNames(font.family);
  const { generateMsdfAtlasInWorker } = await import("@haptic/assets/msdf-atlas-client");
  const result = await generateMsdfAtlasInWorker(source, {
    ...options,
    weight: fontWeightNumber(font.weight),
    italic: font.style === "italic",
    pageName: names.png,
  }, { signal: context.signal, onProgress: context.onProgress });
  context.signal?.throwIfAborted();
  // The Font's folder within its content root, where an imported pair for it would be picked.
  const prefix = `${assetRegistry.getRoot(asset.rootId)?.pathPrefix ?? ""}/`;
  const relative = asset.path.startsWith(prefix) ? asset.path.slice(prefix.length) : asset.path;
  const folder = relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "";
  assertMsdfAtlasWritable(assetRegistry, fontGuid, context.sourceControl);
  await assetRegistry.importFile(asset.rootId, folder, names.json, result.json, {
    sidecars: { [names.png]: result.png },
    attachToGuid: fontGuid,
    signal: context.signal,
  });
  return result.report;
}

/** A finished generation's progress as a fraction: the glyphs, then a last step for encoding. */
export function msdfProgressFraction(progress: MsdfAtlasProgress): number {
  if (progress.phase === "encoding") return progress.completed >= progress.total ? 1 : 0.98;
  return progress.total > 0 ? 0.97 * (progress.completed / progress.total) : 0;
}
