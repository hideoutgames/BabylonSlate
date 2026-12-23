import { Preferences } from "@capacitor/preferences";
import {
  engineSettingsSchema,
  parseStoredEngineSettings,
  type AppSettingsStore,
  type AppSettingsMutation,
  type EngineSettings,
  type StoredEngineSettings,
  runSerializedAppSettingsUpdate,
} from "./app-settings";

const KEY = "haptic:engine-settings";

/**
 * Capacitor Preferences-backed Engine Settings (iPad / Android).
 */
export class PreferencesAppSettingsStore implements AppSettingsStore {
  async load(): Promise<EngineSettings> {
    return engineSettingsSchema.parse(await this.loadStored());
  }

  private async loadStored(): Promise<StoredEngineSettings> {
    // A failed native read propagates, so an update cannot replace stored
    // settings with defaults. Unreadable stored JSON is unrecoverable: start
    // from defaults so the next update replaces it.
    const { value } = await Preferences.get({ key: KEY });
    if (!value) return {};
    try {
      return parseStoredEngineSettings(JSON.parse(value));
    } catch {
      return {};
    }
  }

  async save(settings: StoredEngineSettings): Promise<void> {
    const parsed = parseStoredEngineSettings(settings);
    await Preferences.set({ key: KEY, value: JSON.stringify(parsed) });
  }

  update(mutate: AppSettingsMutation): Promise<EngineSettings> {
    return runSerializedAppSettingsUpdate(
      () => this.loadStored(),
      (settings) => this.save(settings),
      mutate,
    );
  }
}
