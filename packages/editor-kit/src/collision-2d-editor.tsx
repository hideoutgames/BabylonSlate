import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from "react";
import { CircleIcon, PentagonIcon, PlusIcon, SplineIcon, SquareIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import {
  COLLISION_2D_SHAPE_LIMIT,
  createCollision2DShape,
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
import { PropertyGrid, type PropertyRow } from "./property-grid";

/** The host's pixel size (a tile, Sprite image or frame), when known: edits snap to whole pixels and rows read pixels. */
export type Collision2DPixels = { width: number; height: number };

const SHAPE_LABEL: Record<Collision2DShapeKind, string> = { box: "Box", circle: "Circle", polygon: "Polygon", chain: "Chain" };
const SHAPE_ICON: Record<Collision2DShapeKind, LucideIcon> = { box: SquareIcon, circle: CircleIcon, polygon: PentagonIcon, chain: SplineIcon };
const BLOCKS_COLOR: Record<Collision2DBlocks, string> = {
  physicsAndLight: "var(--primary)",
  physics: "var(--trace-physics)",
  light: "var(--warning)",
};

/** A shape's name in lists: its kind and its place among shapes of that kind. */
export function collision2DShapeName(shapes: Collision2D, index: number): string {
  const kind = shapes[index]!.kind;
  const ordinal = shapes.slice(0, index + 1).filter((shape) => shape.kind === kind).length;
  return `${SHAPE_LABEL[kind]} ${ordinal}`;
}

/* Selection is shared between a host's preview overlay and its Inspector list, which live in separate dock panels. */
const selections = new Map<string, number | null>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The selected shape of the collision host `key` (a document and host), shared by every panel that shows it. */
export function useCollision2DSelection(key: string): [number | null, (index: number | null) => void] {
  const selected = useSyncExternalStore(subscribe, () => selections.get(key) ?? null, () => null);
  const select = useCallback((index: number | null) => {
    if ((selections.get(key) ?? null) === index) return;
    selections.set(key, index);
    for (const listener of listeners) listener();
  }, [key]);
  return [selected, select];
}

/** `selected` if it names a shape of `shapes`, else null. */
export function validCollision2DSelection(shapes: Collision2D, selected: number | null): number | null {
  return selected !== null && selected >= 0 && selected < shapes.length ? selected : null;
}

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

type Drag =
  | { kind: "move"; start: Collision2DShape; origin: Collision2DPoint }
  | { kind: "box"; handle: Collision2DBoxHandle; start: Collision2DBox; origin: Collision2DPoint }
  | { kind: "radius"; start: Extract<Collision2DShape, { kind: "circle" }> }
  | { kind: "point"; start: Extract<Collision2DShape, { kind: "polygon" | "chain" }>; point: number };

function readout(shape: Collision2DShape, pixels: Collision2DPixels | null | undefined): string {
  const px = (value: number, count: number | undefined) => (count ? `${Math.round(value * count)}` : `${Math.round(value * 100)}%`);
  const unit = pixels ? " px" : "";
  switch (shape.kind) {
    case "box":
      return `${px(shape.x, pixels?.width)}, ${px(shape.y, pixels?.height)} · ${px(shape.width, pixels?.width)} × ${px(shape.height, pixels?.height)}${unit}`;
    case "circle":
      return `${px(shape.x, pixels?.width)}, ${px(shape.y, pixels?.height)} · r ${px(shape.radius, pixels?.width)}${unit}`;
    default:
      return `${shape.points.length} points`;
  }
}

export interface Collision2DOverlayProps {
  shapes: Collision2D;
  selected: number | null;
  onSelect?: (index: number | null) => void;
  /** Absent shows the shapes read-only. A drag's edits share one `mergeKey`, so a drag is one undo step. */
  onChange?: (next: Collision2D, mergeKey?: string) => void;
  pixels?: Collision2DPixels | null;
  /** Prefix of the merge key every drag edit passes. */
  mergeKey?: string;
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
  onChange,
  pixels,
  mergeKey = "collision2d",
  "data-testid": testId = "collision-2d-overlay",
}: Collision2DOverlayProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ index: number; drag: Drag; moved: boolean } | null>(null);
  const [live, setLive] = useState<Collision2D | null>(null);
  const [hostSize, setHostSize] = useState<{ width: number; height: number } | null>(null);
  const shown = live ?? shapes;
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
    const list = shapes.slice();
    list[index] = next;
    setLive(list);
    onChange?.(list, `${mergeKey}:shape`);
  };

  const update = (clientX: number, clientY: number) => {
    const session = drag.current;
    const pointer = pointerAt(clientX, clientY);
    if (!session || !pointer) return;
    const { index, drag: d } = session;
    switch (d.kind) {
      case "move": {
        const dx = snap(pointer.x - d.origin.x, pixels?.width), dy = snap(pointer.y - d.origin.y, pixels?.height);
        apply(moveCollision2DShape(d.start, dx, dy), index);
        return;
      }
      case "box":
        apply(snapBox(resizeCollision2DBox(d.start, d.handle, pointer, d.origin), pixels), index);
        return;
      case "radius": {
        const dx = pointer.x - d.start.x, dy = (pointer.y - d.start.y) / aspect;
        const radius = Math.max(0.001, snap(Math.hypot(dx, dy), pixels?.width));
        apply({ ...d.start, radius: Math.min(1, radius) }, index);
        return;
      }
      case "point":
        apply(setCollision2DPoint(d.start, d.point, snapPoint(pointer, pixels)), index);
    }
  };

  const begin = (index: number, next: Drag, event: PointerEvent) => {
    onSelect?.(index);
    if (!editable) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { index, drag: next, moved: false };
    setLive(shapes);
  };

  const end = (event: PointerEvent) => {
    if (!drag.current) return;
    // A press that never moved only selected; it edits nothing.
    if (drag.current.moved) update(event.clientX, event.clientY);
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
      // Only shapes and handles take pointers, so the preview still pans around them.
      className="pointer-events-none absolute inset-0 z-20"
      onPointerMove={(event) => {
        if (!drag.current) return;
        drag.current.moved = true;
        update(event.clientX, event.clientY);
      }}
      onPointerUp={end}
      onPointerCancel={end}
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
            onPointerDown: (event: PointerEvent) => {
              const origin = pointerAt(event.clientX, event.clientY);
              if (origin) begin(index, { kind: "move", start: shapes[index]!, origin }, event);
            },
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
                onPointerDown={(event) => {
                  const origin = pointerAt(event.clientX, event.clientY);
                  if (origin) begin(active, { kind: "box", handle, start: shapes[active] as Collision2DBox, origin }, event);
                }}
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
              onPointerDown={(event) =>
                begin(active, { kind: "radius", start: shapes[active] as Extract<Collision2DShape, { kind: "circle" }> }, event)}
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
                  onPointerDown={(event) =>
                    begin(active, { kind: "point", start: shapes[active] as Extract<Collision2DShape, { kind: "polygon" | "chain" }>, point: index }, event)}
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
                    begin(active, { kind: "point", start: inserted, point: after + 1 }, event);
                    apply(inserted, active);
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
 * A host's collision shapes as a list (kind, name and Blocks, select and delete) with **Add Shape** (Box, Circle,
 * Polygon, Chain) and the selected shape's rows: Blocks, and its position and size in pixels (or host shares when the
 * pixel size is unknown); a chain adds Loop. Polygon and chain points are edited on the overlay.
 */
