import { useSyncExternalStore } from "react";
import { Trash2Icon } from "lucide-react";
import { BREAKPOINT_PAUSE_CODE } from "@haptic/bridge";
import {
  PanelFrame,
  ShortcutKeys,
  WindowedList,
  useListRowHeight,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { Empty, EmptyDescription, EmptyTitle } from "@haptic/ui/components/empty";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { useBreakpointStore } from "../context/breakpoints-context";
import { useKeybindChord } from "../context/keybind-context";
import { usePlay } from "../context/play-context";
import { IconActionButton } from "../components/icon-action-button";
import { describeBreakpointSettings } from "../lib/breakpoint-settings";
import { useDebugEntryAssetName } from "../lib/debug-entry-asset-name";
import type { BreakpointEntry } from "../services/breakpoint-store";

const NO_BREAKPOINTS: readonly BreakpointEntry[] = [];
const unsubscribed = () => () => {};
const noBreakpoints = () => NO_BREAKPOINTS;

/**
 * Every node breakpoint of the project, including those in assets that are not open: switch one
 * on or off, remove it, or open its node. Set them from a node's menu or the Toggle Breakpoint key.
 */
export function BreakpointsPanel() {
  const store = useBreakpointStore();
  const breakpoints = useSyncExternalStore(store?.subscribe ?? unsubscribed, store?.list ?? noBreakpoints);
  const { openSessionSource } = usePlay();
  const assetNameOf = useDebugEntryAssetName();
  const rowHeight = useListRowHeight();
  const toggleChord = useKeybindChord("graph.toggleBreakpoint");
  const anyEnabled = breakpoints.some((entry) => entry.enabled);
  const anyDisabled = breakpoints.some((entry) => !entry.enabled);

  return (
    <PanelFrame
      data-testid="breakpoints-panel"
      toolbar={
        <>
          <Button size="sm" variant="outline" disabled={!anyDisabled} onClick={() => store?.setAllEnabled(true)}>
            Enable All
          </Button>
          <Button size="sm" variant="outline" disabled={!anyEnabled} onClick={() => store?.setAllEnabled(false)}>
            Disable All
          </Button>
          <Button size="sm" variant="outline" disabled={breakpoints.length === 0} onClick={() => store?.removeAll()}>
            Remove All
          </Button>
        </>
      }
    >
      {breakpoints.length === 0 ? (
        <Empty>
          <EmptyTitle>No Breakpoints</EmptyTitle>
          <EmptyDescription>
            Add one from a node&apos;s menu in a Class graph, a Scene Script, a Behaviour Tree or a State Machine
            {toggleChord ? <>, or select the node and press <ShortcutKeys chord={toggleChord} /></> : null}.
            A Simulation or Play stops at the end of the tick that reaches it. Edit Breakpoint in the same menu
            adds a condition or a hit count.
          </EmptyDescription>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1 pb-1">
          <WindowedList itemCount={breakpoints.length} rowHeight={rowHeight}>
            {(index) => {
              const entry = breakpoints[index]!;
              const { graphName, nodeTitle, pinName } = entry.label;
              const assetName = assetNameOf(entry);
              const settings = describeBreakpointSettings(entry, pinName);
              return (
                <div className="flex h-full items-center gap-1 border-b border-border px-2" data-testid="breakpoint-row">
                  <Checkbox
                    checked={entry.enabled}
                    aria-label={`${nodeTitle} Enabled`}
                    onCheckedChange={(enabled) => store?.setEnabled(entry, enabled === true)}
                  />
                  <Button
                    variant="ghost"
                    size="touch"
                    className="min-w-0 flex-1 justify-start gap-2 px-1.5 font-normal"
                    title={`${assetName} › ${graphName} › ${nodeTitle}${settings ? ` (${settings})` : ""}`}
                    onClick={() => void openSessionSource({
                      severity: "info",
                      code: BREAKPOINT_PAUSE_CODE,
                      message: "Breakpoint",
                      assetGuid: entry.assetGuid,
                      graphId: entry.graphId,
                      nodeId: entry.nodeId,
                    })}
                  >
                    <span className="truncate">{nodeTitle}</span>
                    {settings ? <span className="max-w-48 shrink-0 truncate text-xs" data-testid="breakpoint-row-settings">{settings}</span> : null}
                    <span className="truncate text-xs text-muted-foreground">{assetName} › {graphName}</span>
                  </Button>
                  <IconActionButton
                    label="Remove Breakpoint"
                    variant="ghost"
                    size="touch-icon"
                    onClick={() => store?.remove(entry)}
                  >
                    <Trash2Icon />
                  </IconActionButton>
                </div>
              );
            }}
          </WindowedList>
        </ScrollArea>
      )}
    </PanelFrame>
  );
}
