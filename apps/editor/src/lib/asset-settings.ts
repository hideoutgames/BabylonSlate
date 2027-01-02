import { DEFAULT_TEXTURE_ENCODE_SETTINGS, memberNameError, nextCopyName, shouldCompressTexture, TEXTURE_DOWNSAMPLE_OPTIONS, textureHoldsColor } from "@haptic/assets";
import { jsIdent, newGuid } from "@haptic/core";
import { ENUM_VALUE_MAX, enumMemberId, structFieldKey } from "@haptic/scripting";
import type {
  EnumAsset,
  EnumMember,
  InterfaceMethod,
  ScriptInterfaceAsset,
  StructField,
  StructureAsset,
} from "@haptic/scripting";

export const TEXTURE_USAGE_OPTIONS = [
  "albedo",
  "normal",
  "orm",
  "pixelArt",
  "ui",
  "skybox",
  "particle",
  "colorGrading",
] as const;

export const TEXTURE_DOWNSAMPLE_LABELS: Record<string, string> = {
  "1": "Full",
  "2": "1/2",
  "4": "1/4",
  "8": "1/8",
  "16": "1/16",
};

function moveIndex<T>(items: T[], index: number, delta: number): T[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= items.length) return items;
  const next = [...items];
  const current = next[index]!;
  next[index] = next[nextIndex]!;
  next[nextIndex] = current;
  return next;
}

/** The next value after the largest, or the lowest free byte once 255 is taken. */
function nextEnumValue(members: readonly EnumMember[]): number {
  const used = new Set(members.map((member) => member.value));
  const afterLargest = members.reduce((max, member) => Math.max(max, member.value), -1) + 1;
  let nextValue = afterLargest;
  if (nextValue > ENUM_VALUE_MAX) {
    nextValue = 0;
    while (used.has(nextValue) && nextValue < ENUM_VALUE_MAX) nextValue += 1;
  }
  return nextValue;
}

/** `items` with `copy` inserted right after `index`. */
function insertAfter<T>(items: readonly T[], index: number, copy: T): T[] {
  return [...items.slice(0, index + 1), copy, ...items.slice(index + 1)];
}

export function addEnumMember(asset: EnumAsset): EnumAsset {
  return {
    ...asset,
    members: [...asset.members, { id: newGuid(), name: nextCopyName("NewMember", asset.members.map((member) => member.name)), value: nextEnumValue(asset.members) }],
  };
}

/** The names of `items` other than the one at `index`. */
function otherNames(items: readonly { name: string }[], index: number): string[] {
  return items.filter((_, i) => i !== index).map((item) => item.name);
}

/** The game compares Enum values by member name (exactly): stored values are member ids, translated to names for it. */
export function enumMemberNameError(asset: EnumAsset, index: number, name: string): string | null {
  return memberNameError(name, otherNames(asset.members, index), { noun: "member" });
}

/** Structure field names are the value's keys and the Make / Break pins. */
export function structureFieldNameError(asset: StructureAsset, index: number, name: string): string | null {
  return memberNameError(name, otherNames(asset.fields, index), { noun: "field" });
}

/**
 * Interface methods are keyed by name (`guid:method`), and the Class functions that implement them
 * export under `jsIdent(name)`, so names that differ only in characters `jsIdent` replaces collide.
 */
export function scriptInterfaceMethodNameError(asset: ScriptInterfaceAsset, index: number, name: string): string | null {
  return memberNameError(name, otherNames(asset.methods, index), { noun: "method", key: jsIdent });
}

/** A copy of the member right after it, with a free name and the value Add would give. */
export function duplicateEnumMember(asset: EnumAsset, index: number): EnumAsset {
  const member = asset.members[index];
  if (!member) return asset;
  const copy: EnumMember = {
    ...structuredClone(member),
    id: newGuid(),
    name: nextCopyName(member.name, asset.members.map((entry) => entry.name)),
    value: nextEnumValue(asset.members),
  };
  return { ...asset, members: insertAfter(asset.members, index, copy) };
}

export function removeEnumMember(asset: EnumAsset, memberId: string): EnumAsset {
  return {
    ...asset,
    members: asset.members.filter((member) => enumMemberId(member) !== memberId),
  };
}

