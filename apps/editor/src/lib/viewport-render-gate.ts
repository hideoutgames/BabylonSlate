import type { QualityOverrides } from "@haptic/core";
import { subscribeAppSettings } from "../context/app-settings-context";
import { editorQuiet } from "./editor-quiet";

const BLOCKING_OVERLAY_SELECTOR = [
  '[data-slot="dialog-overlay"]',
  '[data-slot="alert-dialog-overlay"]',
  '[data-slot="sheet-overlay"]',
].join(",");

const OVERLAY_MUTATION_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["data-open", "data-closed", "hidden", "data-slot"],
};

type ViewportRenderTarget = {
  setVisible: (value: boolean) => void;
  setObstructed: (value: boolean) => void;
  setFrameCap: (fps: number) => void;
  setIdleHalfRate: (enabled: boolean) => void;
};

type LiveEngineSettingsTarget = {
  scheduler?: { setFrameCap: (fps: number) => void; setIdleHalfRate: (enabled: boolean) => void };
  setLocalQualityOverrides?: (overrides: QualityOverrides) => void;
  setPostProcessingEnabled?: (enabled: boolean) => void;
  setSelectionWarmUpLimit?: (bytes: number | null) => void;
  setAudioBudget?: (bytes: number, enabled: boolean) => void;
  setMaxVoices?: (maxVoices: number) => void;
};

export type LiveEngineSettings = {
  viewportFrameCap?: number;
  viewportIdleHalfRate?: boolean;
  /** Absent, each follows this device's Scalability. */
  editorResolutionScale?: number;
  editorPostProcessing?: boolean;
  editorTextureByteBudget?: number;
  editorTextureLodEnabled?: boolean;
  editorTextureLodQuality?: number;
  selectionWarmUpUncapped?: boolean;
  selectionWarmUpLimitMb?: number;
  audioBudgetEnabled?: boolean;
  audioByteCeiling?: number;
  audioMaxVoices?: number;
};

/** This device's rendering overrides of its Scalability: the same local baseline for the renderer and console readback. */
export function localRenderingQualityOverrides({ editorResolutionScale: scale, editorTextureByteBudget: byteBudget }: LiveEngineSettings): QualityOverrides {
  return {
    ...(scale === undefined ? {} : { resolution: { scale } }),
    ...(byteBudget === undefined ? {} : { textures: { byteBudget } }),
  };
}

/**
 * Apply local Engine Settings that must take effect without writing a scene. `applyFrameCap: false` (a Play view)
 * leaves the view's pacing alone: neither the Viewport Frame Cap nor Half Rate When Idle applies to it.
 */
export function applyLiveEngineSettings(
  target: LiveEngineSettingsTarget,
  settings: LiveEngineSettings,
  options?: { applyFrameCap?: boolean },
): void {
  if (options?.applyFrameCap !== false && typeof settings.viewportIdleHalfRate === "boolean") {
    target.scheduler?.setIdleHalfRate(settings.viewportIdleHalfRate);
  }
  if (
    options?.applyFrameCap !== false &&
    typeof settings.viewportFrameCap === "number" &&
    Number.isFinite(settings.viewportFrameCap) &&
    settings.viewportFrameCap > 0
  ) {
    target.scheduler?.setFrameCap(settings.viewportFrameCap);
  }
  target.setLocalQualityOverrides?.(localRenderingQualityOverrides(settings));
  target.setPostProcessingEnabled?.(settings.editorPostProcessing ?? true);
  target.setSelectionWarmUpLimit?.(settings.selectionWarmUpUncapped === false && settings.selectionWarmUpLimitMb !== undefined
    ? settings.selectionWarmUpLimitMb * 1_000_000 : null);
  if (
    typeof settings.audioByteCeiling === "number" ||
    typeof settings.audioBudgetEnabled === "boolean"
  ) {
    const bytes =
      typeof settings.audioByteCeiling === "number"
        ? settings.audioByteCeiling
        : 256 * 1024 * 1024;
    const enabled =
      typeof settings.audioBudgetEnabled === "boolean"
        ? settings.audioBudgetEnabled
        : true;
    target.setAudioBudget?.(bytes, enabled);
  }
  if (typeof settings.audioMaxVoices === "number") {
    target.setMaxVoices?.(settings.audioMaxVoices);
  }
}

export function isBlockingEditorOverlayOpen(
  root: ParentNode = document,
): boolean {
  const overlays = root.querySelectorAll(BLOCKING_OVERLAY_SELECTOR);
  for (let i = 0; i < overlays.length; i++) {
    const overlay = overlays[i];
    if (overlay && overlayIsOpen(overlay)) return true;
  }
  return false;
}

let overlayWatchers = 0;
let overlayObserver: MutationObserver | null = null;
let overlayOpen = false;

/**
 * A cached `isBlockingEditorOverlayOpen` for per-frame consumers such as the
 * preview loops. One shared observer re-queries the document only when a
 * mutation can open or close an overlay; `dispose` releases the observer with
 * its last watcher. A game covering the editor (`editorQuiet`) counts as open.
 */
