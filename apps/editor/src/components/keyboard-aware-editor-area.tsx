import { forwardRef, useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes } from "react";
import { cn } from "@haptic/ui/lib/utils";
import { REVEAL_CARET_EVENT, useOnScreenKeyboardInset } from "../shell/use-on-screen-keyboard-inset";

/**
 * A full-page editor's column (a code editor and its touch key bar) that keeps
 * its content inside the part of the screen the on-screen keyboard leaves
 * visible: while the keyboard is open it pads its bottom up to the keyboard's
 * top edge (and its top below a visual viewport the browser scrolled down),
 * then asks the focused editor to reveal its caret. Measured against its own
 * box, so a container that already ends above the keyboard is not shrunk
 * twice. Its children stay ordinary flex items: nothing is fixed-positioned.
 */
export const KeyboardAwareEditorArea = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function KeyboardAwareEditorArea({ className, style, children, ...props }, forwarded) {
    const keyboard = useOnScreenKeyboardInset();
    const own = useRef<HTMLDivElement | null>(null);
    const ref = useCallback((element: HTMLDivElement | null) => {
      own.current = element;
      if (typeof forwarded === "function") forwarded(element);
      else if (forwarded) forwarded.current = element;
    }, [forwarded]);
    const [padding, setPadding] = useState({ top: 0, bottom: 0 });

    useLayoutEffect(() => {
      const element = own.current;
      if (!element || keyboard.bottom === 0) {
        setPadding((last) => last.top === 0 && last.bottom === 0 ? last : { top: 0, bottom: 0 });
        return;
      }
      // Padding does not move the box's own edges, so measuring it again never feeds back.
      const box = element.getBoundingClientRect();
      const keyboardTop = window.innerHeight - keyboard.bottom;
      const next = {
        top: Math.max(0, Math.round(keyboard.top - box.top)),
        bottom: Math.max(0, Math.round(box.bottom - keyboardTop)),
      };
      setPadding((last) => last.top === next.top && last.bottom === next.bottom ? last : next);
    }, [keyboard]);

    // Once the new size is laid out, the focused editor scrolls its caret back into view.
    useLayoutEffect(() => {
      const element = own.current;
      if (!element) return;
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
          const focused = document.activeElement;
          if (focused instanceof HTMLElement && element.contains(focused)) {
            focused.dispatchEvent(new Event(REVEAL_CARET_EVENT, { bubbles: true }));
          }
        });
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }, [padding]);

    const open = padding.top > 0 || padding.bottom > 0;
    return (
      <div
        ref={ref}
        className={cn("flex min-h-0 flex-1 flex-col", className)}
        style={open ? { ...style, paddingTop: padding.top || undefined, paddingBottom: padding.bottom || undefined } : style}
        data-keyboard-open={open ? "" : undefined}
        {...props}
      >
        {children}
      </div>
    );
  },
);
