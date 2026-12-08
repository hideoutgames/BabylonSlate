// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- carries the per-icon Bootstrap types into every program that compiles editor-kit (graph-ui, the docs).
/// <reference path="./react-bootstrap-icons.d.ts" />
import type { LucideIcon, LucideProps } from "lucide-react";
import { createElement, forwardRef, type ComponentType } from "react";
import {
  IconArrowAutofitWidth,
  IconBeach,
  IconClick,
  IconCloud,
  IconCloudOff,
  IconCode,
  IconCommand,
  IconCubeOff,
  IconCubeSpark,
  IconCylinder,
  IconForms,
  IconFrame,
  IconGauge,
  IconHandStop,
  IconLocationOff,
  IconLockOpen2,
  IconLogin2,
  IconLogout,
  IconMask,
  IconMovie,
  IconPerspective,
  IconPointer2,
  IconRocket,
  IconTerminal,
  IconTextSize,
  IconVariable,
} from "@tabler/icons-react";
import { ArrowsHorizontalIcon } from "@phosphor-icons/react/dist/csr/ArrowsHorizontal";
import { ArrowsOutLineHorizontalIcon } from "@phosphor-icons/react/dist/csr/ArrowsOutLineHorizontal";
import { ArrowsOutLineVerticalIcon } from "@phosphor-icons/react/dist/csr/ArrowsOutLineVertical";
import { BuildingsIcon } from "@phosphor-icons/react/dist/csr/Buildings";
import { FireTruckIcon } from "@phosphor-icons/react/dist/csr/FireTruck";
import { FunnelSimpleIcon } from "@phosphor-icons/react/dist/csr/FunnelSimple";
import { ListDashesIcon } from "@phosphor-icons/react/dist/csr/ListDashes";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/csr/PuzzlePiece";
import { SwordIcon } from "@phosphor-icons/react/dist/csr/Sword";
import { TextAlignCenterIcon } from "@phosphor-icons/react/dist/csr/TextAlignCenter";
import { TextAlignJustifyIcon } from "@phosphor-icons/react/dist/csr/TextAlignJustify";
import { TextAlignLeftIcon } from "@phosphor-icons/react/dist/csr/TextAlignLeft";
import { TextAlignRightIcon } from "@phosphor-icons/react/dist/csr/TextAlignRight";
import { TreeStructureIcon } from "@phosphor-icons/react/dist/csr/TreeStructure";
import BootstrapMask from "react-bootstrap-icons/dist/icons/mask";
import { cn } from "@haptic/ui/lib/utils";

/**
 * Icons the editor takes from Tabler, Phosphor and Bootstrap Icons where the team chose them over Lucide, adapted to
 * Lucide's component props so any slot that takes a `LucideIcon` takes them too. Each is used as published: the
 * adapters only size, stroke and colour it ([no AI-generated artwork](../../../.agents/rules/no-ai-artwork.md)).
 */

type TablerIconComponent = typeof IconCode;
type PhosphorIconComponent = typeof PuzzlePieceIcon;
type BootstrapIconComponent = ComponentType<{ size?: number | string; className?: string }>;

/** Like a Lucide icon, decorative unless the caller names it. */
function a11y(props: object): { "aria-hidden"?: "true" } {
  const labelled = Object.keys(props).some((key) => key.startsWith("aria-") || key === "role" || key === "title");
  return labelled ? {} : { "aria-hidden": "true" };
}

function pixels(size: LucideProps["size"]): number {
  const value = typeof size === "number" ? size : Number.parseFloat(size ?? "");
  return Number.isFinite(value) && value > 0 ? value : 24;
}

/** Lucide's stroke in CSS pixels for these props: 2 units of its 24-unit grid unless `absoluteStrokeWidth`. */
export function lucideStrokePx({ size = 24, strokeWidth = 2, absoluteStrokeWidth }: Pick<LucideProps, "size" | "strokeWidth" | "absoluteStrokeWidth">): number {
  const width = Number(strokeWidth);
  return absoluteStrokeWidth ? width : (width * pixels(size)) / 24;
}

