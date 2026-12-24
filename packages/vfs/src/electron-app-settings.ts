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

/**
 * Desktop app-settings backend over the Electron userData bridge, so Engine
 * Settings persist on desktop. Settings whose write fails stay in memory for
 * this session, and a failed read falls back to the settings this store last
 * saved or loaded. With none of those, `load` answers the defaults, and
 * `update` rejects: it would replace the settings it could not read with them.
 */
export class ElectronAppSettingsStore implements AppSettingsStore {
  private readonly bridge: ElectronUserDataBridge;
  /** The last save the bridge refused; newer than the stored file. */
  private unsaved: StoredEngineSettings | null = null;
  /** The settings this store last wrote to or read from the bridge. */
  private lastKnown: StoredEngineSettings | null = null;

  constructor(bridge: ElectronUserDataBridge) {
    this.bridge = bridge;
  }

  async load(): Promise<EngineSettings> {
    return engineSettingsSchema.parse(await this.loadStored().catch(() => ({})));
  }

  private async loadStored(): Promise<StoredEngineSettings> {
    if (this.unsaved) return this.unsaved;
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
      this.unsaved = null;
      this.lastKnown = parsed;
    } catch (error) {
      // Told once until a save works again: that one stores everything changed since.
      if (!this.unsaved) reportAppSettingsSaveFailure(error, true);
      this.unsaved = parsed;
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
