import {
  applyPrintHudCommand,
  nextPrintHudTimeoutMs,
  printHudRowText,
  visiblePrintHudEntries,
  type PrintHudColor,
  type PrintHudEntry,
} from "@haptic/core";

function asPrintColor(value: unknown): PrintHudColor | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return {
    x: Number(record.x) || 0,
    y: Number(record.y) || 0,
    z: Number(record.z) || 0,
    w: Number(record.w) || 0,
  };
}

export function mountPlayerPrintOverlay(parent: HTMLElement): {
  applyPrint: (command: {
    message?: unknown;
    key?: unknown;
    duration?: unknown;
    color?: unknown;
  }) => void;
  dispose: () => void;
} {
  const host = document.createElement("div");
  host.dataset.testid = "print-overlay";
  host.style.cssText =
    "position:fixed;top:3.5rem;left:12px;max-width:min(60%,40rem);max-height:50dvh;overflow:hidden;z-index:40;display:flex;flex-direction:column;align-items:flex-start;gap:2px;pointer-events:none;";
  parent.appendChild(host);

  let entries: PrintHudEntry[] = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  /** The row of each shown print: one print a tick writes one row, not the whole log. */
  const rows = new Map<string, { element: HTMLElement; entry: PrintHudEntry }>();

  const render = () => {
    const now = Date.now();
    const visible = visiblePrintHudEntries(entries, now);
    const shown = new Set(visible.map((entry) => entry.key));
    for (const [key, row] of rows) {
      if (shown.has(key)) continue;
      row.element.remove();
      rows.delete(key);
    }
    visible.forEach((entry, index) => {
      let row = rows.get(entry.key);
      if (!row) {
        const element = document.createElement("div");
        // Matches the editor's Play print log: newest first, shadowed lines, no box over the game.
        element.style.cssText =
          "flex-shrink:0;max-width:100%;overflow-wrap:anywhere;font:500 13px/18px ui-sans-serif,system-ui,sans-serif;text-shadow:0 1px 2px rgba(0,0,0,0.8);";
        rows.set(entry.key, (row = { element, entry }));
        element.style.color = entry.color;
        element.textContent = printHudRowText(entry.message);
      } else if (row.entry !== entry) {
        if (row.entry.color !== entry.color) row.element.style.color = entry.color;
        if (row.entry.message !== entry.message) row.element.textContent = printHudRowText(entry.message);
        row.entry = entry;
      }
      const place = host.children[index] ?? null;
      if (place !== row.element) host.insertBefore(row.element, place);
    });
    host.hidden = visible.length === 0;
    if (timeout !== undefined) {
      clearTimeout(timeout);
      timeout = undefined;
    }
    const delay = nextPrintHudTimeoutMs(entries, now);
    if (delay !== null) {
      timeout = setTimeout(render, delay);
    }
  };

  return {
    applyPrint: (command) => {
      entries = applyPrintHudCommand(entries, {
        message: String(command.message ?? ""),
        key: typeof command.key === "string" ? command.key : "",
        duration:
          typeof command.duration === "number" ? command.duration : undefined,
        color: asPrintColor(command.color),
      });
      render();
    },
    dispose: () => {
      if (timeout !== undefined) clearTimeout(timeout);
      host.remove();
    },
  };
}