/** A Tabler icon (Lucide's 24-unit grid and 2-unit stroke), stroked as Lucide strokes the same props. */
export function tablerIcon(Icon: TablerIconComponent, displayName: string): LucideIcon {
  const component = forwardRef<SVGSVGElement, LucideProps>(function TablerIcon({ size = 24, strokeWidth = 2, absoluteStrokeWidth, color, ...props }, ref) {
    const width = Number(strokeWidth);
    return createElement(Icon, {
      ...a11y(props),
      ...props,
      ref: ref as never,
      size,
      color: color ?? "currentColor",
      stroke: absoluteStrokeWidth ? (width * 24) / pixels(size) : width,
    });
  });
  component.displayName = displayName;
  return component as LucideIcon;
}

/** Phosphor weights by stroke width, in units of its 256-unit grid. */
const PHOSPHOR_WEIGHTS = [
  ["light", 12],
  ["regular", 16],
  ["bold", 24],
] as const;

/** The Phosphor weight whose stroke is closest to Lucide's for these props: bold in chrome, light on large tiles. */
export function phosphorWeight(props: Pick<LucideProps, "size" | "strokeWidth" | "absoluteStrokeWidth">): (typeof PHOSPHOR_WEIGHTS)[number][0] {
  const size = pixels(props.size);
  const target = lucideStrokePx(props);
  const off = (units: number) => Math.abs((units * size) / 256 - target);
  return PHOSPHOR_WEIGHTS.reduce((best, entry) => (off(entry[1]) < off(best[1]) ? entry : best))[0];
}

/** A Phosphor icon in the weight nearest Lucide's stroke, named by a `phosphor-icon-<name>` class as Lucide names its own. */
export function phosphorIcon(Icon: PhosphorIconComponent, name: string): LucideIcon {
  const component = forwardRef<SVGSVGElement, LucideProps>(function PhosphorIcon({ size = 24, strokeWidth, absoluteStrokeWidth, color, className, ...props }, ref) {
    return createElement(Icon, {
      ...a11y(props),
      ...props,
      ref,
      size,
      color: color ?? "currentColor",
      weight: phosphorWeight({ size, strokeWidth, absoluteStrokeWidth }),
      className: cn("phosphor-icon", `phosphor-icon-${name}`, className),
    });
  });
  component.displayName = `Phosphor${name.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase())}Icon`;
  return component as LucideIcon;
}

const LUCIDE_STROKE_PROPS = new Set(["strokeWidth", "absoluteStrokeWidth"]);

/** A filled Bootstrap icon at Lucide's size, filled with Lucide's `color` (the text colour by default); Lucide's stroke props do not apply to it. */
function bootstrapIcon(Icon: BootstrapIconComponent, name: string): LucideIcon {
  const component = forwardRef<SVGSVGElement, LucideProps>(function BootstrapIcon({ size = 24, color = "currentColor", className, ...rest }, ref) {
    const props = Object.fromEntries(Object.entries(rest).filter(([key]) => !LUCIDE_STROKE_PROPS.has(key)));
    return createElement(Icon as ComponentType<Record<string, unknown>>, {
      ...a11y(props),
      ...props,
      ref,
      size,
      color,
      className: cn("bootstrap-icon", `bootstrap-icon-${name}`, className),
    });
  });
  component.displayName = `Bootstrap${name.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase())}Icon`;
  return component as LucideIcon;
}

