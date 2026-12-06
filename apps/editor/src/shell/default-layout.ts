import type { DockviewApi } from "dockview-react";
import {
  dockLayoutHostWidth,
  listDockWindows,
  primaryDockPanel,
  resolveDockInitialWidth,
  type DockviewDocumentKind,
  type DockWindowOptions,
} from "./window-catalog";

export type { DockviewDocumentKind };

/**
 * Builds a new document's windows at the dock's laid-out width, which width
 * ratios resolve against. `DockviewShell` builds only a dock laid out at a real
 * size (`dock-host-size.ts`).
 */
export function createDefaultLayoutForKind(
  api: DockviewApi,
  kind: DockviewDocumentKind,
  options?: DockWindowOptions,
): void {
  const hostWidth = dockLayoutHostWidth(api);
  const windows = listDockWindows(kind, options).filter((def) => def.openByDefault !== false);
  const primaryId = primaryDockPanel(kind, options);
  const ordered = [
    ...windows.filter((def) => def.id === primaryId),
    ...windows.filter((def) => def.id !== primaryId),
  ];
  let primary: ReturnType<DockviewApi["addPanel"]> | undefined;
  for (const def of ordered) {
    const reference = def.defaultPosition
      ? api.getPanel(def.defaultPosition.referencePanelId)
      : undefined;
    const initialWidth = resolveDockInitialWidth(
      def.defaultPosition,
      hostWidth,
    );
    const panel = api.addPanel({
      id: def.id,
      component: def.component,
      title: def.title,
      ...(reference && def.defaultPosition
        ? {
            position: {
              referencePanel: reference,
              direction: def.defaultPosition.direction,
            },
            ...(typeof initialWidth === "number" ? { initialWidth } : {}),
            initialHeight: def.defaultPosition.initialHeight,
          }
        : {}),
    });
    if (def.id === primaryId) primary = panel;
  }
  primary?.api.setActive();
}
