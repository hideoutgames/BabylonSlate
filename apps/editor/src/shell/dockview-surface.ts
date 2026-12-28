import type { DockFocusPlace } from "./dock-focus-place";

export type DockviewSurface =
  | "default"
  | "design"
  | "landscape"
  | "foliage"
  | "script"
  | "timeline";

export type PreFocusSnapshot = {
  layout: Record<string, unknown>;
  surface: DockviewSurface;
  /** Where the keyboard focus was before Focus, and what has it instead while its window is closed. */
  place?: DockFocusPlace | null;
  standIn?: HTMLElement;
};

export function dockviewApiKey(
  documentId: string,
  surface: DockviewSurface = "default",
): string {
  return surface === "default" ? documentId : `${documentId}::${surface}`;
}

const DOCKVIEW_SURFACES: readonly DockviewSurface[] = [
  "default",
  "design",
  "landscape",
  "foliage",
  "script",
  "timeline",
];

export function dockviewApiKeysForDocument(documentId: string): string[] {
  return DOCKVIEW_SURFACES.map((surface) => dockviewApiKey(documentId, surface));
}

/** Each surface key of a renamed document paired with the same surface's new key. */
export function dockviewApiKeyPairs(
  oldId: string,
  newId: string,
): Array<readonly [string, string]> {
  return DOCKVIEW_SURFACES.map(
    (surface) => [dockviewApiKey(oldId, surface), dockviewApiKey(newId, surface)] as const,
  );
}
