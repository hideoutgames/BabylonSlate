import { assetByteFingerprint } from "./asset-byte-fingerprint";
import { forgetRasterizedGlyphs } from "./text2d-bitmap";

export interface FontFaceLike {
  family: string;
  load(): Promise<FontFaceLike>;
}

export interface FontFaceHost {
  create(family: string, source: BufferSource, descriptors?: FontFaceDescriptors): FontFaceLike;
  add(face: FontFaceLike): void;
  delete?(face: FontFaceLike): void;
}

export interface FontAssetEntry {
  guid: string;
  family: string;
  bytes: BufferSource;
  weight?: string | number;
  style?: string;
}

type FontRegistryWarning = {
  guid: string;
  family: string;
  message: string;
};

/** How long an unloaded view's document FontFaces stay parked for a following view (Editor <-> Play). */
const PARKED_FONT_FACE_MS = 5_000;

/** One font content in the document, whichever registries hold it: the browser parses its file once. */
interface DocumentFace {
  key: string;
  face: FontFaceLike;
  /** Settles once this exact face has loaded: a family-wide document load would mark a bold or italic face early. */
  loaded: Promise<unknown>;
  holders: number;
  parked: ReturnType<typeof setTimeout> | undefined;
}

export interface FontRegistryOptions {
  /** Park loaded document FontFaces briefly on dispose so Editor <-> Play handovers adopt them without reloading. */
  parkOnDispose?: boolean;
}

const documentFaces = new WeakMap<FontFaceHost, Map<string, DocumentFace>>();

let sharedDefaultHost: FontFaceHost | undefined;

function defaultHost(): FontFaceHost | null {
  if (typeof FontFace === "undefined" || typeof document === "undefined") {
    return null;
  }
  if (sharedDefaultHost) return sharedDefaultHost;
  sharedDefaultHost = {
    create(family, source, descriptors) {
      return new FontFace(family, source, descriptors);
    },
    add(face) {
      (
        document.fonts as unknown as { add(font: FontFace): void }
      ).add(face as FontFace);
    },
    delete(face) {
      (
        document.fonts as unknown as { delete(font: FontFace): boolean }
      ).delete(face as FontFace);
    },
  };
  return sharedDefaultHost;
}

/** Takes a hold on the document's face for `key`, adding it with `create` when no registry holds one. */
function holdDocumentFace(host: FontFaceHost, key: string, create: () => FontFaceLike): DocumentFace {
  let faces = documentFaces.get(host);
  if (!faces) documentFaces.set(host, faces = new Map());
  let entry = faces.get(key);
  if (entry) {
    clearTimeout(entry.parked);
    entry.parked = undefined;
  } else {
    const face = create();
    host.add(face);
    // Glyphs drawn before this face could draw them came from another font.
    entry = { key, face, loaded: face.load().then(forgetRasterizedGlyphs), holders: 0, parked: undefined };
    faces.set(key, entry);
  }
  entry.holders += 1;
  return entry;
}

function removeDocumentFace(host: FontFaceHost, entry: DocumentFace): void {
  const faces = documentFaces.get(host);
  if (faces?.get(entry.key) === entry) faces.delete(entry.key);
  host.delete?.(entry.face);
  // Glyphs this face drew now fall to another font.
  forgetRasterizedGlyphs();
}

/** Ends a hold: the last one takes the face out of the document, at once or (`park`) after a following view's chance to take it. */
function releaseDocumentFace(host: FontFaceHost, entry: DocumentFace, park: boolean): void {
  entry.holders -= 1;
  if (entry.holders > 0) return;
  if (!park) {
    removeDocumentFace(host, entry);
    return;
  }
  entry.parked = setTimeout(() => removeDocumentFace(host, entry), PARKED_FONT_FACE_MS);
  (entry.parked as { unref?: () => void }).unref?.();
}

type FontRegistration = { key: string; result: Promise<boolean> };

function fontBytesDigest(bytes: BufferSource): string {
  return assetByteFingerprint(
    ArrayBuffer.isView(bytes)
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes),
  );
}

/**
 * Main-thread FontFace registry. Await `ready` before the first UI draw.
 * Failed loads become warnings — never a silent Arial substitution.
 * The document keeps one face per font content, which every registry of it shares; `dispose` ends only this
 * registry's holds, so a face leaves the document with the last view that needs it.
 */
