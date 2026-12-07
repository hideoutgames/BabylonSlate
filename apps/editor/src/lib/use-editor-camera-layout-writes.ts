import { useEffect, useRef } from "react";
import { attachLifecyclePause } from "@haptic/render/lifecycle-pause";
import { useDocumentActions } from "../context/document-context";
import { usePlay } from "../context/play-context";

/** How long after the editor camera last moved its pose is written to `layout.json`. */
export const EDITOR_CAMERA_WRITE_DELAY_MS = 3000;

/**
 * Keeps `layout.json`'s remembered editor cameras current without a Save All, so a camera-only change survives a
 * reload, a closed tab or app, or a crash: a write `EDITOR_CAMERA_WRITE_DELAY_MS` after the camera last moved, at
 * once when a viewport releases its camera (tab or document closed, remount), and when the page is hidden or
 * unloading (`pagehide`, hidden visibility, the native app going inactive). `writeEditorCameras` writes only a
 * changed pose and never while the project's writes are blocked; no write starts while Play runs or prepares.
 */
export function useEditorCameraLayoutWrites(): void {
  const { subscribeEditorCameraActivity, writeEditorCameras } = useDocumentActions();
  const { playing, preparing } = usePlay();
  const blockedRef = useRef(playing || preparing);
  blockedRef.current = playing || preparing;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (!blockedRef.current) void writeEditorCameras();
    };
    const unsubscribe = subscribeEditorCameraActivity((activity) => {
      if (activity === "released") {
        write();
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(write, EDITOR_CAMERA_WRITE_DELAY_MS);
    });
    window.addEventListener("pagehide", write);
    const detachPause = attachLifecyclePause((hidden) => {
      if (hidden) write();
    });
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", write);
      detachPause();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [subscribeEditorCameraActivity, writeEditorCameras]);
}