export function Collision2DShapeList({
  shapes,
  selected,
  onSelect,
  onChange,
  pixels,
  mergeKey = "collision2d",
  "data-testid": testId = "collision-2d-shapes",
}: Collision2DShapeListProps) {
  const active = validCollision2DSelection(shapes, selected);
  const editable = !!onChange;
  const add = (kind: Collision2DShapeKind) => {
    if (!onChange || shapes.length >= COLLISION_2D_SHAPE_LIMIT) return;
    onChange([...shapes, createCollision2DShape(kind)]);
    onSelect(shapes.length);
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
                "flex min-h-[var(--chrome-row,28px)] cursor-default items-center gap-2 rounded-md px-2 text-xs pointer-coarse:min-h-[var(--touch-target,44px)]",
                index === active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
              )}
              onClick={() => onSelect(index)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") onSelect(index);
              }}
            >
              <Icon className="size-3.5 shrink-0" style={{ color: BLOCKS_COLOR[item.blocks] }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="truncate text-muted-foreground" data-testid={`${testId}-row-${index}-blocks`}>
                {COLLISION_2D_BLOCKS_LABELS[item.blocks]}
              </span>
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="pointer-coarse:size-11"
                  aria-label={`Delete ${name}`}
                  data-testid={`${testId}-row-${index}-delete`}
                  onClick={(event) => {
                    event.stopPropagation();
                    remove(index);
                  }}
                >
                  <Trash2Icon />
                </Button>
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
                className="self-start pointer-coarse:min-h-11"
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
