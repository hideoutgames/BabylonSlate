import type { ReactNode } from "react";
import { cn } from "@haptic/ui/lib/utils";
import { useScrollMemory, type ScrollMemoryBinding } from "./use-scroll-memory";

export interface PanelFrameProps {
  title?: string;
  toolbar?: ReactNode;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
  /** Remembers the body's scroll offset per view key (`useScrollMemory`). */
  scrollMemory?: ScrollMemoryBinding;
}

export function PanelFrame({
  title,
  toolbar,
  children,
  className,
  "data-testid": testId,
  scrollMemory,
}: PanelFrameProps) {
  const scrollRef = useScrollMemory(scrollMemory?.memory ?? null, scrollMemory?.key ?? null);
  const showHeader = Boolean(title || toolbar);
  return (
    <section
      className={cn("flex h-full min-h-0 flex-col bg-sidebar", className)}
      data-testid={testId}
    >
      {showHeader ? (
        <header
          className={cn(
            "flex min-h-[var(--chrome-row,28px)] shrink-0 items-center gap-1 px-2 pb-1",
            title ? "justify-between" : "justify-end",
          )}
        >
          {title ? (
            <h2 className="truncate text-sm font-medium">{title}</h2>
          ) : null}
          {toolbar ? (
            <div className="flex shrink-0 items-center gap-1">{toolbar}</div>
          ) : null}
        </header>
      ) : null}
      {/* `relative` keeps the rows' hidden descriptions (positioned) in this scroll area: outside it they made the dock view
          scrollable past the panel's end, onto an empty window. */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain touch-pan-y">
        {children}
      </div>
    </section>
  );
}
