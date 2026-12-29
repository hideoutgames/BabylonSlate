import { cloneElement, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";

type Props = Record<string, unknown>;

/**
 * The trigger props merged onto the label as Base UI merges a `render` element (the label's own
 * props win, handlers run label first, class names join), without the trigger's `data-slot`: the
 * label keeps its own (`field-label`), which settings and grid row styles select.
 */
function labelProps(trigger: Props, own: Props): Props {
  const { "data-slot": _slot, ...rest } = trigger;
  void _slot;
  const merged: Props = { ...rest, ...own };
  for (const [key, handler] of Object.entries(rest)) {
    const ownHandler = own[key];
    if (!/^on[A-Z]/.test(key) || typeof handler !== "function" || typeof ownHandler !== "function") continue;
    merged[key] = (...args: unknown[]) => {
      ownHandler(...args);
      handler(...args);
    };
  }
  merged.className = cn(rest.className as string | undefined, own.className as string | undefined);
  if (rest.style || own.style) merged.style = { ...(rest.style as object), ...(own.style as object) };
  return merged;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as { current: T | null }).current = value;
}

/**
 * Where the tooltip points: the label's text, not its box. A settings or grid label can fill a
 * whole column, and the tooltip would otherwise float over its middle.
 */
function textBounds(element: Element | null): DOMRect {
  if (!element) return new DOMRect();
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  const text = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
  return text && text.width > 0 ? text : element.getBoundingClientRect();
}

/** What a label's hint also describes: the control it names, else the row's group (a vector's three fields). */
function describedBy(label: Element | null): Element | null {
  if (!label) return null;
  const field = label.closest('[data-slot="field"]');
  const control = label instanceof HTMLLabelElement ? label.control : null;
  // A checkbox, switch or select keeps a hidden input for its form; the control is the element with the role.
  if (control) return control.getAttribute("aria-hidden") === "true" ? field?.querySelector("[role=checkbox], [role=switch], [role=combobox]") ?? null : control;
  return (label.id ? field?.querySelector(`[aria-labelledby~=${JSON.stringify(label.id)}]`) : null) ?? field;
}

/**
 * A label that explains itself in a tooltip instead of visible text: a row label or a graph node
 * title (graph pins use `GraphPinHint`). Hover shows it, and so does Tab reaching the control the label names, which
 * the hint describes for a screen reader; on touch a tap toggles it (long-press
 * stays the context menu) and does not focus or toggle the control. A dotted underline marks a
 * label that has one. The tooltip points at the label's text, never takes a press, and closes
 * when the pointer leaves the label.
 */
export function LabelHint({
  hint,
  children,
  className,
  underline = true,
  delay,
}: {
  hint: ReactNode;
  /** The label element (`FieldLabel`, `Label`, a title `span`); it becomes the trigger. */
  children: ReactElement;
  className?: string;
  /** Off for a label whose tooltip is expected, such as a graph node title. */
  underline?: boolean;
  /** Hover delay in ms; a graph canvas waits so moving across nodes does not flash tooltips. */
  delay?: number;
}) {
  const [open, setOpen] = useState(false);
  const touch = useRef(false);
  const element = useRef<Element | null>(null);
  const hintId = useId();
  const described = typeof hint === "string" ? hint : undefined;
  const link = useRef<{ label: Element; target: Element | null; text: string; said: boolean; unlink: () => void } | null>(null);
  // The control is the row's own, drawn elsewhere. A render looks for it again only when the label, the hint or the
  // control changed, or the control was given another description, which dropped this one.
  useEffect(() => {
    const label = element.current;
    const last = link.current;
    if (last && last.label === label && last.text === described &&
      (last.target ? last.target.isConnected && (last.said || last.target.getAttribute("aria-describedby")?.includes(hintId)) : !(label instanceof HTMLLabelElement))) return;
    if (!label || !described) {
      last?.unlink();
      link.current = null;
      return;
    }
    const target = describedBy(label);
    const ids = (target?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id && id !== hintId);
    const said = ids.some((id) => document.getElementById(id)?.textContent?.includes(described));
    if (target && !said) target.setAttribute("aria-describedby", [...ids, hintId].join(" "));
    if (last && last.target === target) {
      link.current = { ...last, label, text: described, said };
      return;
    }
    last?.unlink();
    // Tab's release lands on the control it reached; a click into a field opens nothing.
    const onKeyUp = (event: Event) => {
      if ((event as KeyboardEvent).key === "Tab") setOpen(true);
    };
    const onFocusOut = () => setOpen(false);
    target?.addEventListener("keyup", onKeyUp);
    target?.addEventListener("focusout", onFocusOut);
    link.current = {
      label, target, text: described, said,
      unlink: () => {
        target?.removeEventListener("keyup", onKeyUp);
        target?.removeEventListener("focusout", onFocusOut);
      },
    };
  });
  useEffect(() => () => {
    link.current?.unlink();
    link.current = null;
  }, []);
  const anchor = useMemo(() => ({
    getBoundingClientRect: () => textBounds(element.current),
    get contextElement() {
      return element.current ?? undefined;
    },
  }), []);
  return (
    <Tooltip
      open={open}
      // Presses pass through: an opening tooltip slides over its label, which on a zoomed-out
      // graph canvas is smaller than the arrow, and dragging the node by its title must still work.
      disableHoverablePopup
      onOpenChange={(next, details) => {
        // A tap toggles it below; Base UI would close it again on the same press.
        if (touch.current && details.reason === "trigger-press") return;
        setOpen(next);
      }}
    >
      <TooltipTrigger
        render={(props) => {
          const merged = labelProps(props as Props, children.props as Props);
          // Base UI positions and dismisses through the trigger's ref; the anchor reads the same element.
          const triggerRef = (props as Props).ref as Ref<Element> | undefined;
          merged.ref = (node: Element | null) => {
            element.current = node;
            assignRef(triggerRef, node);
          };
          return cloneElement(children, merged);
        }}
        data-label-hint=""
        {...(delay !== undefined ? { delay } : {})}
        className={cn(
          "cursor-help",
          underline && "underline decoration-foreground/22 decoration-dotted underline-offset-[4px]",
          className,
        )}
        onPointerDown={(event) => {
          touch.current = event.pointerType !== "mouse";
        }}
        onClick={(event) => {
          if (!touch.current) return;
          event.preventDefault();
          setOpen((current) => !current);
        }}
      />
      {described ? <span id={hintId} hidden aria-label={described} /> : null}
      <TooltipContent anchor={anchor} className="max-w-64 whitespace-normal">{hint}</TooltipContent>
    </Tooltip>
  );
}
