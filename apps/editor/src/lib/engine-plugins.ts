import {
  MemoryStorageAdapter,
  HttpCatalogStorageAdapter,
  type HttpStorageCatalog,
  createReadOnlyProjectStorage,
} from "@haptic/vfs";
import type { ProjectStorage } from "@haptic/core";

const ENGINE_PLUGIN_INDEX_FILE = "index.json";

function enginePluginPublicUrl(baseUrl: string, file: string): string {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}engine-plugins/${file}`;
}

export const lastEnginePluginLoad: {
  entries: number;
  errors: string[];
} = { entries: 0, errors: [] };

let catalogProblem: string | null = null;
const catalogProblemListeners = new Set<() => void>();

function setCatalogProblem(problem: string | null): void {
  if (problem === catalogProblem) return;
  catalogProblem = problem;
  for (const listener of catalogProblemListeners) listener();
}

/**
 * Why the bundled plugins could not be loaded in the latest attempt (a missing index, or the first part that could
 * not be read), or null while nothing has failed since the index last loaded.
 */
export function getEnginePluginCatalogProblem(): string | null {
  return catalogProblem;
}

export function subscribeEnginePluginCatalogProblem(listener: () => void): () => void {
  catalogProblemListeners.add(listener);
  return () => { catalogProblemListeners.delete(listener); };
}

/** The Output Log line for a project opened or created while the bundled plugins could not be loaded. */
export function bundledPluginsUnavailableMessage(problem: string): string {
  return `Bundled plugins could not be loaded (${problem}), so this project is missing them. Choose Retry in Project Settings > Plugins; they are copied in once they load.`;
}

/** One load attempt: it keeps its first failure and logs it once. */
function catalogAttempt() {
  let failed = false;
  return (reason: string) => {
    lastEnginePluginLoad.errors.push(reason);
    if (failed) return;
    failed = true;
    console.error(`Bundled engine plugins could not be loaded: ${reason}`);
    setCatalogProblem(reason);
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Empty read-only storage, used when the bundled index cannot be read. */
async function emptyEnginePluginStorage(): Promise<ProjectStorage> {
  const storage = new MemoryStorageAdapter("opfs");
  await storage.openDocumentsProject("engine-plugins");
  return createReadOnlyProjectStorage(storage);
}

/** The mounted catalog, or null when the index cannot be read. */
async function loadEnginePluginCatalog(options: {
  fetch: typeof fetch;
  baseUrl?: string;
}): Promise<ProjectStorage | null> {
  lastEnginePluginLoad.entries = 0;
  lastEnginePluginLoad.errors = [];
  const fail = catalogAttempt();
  const baseUrl = options.baseUrl ?? "/";
  try {
    // Call fetch unbound: the platform fetch rejects any `this` but the global.
    const fetchCatalog = options.fetch;
    const response = await fetchCatalog(enginePluginPublicUrl(baseUrl, ENGINE_PLUGIN_INDEX_FILE));
    if (!response.ok) {
      fail(`index ${response.status}`);
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const catalog = JSON.parse(new TextDecoder().decode(bytes)) as HttpStorageCatalog & { plugins?: Array<{ id: string }> };
    if (catalog.version !== 1 || !Array.isArray(catalog.plugins)) throw new Error("Engine plugin catalog requires a rebuilt editor bundle");
    const result: HttpCatalogStorageAdapter = new HttpCatalogStorageAdapter(catalog, {
      fetch: options.fetch, baseUrl: enginePluginPublicUrl(baseUrl, ""), name: "engine-plugins", catalogBytesRead: bytes.byteLength,
      onReadFailure: (path, error) => {
        const message = errorMessage(error);
        fail(message.includes(path) ? message : `${path}: ${message}`);
        // A catalog whose content cannot be read is not kept: the next use loads the index again.
        if (cachedEnginePluginStorage === result) cachedEnginePluginStorage = null;
      },
    });
    lastEnginePluginLoad.entries = catalog.plugins.length;
    setCatalogProblem(null);
    return result;
  } catch (error) {
    fail(`index ${errorMessage(error)}`);
    return null;
  }
}

let cachedEnginePluginStorage: ProjectStorage | null = null;
/** The load concurrent callers share until it settles. */
let pendingEnginePluginStorage: Promise<ProjectStorage> | null = null;

/** False for the empty fallback, a catalog whose content failed to read, or any load not kept; a later call retries. */
export function isCachedEnginePluginStorage(storage: ProjectStorage): boolean {
  return storage === cachedEnginePluginStorage;
}

/**
 * Mount the bundled plugin catalog once per editor session after a successful
 * index load, even one listing no plugins; file parts are fetched on demand,
 * never as archives.
 */
export async function ensureEnginePluginStorage(options?: {
  fetch?: typeof fetch;
  baseUrl?: string;
}): Promise<ProjectStorage> {
  if (cachedEnginePluginStorage) return cachedEnginePluginStorage;
  pendingEnginePluginStorage ??= loadEnginePluginCatalog({
    fetch: options?.fetch ?? fetch.bind(globalThis),
    baseUrl: options?.baseUrl ?? import.meta.env.BASE_URL,
  }).then((storage) => {
    if (!storage) return emptyEnginePluginStorage();
    cachedEnginePluginStorage = storage;
    return storage;
  }).finally(() => {
    pendingEnginePluginStorage = null;
  });
  return pendingEnginePluginStorage;
}
