import { readEditorCameraSessionState, type EditorCameraSessionState } from "@haptic/render/editor-camera-state";

/** Most asset guids `layout.json` remembers an editor camera for; the least recently written go first. */
export const MAX_REMEMBERED_EDITOR_CAMERAS = 200;

/**
 * The project's remembered editor cameras, by asset guid: each Scene, Scene Layer, Class, Prefab or Timeline Clip
 * viewport's pose, kept in `layout.json` (per user, ignored by source control) so a document opens where it was last
 * seen. Never scene data: writing a pose never dirties a document. Entries stay in write order, oldest first, and the
 * store keeps at most `MAX_REMEMBERED_EDITOR_CAMERAS`.
 */
export class EditorCameraMemory {
  private readonly poses = new Map<string, EditorCameraSessionState>();

  /** `layout.json`'s `editorCameras`; entries that are not a usable pose are dropped. */
  constructor(stored?: unknown) {
    if (typeof stored !== "object" || stored === null) return;
    for (const [guid, value] of Object.entries(stored)) {
      const pose = readEditorCameraSessionState(value);
      if (guid && pose) this.set(guid, pose);
    }
  }

  get(guid: string): EditorCameraSessionState | null {
    return this.poses.get(guid) ?? null;
  }

  set(guid: string, pose: EditorCameraSessionState): void {
    this.poses.delete(guid);
    this.poses.set(guid, structuredClone(pose));
    for (const oldest of this.poses.keys()) {
      if (this.poses.size <= MAX_REMEMBERED_EDITOR_CAMERAS) break;
      this.poses.delete(oldest);
    }
  }

  /** The `layout.json` field, or undefined when nothing is remembered. */
  toLayout(): Record<string, EditorCameraSessionState> | undefined {
    return this.poses.size > 0 ? Object.fromEntries(this.poses) : undefined;
  }
}
