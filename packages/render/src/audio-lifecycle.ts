import type { AudioPlaybackBackend } from "./audio-playback-backend";

/**
 * Shared by Play, the packed player, and asset previews. An interruption pauses until its "ended", or until the app is
 * active and visible again or a gesture reaches the view: iOS posts a "began" with no "ended" for an app it suspended,
 * which must not mute the session for good. A "began" that arrives after them pauses again.
 */
export function attachAudioLifecycle(
  backend: AudioPlaybackBackend,
  target: EventTarget | undefined = typeof window === "undefined" ? undefined : window,
  visibility: (EventTarget & { visibilityState: string }) | undefined =
    typeof document === "undefined" ? undefined : document,
) {
  let userPaused = false;
  let inactive = false;
  let interrupted = false;
  let waitingForGesture = false;
  const paused = () => userPaused || inactive || interrupted || waitingForGesture || visibility?.visibilityState === "hidden";
  const apply = () => backend.setPaused(paused());
  const recover = () => {
    apply();
    if (!paused()) backend.resumeContext();
  };
  const onInterruption = (event: Event) => {
    const detail = (event as CustomEvent<{ type?: string; shouldResume?: boolean }>).detail;
    if (detail?.type === "began") {
      interrupted = true;
      apply();
    } else if (detail?.type === "ended") {
      interrupted = false;
      waitingForGesture = detail.shouldResume === false;
      recover();
    }
  };
  const onAppState = (event: Event) => {
    const detail = (event as CustomEvent<{ isActive?: boolean }>).detail;
    if (typeof detail?.isActive !== "boolean") return;
    inactive = !detail.isActive;
    if (detail.isActive) interrupted = false;
    recover();
  };
  const onVisibility = () => {
    if (visibility?.visibilityState === "visible") interrupted = false;
    recover();
  };
  const onRouteChange = () => { if (!paused()) backend.resumeContext(); };
  target?.addEventListener("haptic:audiointerruption", onInterruption);
  target?.addEventListener("haptic:audioroutechange", onRouteChange);
  target?.addEventListener("haptic:appstate", onAppState);
  visibility?.addEventListener("visibilitychange", onVisibility);
  apply();

  return {
    setPaused(value: boolean) {
      userPaused = value;
      apply();
    },
    resumeFromGesture() {
      waitingForGesture = false;
      interrupted = false;
      apply();
    },
    dispose() {
      target?.removeEventListener("haptic:audiointerruption", onInterruption);
      target?.removeEventListener("haptic:audioroutechange", onRouteChange);
      target?.removeEventListener("haptic:appstate", onAppState);
      visibility?.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
