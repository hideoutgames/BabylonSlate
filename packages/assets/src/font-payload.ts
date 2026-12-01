export interface FontRepresentations {
  source: boolean;
  facetype: boolean;
  msdfJson: boolean;
  msdfPng: boolean;
  /** True only when the JSON + PNG pair is complete. */
  msdf: boolean;
}

export interface FontPayload {
  family: string;
  weight: number | string;
  style: "normal" | "italic";
  fallbackGuids: string[];
  /**
   * A pixel font's native size in pixels: 2D Text draws it unsmoothed at whole multiples of this size (Scale).
   * 0 for an ordinary font.
   */
  pixelSize: number;
  representations: FontRepresentations;
}

/** The largest Pixel Size a Font takes. */
export const MAX_FONT_PIXEL_SIZE = 128;

/** A Pixel Size: a whole number of pixels from 1 to `MAX_FONT_PIXEL_SIZE`, else 0 (no pixel font). */
export function normalizeFontPixelSize(value: unknown): number {
  const size = typeof value === "number" ? Math.round(value) : NaN;
  return Number.isFinite(size) && size >= 1 ? Math.min(MAX_FONT_PIXEL_SIZE, size) : 0;
}

function representationsFrom(
  extra: Partial<FontRepresentations> | undefined,
): FontRepresentations {
  const msdfJson = extra?.msdfJson === true;
  const msdfPng = extra?.msdfPng === true;
  return {
    source: extra?.source === true,
    facetype: extra?.facetype === true,
    msdfJson,
    msdfPng,
    msdf: msdfJson && msdfPng,
  };
}

export function createFontPayload(
  family: string,
  extra: Omit<Partial<FontPayload>, "representations"> & {
    representations?: Partial<FontRepresentations>;
  } = {},
): FontPayload {
  return {
    family,
    weight: extra.weight ?? 400,
    style: extra.style === "italic" ? "italic" : "normal",
    fallbackGuids: extra.fallbackGuids ? [...extra.fallbackGuids] : [],
    pixelSize: normalizeFontPixelSize(extra.pixelSize),
    representations: representationsFrom(extra.representations),
  };
}

export function normalizeFontPayload(
  value: unknown,
  familyFallback: string,
): FontPayload {
  const source = (value ?? {}) as Record<string, unknown>;
  const representations = (source.representations ?? {}) as Record<
    string,
    unknown
  >;
  const fallbackGuids = Array.isArray(source.fallbackGuids)
    ? source.fallbackGuids.filter((entry): entry is string => typeof entry === "string")
    : [];
  const family =
    typeof source.family === "string" && source.family.trim() !== ""
      ? source.family.trim()
      : familyFallback;
  return createFontPayload(family, {
    weight:
      typeof source.weight === "number" || typeof source.weight === "string"
        ? source.weight
        : 400,
    style: source.style === "italic" ? "italic" : "normal",
    fallbackGuids,
    pixelSize: normalizeFontPixelSize(source.pixelSize),
    representations: {
      source: representations.source === true,
      facetype: representations.facetype === true,
      msdfJson: representations.msdfJson === true,
      msdfPng: representations.msdfPng === true,
    },
  });
}

/** The payload with no MSDF atlas: both MSDF flags cleared, every other field as it was. */
export function withoutFontMsdfAtlas(payload: Record<string, unknown>, familyFallback: string): Record<string, unknown> {
  const current = normalizeFontPayload(payload, familyFallback);
  return {
    ...payload,
    representations: { ...current.representations, msdfJson: false, msdfPng: false, msdf: false },
  };
}

/** OR representation flags so attaching MSDF does not clear `source`. */
export function mergeFontAttachPayload(
  existing: unknown,
  incoming: unknown,
  familyFallback: string,
): FontPayload {
  const current = normalizeFontPayload(existing, familyFallback);
  const next = normalizeFontPayload(incoming, current.family);
  return createFontPayload(current.family, {
    weight: current.weight,
    style: current.style,
    fallbackGuids:
      current.fallbackGuids.length > 0 ? current.fallbackGuids : next.fallbackGuids,
    pixelSize: current.pixelSize || next.pixelSize,
    representations: {
      source: current.representations.source || next.representations.source,
      facetype: current.representations.facetype || next.representations.facetype,
      msdfJson:
        current.representations.msdfJson || next.representations.msdfJson,
      msdfPng: current.representations.msdfPng || next.representations.msdfPng,
    },
  });
}
