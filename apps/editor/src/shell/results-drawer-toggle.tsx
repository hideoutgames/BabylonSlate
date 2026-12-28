import { useSyncExternalStore } from "react";
import type { IDockviewHeaderActionsProps } from "dockview-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { IconActionButton } from "../components/icon-action-button";
import { drawerCollapsed, drawerCollapsible, subscribeDrawers, toggleDrawer, type DrawerDock, type DrawerGroup } from "./results-drawer";

/** At the end of the tabs of a group with a results window: opens or collapses it, where the group can shrink (`useResultsDrawer`). */
export function ResultsDrawerToggle({ group, containerApi }: IDockviewHeaderActionsProps) {
  const collapsed = useSyncExternalStore(subscribeDrawers, () => drawerCollapsed(group));
  const collapsible = useSyncExternalStore(subscribeDrawers, () => drawerCollapsible(group));
  if (collapsed === undefined || !collapsible) return null;
  return (
    <IconActionButton
      label={collapsed ? "Expand" : "Collapse"}
      size="icon-sm"
      variant="ghost"
      aria-expanded={!collapsed}
      className="dock-drawer-toggle"
      data-testid="results-drawer-toggle"
      onClick={() => toggleDrawer(containerApi as unknown as DrawerDock, group as unknown as DrawerGroup)}
    >
      {collapsed ? <ChevronUpIcon /> : <ChevronDownIcon />}
    </IconActionButton>
  );
}
