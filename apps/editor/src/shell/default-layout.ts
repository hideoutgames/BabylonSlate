import { Orientation, type DockviewApi } from "dockview-react";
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
    // A window `rebuildDefaultLayout` kept stays where it is.
    const panel = api.getPanel(def.id) ?? api.addPanel({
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

/**
 * Replaces a live dock's windows with the kind's default layout. An open
 * primary window stays mounted: a Scene's Viewport keeps its Engine view and
 * loaded scene when a Scene mode change reaches a mode never laid out.
 */
export function rebuildDefaultLayout(
  api: DockviewApi,
  kind: DockviewDocumentKind,
  options?: DockWindowOptions,
): void {
  const primaryId = primaryDockPanel(kind, options);
  const primary = api.getPanel(primaryId);
  if (!primary) {
    api.clear();
  } else {
    const { width, height } = api;
    api.fromJSON({
      grid: {
        root: {
          type: "branch",
          size: height,
          data: [{
            type: "leaf",
            size: width,
            data: { id: primary.group.id, views: [primaryId], activeView: primaryId },
          }],
        },
        width,
        height,
        orientation: Orientation.HORIZONTAL,
      },
      panels: { [primaryId]: primary.toJSON() },
    }, { reuseExistingPanels: true });
  }
  createDefaultLayoutForKind(api, kind, options);
}
