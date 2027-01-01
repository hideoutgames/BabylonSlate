import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { CircleIcon, CopyPlusIcon, PentagonIcon, PlusIcon, SplineIcon, SquareIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import {
  COLLISION_2D_SHAPE_LIMIT,
  createCollision2DShape,
  duplicateCollision2DShape,
  insertCollision2DPoint,
  moveCollision2DShape,
  removeCollision2DPoint,
  resizeCollision2DBox,
  setCollision2DPoint,
  type Collision2D,
  type Collision2DBox,
  type Collision2DBoxHandle,
  type Collision2DPoint,
  type Collision2DShape,
  type Collision2DShapeKind,
} from "@haptic/assets";
import { COLLISION_2D_BLOCKS, COLLISION_2D_BLOCKS_LABELS, parseCollision2DBlocks, type Collision2DBlocks } from "@haptic/core";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";
import { PropertyGrid, type PropertyRow } from "./property-grid";
import { COLLISION_2D_SHAPE_LABELS as SHAPE_LABEL, collision2DShapeName, validCollision2DSelection } from "./collision-2d-selection";

/** The host's pixel size (a tile, Sprite image or frame), when known: edits snap to whole pixels and rows read pixels. */
export type Collision2DPixels = { width: number; height: number };

const SHAPE_ICON: Record<Collision2DShapeKind, LucideIcon> = { box: SquareIcon, circle: CircleIcon, polygon: PentagonIcon, chain: SplineIcon };
const BLOCKS_COLOR: Record<Collision2DBlocks, string> = {
  physicsAndLight: "var(--primary)",
  physics: "var(--trace-physics)",
  light: "var(--warning)",
};

const clamp01 = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
const snap = (value: number, count: number | undefined) => (count ? Math.round(value * count) / count : value);

function snapBox(box: Collision2DBox, pixels: Collision2DPixels | null | undefined): Collision2DBox {
  if (!pixels) return box;
  const axis = (start: number, size: number, count: number) => {
    const first = Math.round(start * count);
    const last = Math.max(first + 1, Math.round((start + size) * count));
    return { start: first / count, size: (Math.min(count, last) - first) / count };
  };
  const x = axis(box.x, box.width, pixels.width);
  const y = axis(box.y, box.height, pixels.height);
  return { ...box, x: x.start, y: y.start, width: x.size, height: y.size };
}

function snapPoint(point: Collision2DPoint, pixels: Collision2DPixels | null | undefined): Collision2DPoint {
  return { x: clamp01(snap(point.x, pixels?.width)), y: clamp01(snap(point.y, pixels?.height)) };
}

const BOX_HANDLES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;
const HANDLE_LABEL: Record<(typeof BOX_HANDLES)[number], string> = {
  n: "North", s: "South", e: "East", w: "West", ne: "Northeast", nw: "Northwest", se: "Southeast", sw: "Southwest",
};
const HANDLE_CURSOR: Record<(typeof BOX_HANDLES)[number], string> = {
  n: "cursor-ns-resize", s: "cursor-ns-resize", e: "cursor-ew-resize", w: "cursor-ew-resize",
  ne: "cursor-nesw-resize", sw: "cursor-nesw-resize", nw: "cursor-nwse-resize", se: "cursor-nwse-resize",
};
const handleAt = (box: Collision2DBox, handle: (typeof BOX_HANDLES)[number]): Collision2DPoint => ({
  x: handle.includes("w") ? box.x : handle.includes("e") ? box.x + box.width : box.x + box.width / 2,
  y: handle.includes("n") ? box.y : handle.includes("s") ? box.y + box.height : box.y + box.height / 2,
});

/** Movement below these leaves a press a click: a mouse's jitter, a finger's roll. */
const MOUSE_SLOP_PX = 3;
const TOUCH_SLOP_PX = 6;

type Drag =
  | { kind: "move"; start: Collision2DShape }
  | { kind: "box"; handle: Collision2DBoxHandle; start: Collision2DBox }
  | { kind: "radius"; start: Extract<Collision2DShape, { kind: "circle" }> }
  | { kind: "point"; start: Extract<Collision2DShape, { kind: "polygon" | "chain" }>; point: number };

/** The one press that owns the overlay until it ends. */
type DragSession = {
  pointerId: number;
  pointerType: string;
  index: number;
  /** The shape as the press found it: one an undo or another edit changed meanwhile is not written over. */
  pressed: string;
  drag: Drag;
  /** Where the press landed, on screen and in the host: the shape follows the pointer's movement from there. */
  clientX: number;
  clientY: number;
  origin: Collision2DPoint;
  moved: boolean;
  /** The shape as the press leaves it, once it edits; the end of the press writes it, a cancelled one drops it. */
  next: Collision2DShape | null;
};

function readout(shape: Collision2DShape, pixels: Collision2DPixels | null | undefined): string {
  const px = (value: number, count: number | undefined) => (count ? `${Math.round(value * count)}` : `${Math.round(value * 100)}%`);
  const unit = pixels ? " px" : "";
  switch (shape.kind) {
    case "box":
      return `${px(shape.x, pixels?.width)}, ${px(shape.y, pixels?.height)}: ${px(shape.width, pixels?.width)} × ${px(shape.height, pixels?.height)}${unit}`;
    case "circle":
      return `${px(shape.x, pixels?.width)}, ${px(shape.y, pixels?.height)}: r ${px(shape.radius, pixels?.width)}${unit}`;
    default:
      return `${shape.points.length} points`;
  }
}

export interface Collision2DOverlayProps {
  shapes: Collision2D;
  selected: number | null;
  onSelect?: (index: number | null) => void;
  /** Absent shows the shapes read-only. A drag writes once, as it ends, so it is one undo step and a cancelled one none. */
  onChange?: (next: Collision2D) => void;
  pixels?: Collision2DPixels | null;
  "data-testid"?: string;
}

/**
 * A host's collision shapes drawn over its image (absolutely filling the image's box), coloured by Blocks (Light Only
 * dashed). The selected shape takes handles: a box its 8 edges and corners and a move drag, a circle its centre and
 * radius, a polygon or chain each point (double-click or Delete removes one) plus an Add Point handle on each edge.
 * Edits snap to whole pixels when `pixels` is known.
 */
export function Collision2DOverlay({
  shapes,
  selected,
  onSelect,
  onChange: changeShape,
  pixels,
  "data-testid": testId = "collision-2d-overlay",
}: Collision2DOverlayProps) {
  const readOnly = useEditorReadOnly();
  const onChange = readOnly ? undefined : changeShape;
  const hostRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragSession | null>(null);
  /** The dragged shape as drawn until the drag ends. */
  const [live, setLive] = useState<{ index: number; shape: Collision2DShape } | null>(null);
  const [hostSize, setHostSize] = useState<{ width: number; height: number } | null>(null);
  const shown = live ? shapes.map((shape, index) => (index === live.index ? live.shape : shape)) : shapes;
  const active = validCollision2DSelection(shown, selected);
  const editable = !!onChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const rect = host.getBoundingClientRect();
      setHostSize({ width: rect.width, height: rect.height });
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  // A circle's radius is a share of the width: on screen it spans `radius * aspect` of the height.
  const aspect = pixels ? pixels.width / pixels.height : hostSize && hostSize.height > 0 ? hostSize.width / hostSize.height : 1;

  const pointerAt = (clientX: number, clientY: number): Collision2DPoint | null => {
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return { x: clamp01((clientX - rect.left) / rect.width), y: clamp01((clientY - rect.top) / rect.height) };
  };

  const apply = (next: Collision2DShape, index: number) => {
    if (drag.current) drag.current.next = next;
    setLive({ index, shape: next });
  };

  const update = (clientX: number, clientY: number) => {
    const session = drag.current;
    const pointer = pointerAt(clientX, clientY);
    if (!session || !pointer) return;
    const { index, drag: d, origin } = session;
    const moveX = pointer.x - origin.x, moveY = pointer.y - origin.y;
    switch (d.kind) {
      case "move":
        apply(moveCollision2DShape(d.start, snap(moveX, pixels?.width), snap(moveY, pixels?.height)), index);
        return;
      case "box":
        apply(snapBox(resizeCollision2DBox(d.start, d.handle, pointer, origin), pixels), index);
        return;
      case "radius": {
        // The handle sits at the circle's right; it moves as far as the pointer did.
        const radius = Math.max(0.001, snap(Math.hypot(d.start.radius + moveX, moveY / aspect), pixels?.width));
        apply({ ...d.start, radius: Math.min(1, radius) }, index);
        return;
      }
      case "point": {
        // The pointer plus where the press landed beside the point: a press on its centre lands it exactly under the pointer.
        const point = d.start.points[d.point]!;
        apply(setCollision2DPoint(d.start, d.point, snapPoint({ x: pointer.x + (point.x - origin.x), y: pointer.y + (point.y - origin.y) }, pixels)), index);
      }
    }
  };

  /**
   * Whether `event` starts a drag: the main button or a first finger, never beside a drag under way. A new primary
   * pointer of the same type means that drag's pointer is gone, though its end was never heard.
   */
  const begin = (index: number, next: Drag, event: PointerEvent): boolean => {
    if (event.button !== 0 || (drag.current && !(event.isPrimary && event.pointerType === drag.current.pointerType))) return false;
    const origin = pointerAt(event.clientX, event.clientY);
    if (!origin) return false;
    onSelect?.(index);
    if (!editable) return false;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      pointerId: event.pointerId, pointerType: event.pointerType, index, pressed: JSON.stringify(shapes[index]), drag: next,
      clientX: event.clientX, clientY: event.clientY, origin, moved: false, next: null,
    };
    setLive({ index, shape: next.start });
    return true;
  };

  /** The session `event` belongs to, if any. */
  const sessionOf = (event: PointerEvent) => (drag.current?.pointerId === event.pointerId ? drag.current : null);

  const move = (event: PointerEvent) => {
    const session = sessionOf(event);
    if (!session) return;
    const slop = event.pointerType === "mouse" ? MOUSE_SLOP_PX : TOUCH_SLOP_PX;
    if (!session.moved && Math.hypot(event.clientX - session.clientX, event.clientY - session.clientY) < slop) return;
    session.moved = true;
    update(event.clientX, event.clientY);
  };

  const end = (event: PointerEvent) => {
    const session = sessionOf(event);
    if (!session) return;
    // A press that never moved only selected; it edits nothing.
    if (session.moved) update(event.clientX, event.clientY);
    drag.current = null;
    setLive(null);
    const { index, next, pressed } = session;
    if (next && JSON.stringify(shapes[index]) === pressed) onChange?.(shapes.map((shape, at) => (at === index ? next : shape)));
  };

  const cancel = (event: PointerEvent) => {
    const session = sessionOf(event);
    if (!session) return;
    drag.current = null;
    setLive(null);
  };

  const removePoint = (index: number, point: number) => {
    const shape = shapes[index];
    if (!onChange || !shape || (shape.kind !== "polygon" && shape.kind !== "chain")) return;
    const next = removeCollision2DPoint(shape, point);
    if (next === shape) return;
    const list = shapes.slice();
    list[index] = next;
    onChange(list);
  };

  const selectedShape = active !== null ? shown[active]! : null;
  const dragging = live !== null;
  const handleClass = "pointer-events-auto absolute size-4 -translate-x-1/2 -translate-y-1/2 p-0 pointer-coarse:size-11";
  const dot = (filled: boolean) => (
    <span
      className={cn("absolute left-1/2 top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-background", filled ? "" : "opacity-60")}
      style={{ background: selectedShape ? BLOCKS_COLOR[selectedShape.blocks] : undefined }}
    />
  );
  const at = (point: Collision2DPoint): CSSProperties => ({ left: `${point.x * 100}%`, top: `${point.y * 100}%` });

  return (
    <div
      ref={hostRef}
      data-testid={testId}
      data-read-only={editable ? undefined : "true"}
      // Only shapes and handles take pointers, so the preview still pans (and an Inspector scrolls) around them.
      className="pointer-events-none absolute inset-0 z-20 touch-none"
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={cancel}
    >
      <svg className="absolute inset-0 size-full overflow-visible" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        {shown.map((shape, index) => {
          const color = BLOCKS_COLOR[shape.blocks];
          const isSelected = index === active;
          const common = {
            "data-testid": `${testId}-shape-${index}`,
            "data-blocks": shape.blocks,
            "data-selected": isSelected ? "true" : undefined,
            vectorEffect: "non-scaling-stroke" as const,
            stroke: color,
            strokeWidth: isSelected ? 2 : 1.25,
            strokeDasharray: shape.blocks === "light" ? "4 3" : undefined,
            fill: shape.kind === "chain" && !shape.loop ? "none" : color,
            fillOpacity: isSelected && dragging ? 0.25 : isSelected ? 0.18 : 0.08,
            className: cn(onSelect ? "pointer-events-auto" : "pointer-events-none", editable && isSelected ? "cursor-move" : onSelect && "cursor-pointer"),
            onPointerDown: (event: PointerEvent) => { begin(index, { kind: "move", start: shapes[index]! }, event); },
          };
          switch (shape.kind) {
            case "box":
              return <rect key={index} x={shape.x} y={shape.y} width={shape.width} height={shape.height} {...common} />;
            case "circle":
              return <ellipse key={index} cx={shape.x} cy={shape.y} rx={shape.radius} ry={shape.radius * aspect} {...common} />;
            case "polygon":
              return <polygon key={index} points={shape.points.map((p) => `${p.x},${p.y}`).join(" ")} {...common} />;
            case "chain": {
              const points = shape.points.map((p) => `${p.x},${p.y}`).join(" ");
              return (
                <g key={index}>
                  {/* A wide clear stroke makes a thin open chain easy to hit. */}
                  <polyline points={points} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke"
                    className={onSelect ? "pointer-events-auto" : "pointer-events-none"} onPointerDown={common.onPointerDown} />
                  {shape.loop ? <polygon points={points} {...common} /> : <polyline points={points} {...common} />}
                </g>
              );
            }
          }
        })}
      </svg>
      {editable && selectedShape && active !== null ? (
        <>
          {selectedShape.kind === "box"
            ? BOX_HANDLES.map((handle) => (
              <button
                key={handle}
                type="button"
                data-testid={`${testId}-handle-${handle}`}
                aria-label={`Resize ${collision2DShapeName(shown, active)} ${HANDLE_LABEL[handle]}`}
                className={cn(handleClass, HANDLE_CURSOR[handle])}
                style={at(handleAt(selectedShape, handle))}
                onPointerDown={(event) => { begin(active, { kind: "box", handle, start: shapes[active] as Collision2DBox }, event); }}
              >
                {dot(true)}
              </button>
            ))
            : null}
          {selectedShape.kind === "circle" ? (
            <button
              type="button"
              data-testid={`${testId}-handle-radius`}
              aria-label={`Resize ${collision2DShapeName(shown, active)} Radius`}
              className={cn(handleClass, "cursor-ew-resize")}
              style={at({ x: Math.min(1, selectedShape.x + selectedShape.radius), y: selectedShape.y })}
              onPointerDown={(event) => { begin(active, { kind: "radius", start: shapes[active] as Extract<Collision2DShape, { kind: "circle" }> }, event); }}
            >
              {dot(true)}
            </button>
          ) : null}
          {selectedShape.kind === "polygon" || selectedShape.kind === "chain" ? (
            <>
              {selectedShape.points.map((point, index) => (
                <button
                  key={`p${index}`}
                  type="button"
                  data-testid={`${testId}-point-${index}`}
                  aria-label={`${collision2DShapeName(shown, active)} Point ${index + 1}`}
                  className={cn(handleClass, "cursor-grab")}
                  style={at(point)}
                  onPointerDown={(event) => {
                    begin(active, { kind: "point", start: shapes[active] as Extract<Collision2DShape, { kind: "polygon" | "chain" }>, point: index }, event);
                  }}
                  onDoubleClick={() => removePoint(active, index)}
                  onKeyDown={(event) => {
                    if (event.key === "Delete" || event.key === "Backspace") {
                      event.preventDefault();
                      removePoint(active, index);
                    }
                  }}
                >
                  {dot(true)}
                </button>
              ))}
              {edgeMidpoints(selectedShape).map(({ after, point }) => (
                <button
                  key={`e${after}`}
                  type="button"
                  data-testid={`${testId}-add-point-${after}`}
                  aria-label={`Add Point After ${collision2DShapeName(shown, active)} Point ${after + 1}`}
                  className={cn(handleClass, "cursor-copy")}
                  style={at(point)}
                  onPointerDown={(event) => {
                    const shape = shapes[active] as Extract<Collision2DShape, { kind: "polygon" | "chain" }>;
                    const inserted = insertCollision2DPoint(shape, after, snapPoint(point, pixels));
                    if (inserted === shape) return;
                    if (begin(active, { kind: "point", start: inserted, point: after + 1 }, event)) apply(inserted, active);
                  }}
                >
                  <span className="absolute left-1/2 top-1/2 flex size-2.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-background bg-background/80 opacity-70">
                    <PlusIcon className="size-2" />
                  </span>
                </button>
              ))}
            </>
          ) : null}
          <span
            data-testid={`${testId}-readout`}
            className={cn(
              "pointer-events-none absolute whitespace-nowrap rounded-sm bg-background/85 px-1 text-[11px] tabular-nums text-foreground",
              !dragging && "hidden",
            )}
            style={{ left: 0, bottom: "100%", marginBottom: 6 }}
          >
            {readout(selectedShape, pixels)}
          </span>
        </>
      ) : null}
    </div>
  );
}

