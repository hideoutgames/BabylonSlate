import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
  ProjectStorage,
  ProjectStorageReader,
  StorageReadOptions,
  StorageWriteOptions,
  StorageWriteResult,
} from "@haptic/core";
import { DocumentsStorageAdapter } from "./documents-adapter";
import { ScopedStorageAdapter } from "./scoped-storage-adapter";

/**
 * Composite mobile storage: durable app default tier (no picker) plus opt-in
 * external folders (iOS bookmarks or Android persisted SAF permissions).
 */
export class MobileStorageAdapter implements ProjectStorage {
  private readonly documents: DocumentsStorageAdapter;
  private readonly external = new ScopedStorageAdapter();
  private active: "documents" | "external" = "documents";
  private initialized: Promise<void> | undefined;

  constructor(documents?: DocumentsStorageAdapter) {
    this.documents = documents ?? new DocumentsStorageAdapter();
  }

  init(): Promise<void> {
    return this.initialized ??= this.external.init().then(() => {
      if (this.external.getCurrentFolder()) this.active = "external";
    });
  }

  private port(): ProjectStorage {
    return this.active === "external" ? this.external : this.documents;
  }

  async pickProjectFolder(): Promise<ProjectFolderHandle> {
    await this.init();
    const handle = await this.external.pickProjectFolder();
    this.active = "external";
    return handle;
  }

  async openDocumentsProject(name: string): Promise<ProjectFolderHandle> {
    await this.init();
    const handle = await this.documents.openDocumentsProject(name);
    this.active = "documents";
    return handle;
  }

  async openKnownFolder(
    handle: ProjectFolderHandle,
  ): Promise<ProjectFolderHandle> {
    await this.init();
    if (handle.tier === "external") {
      try {
        const opened = await this.external.openKnownFolder(handle);
        this.active = "external";
        return opened;
      } catch (error) {
        if (await this.external.needsReconnect()) this.active = "external";
        throw error;
      }
    }
    const opened = await this.documents.openKnownFolder(handle);
    this.active = "documents";
    return opened;
  }

  async listProjects(): Promise<ProjectFolderHandle[]> {
    await this.init();
    const docs = await this.documents.listProjects();
    const ext = await this.external.listProjects();
    return [...docs, ...ext];
  }

  /** App storage projects only: a chosen folder is read once it is opened. */
  async readStoredManifest(handle: ProjectFolderHandle): Promise<string> {
    await this.init();
    return this.documents.readStoredManifest(handle);
  }

  /** Deletes a project in app storage; a chosen folder is never deleted. */
  async deleteProject(handle: ProjectFolderHandle): Promise<void> {
    await this.init();
    if (handle.tier !== "documents") {
      throw new Error("A project in a chosen folder cannot be deleted");
    }
    await this.documents.deleteProject(handle);
  }

  getCurrentFolder(): ProjectFolderHandle | null {
    return this.port().getCurrentFolder();
  }

  async releaseFolder(): Promise<void> {
    await this.init();
    await this.port().releaseFolder();
  }

  async needsReconnect(): Promise<boolean> {
    await this.init();
    if (this.active !== "external") return false;
    return (await this.external.needsReconnect?.()) ?? false;
  }

  async reconnectFolder(validate?: (candidate: ProjectStorage) => Promise<void>): Promise<ProjectFolderHandle> {
    await this.init();
    const handle = await this.external.reconnectFolder(validate);
    this.active = "external";
    return handle;
  }

  async readText(path: string, options?: StorageReadOptions): Promise<string> {
    await this.init();
    return this.port().readText(path, options);
  }

  async withReadScope<T>(operation: (storage: ProjectStorageReader) => Promise<T>): Promise<T> {
    await this.init();
    const storage = this.port();
    return storage.withReadScope ? storage.withReadScope(operation) : operation(storage);
  }

  async writeText(path: string, data: string, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    await this.init();
    return this.port().writeText(path, data, options);
  }

  getReadMetrics() { return this.port().getReadMetrics?.() ?? { operations: 0, fullReads: 0, rangeReads: 0, requestedBytes: 0, actualBytesRead: 0 }; }
  get hasStrongSourceRevisions() { return this.port().hasStrongSourceRevisions === true; }
  get speculativeRangeReads() { return this.port().speculativeRangeReads === true; }

  async readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string, options?: StorageReadOptions) {
    await this.init();
    return this.port().readBinaryRange(path, offset, length, expectedRevision, options);
  }

  async readBinary(path: string, options?: StorageReadOptions): Promise<Uint8Array> {
    await this.init();
    return this.port().readBinary(path, options);
  }

  async writeBinary(path: string, data: Uint8Array, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    await this.init();
    return this.port().writeBinary(path, data, options);
  }

  async exists(path: string): Promise<boolean> {
    await this.init();
    return this.port().exists(path);
  }

  async readdir(path: string): Promise<DirEntry[]> {
    await this.init();
    return this.port().readdir(path);
  }

  /** The bound tier's staged write files; none where that tier cannot list them. */
  async listStagedWrites(path: string): Promise<DirEntry[]> {
    await this.init();
    const port = this.port();
    return port.listStagedWrites ? port.listStagedWrites(path) : [];
  }

  async mkdir(path: string, recursive?: boolean): Promise<void> {
    await this.init();
    return this.port().mkdir(path, recursive);
  }

  async remove(path: string): Promise<void> {
    await this.init();
    return this.port().remove(path);
  }

  async stat(path: string): Promise<FileStat> {
    await this.init();
    return this.port().stat(path);
  }
}
