import { newAssetGuid } from "../guid";
import { sniffSourceImageSize, type ImageSize } from "../image-size";
import {
  formatImportCount,
  IMPORT_IMAGE_MAX_EDGE,
  IMPORT_IMAGE_MAX_PIXELS,
  importLimitError,
} from "../import-limits";
import { shouldCompressTexture, type TextureUsage } from "../texture-compression";
import { nameWords, textureMapName, type TextureMap } from "../texture-map-name";
import type { ImportOptions, ImportResult } from "./types";
import { baseName, extensionOf } from "./util";

export const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

const PIXEL_ART_WORDS = new Set(["pixel", "pixels", "pixelart", "sprite", "sprites", "spritesheet", "tileset", "tilesets"]);
const UI_WORDS = new Set(["ui", "gui", "hud", "button", "buttons"]);
/** The Usage of each map of a surface; one of colors names none of its own. */
const MAP_USAGE: Partial<Record<TextureMap, TextureUsage>> = { normal: "normal", roughness: "orm", metallic: "orm", ao: "orm" };

/**
 * Usage from whole words of the name, so `abnormal` or `buttonhole` stay Albedo: those of Pixel Art, Color Grading and
 * UI first, then the map {@link textureMapName} reads, as Create Material does (`Rock_rough`). A name that names no Usage
 * falls back to `fallback`: Albedo, or Pixel Art in a project with Nearest Texture Filtering.
 */
function usageFromFileName(fileName: string, fallback: "albedo" | "pixelArt"): string {
  const words = nameWords(baseName(fileName)).map(({ word }) => word);
  const joined = ` ${words.join(" ")} `;
  if (words.some((word) => PIXEL_ART_WORDS.has(word))) return "pixelArt";
  if (words.includes("lut") || words.includes("colorgrading") || joined.includes(" color grading ")) return "colorGrading";
  if (words.some((word) => UI_WORDS.has(word))) return "ui";
  const map = textureMapName(baseName(fileName))?.map;
  if (map === "orm") return "orm";
  return (map && MAP_USAGE[map]) ?? fallback;
}

/** Said of a normal map marked `dx`, which no setting of a Texture turns round. */
const GREEN_DOWN_NOTICE = "Imported as a DirectX normal map (dx), whose green points down. Haptic reads green as up, so its bumps look upside down: use the surface's gl map, or turn its green round in the Material.";

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0) =>
  bytes.length >= at + signature.length && signature.every((byte, index) => bytes[at + index] === byte);
const ascii = (text: string) => Array.from(text, (character) => character.charCodeAt(0));
// "\x89PNG"; the line-ending bytes after it are not needed to tell a PNG apart.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

/** Whether `bytes` start like a PNG, JPEG, WebP or GIF, whatever the file's extension says. */
export function hasImageSignature(bytes: Uint8Array): boolean {
  return startsWith(bytes, PNG_SIGNATURE) ||
    startsWith(bytes, JPEG_SIGNATURE) ||
    startsWith(bytes, ascii("GIF87a")) ||
    startsWith(bytes, ascii("GIF89a")) ||
    (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8));
}

/**
 * Refuses an image larger than {@link IMPORT_IMAGE_MAX_EDGE} on a side or
 * {@link IMPORT_IMAGE_MAX_PIXELS} in all, from the size its header records,
 * before anything decodes it. `what` names it in the message.
 */
export function assertImageSizeWithinLimits(size: ImageSize | null, what: string): void {
  if (!size) return;
  const { width, height } = size;
  if (Math.max(width, height) > IMPORT_IMAGE_MAX_EDGE || width * height > IMPORT_IMAGE_MAX_PIXELS) {
    throw importLimitError(
      `The size of ${what}`,
      `${formatImportCount(width)} × ${formatImportCount(height)} pixels`,
      `${formatImportCount(IMPORT_IMAGE_MAX_EDGE)} × ${formatImportCount(IMPORT_IMAGE_MAX_EDGE)}`,
      "Resize it in an image editor before importing.",
    );
  }
}

/** Images become a Texture asset with a pending compression state (§3.5). */
export async function importImage(
  bytes: Uint8Array,
  options: ImportOptions,
): Promise<ImportResult[]> {
  if (!hasImageSignature(bytes)) {
    throw new Error("The file is not a PNG, JPEG, WebP or GIF image: its contents do not start with an image signature.");
  }
  const extension = extensionOf(options.fileName);
  const mime = MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
  const usage = usageFromFileName(options.fileName, options.nearestTextures ? "pixelArt" : "albedo");
  const payload: Record<string, unknown> = { usage };
  const size = sniffSourceImageSize(bytes);
  assertImageSizeWithinLimits(size, "the image");
  if (size) {
    payload.width = size.width;
    payload.height = size.height;
  }
  if (shouldCompressTexture(usage)) {
    payload.compressionState = "pending";
  }

  return [
    {
      type: "Texture",
      name: baseName(options.fileName),
      guid: newAssetGuid(),
      version: 1,
      dependencies: [],
      parentClass: null,
      payload,
      chunks: [{ id: "pixels", kind: "pixels", mime, data: bytes }],
      ...(usage === "normal" && textureMapName(baseName(options.fileName))?.greenDown ? { notices: [{ message: GREEN_DOWN_NOTICE }] } : {}),
    },
  ];
}