function edgeMidpoints(shape: Extract<Collision2DShape, { kind: "polygon" | "chain" }>): Array<{ after: number; point: Collision2DPoint }> {
  const closed = shape.kind === "polygon" || shape.loop;
  const count = closed ? shape.points.length : shape.points.length - 1;
  const out: Array<{ after: number; point: Collision2DPoint }> = [];
  for (let index = 0; index < count; index++) {
    const a = shape.points[index]!, b = shape.points[(index + 1) % shape.points.length]!;
    out.push({ after: index, point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
  }
  return out;
}

export interface Collision2DShapeListProps {
  shapes: Collision2D;
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** Absent shows the list read-only. Field scrubs pass a merge key per field, so a scrub is one undo step. */
  onChange?: (next: Collision2D, mergeKey?: string) => void;
  pixels?: Collision2DPixels | null;
  /** Prefix of the merge keys field edits pass. */
  mergeKey?: string;
  "data-testid"?: string;
}

/**
 * A host's collision shapes as a list (kind, name and Blocks, select, duplicate and delete) with **Add Shape** (Box, Circle,
 * Polygon, Chain) and the selected shape's rows: Blocks, and its position and size in pixels (or host shares when the
 * pixel size is unknown); a chain adds Loop. Polygon and chain points are edited on the overlay.
 */
export function Collision2DShapeList({
  shapes,
  selected,
  onSelect,
  onChange: changeShapes,
  pixels,
  mergeKey = "collision2d",
  "data-testid": testId = "collision-2d-shapes",
}: Collision2DShapeListProps) {
  const readOnly = useEditorReadOnly();
  const onChange = readOnly ? undefined : changeShapes;
  const active = validCollision2DSelection(shapes, selected);
  const editable = !!onChange;
  const add = (kind: Collision2DShapeKind) => {
    if (!onChange || shapes.length >= COLLISION_2D_SHAPE_LIMIT) return;
    onChange([...shapes, createCollision2DShape(kind)]);
    onSelect(shapes.length);
  };
  const duplicate = (index: number) => {
    const next = onChange ? duplicateCollision2DShape(shapes, index) : null;
    if (!onChange || !next) return;
    onChange(next);
    onSelect(index + 1);
  };
  const remove = (index: number) => {
    if (!onChange) return;
    onChange(shapes.filter((_, at) => at !== index));
    onSelect(shapes.length > 1 ? Math.min(index, shapes.length - 2) : null);
  };
  const shape = active !== null ? shapes[active]! : null;
  const replace = (next: Collision2DShape, field: string) => {
    if (!onChange || active === null) return;
    const list = shapes.slice();
    list[active] = next;
    onChange(list, `${mergeKey}:${active}:${field}`);
  };

  return (
    <div className="flex flex-col gap-1" data-testid={testId} data-read-only={editable ? undefined : "true"}>
      <div role="listbox" aria-label="Collision Shapes" className="flex flex-col">
        {shapes.map((item, index) => {
          const Icon = SHAPE_ICON[item.kind];
          const name = collision2DShapeName(shapes, index);
          return (
            <div
              key={index}
              role="option"
              aria-selected={index === active}
              tabIndex={0}
              data-testid={`${testId}-row-${index}`}
              className={cn(
                "flex min-h-[var(--chrome-row,28px)] cursor-default flex-wrap items-center gap-x-2 rounded-md px-2 text-xs pointer-coarse:min-h-[var(--touch-control)]",
                index === active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
              )}
              onClick={() => onSelect(index)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") onSelect(index);
              }}
            >
              <span className="flex min-w-[min(100%,5rem)] flex-1 items-center gap-2">
                <Icon className="size-3.5 shrink-0" style={{ color: BLOCKS_COLOR[item.blocks] }} aria-hidden="true" />
                <span className="max-w-full shrink-0 grow truncate">{name}</span>
                <span className="truncate text-muted-foreground" data-testid={`${testId}-row-${index}-blocks`}>
                  {COLLISION_2D_BLOCKS_LABELS[item.blocks]}
                </span>
              </span>
              {editable ? (
                <span className="ml-auto flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="pointer-coarse:size-[var(--touch-control)]"
                    aria-label={`Duplicate ${name}`}
                    disabled={shapes.length >= COLLISION_2D_SHAPE_LIMIT}
                    data-testid={`${testId}-row-${index}-duplicate`}
                    onClick={(event) => {
                      event.stopPropagation();
                      duplicate(index);
                    }}
                  >
                    <CopyPlusIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="pointer-coarse:size-[var(--touch-control)]"
                    aria-label={`Delete ${name}`}
                    data-testid={`${testId}-row-${index}-delete`}
                    onClick={(event) => {
                      event.stopPropagation();
                      remove(index);
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                </span>
              ) : null}
            </div>
          );
        })}
        {shapes.length === 0 ? (
          <span className="px-2 py-1 text-xs text-muted-foreground" data-testid={`${testId}-empty`}>No Collision</span>
        ) : null}
      </div>
      {editable ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start pointer-coarse:min-h-[var(--touch-control)]"
                disabled={shapes.length >= COLLISION_2D_SHAPE_LIMIT}
                data-testid={`${testId}-add`}
              />
            }
          >
            <PlusIcon />
            Add Shape
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(Object.keys(SHAPE_LABEL) as Collision2DShapeKind[]).map((kind) => {
              const Icon = SHAPE_ICON[kind];
              return (
                <DropdownMenuItem key={kind} onClick={() => add(kind)} data-testid={`${testId}-add-${kind}`}>
                  <Icon />
                  {SHAPE_LABEL[kind]}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {shape ? <PropertyGrid rows={collision2DShapeRows(shape, replace, pixels, !editable, `${testId}-${active}`)} /> : null}
    </div>
  );
}

/** The selected shape's rows: Blocks, then its geometry in pixels (or host shares), and a chain's Loop. */
function collision2DShapeRows(
  shape: Collision2DShape,
  replace: (next: Collision2DShape, field: string) => void,
  pixels: Collision2DPixels | null | undefined,
  disabled: boolean,
  id: string,
): PropertyRow[] {
  const sx = pixels?.width ?? 1, sy = pixels?.height ?? 1;
  const unit = pixels ? "px" : undefined;
  const rows: PropertyRow[] = [
    {
      kind: "enum",
      id: `${id}-blocks`,
      label: "Blocks",
      value: shape.blocks,
      defaultValue: "physicsAndLight",
      disabled,
      options: COLLISION_2D_BLOCKS.map((value) => ({ value, label: COLLISION_2D_BLOCKS_LABELS[value] })),
      onChange: (value) => replace({ ...shape, blocks: parseCollision2DBlocks(value) }, "blocks"),
    },
  ];
  if (shape.kind === "box") {
    rows.push(
      {
        kind: "vector3", id: `${id}-position`, label: "Position", axes: ["X", "Y"], unit, disabled,
        value: [shape.x * sx, shape.y * sy, 0],
        onChange: ([x, y]) => replace(moveCollision2DShape(shape, x / sx - shape.x, y / sy - shape.y), "position"),
      },
      {
        kind: "vector3", id: `${id}-size`, label: "Size", axes: ["W", "H"], unit, disabled,
        value: [shape.width * sx, shape.height * sy, 0],
        onChange: ([width, height]) => replace({
          ...shape,
          width: Math.min(1 - shape.x, Math.max(0.001, width / sx)),
          height: Math.min(1 - shape.y, Math.max(0.001, height / sy)),
        }, "size"),
      },
    );
  } else if (shape.kind === "circle") {
    rows.push(
      {
        kind: "vector3", id: `${id}-center`, label: "Center", axes: ["X", "Y"], unit, disabled,
        value: [shape.x * sx, shape.y * sy, 0],
        onChange: ([x, y]) => replace({ ...shape, x: clamp01(x / sx), y: clamp01(y / sy) }, "center"),
      },
      {
        kind: "number", id: `${id}-radius`, label: "Radius", unit, disabled, min: 0,
        value: shape.radius * sx,
        onChange: (radius) => replace({ ...shape, radius: Math.min(1, Math.max(0.001, radius / sx)) }, "radius"),
      },
    );
  } else if (shape.kind === "chain") {
    rows.push({
      kind: "boolean", id: `${id}-loop`, label: "Loop", disabled: disabled || shape.points.length < 3,
      value: shape.loop, defaultValue: false,
      onChange: (loop) => replace({ ...shape, loop: loop && shape.points.length >= 3 }, "loop"),
    });
  }
  return rows;
}
