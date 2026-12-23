import { useRef, type ComponentProps, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Maximize2Icon, PanelBottomIcon, PauseIcon, PlayIcon, SkipForwardIcon, XIcon } from "lucide-react";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@haptic/ui/components/sheet";
import { Button } from "@haptic/ui/components/button";
import { Separator } from "@haptic/ui/components/separator";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import { PLAY_PANEL_HEIGHT, playPanelHeight, playTools, usePlayTools, type PlayTool } from "../lib/play-tools";
import { PLAY_TOOL_ICONS, PLAY_TOOL_LABELS } from "../lib/play-tool-visuals";
import { IconActionButton } from "./icon-action-button";

/** The half panel's top edge: drag it, or use the arrow keys, to set the height; past the largest it fills the screen. */
function PanelHeightHandle({ height }: { height: number }) {
  const dragging = useRef(false);
  const end = () => {
    if (!dragging.current) return;
    dragging.current = false;
    playTools.arrange();
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Panel Height"
      aria-valuemin={Math.round(PLAY_PANEL_HEIGHT.min * 100)}
      aria-valuemax={100}
      aria-valuenow={Math.round(height * 100)}
      tabIndex={0}
      className="group/handle relative flex h-2 shrink-0 cursor-row-resize touch-none items-center justify-center outline-none"
      data-testid="play-panel-resize"
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event: PointerEvent) => {
        if (!dragging.current) return;
        playTools.setHeight((window.innerHeight - event.clientY) / window.innerHeight);
        // Over the whole screen this handle goes, and with it the release that would end the drag.
        if (playTools.getSnapshot().fullScreen) end();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        playTools.setHeight(height + (event.key === "ArrowUp" ? PLAY_PANEL_HEIGHT.step : -PLAY_PANEL_HEIGHT.step));
        playTools.arrange();
      }}
    >
      <span className="h-[3px] w-9 rounded-full bg-foreground/15 transition-colors group-hover/handle:bg-foreground/35 group-focus-visible/handle:bg-ring" aria-hidden="true" />
    </div>
  );
}

/** A press leaves the keyboard where it is, such as in the console's command line. */
function PanelButton(props: Omit<ComponentProps<typeof IconActionButton>, "variant" | "size">) {
  return <IconActionButton {...props} variant="ghost" size="icon-sm" className="pointer-coarse:size-[var(--touch-control)]" onMouseDown={(event) => event.preventDefault()} />;
}

/**
 * A debug tool over the running game: Console, Inspector or Profiler, with tabs to the others the session offers. It
 * opens over the whole screen, where it also pauses and steps the game, or over the game's lower part, which then plays
 * on above it, takes a press on it and keeps its toolbar; it remembers which. There is no backdrop and no focus trap,
 * and only Escape or Close dismisses it, giving the game the keyboard back.
 */
export function PlayToolPanel({ tool, open, onOpenChange, status, wrapStatus = false, actions, children, className, onKeyDown, ...content }: {
  tool: PlayTool;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the tool is doing or which of its views shows, after the tabs. */
  status?: ReactNode;
  /** The status takes a line of its own in a narrow window. */
  wrapStatus?: boolean;
  /** The tool's own actions, before those of the panel. */
  actions?: ReactNode;
  children: ReactNode;
} & Omit<ComponentProps<typeof SheetContent>, "side" | "showCloseButton" | "showOverlay" | "children">) {
  const { tools, paused, ...layout } = usePlayTools();
  const { fullScreen, height } = layout;
  const shown = tools.includes(tool) ? tools : [tool];
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={false} disablePointerDismissal>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        showOverlay={false}
        // Tabs swap one tool for another in place, so nothing fades or slides.
        className={cn(
          "@container/play-panel bg-sidebar transition-none pointer-coarse:[&_[data-slot=toggle-group-item]]:min-h-[var(--touch-control)]",
          fullScreen && "data-[side=bottom]:border-t-0",
          className,
        )}
        // Only over the whole screen does it reach the safe area at the top, which the sheet's own padding would keep.
        style={{ height: playPanelHeight(layout), paddingTop: fullScreen ? "calc(var(--safe-top) + 4px)" : 0 }}
        bodyClassName="gap-0 overflow-hidden"
        data-tool={tool}
        data-full-screen={fullScreen ? "" : undefined}
        finalFocus={() => playTools.focusAfterClose(tool)}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement> & { preventBaseUIHandler: () => void }) => onKeyDown?.(event)}
        {...content}
      >
        <SheetTitle className="sr-only">{PLAY_TOOL_LABELS[tool]}</SheetTitle>
        {fullScreen ? null : <PanelHeightHandle height={height} />}
        <div className="flex min-h-[var(--touch-control,28px)] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 pb-1">
          {shown.length > 1 ? (
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="Debug Tool"
              value={[tool]}
              onValueChange={(value) => {
                if (value[0] && value[0] !== tool) playTools.show(value[0] as PlayTool);
              }}
            >
              {shown.map((entry) => {
                const Icon = PLAY_TOOL_ICONS[entry];
                return (
                  <ToggleGroupItem key={entry} value={entry} data-testid={`play-panel-tab-${entry}`}>
                    <Icon data-icon="inline-start" />
                    <span className="@max-2xl/play-panel:sr-only">{PLAY_TOOL_LABELS[entry]}</span>
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          ) : <span className="px-1 text-sm font-medium">{PLAY_TOOL_LABELS[tool]}</span>}
          {status ? <div className={cn("flex min-w-0 items-center gap-2 text-xs text-muted-foreground", wrapStatus && "@max-2xl/play-panel:order-last @max-2xl/play-panel:w-full")}>{status}</div> : null}
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {actions}
            {actions ? <Separator orientation="vertical" className="mx-1 h-4 data-vertical:self-center" /> : null}
            {/* The whole screen covers the Play toolbar, and values are read with the game paused. */}
            {fullScreen && paused !== null ? <>
              <PanelButton label={paused ? "Resume" : "Pause"} data-testid="play-panel-pause" onClick={() => playTools.togglePause()}>
                {paused ? <PlayIcon fill="currentColor" /> : <PauseIcon fill="currentColor" />}
              </PanelButton>
              {paused ? <PanelButton label="Step One Tick" data-testid="play-panel-step" onClick={() => playTools.step()}><SkipForwardIcon /></PanelButton> : null}
            </> : null}
            <PanelButton label={fullScreen ? "Half Height" : "Full Screen"} data-testid="play-panel-full-screen" onClick={() => playTools.toggleFullScreen()}>
              {fullScreen ? <PanelBottomIcon /> : <Maximize2Icon />}
            </PanelButton>
            <SheetClose render={<Button variant="ghost" size="icon-sm" className="pointer-coarse:size-[var(--touch-control)]" aria-label="Close" title="Close (Esc)" />}>
              <XIcon />
            </SheetClose>
          </div>
        </div>
        {children}
      </SheetContent>
    </Sheet>
  );
}