export const TablerArrowAutofitWidthIcon = tablerIcon(IconArrowAutofitWidth, "TablerArrowAutofitWidthIcon");
export const TablerBeachIcon = tablerIcon(IconBeach, "TablerBeachIcon");
export const TablerClickIcon = tablerIcon(IconClick, "TablerClickIcon");
export const TablerCloudIcon = tablerIcon(IconCloud, "TablerCloudIcon");
export const TablerCloudOffIcon = tablerIcon(IconCloudOff, "TablerCloudOffIcon");
export const TablerCodeIcon = tablerIcon(IconCode, "TablerCodeIcon");
export const TablerCommandIcon = tablerIcon(IconCommand, "TablerCommandIcon");
export const TablerCubeOffIcon = tablerIcon(IconCubeOff, "TablerCubeOffIcon");
export const TablerCubeSparkIcon = tablerIcon(IconCubeSpark, "TablerCubeSparkIcon");
export const TablerCylinderIcon = tablerIcon(IconCylinder, "TablerCylinderIcon");
export const TablerFormsIcon = tablerIcon(IconForms, "TablerFormsIcon");
export const TablerFrameIcon = tablerIcon(IconFrame, "TablerFrameIcon");
export const TablerGaugeIcon = tablerIcon(IconGauge, "TablerGaugeIcon");
export const TablerHandStopIcon = tablerIcon(IconHandStop, "TablerHandStopIcon");
export const TablerLocationOffIcon = tablerIcon(IconLocationOff, "TablerLocationOffIcon");
export const TablerLockOpen2Icon = tablerIcon(IconLockOpen2, "TablerLockOpen2Icon");
export const TablerLogin2Icon = tablerIcon(IconLogin2, "TablerLogin2Icon");
export const TablerLogoutIcon = tablerIcon(IconLogout, "TablerLogoutIcon");
export const TablerMaskIcon = tablerIcon(IconMask, "TablerMaskIcon");
export const TablerMovieIcon = tablerIcon(IconMovie, "TablerMovieIcon");
export const TablerPerspectiveIcon = tablerIcon(IconPerspective, "TablerPerspectiveIcon");
export const TablerPointer2Icon = tablerIcon(IconPointer2, "TablerPointer2Icon");
export const TablerRocketIcon = tablerIcon(IconRocket, "TablerRocketIcon");
export const TablerTerminalIcon = tablerIcon(IconTerminal, "TablerTerminalIcon");
export const TablerTextSizeIcon = tablerIcon(IconTextSize, "TablerTextSizeIcon");
export const TablerVariableIcon = tablerIcon(IconVariable, "TablerVariableIcon");

export const PhosphorArrowsHorizontalIcon = phosphorIcon(ArrowsHorizontalIcon, "arrows-horizontal");
export const PhosphorArrowsOutLineHorizontalIcon = phosphorIcon(ArrowsOutLineHorizontalIcon, "arrows-out-line-horizontal");
export const PhosphorArrowsOutLineVerticalIcon = phosphorIcon(ArrowsOutLineVerticalIcon, "arrows-out-line-vertical");
export const PhosphorBuildingsIcon = phosphorIcon(BuildingsIcon, "buildings");
export const PhosphorFireTruckIcon = phosphorIcon(FireTruckIcon, "fire-truck");
export const PhosphorFunnelSimpleIcon = phosphorIcon(FunnelSimpleIcon, "funnel-simple");
export const PhosphorListDashesIcon = phosphorIcon(ListDashesIcon, "list-dashes");
export const PhosphorPuzzlePieceIcon = phosphorIcon(PuzzlePieceIcon, "puzzle-piece");
export const PhosphorSwordIcon = phosphorIcon(SwordIcon, "sword");
export const PhosphorTextAlignCenterIcon = phosphorIcon(TextAlignCenterIcon, "text-align-center");
export const PhosphorTextAlignJustifyIcon = phosphorIcon(TextAlignJustifyIcon, "text-align-justify");
export const PhosphorTextAlignLeftIcon = phosphorIcon(TextAlignLeftIcon, "text-align-left");
export const PhosphorTextAlignRightIcon = phosphorIcon(TextAlignRightIcon, "text-align-right");
export const PhosphorTreeStructureIcon = phosphorIcon(TreeStructureIcon, "tree-structure");

export const BootstrapMaskIcon = bootstrapIcon(BootstrapMask as BootstrapIconComponent, "mask");
