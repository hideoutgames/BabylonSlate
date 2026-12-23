import type { IDockviewPanelProps } from "dockview-react";
import { useState } from "react";
import { CircleXIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyDescription, EmptyTitle } from "@haptic/ui/components/empty";
import { cn } from "@haptic/ui/lib/utils";
import {
  PanelFrame,
  SelectableText,
  WindowedList,
  useListRowHeight,
} from "@haptic/editor-kit";
import { useOutputLog, useOutputLogWindow } from "../context/play-context";
import { IconActionButton } from "../components/icon-action-button";
import { MessageDetails } from "../components/message-details";
import { parseOutputLogLine } from "../lib/output-log-line";
import { useDockPanelShown } from "../lib/use-dock-panel-shown";
import { useFollowOutput } from "../lib/use-follow-output";

export function OutputLogPanel({ api }: IDockviewPanelProps) {
  useOutputLogWindow(useDockPanelShown(api));
  const { lines, clear } = useOutputLog();
  const rowHeight = useListRowHeight();
  const { endRef } = useFollowOutput(lines);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<string | null>(null);
  const selected = selectedMessage && lines.includes(selectedMessage) ? selectedMessage : null;
  return (
    <PanelFrame data-testid="output-log-panel">
      <div className={cn("flex", lines.length === 0 ? "min-h-full" : "h-full min-h-0")}>
        {lines.length === 0 ? (
          <Empty>
            <EmptyTitle>No Log Output</EmptyTitle>
            <EmptyDescription>Engine and Play messages appear here.</EmptyDescription>
          </Empty>
        ) : (
          // The rows scroll in their own area, so only those in view mount and the details below stay in reach.
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
            <ScrollArea className="min-h-0 flex-1 py-1">
              <WindowedList itemCount={lines.length} rowHeight={rowHeight}>
                {(index) => {
                  const line = lines[index] ?? "";
                  const entry = parseOutputLogLine(line);
                  const isSelected = selected !== null && selectedIndex === index && lines[index] === selected;
                  return (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid="output-log-line"
                      data-severity={entry.severity}
                      aria-pressed={isSelected}
                      className={cn(
                        "h-full min-h-0 w-full justify-start gap-2 rounded-none px-2 font-mono text-[11px] font-normal touch-pan-y",
                        index % 2 === 1 && "bg-list-stripe",
                        entry.severity === "error" && "bg-destructive/6 text-destructive hover:bg-destructive/10 hover:text-destructive",
                        entry.severity === "warning" && "bg-(--warning)/8 text-(--warning) hover:bg-(--warning)/12 hover:text-(--warning)",
                        isSelected && "bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground",
                      )}
                      onClick={() => {
                        setSelectedIndex(index);
                        setSelectedMessage(line);
                      }}
                    >
                      {entry.severity === "error" ? (
                        <CircleXIcon aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
                      ) : entry.severity === "warning" ? (
                        <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-(--warning)" />
                      ) : (
                        <span aria-hidden="true" className="size-3.5 shrink-0" />
                      )}
                      {entry.source ? (
                        <span className="shrink-0 rounded-sm bg-muted px-1 font-sans text-[10px] leading-4 font-medium text-muted-foreground">
                          {entry.source}
                        </span>
                      ) : null}
                      <SelectableText className={cn("truncate", entry.severity === "info" && "text-foreground")}>
                        {entry.message}
                      </SelectableText>
                    </Button>
                  );
                }}
              </WindowedList>
              <div ref={endRef} />
            </ScrollArea>
            {selected ? <MessageDetails title="Log Details" message={selected} onClose={() => setSelectedMessage(null)} /> : null}
          </div>
        )}
        {/* Beside the rows, not above them: the window is often only a few rows high. */}
        <div className="shrink-0 p-1">
          <IconActionButton
            label="Clear"
            variant="ghost"
            size="icon-sm"
            disabled={lines.length === 0}
            onClick={() => {
              clear();
              setSelectedMessage(null);
            }}
          >
            <Trash2Icon />
          </IconActionButton>
        </div>
      </div>
    </PanelFrame>
  );
}