/**
 * What values holding member `index` become when it is removed: the id of the
 * first member left (as `firstEnumMember` reads it), or null when none is left.
 */
export function enumMemberReplacement(asset: EnumAsset, index: number): string | null {
  const first = asset.members.find((member, i) => i !== index && member.name.trim());
  return first ? enumMemberId(first) : null;
}

export function moveEnumMember(
  asset: EnumAsset,
  index: number,
  delta: number,
): EnumAsset {
  return { ...asset, members: moveIndex(asset.members, index, delta) };
}

export function patchEnumMember(
  asset: EnumAsset,
  index: number,
  patch: Partial<EnumMember>,
): EnumAsset {
  return {
    ...asset,
    members: asset.members.map((member, i) =>
      i === index ? { ...member, ...patch } : member,
    ),
  };
}

export function addStructureField(asset: StructureAsset): StructureAsset {
  const name = nextCopyName("NewField", asset.fields.map((field) => field.name));
  return {
    ...asset,
    fields: [...asset.fields, { id: newGuid(), name, typeId: "float" }],
  };
}

/** A copy of the field right after it: every setting, a new id and a free name. */
export function duplicateStructureField(asset: StructureAsset, index: number): StructureAsset {
  const field = asset.fields[index];
  if (!field) return asset;
  const copy: StructField = {
    ...structuredClone(field),
    id: newGuid(),
    name: nextCopyName(field.name, asset.fields.map((entry) => entry.name)),
  };
  return { ...asset, fields: insertAfter(asset.fields, index, copy) };
}

export function removeStructureField(
  asset: StructureAsset,
  fieldId: string,
): StructureAsset {
  return {
    ...asset,
    fields: asset.fields.filter((field) => structFieldKey(field) !== fieldId),
  };
}

export function moveStructureField(
  asset: StructureAsset,
  index: number,
  delta: number,
): StructureAsset {
  return { ...asset, fields: moveIndex(asset.fields, index, delta) };
}

export function patchStructureField(
  asset: StructureAsset,
  index: number,
  patch: Partial<StructField>,
): StructureAsset {
  return {
    ...asset,
    fields: asset.fields.map((field, i) => {
      if (i !== index) return field;
      const next = { ...field, ...patch, id: field.id };
      // Hard is the absence of the property.
      if ("loading" in patch && patch.loading !== "soft") delete next.loading;
      if ("unit" in patch && !patch.unit) delete next.unit;
      // A single value is the absence of the container, and only a Map has a key type.
      if (next.container !== "array" && next.container !== "map") delete next.container;
      if (next.container !== "map") {
        delete next.keyTypeId;
        delete next.keyTypeClassId;
      } else if (!next.keyTypeClassId) delete next.keyTypeClassId;
      return next;
    }),
  };
}

export function addScriptInterfaceMethod(
  asset: ScriptInterfaceAsset,
): ScriptInterfaceAsset {
  return {
    ...asset,
    methods: [...asset.methods, { id: newGuid(), name: nextCopyName("NewMethod", asset.methods.map((method) => method.name)), pins: [] }],
  };
}

/** A copy of the method and its pins right after it, with a free name. */
export function duplicateScriptInterfaceMethod(
  asset: ScriptInterfaceAsset,
  index: number,
): ScriptInterfaceAsset {
  const method = asset.methods[index];
  if (!method) return asset;
  const copy: InterfaceMethod = {
    ...structuredClone(method),
    id: newGuid(),
    name: nextCopyName(method.name, asset.methods.map((entry) => entry.name)),
  };
  return { ...asset, methods: insertAfter(asset.methods, index, copy) };
}

export function removeScriptInterfaceMethod(
  asset: ScriptInterfaceAsset,
  methodId: string,
): ScriptInterfaceAsset {
  return {
    ...asset,
    methods: asset.methods.filter((method) => method.id !== methodId),
  };
}

export function patchScriptInterfaceMethod(
  asset: ScriptInterfaceAsset,
  index: number,
  patch: Partial<InterfaceMethod>,
): ScriptInterfaceAsset {
  return {
    ...asset,
    methods: asset.methods.map((method, i) =>
      i === index ? { ...method, ...patch } : method,
    ),
  };
}

