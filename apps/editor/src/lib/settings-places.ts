/** Where a Settings dialog was left: its page and how far that page was scrolled. */
export interface SettingsPlace {
  page: string;
  scrollTop: number;
}

/** In memory only, so every place lasts as long as this window and a reload starts fresh. */
const places = new Map<string, SettingsPlace>();

/** Whose place it is: Engine Settings has one, Project Settings one per project. */
export function settingsPlaceOwner(scope: "engine" | "project", projectGuid: string | null): string {
  return scope === "engine" ? "engine" : `project:${projectGuid ?? ""}`;
}

export function rememberedSettingsPlace(owner: string): SettingsPlace | undefined {
  return places.get(owner);
}

export function rememberSettingsPlace(owner: string, place: SettingsPlace): void {
  places.set(owner, place);
}

/** For tests, which share this module's memory. */
export function forgetSettingsPlaces(): void {
  places.clear();
}
