import {
  engineSettingsSchema,
  parseStoredEngineSettings,
  type AppSettingsStore,
  type AppSettingsMutation,
  type EngineSettings,
  type StoredEngineSettings,
  runSerializedAppSettingsUpdate,
} from "../app-settings";

/**
 * In-memory app settings for tests.
 */
export class MemoryAppSettingsStore implements AppSettingsStore {
  private settings: StoredEngineSettings = {};

  async load(): Promise<EngineSettings> {
    return engineSettingsSchema.parse(this.settings);
  }

  async save(settings: StoredEngineSettings): Promise<void> {
    this.settings = parseStoredEngineSettings(settings);
  }

  update(mutate: AppSettingsMutation): Promise<EngineSettings> {
    return runSerializedAppSettingsUpdate(
      async () => this.settings,
      (settings) => this.save(settings),
      mutate,
    );
  }
}
