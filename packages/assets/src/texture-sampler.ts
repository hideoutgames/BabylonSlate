/** What a Material draws of a Texture beyond the image's edge. */
export const TEXTURE_WRAPS = ["repeat", "clamp", "mirror"] as const;
export type TextureWrap = (typeof TEXTURE_WRAPS)[number];
export const TEXTURE_WRAP_LABELS: Readonly<Record<TextureWrap, string>> = { repeat: "Repeat", clamp: "Clamp", mirror: "Mirror" };

/** Whether a Material draws smaller versions of a Texture at a distance: `auto` does where it samples it Linear. */
export const TEXTURE_MIPMAPS = ["auto", "on", "off"] as const;
export type TextureMipmaps = (typeof TEXTURE_MIPMAPS)[number];
export const TEXTURE_MIPMAP_LABELS: Readonly<Record<TextureMipmaps, string>> = { auto: "Automatic", on: "On", off: "Off" };

/**
 * How Materials sample a Texture, as its payload and a game's manifest store it: each setting is left out at its
 * default (Repeat, Automatic, not smoothed), and a Texture with none has no sampler.
 */
export interface TextureSampler {
  readonly wrapU?: Exclude<TextureWrap, "repeat">;
  readonly wrapV?: Exclude<TextureWrap, "repeat">;
  readonly mipmaps?: Exclude<TextureMipmaps, "auto">;
  /** Smooth Filtering: its texels blend, whatever a Texture Sample or the project asks for. */
  readonly smoothFiltering?: true;
  /** Flip Green Channel: a normal map whose green points down, as DirectX has it, which Materials turn round as they read it. */
  readonly flipGreenChannel?: true;
}

const wrapOf = (value: unknown) => value === "clamp" || value === "mirror" ? value : undefined;

/**
 * The sampler settings in a Texture's payload or a manifest's entry; null when all are the defaults. A payload names its
 * Usage: Flip Green Channel counts on a Normal alone, which its Inspector shows it for.
 */
export function textureSampler(stored: unknown): TextureSampler | null {
  const { wrapU, wrapV, mipmaps, smoothFiltering, flipGreenChannel, usage = "normal" } = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const u = wrapOf(wrapU), v = wrapOf(wrapV);
  const sampler: TextureSampler = {
    ...(u ? { wrapU: u } : {}),
    ...(v ? { wrapV: v } : {}),
    ...(mipmaps === "on" || mipmaps === "off" ? { mipmaps } : {}),
    ...(smoothFiltering === true ? { smoothFiltering } : {}),
    ...(flipGreenChannel === true && usage === "normal" ? { flipGreenChannel } : {}),
  };
  return Object.keys(sampler).length > 0 ? sampler : null;
}

/** The sampler settings of the Textures among `assets` that have any, by guid. */
export function textureSamplers(assets: Iterable<{ header: { guid: string; type: string; payload: Record<string, unknown> } }>): Map<string, TextureSampler> {
  const samplers = new Map<string, TextureSampler>();
  for (const { header } of assets) {
    const sampler = header.type === "Texture" ? textureSampler(header.payload) : null;
    if (sampler) samplers.set(header.guid, sampler);
  }
  return samplers;
}
