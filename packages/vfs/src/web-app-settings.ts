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

const ENGINE_SETTINGS_STORAGE_KEY = "haptic:engine-settings";
const KEY = ENGINE_SETTINGS_STORAGE_KEY;

/** The last save localStorage refused, newer than anything it holds. Shared: every store of the page builds on it. */
let unsaved: StoredEngineSettings | null = null;

/**
 * Web app-settings backend. Prefers localStorage; settings whose save fails
 * stay in memory for this session, and a failed read falls back to the
 * settings this store last saved or loaded.
 */
export class WebAppSettingsStore implements AppSettingsStore {
  /** The settings this store last wrote to or read from localStorage. */
  private lastKnown: StoredEngineSettings | null = null;

  async load(): Promise<EngineSettings> {
    return engineSettingsSchema.parse(await this.loadStored());
  }

  private async loadStored(): Promise<StoredEngineSettings> {
    if (unsaved) return unsaved;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        this.lastKnown = parseStoredEngineSettings(JSON.parse(raw));
        return this.lastKnown;
      }
    } catch {
      /* fall back below */
    }
    return this.lastKnown ?? {};
  }

  async save(settings: StoredEngineSettings): Promise<void> {
    const parsed = parseStoredEngineSettings(settings);
    try {
      localStorage.setItem(KEY, JSON.stringify(parsed));
      unsaved = null;
      this.lastKnown = parsed;
    } catch (error) {
      // Told once until a save works again: that one stores everything changed since.
      if (!unsaved) reportAppSettingsSaveFailure(error, true);
      unsaved = parsed;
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