export class FontRegistry {
  private readonly host: FontFaceHost | null;
  private readonly loaded = new Set<string>();
  /** Latest requested content per guid; identical requests share its result. */
  private readonly registrations = new Map<string, FontRegistration>();
  /** The loaded face currently serving each guid, one hold each. */
  private readonly faces = new Map<string, DocumentFace>();
  private readonly warnings: FontRegistryWarning[] = [];
  private dirty = false;
  private disposed = false;
  private readonly parksOnDispose: boolean;

  constructor(host: FontFaceHost | null | undefined = defaultHost(), options: FontRegistryOptions = {}) {
    this.host = host ?? null;
    this.parksOnDispose = options.parkOnDispose === true && this.host !== null && this.host === sharedDefaultHost;
  }

  getWarnings(): readonly FontRegistryWarning[] {
    return this.warnings;
  }

  consumeDirty(): boolean {
    const was = this.dirty;
    this.dirty = false;
    return was;
  }

  async register(entry: FontAssetEntry): Promise<boolean> {
    if (this.disposed) return false;
    const family = entry.family.trim();
    if (!family) {
      this.warnings.push({
        guid: entry.guid,
        family,
        message: "Font asset is missing a family name",
      });
      return false;
    }
    if (!this.host) {
      this.warnings.push({
        guid: entry.guid,
        family,
        message: `Font "${family}" could not load (no FontFace host)`,
      });
      return false;
    }
    const descriptors = {
      weight: String(entry.weight ?? "400"),
      style: entry.style === "italic" ? "italic" : "normal",
    };
    const key = `${family}|${descriptors.weight}|${descriptors.style}|${fontBytesDigest(entry.bytes)}`;
    const current = this.registrations.get(entry.guid);
    if (current?.key === key) return current.result;
    // Record the request before any await so overlapping calls share it.
    const registration = { key } as FontRegistration;
    this.registrations.set(entry.guid, registration);
    registration.result = this.load(this.host, entry, family, descriptors, registration);
    return registration.result;
  }

  private async load(
    host: FontFaceHost,
    entry: FontAssetEntry,
    family: string,
    descriptors: FontFaceDescriptors,
    registration: FontRegistration,
  ): Promise<boolean> {
    let face: DocumentFace | undefined;
    try {
      face = holdDocumentFace(host, registration.key, () => host.create(family, entry.bytes, descriptors));
      await face.loaded;
      // Disposal or newer pending content for this guid supersedes this face.
      const latest = this.registrations.get(entry.guid);
      if (this.disposed || latest !== registration) {
        releaseDocumentFace(host, face, false);
        return false;
      }
      const previous = this.faces.get(entry.guid);
      this.faces.set(entry.guid, face);
      // The replacement is live before the previous face leaves the document.
      if (previous) releaseDocumentFace(host, previous, false);
      this.loaded.add(entry.guid);
      this.dirty = true;
      return true;
    } catch (error) {
      // A failed face never serves the family; the previous face stays.
      if (face) releaseDocumentFace(host, face, false);
      if (this.registrations.get(entry.guid) === registration) {
        this.registrations.delete(entry.guid);
      }
      this.warnings.push({
        guid: entry.guid,
        family,
        message: `Font "${family}" failed to load: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      return false;
    }
  }

  isReady(guid: string): boolean {
    return this.loaded.has(guid);
  }

  /** True when `entry` is already loaded under this exact family, descriptors and byte content. */
  isRegistered(entry: FontAssetEntry): boolean {
    if (this.disposed || !this.loaded.has(entry.guid)) return false;
    const family = entry.family.trim();
    if (!family) return false;
    const weight = String(entry.weight ?? "400");
    const style = entry.style === "italic" ? "italic" : "normal";
    const key = `${family}|${weight}|${style}|${fontBytesDigest(entry.bytes)}`;
    return this.registrations.get(entry.guid)?.key === key;
  }

  /** Release both a prepared face and any pending registration for this owner. */
  unregister(guid: string): void {
    this.registrations.delete(guid);
    this.loaded.delete(guid);
    const face = this.faces.get(guid);
    if (face && this.host) releaseDocumentFace(this.host, face, false);
    this.faces.delete(guid);
  }

  /** End this registry's holds on its faces, those still loading as they settle; later registrations are ignored. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.host) for (const face of this.faces.values()) releaseDocumentFace(this.host, face, this.parksOnDispose);
    this.faces.clear();
    this.registrations.clear();
    this.loaded.clear();
  }

  /** Await every face before the first UI draw (engineplan §11.4). */
  async registerAll(entries: readonly FontAssetEntry[]): Promise<boolean> {
    let ok = true;
    for (const entry of entries) {
      if (!(await this.register(entry))) ok = false;
    }
    return ok;
  }
}
