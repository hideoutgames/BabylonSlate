import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Tooltip, TooltipContent } from "@haptic/ui/components/tooltip";

/**
 * A canvas waits a second before a node or pin description, so passing over nodes or working on them does not
 * open one. The debugger's value tips (`GraphRunOverlay`) open at once.
 */
export const GRAPH_HINT_DELAY_MS = 1000;

/**
 * What a pin's tooltip says: its type, as its menu's header words it, its loading policy when it is Soft
 * (`Soft (Load On Demand)`), then its documentation, if any.
 */
export type PinHintContent = { type: string; loading?: string; description?: string };

/** The pin a hover is on, and the element its tooltip points at. */
type HintTarget = { nodeId: string; pinId: string; anchor: Element };

const HANDLE = ".react-flow__handle[data-graph-pin]";

/** A label's text, or the element itself where it has none. */
function textBounds(element: Element): DOMRect {
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  const text = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
  return text && text.width > 0 ? text : element.getBoundingClientRect();
}

function hasText(element: Element): boolean {
  return (element.textContent ?? "").trim() !== "";
}

/**
 * The script-style pin under `target`: its handle (`PinHandle`, the glyph's hit area) or its name
 * (`data-pin-label`, matched to the handle in the same `data-pin-for` or `data-pin-cell` scope). A
 * name with no text points at the handle. Default value editors are not targets.
 */
function hintTargetOf(target: EventTarget | null): HintTarget | null {
  if (!(target instanceof Element)) return null;
  const handle = target.closest(HANDLE);
  if (handle) {
    const nodeId = handle.getAttribute("data-nodeid");
    const pinId = handle.getAttribute("data-handleid");
    return nodeId && pinId ? { nodeId, pinId, anchor: handle } : null;
  }
  const label = target.closest("[data-pin-label]");
  if (!label) return null;
  const pinId = label.getAttribute("data-pin-for") ?? label.closest("[data-pin-cell]")?.getAttribute("data-pin-id");
  const nodeId = label.closest(".react-flow__node")?.getAttribute("data-id");
  if (!pinId || !nodeId) return null;
  const node = label.closest(".react-flow__node")!;
  const pinHandle = [...node.querySelectorAll(HANDLE)].find((entry) => entry.getAttribute("data-handleid") === pinId);
  if (!pinHandle) return null;
  return { nodeId, pinId, anchor: hasText(label) ? label : pinHandle };
}

function samePin(a: HintTarget | null, b: HintTarget | null): boolean {
  return Boolean(a && b && a.nodeId === b.nodeId && a.pinId === b.pinId);
}

/**
 * Every script-style pin's tooltip: its type on top, exactly as the pin's menu header words it, and
 * its documentation page's description below, when it has one. A pointer resting on a pin's glyph or
 * its name for `GRAPH_HINT_DELAY_MS` opens it; on touch a tap on the name toggles it (a tap on the
 * glyph stays tap-to-connect, and a hold stays the pin menu). It closes when the pointer leaves, on
 * any press, scroll or Escape, and never opens while a button is held (a wire or node drag). One
 * tooltip serves the whole canvas through event delegation, so no pin mounts one; it reads
 * `describe` again whenever that changes, so a wildcard that resolves while it is open updates it.
 * It never takes a press: it is inert, and a press reaches the pin under it.
 */
export function GraphPinHint({
  root,
  describe,
  side = "top",
}: {
  root: RefObject<HTMLElement | null>;
  describe: (nodeId: string, pinId: string) => PinHintContent | null;
  /** Below the pin while the debugger's value tips, which hang above it, are on. */
  side?: "top" | "bottom";
}) {
  const [target, setTarget] = useState<HintTarget | null>(null);
  const targetRef = useRef<HintTarget | null>(null);

  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: HintTarget | null = null;
    let pointerType = "mouse";

    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    };
    const close = () => {
      cancel();
      if (targetRef.current === null) return;
      targetRef.current = null;
      setTarget(null);
    };
    const open = (next: HintTarget) => {
      cancel();
      targetRef.current = next;
      setTarget(next);
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const next = hintTargetOf(event.target);
      if (!next || event.buttons !== 0) {
        if (!next || !samePin(next, targetRef.current)) close();
        return;
      }
      if (samePin(next, targetRef.current)) {
        // From the pin's glyph to its name: the same tooltip, pointing at what is hovered.
        if (next.anchor !== targetRef.current!.anchor) open(next);
        return;
      }
      if (samePin(next, pending)) return;
      close();
      pending = next;
      timer = setTimeout(() => open(next), GRAPH_HINT_DELAY_MS);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const left = hintTargetOf(event.target);
      if (!left) return;
      if (samePin(left, hintTargetOf(event.relatedTarget))) return;
      close();
    };
    const onPointerDown = (event: PointerEvent) => {
      pointerType = event.pointerType;
      // A touch tap on a pin's name toggles its tooltip on the click that follows; every other press closes it.
      if (event.pointerType === "touch" && event.target instanceof Element && event.target.closest("[data-pin-label]")) return;
      close();
    };
    const onClick = (event: MouseEvent) => {
      if (pointerType !== "touch" || event.defaultPrevented || !(event.target instanceof Element) || !event.target.closest("[data-pin-label]")) return;
      const next = hintTargetOf(event.target);
      if (!next) return;
      // The tap is the tooltip's: it neither focuses nor toggles a control.
      event.preventDefault();
      if (samePin(next, targetRef.current)) close();
      else open(next);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };

    element.addEventListener("pointerover", onPointerOver);
    element.addEventListener("pointerout", onPointerOut);
    element.addEventListener("pointerdown", onPointerDown, true);
    element.addEventListener("click", onClick);
    element.addEventListener("wheel", close, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      element.removeEventListener("pointerover", onPointerOver);
      element.removeEventListener("pointerout", onPointerOut);
      element.removeEventListener("pointerdown", onPointerDown, true);
      element.removeEventListener("click", onClick);
      element.removeEventListener("wheel", close);
      window.removeEventListener("keydown", onKeyDown);
      cancel();
      targetRef.current = null;
    };
  }, [root]);

  // A pin that leaves the canvas (its node deleted, a pin removed) takes its tooltip with it.
  const content = target && target.anchor.isConnected ? describe(target.nodeId, target.pinId) : null;
  const anchor = useMemo(() => target && ({
    getBoundingClientRect: () => target.anchor.matches(HANDLE) ? target.anchor.getBoundingClientRect() : textBounds(target.anchor),
    contextElement: target.anchor,
  }), [target]);

  return (
    <Tooltip
      open={Boolean(content)}
      disableHoverablePopup
      onOpenChange={(next) => {
        if (next || !targetRef.current) return;
        targetRef.current = null;
        setTarget(null);
      }}
    >
      {content && anchor ? (
        <TooltipContent
          anchor={anchor}
          side={side}
          className="max-w-64 flex-col items-start gap-0.5 whitespace-normal"
          data-testid="graph-pin-hint"
          data-pin-id={target!.pinId}
        >
          {/* The header style of menus (`DropdownMenuLabel`, the pin menu's type header). */}
          <span data-pin-hint-type="" className="font-medium text-muted-foreground">{content.type}</span>
          {content.loading ? <span data-pin-hint-loading="" className="text-muted-foreground">{content.loading}</span> : null}
          {content.description ? <span data-pin-hint-description="">{content.description}</span> : null}
        </TooltipContent>
      ) : null}
    </Tooltip>
  );
}
