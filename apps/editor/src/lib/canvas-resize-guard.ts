/** Hold `scene.render` this long after the last integer CSS size change. */
export const CANVAS_RESIZE_HOLD_MS = 80;

export type CanvasSize = {
  clientWidth: number;
  clientHeight: number;
};

/** Hidden dock tabs must not start a blocking load or its presentation deadline. */
export async function waitForCanvasSize(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (canvas.clientWidth > 0 && canvas.clientHeight > 0) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      observer.disconnect();
      signal.removeEventListener("abort", abort);
    };
    const check = () => {
      if (canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return;
      cleanup();
      resolve();
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    const observer = new ResizeObserver(check);
    signal.addEventListener("abort", abort, { once: true });
    try {
      observer.observe(canvas);
      check();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
  signal.throwIfAborted();
}

export type CanvasResizeGuardOptions = {
  holdMs?: number;
  onHoldChange?: (holding: boolean) => void;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (id: unknown) => void;
};

export type CanvasResizeGuard = ((canvas: CanvasSize) => void) & {
  dispose: () => void;
};

/**
 * Call `resize` when the canvas integer CSS size actually changes, then hold
 * rendering until the size has been stable for `CANVAS_RESIZE_HOLD_MS`. The
 * canvas's first size is no drag: it applies without a hold, so a loading view
 * presents its first frames at once. Nor is a canvas shown again after it had
 * no layout box (a hidden dock tab): it resizes at once, even at its old size,
 * since the view skipped every resize while hidden.
 */
export function createCanvasResizeGuard(
  resize: () => void,
  options: CanvasResizeGuardOptions = {},
): CanvasResizeGuard {
  let lastWidth = Number.NaN;
  let lastHeight = Number.NaN;
  let holding = false;
  let hidden = false;
  let timer: unknown = null;
  const holdMs = options.holdMs ?? CANVAS_RESIZE_HOLD_MS;
  const schedule =
    options.schedule ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const cancel =
    options.cancel ??
    ((id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));

  const endHold = () => {
    timer = null;
    if (!holding) return;
    holding = false;
    options.onHoldChange?.(false);
    resize();
  };

  const beginOrExtendHold = () => {
    if (!holding) {
      holding = true;
      options.onHoldChange?.(true);
    }
    if (timer != null) cancel(timer);
    timer = schedule(endHold, holdMs);
  };

  const apply = ((canvas: CanvasSize) => {
    const width = Math.floor(canvas.clientWidth);
    const height = Math.floor(canvas.clientHeight);
    if (width <= 0 || height <= 0) {
      if (!Number.isNaN(lastWidth)) hidden = true;
      return;
    }
    const shown = hidden;
    hidden = false;
    if (!shown && width === lastWidth && height === lastHeight) return;
    const first = Number.isNaN(lastWidth);
    lastWidth = width;
    lastHeight = height;
    resize();
    if (!first && !shown) beginOrExtendHold();
  }) as CanvasResizeGuard;

  apply.dispose = () => {
    if (timer == null) return;
    cancel(timer);
    timer = null;
  };

  return apply;
}
