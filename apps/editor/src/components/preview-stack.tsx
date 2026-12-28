import type { ReactNode } from "react";

/**
 * A Preview window's toolbar over its picture. The picture keeps room for its two zoom buttons, so in a window too
 * short for that and a wrapped toolbar the window scrolls rather than laying the buttons over the toolbar.
 */
export function PreviewStack({ toolbar, children }: { toolbar: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      {toolbar}
      <div
        className="relative flex min-h-[calc(var(--touch-control,1.75rem)*2+2.5rem)] flex-1 flex-col"
        data-testid="preview-picture"
      >
        {children}
      </div>
    </div>
  );
}
