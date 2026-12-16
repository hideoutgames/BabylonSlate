export type PlayCursorController = {
  setVisible(visible: boolean): void;
  notePointer(pointerType: string, x: number, y: number): void;
  dispose(): void;
};

/**
 * The canvas's top-left corner in the coordinates of the ring's containing
 * block, so a canvas-relative touch point lands on the ring's `left`/`top`.
 * The canvas is often smaller than its parent and centred (letterboxed Play
 * overlay, flex-centred player root), and the player root is not positioned,
 * so the ring resolves against the viewport. Measured on every placement:
 * the canvas is resized and re-centred between touches.
 */
function ringOffset(ring: HTMLElement, canvas: HTMLCanvasElement): { left: number; top: number } {
  const canvasRect = canvas.getBoundingClientRect();
  const origin = ring.offsetParent;
  // offsetParent falls back to an unpositioned body (or table cell); those are not containing blocks.
  const position = origin instanceof HTMLElement ? getComputedStyle(origin).position : "";
  if (origin instanceof HTMLElement && position !== "" && position !== "static") {
    const originRect = origin.getBoundingClientRect();
    return {
      left: canvasRect.left - originRect.left - origin.clientLeft + origin.scrollLeft,
      top: canvasRect.top - originRect.top - origin.clientTop + origin.scrollTop,
    };
  }
  // The initial containing block sits at the document origin.
  return { left: canvasRect.left + window.scrollX, top: canvasRect.top + window.scrollY };
}

/**
 * Play cursor: CSS `none` by default. Show Cursor restores the OS cursor
 * for mouse, and a geometric ring for touch (no artwork).
 */
export function attachPlayCursor(canvas: HTMLCanvasElement): PlayCursorController {
  let visible = false;
  let pointerType = "mouse";
  let lastX = 0;
  let lastY = 0;
  const parent =
    typeof document !== "undefined" ? canvas.parentElement : null;
  const ring =
    parent && typeof document !== "undefined"
      ? document.createElement("div")
      : null;
  if (ring && parent) {
    ring.setAttribute("data-play-cursor", "touch");
    ring.style.position = "absolute";
    ring.style.width = "20px";
    ring.style.height = "20px";
    ring.style.margin = "0";
    ring.style.border = "2px solid #fff";
    ring.style.borderRadius = "50%";
    ring.style.boxSizing = "border-box";
    ring.style.pointerEvents = "none";
    ring.style.transform = "translate(-50%, -50%)";
    ring.style.boxShadow = "0 0 0 1px #000";
    ring.style.display = "none";
    parent.appendChild(ring);
  }

  const sync = () => {
    const touch = pointerType === "touch";
    if (canvas.style) {
      canvas.style.cursor = visible && !touch ? "default" : "none";
    }
    if (!ring) return;
    if (visible && touch) {
      // Shown before measuring: a `display: none` element has no offsetParent.
      ring.style.display = "block";
      const at = ringOffset(ring, canvas);
      ring.style.left = `${at.left + lastX}px`;
      ring.style.top = `${at.top + lastY}px`;
    } else {
      ring.style.display = "none";
    }
  };

  if (canvas.style) {
    canvas.style.cursor = "none";
  }
  sync();

  return {
    setVisible(next) {
      visible = next === true;
      sync();
    },
    notePointer(type, x, y) {
      if (type) pointerType = type;
      lastX = x;
      lastY = y;
      sync();
    },
    dispose() {
      ring?.remove();
      if (canvas.style) {
        canvas.style.cursor = "";
      }
    },
  };
}