export function patchTextureUsage(
  payload: Record<string, unknown>,
  usage: string,
): Record<string, unknown> {
  return { ...payload, usage };
}

/**
 * Usage edit. A Texture whose previous Usage stays uncompressed may have no
 * encode, entering or leaving Particle changes the chunk id (only
 * Particle keys its block alignment), and mipmaps of color are averaged
 * otherwise than those of data, so a compressible result re-encodes with
 * the new Usage. The size changes only for an atlas, which Particle
 * still aligns.
 */
export function applyTextureUsageChange(
  payload: Record<string, unknown>,
  usage: string,
): {
  payload: Record<string, unknown>;
  shouldRequeue: boolean;
} {
  const previous = String(payload.usage ?? "albedo");
  return {
    payload: patchTextureUsage(payload, usage),
    shouldRequeue:
      shouldCompressTexture(usage) &&
      (!shouldCompressTexture(previous) || (previous === "particle") !== (usage === "particle") ||
        textureHoldsColor(previous) !== textureHoldsColor(usage)),
  };
}

export function patchTextureDownsample(
  payload: Record<string, unknown>,
  value: string | number | undefined,
): Record<string, unknown> {
  const parsed = typeof value === "number" ? value : Number(value);
  const next = { ...payload };
  if (!TEXTURE_DOWNSAMPLE_OPTIONS.includes(parsed as (typeof TEXTURE_DOWNSAMPLE_OPTIONS)[number])) {
    delete next.downsample;
    return next;
  }
  if (parsed === 1) {
    delete next.downsample;
    return next;
  }
  return { ...next, downsample: parsed };
}

export function textureDownsampleSelectValue(
  payload: Record<string, unknown>,
): string {
  const value = payload.downsample;
  if (typeof value === "number" && value > 1) return String(value);
  return "1";
}

export function applyTextureDownsampleChange(
  payload: Record<string, unknown>,
  value: string,
): {
  payload: Record<string, unknown>;
  shouldRequeue: boolean;
} {
  const next = patchTextureDownsample(payload, value);
  const usage = String(payload.usage ?? "albedo");
  return {
    payload: next,
    shouldRequeue: shouldCompressTexture(usage),
  };
}

/** Usages a Material samples in its UVs, where a Texture's wrap and mipmaps have something to say. */
export function textureOffersSampler(usage: string): boolean {
  return usage !== "skybox" && usage !== "colorGrading";
}

/** Sets one sampler setting, leaving it out at its default (`textureSampler`). */
export function patchTextureSampler(payload: Record<string, unknown>, key: "wrapU" | "wrapV" | "mipmaps", value: string): Record<string, unknown> {
  const next = { ...payload };
  if (value === (key === "mipmaps" ? "auto" : "repeat")) delete next[key];
  else next[key] = value;
  return next;
}

/** Usages a Material samples by its own Filter, where Smooth Filtering has something to say. */
export function textureOffersSmoothFiltering(usage: string): boolean {
  return usage === "albedo" || usage === "normal" || usage === "orm" || usage === "pixelArt";
}

export function patchTextureSmoothFiltering(payload: Record<string, unknown>, on: boolean): Record<string, unknown> {
  const next = { ...payload };
  if (on) next.smoothFiltering = true;
  else delete next.smoothFiltering;
  return next;
}

/** Flip Green Channel, which a Normal alone has; left out while off (`textureSampler`). */
export function patchTextureFlipGreenChannel(payload: Record<string, unknown>, on: boolean): Record<string, unknown> {
  const next = { ...payload };
  if (on) next.flipGreenChannel = true;
  else delete next.flipGreenChannel;
  return next;
}

export function applyTextureCompressionQualityChange(
  payload: Record<string, unknown>,
  value: number,
): {
  payload: Record<string, unknown>;
  shouldRequeue: boolean;
} {
  // The encoder reads whole efforts.
  const quality = Number.isFinite(value) ? Math.round(value) : DEFAULT_TEXTURE_ENCODE_SETTINGS.quality;
  const usage = String(payload.usage ?? "albedo");
  return {
    payload: { ...payload, compressionQuality: quality },
    shouldRequeue: shouldCompressTexture(usage),
  };
}
