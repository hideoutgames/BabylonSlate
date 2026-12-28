import { isStorageNotFound, type ProjectStorage } from "@haptic/core";
import {
  derivedDataRoot,
  isWholeGlb,
  matchModelSources,
  modelFileMayDiffer,
  storedModelSource,
  type AssetRegistry,
  type FollowModelFileOptions,
  type IndexedAsset,
  type ModelSourceEntry,
} from "@haptic/assets";
import { isProjectWritesLocked } from "./project-write-admission";

export interface ModelFilesHost {
  /** The registry of the open project, whose last scan listed the files. */
  registry(): AssetRegistry | null;
  /** Where this device keeps what it knows of the open project; null until that is bound. */
  derived(): { storage: ProjectStorage; projectGuid: string } | null;
  pushDiagnostic(line: string): void;
}

/** What following the model files of the project did. */
export interface FollowedModelFiles {
  created: IndexedAsset[];
  /** Assets that hold something else now. */
  updated: IndexedAsset[];
}

type SeenFiles = ReadonlyMap<string, string>;

const stampOf = ({ size, mtime }: ModelSourceEntry): string => `${size ?? ""}:${mtime ?? ""}`;

const seenFilesPath = (projectGuid: string): string => `${derivedDataRoot(projectGuid)}/model-files.json`;

/**
 * Model files (`.glb`) that other apps save among the project's assets: a changed one updates the Model that follows it
 * (`AssetRegistry.followModelFile`), and a new one is imported where it lies. New is what this device has not seen here
 * before, so a project opened for the first time keeps files that have always been there as they are, and a Model that
 * somebody deleted comes back only once its file is saved again.
 */
export class ProjectModelFiles {
  /** The files as they were when they were looked at last, with the project that they belong to. */
  private seen: { projectGuid: string; files: SeenFiles } | null = null;
  private running: Promise<unknown> = Promise.resolve();
  private readonly host: ModelFilesHost;

  constructor(host: ModelFilesHost) {
    this.host = host;
  }

  /** Runs after each scan of the project; one at a time. A file that cannot be imported is reported once, until it changes. */
  follow(options: FollowModelFileOptions): Promise<FollowedModelFiles> {
    const next = this.running.then(() => this.followListed(options));
    this.running = next.catch(() => {});
    return next;
  }

  private async followListed(options: FollowModelFileOptions): Promise<FollowedModelFiles> {
    const result: FollowedModelFiles = { created: [], updated: [] };
    const registry = this.host.registry(), derived = this.host.derived();
    if (!registry || !derived) return result;
    const { storage, projectGuid } = derived;
    const before = this.seen?.projectGuid === projectGuid ? this.seen.files : await readSeenFiles(storage, projectGuid);
    const seen = new Map<string, string>();
    /** No more is looked at in this run; a file that was due stays so for the next scan. */
    let stopped = false;
    for (const { file, model } of matchModelSources(registry.modelSourceFiles(), registry.list(), registry.listRoots())) {
      const stamp = stampOf(file), known = before?.get(file.path);
      const follows = model !== null && storedModelSource(model.header) !== null;
      const due = known !== stamp && (follows ? modelFileMayDiffer(file, model) : before !== null);
      if (due && stopped) {
        if (known !== undefined) seen.set(file.path, known);
        continue;
      }
      if (due) {
        try {
          const bytes = await registry.storageFor(file.rootId).readBinary(file.path);
          // One that is still being written changes again, and is looked at then.
          const notices: string[] = [];
          const followed = isWholeGlb(bytes)
            ? await registry.followModelFile(file, model?.header.guid ?? null, bytes, { ...options, onNotice: ({ message }) => notices.push(message) })
            : null;
          if (followed) {
            result.created.push(...followed.created);
            result.updated.push(...followed.updated);
            const { name } = followed.model.header;
            this.host.pushDiagnostic(followed.updated.length > 0 ? `${name} was updated from ${file.path}.` : `${file.path} was imported as ${name}.`);
            for (const notice of notices) this.host.pushDiagnostic(`${file.path}: ${notice}`);
            stopped = await this.reindexAfterRemount(registry, [...followed.created, ...followed.updated]);
          }
        } catch (error) {
          // The project takes no writes right now, or another one is open.
          if (isProjectWritesLocked(error) || this.host.derived()?.projectGuid !== projectGuid) {
            stopped = true;
            if (known !== undefined) seen.set(file.path, known);
            continue;
          }
          this.host.pushDiagnostic(`${file.path} could not be imported: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      seen.set(file.path, stamp);
    }
    if (this.host.derived()?.projectGuid !== projectGuid) return result;
    this.seen = { projectGuid, files: seen };
    if (!before || before.size !== seen.size || [...seen].some(([path, stamp]) => before.get(path) !== stamp)) {
      await storage.mkdir(derivedDataRoot(projectGuid), true);
      await storage.writeText(seenFilesPath(projectGuid), JSON.stringify(Object.fromEntries(seen)));
    }
    return result;
  }

  /** A scan that replaced the registry meanwhile may have read the files as they were before; it goes on with what is left. */
  private async reindexAfterRemount(registry: AssetRegistry, assets: readonly IndexedAsset[]): Promise<boolean> {
    const current = this.host.registry();
    if (!current || current === registry) return false;
    for (const { path } of assets) await current.reindexPath(path);
    return true;
  }
}

/** What this device saw when it last had the project open; null when it never had, or cannot tell. */
async function readSeenFiles(storage: ProjectStorage, projectGuid: string): Promise<SeenFiles | null> {
  try {
    const stored = JSON.parse(await storage.readText(seenFilesPath(projectGuid))) as Record<string, unknown>;
    return new Map(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch (error) {
    if (!isStorageNotFound(error)) console.warn("[editor] could not read which model files were seen", error);
    return null;
  }
}