export function watchBlockingEditorOverlay(): { isOpen: () => boolean; dispose: () => void } {
  if (overlayWatchers++ === 0) {
    overlayOpen = isBlockingEditorOverlayOpen();
    overlayObserver = new MutationObserver((records) => {
      if (mutationsMayAffectOverlays(records)) overlayOpen = isBlockingEditorOverlayOpen();
    });
    overlayObserver.observe(document.body, OVERLAY_MUTATION_OPTIONS);
  }
  let released = false;
  return {
    isOpen: () => overlayOpen || editorQuiet(),
    dispose: () => {
      if (released) return;
      released = true;
      if (--overlayWatchers > 0) return;
      overlayObserver?.disconnect();
      overlayObserver = null;
      overlayOpen = false;
    },
  };
}

function containsOverlay(nodes: NodeList): boolean {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node instanceof Element && (node.matches(BLOCKING_OVERLAY_SELECTOR) || node.querySelector(BLOCKING_OVERLAY_SELECTOR))) {
      return true;
    }
  }
  return false;
}

/**
 * True when a mutation batch can open, close, add or remove a blocking
 * overlay. Other editor DOM churn skips the document-wide overlay query.
 */
function mutationsMayAffectOverlays(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type === "attributes") {
      // A data-slot change can turn an element into, or out of, an overlay.
      if (record.attributeName === "data-slot") return true;
      if (record.target instanceof Element && record.target.matches(BLOCKING_OVERLAY_SELECTOR)) return true;
    } else if (containsOverlay(record.addedNodes) || containsOverlay(record.removedNodes)) {
      return true;
    }
  }
  return false;
}

/**
 * A closing overlay carries `data-closed`; an unmounted one is `hidden`.
 * `aria-hidden` is not a closed state: an open modal marks everything outside
 * its popup aria-hidden, its own backdrop included.
 */
function overlayIsOpen(el: Element): boolean {
  return !el.hasAttribute("data-closed") && !el.hasAttribute("hidden");
}

type EditorCanvasRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

type EditorViewportSize = {
  width: number;
  height: number;
};

/** True when any pixel of the canvas rect overlaps the window. */
function canvasRectIsOnScreen(
  rect: EditorCanvasRect,
  viewport: EditorViewportSize,
): boolean {
  return (
    rect.right > 0 &&
    rect.bottom > 0 &&
    rect.left < viewport.width &&
    rect.top < viewport.height
  );
}

export function canvasIsEditorVisible(
  canvas: Pick<HTMLElement, "clientWidth" | "clientHeight">,
  intersecting: boolean,
  rect?: EditorCanvasRect,
  viewport?: EditorViewportSize,
): boolean {
  if (canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return false;
  if (intersecting) return true;
  if (!rect || !viewport) return false;
  return canvasRectIsOnScreen(rect, viewport);
}

export function attachViewportRenderGate(options: {
  canvas: HTMLCanvasElement;
  scheduler: ViewportRenderTarget;
  setLocalQualityOverrides?: (overrides: QualityOverrides) => void;
  setPostProcessingEnabled?: (enabled: boolean) => void;
  setSelectionWarmUpLimit?: (bytes: number | null) => void;
  setAudioBudget?: (bytes: number, enabled: boolean) => void;
  setMaxVoices?: (maxVoices: number) => void;
}): () => void {
  const { canvas, scheduler } = options;

  const viewportSize = (): EditorViewportSize => ({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  const applyObstructed = () => {
    scheduler.setObstructed(isBlockingEditorOverlayOpen());
  };
  const applyVisible = (
    intersecting: boolean,
    rect: EditorCanvasRect = canvas.getBoundingClientRect(),
  ) => {
    scheduler.setVisible(
      canvasIsEditorVisible(canvas, intersecting, rect, viewportSize()),
    );
  };

  applyObstructed();
  applyVisible(true);

  let intersection: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    intersection = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        applyVisible(entry.isIntersecting, entry.boundingClientRect);
      }
    });
    intersection.observe(canvas);
  }

  const mutation = new MutationObserver((records) => {
    if (mutationsMayAffectOverlays(records)) applyObstructed();
  });
  mutation.observe(document.body, OVERLAY_MUTATION_OPTIONS);

  const unsubscribeSettings = subscribeAppSettings((snapshot) => {
    applyLiveEngineSettings(
      {
        scheduler,
        setLocalQualityOverrides: options.setLocalQualityOverrides,
        setPostProcessingEnabled: options.setPostProcessingEnabled,
        setSelectionWarmUpLimit: options.setSelectionWarmUpLimit,
        setAudioBudget: options.setAudioBudget,
        setMaxVoices: options.setMaxVoices,
      },
      snapshot.settings,
    );
  });

  return () => {
    intersection?.disconnect();
    mutation.disconnect();
    unsubscribeSettings();
  };
}
