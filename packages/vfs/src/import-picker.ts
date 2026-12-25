import { isAppleMobileOperatingSystem } from "./platform";

export interface PickedImportFile {
  name: string;
  bytes: Uint8Array;
}

/** A picked file that is still on disk (`readPickedFile`). */
export interface PickedFile {
  name: string;
  file: Blob;
}

/**
 * The `accept` a file input should use on this host. iOS and iPadOS turn each
 * extension into a system file type and grey out files of an extension with
 * none (`.fbx`, `.hasset`, ...), so there the picker shows every file and the
 * caller rejects a wrong type after the pick.
 */
export function hostImportAccept(accept: string | undefined): string | undefined {
  return accept && !isAppleMobileOperatingSystem() ? accept : undefined;
}

export interface PickImportFilesOptions {
  multiple?: boolean;
  /** File types to offer; not applied on iOS and iPadOS (`hostImportAccept`). */
  accept?: string;
  /** Select a directory tree, preserving paths relative to the chosen folder. */
  directory?: boolean;
  maxTotalBytes?: number;
}

/** Picks files (`pickFiles`) and reads them all. */
export async function pickImportFiles(options: PickImportFilesOptions = {}): Promise<PickedImportFile[]> {
  const picked: PickedImportFile[] = [];
  for (const { name, file } of await pickFiles(options)) picked.push({ name, bytes: await readPickedFile(file) });
  return picked;
}

/**
 * Host-agnostic import picker (engineplan P2 Content Browser), which reads
 * nothing: a caller that needs one file at a time reads each when it does.
 * UI must call this instead of Capacitor plugins or ad-hoc file inputs.
 *
 * Every host uses a hidden `<input type="file">`; on iOS, WKWebView presents
 * the system document picker for it.
 */
export function pickFiles(
  options: PickImportFilesOptions = {},
): Promise<PickedFile[]> {
  if (typeof document === "undefined") {
    return Promise.resolve([]);
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = options.multiple !== false;
    if (options.directory) input.setAttribute("webkitdirectory", "");
    const accept = hostImportAccept(options.accept);
    if (accept) input.accept = accept;
    input.style.display = "none";
    input.dataset.testid = "vfs-import-picker-input";

    const cleanup = () => {
      input.remove();
    };

    let settled = false;
    const finish = (picked: PickedFile[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(picked);
    };

    input.addEventListener("change", () => {
      try {
        const list = input.files;
        if (!list?.length) {
          finish([]);
          return;
        }
        if (
          options.maxTotalBytes &&
          Array.from(list).reduce((sum, file) => sum + file.size, 0) >
            options.maxTotalBytes
        )
          throw new Error("Selected files exceed the import size limit.");
        finish(Array.from(list, (file) => ({
          name: options.directory
            ? file.webkitRelativePath || file.name
            : file.name,
          file,
        })));
      } catch (error) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      }
    });

    input.addEventListener("cancel", () => {
      finish([]);
    });

    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function readPickedFile(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  // jsdom File stubs may only expose a raw buffer via the constructor bits.
  const anyFile = file as Blob & { _buffer?: Uint8Array; buffer?: ArrayBuffer };
  if (anyFile._buffer) return new Uint8Array(anyFile._buffer);
  if (anyFile.buffer) return new Uint8Array(anyFile.buffer);
  return new Uint8Array(await new Response(file).arrayBuffer());
}
