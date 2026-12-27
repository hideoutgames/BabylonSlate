import { getHostPlatform } from "./platform";

let asked = false;

/**
 * Asks the browser once per page to keep this site's storage: without it, projects in Browser Storage are the browser's
 * to clear, under disk pressure or, in Safari, after a week without a visit. Called first thing as a project there is
 * created or opened, while the user's press still counts for a browser that asks them. The browser decides, and a
 * refusal changes nothing.
 */
export function requestPersistentStorage(): void {
  if (asked || getHostPlatform() !== "web") return;
  const storage: Partial<StorageManager> | undefined = globalThis.navigator?.storage;
  if (!storage?.persist || !storage.persisted) return;
  asked = true;
  void keepStorage(storage as StorageManager).catch(() => undefined);
}

async function keepStorage(storage: StorageManager): Promise<void> {
  if (!await storage.persisted()) await storage.persist();
}
