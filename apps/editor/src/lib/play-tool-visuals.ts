import type { ComponentType, SVGProps } from "react";
import { PhosphorTreeStructureIcon, TablerGaugeIcon, TablerTerminalIcon } from "@haptic/editor-kit";
import type { PlayTool } from "./play-tools";

/** How the panel's tabs and the toolbar show each debug tool. */
export const PLAY_TOOL_LABELS: Readonly<Record<PlayTool, string>> = { console: "Console", inspector: "Inspector", profiler: "Profiler" };
export const PLAY_TOOL_ICONS: Readonly<Record<PlayTool, ComponentType<SVGProps<SVGSVGElement>>>> = {
  console: TablerTerminalIcon,
  inspector: PhosphorTreeStructureIcon,
  profiler: TablerGaugeIcon,
};
