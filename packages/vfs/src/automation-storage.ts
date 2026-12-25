import type { ProjectStorage } from "@haptic/core";
import { DocumentsStorageAdapter } from "./documents-adapter";
import { getHostPlatform } from "./platform";

/** The folder of automated checks in the app's private Library data (`libraryRoot`), which a Mac reaches over USB. */
export const AUTOMATION_FOLDER = "Automation";

/**
 * Where a computer leaves check requests and reads their results: `Library/Application Support/Haptic/Automation` in
 * the iOS app. Null on every other host, which then does nothing. Every write replaces its file atomically
 * (`DocumentsStorageAdapter`), so a reader outside the app never sees half a file.
 */
export async function createAutomationStorage(): Promise<ProjectStorage | null> {
  if (getHostPlatform() !== "ios") return null;
  const storage = new DocumentsStorageAdapter({ location: "library" });
  await storage.openDocumentsProject(AUTOMATION_FOLDER);
  return storage;
}
