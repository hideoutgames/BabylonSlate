import {
  engineSettingsSchema,
  parseStoredEngineSettings,
  reportAppSettingsSaveFailure,
  type AppSettingsStore,
  type AppSettingsMutation,
  type EngineSettings,
  type StoredEngineSettings,
  runSerializedAppSettingsUpdate,
} from "./app-settings";
import type { ElectronUserDataBridge } from "./platform";

/** The last save a bridge refused, newer than the stored file. Shared: every store of the app builds on it. */
const unsavedSettings = new WeakMap<ElectronUserDataBridge, StoredEngineSettings>();

/**
 * Desktop app-settings backend over the Electron userData bridge, so Engine
 * Settings persist on desktop. Settings whose write fails stay in memory for
 * this session, and a failed read falls back to the settings this store last
 * saved or loaded. With none of those, `load` answers the defaults, and
 * `update` rejects: it would replace the settings it could not read with them.
 */
export class ElectronAppSettingsStore implements AppSettingsStore {
  private readonly bridge: ElectronUserDataBridge;
  /** The settings this store last wrote to or read from the bridge. */
  private lastKnown: StoredEngineSettings | null = null;

  constructor(bridge: ElectronUserDataBridge) {
    this.bridge = bridge;
  }

  async load(): Promise<EngineSettings> {
    return engineSettingsSchema.parse(await this.loadStored().catch(() => ({})));
  }

  private async loadStored(): Promise<StoredEngineSettings> {
    const unsaved = unsavedSettings.get(this.bridge);
    if (unsaved) return unsaved;
    let raw: string | null;
    try {
      raw = await this.bridge.readSettings();
    } catch (error) {
      if (this.lastKnown) return this.lastKnown;
      throw error;
    }
    try {
      if (raw) this.lastKnown = parseStoredEngineSettings(JSON.parse(raw));
    } catch {
      // Unreadable JSON is unrecoverable: the next update replaces it.
    }
    return this.lastKnown ?? {};
  }

  async save(settings: StoredEngineSettings): Promise<void> {
    const parsed = parseStoredEngineSettings(settings);
    try {
      await this.bridge.writeSettings(JSON.stringify(parsed));
      unsavedSettings.delete(this.bridge);
      this.lastKnown = parsed;
    } catch (error) {
      // Told once until a save works again: that one stores everything changed since.
      if (!unsavedSettings.has(this.bridge)) reportAppSettingsSaveFailure(error, true);
      unsavedSettings.set(this.bridge, parsed);
    }
  }

  update(mutate: AppSettingsMutation): Promise<EngineSettings> {
    return runSerializedAppSettingsUpdate(
      () => this.loadStored(),
      (settings) => this.save(settings),
      mutate,
    );
  }
}
