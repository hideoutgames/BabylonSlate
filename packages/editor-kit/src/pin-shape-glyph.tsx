import { IconLayoutGrid, IconLayoutGridFilled, IconLayoutList, IconLayoutListFilled } from "@tabler/icons-react";
import { cn } from "@haptic/ui/lib/utils";

/** `reference` is a by-reference pin: a diamond like an exec pin's, drawn smaller. */
export type PinShape = "diamond" | "reference" | "circle" | "list" | "map" | "square";

/**
 * A delegate square's dark shade: its own colour darkened. An unconnected
 * square is this dark red inside a light-red border; a connected one swaps
 * them, light red inside a dark-red border. It derives from the pin colour, so
 * an editor theme that recolours delegates keeps it.
 */
export function squareShade(color: string | undefined): string {
  return `color-mix(in oklch, ${color ?? "currentColor"} 50%, black)`;
}

export function pinShapeForContainer(
  container?: string | null,
): PinShape {
  if (container === "array") return "list";
  if (container === "map") return "map";
  return "circle";
}

/**
 * The glyph for a pin or variable type. Array and Map draw Tabler's layout list and layout grid as published: the
 * outline unplugged, the filled icon once `connected`. A `soft` circle (a Soft, Load On Demand, asset or Class
 * reference) has a dashed outline, and once `connected` its fill sits inside that dashed ring; other shapes ignore it.
 */
export function PinShapeGlyph({
  shape,
  connected = false,
  outlined = true,
  soft = false,
  color,
  size,
  className,
  "data-testid": testId,
  "data-icon": dataIcon,
}: {
  shape: PinShape;
  connected?: boolean;
  /** A filled circle keeps its outline in its own colour, so it stays the size of the hollow one; list chrome turns it off for plain marks. */
  outlined?: boolean;
  /** A Soft (Load On Demand) reference: a circle draws a dashed outline. */
  soft?: boolean;
  color?: string;
  size?: string | number;
  className?: string;
  "data-testid"?: string;
  "data-icon"?: string;
}) {
  const dimension = size ?? "1em";
  const styleSize = typeof dimension === "number" ? `${dimension}px` : dimension;

  if (shape === "list" || shape === "map") {
    const Icon = shape === "list" ? (connected ? IconLayoutListFilled : IconLayoutList) : connected ? IconLayoutGridFilled : IconLayoutGrid;
    return (
      <Icon
        className={cn("block", className)}
        data-pin-shape={shape}
        data-pin-connected={connected ? "true" : "false"}
        data-testid={testId}
        data-icon={dataIcon}
        aria-hidden="true"
        style={{ width: styleSize, height: styleSize, color }}
      />
    );
  }

  // A square reads larger than a circle of the same size, so it is drawn smaller; a reference
  // diamond is smaller still, so it never reads as an exec pin.
  const square = shape === "square";
  const side = square ? `calc(${styleSize} * 0.82)` : shape === "reference" ? `calc(${styleSize} * 0.6)` : styleSize;
  const shade = square ? squareShade(color) : undefined;
  const dashed = soft && shape === "circle";
  return (
    <span
      className={cn(
        "block",
        connected && !outlined && !square && !dashed ? "" : "border-2",
        // Plugged in, the fill stops short of the dashed ring so the ring still shows.
        dashed && "border-dashed",
        dashed && connected && "p-px",
        shape === "diamond" || shape === "reference" ? "rotate-45 rounded-sm" : square ? "rounded-sm" : "rounded-full",
        className,
      )}
      data-pin-shape={shape}
      data-pin-soft={dashed ? "true" : undefined}
      data-pin-connected={connected ? "true" : "false"}
      data-testid={testId}
      data-icon={dataIcon}
      aria-hidden="true"
      style={{
        width: side,
        height: side,
        // Longhands for a dashed circle, so its fill can stop at the content box inside the ring.
        ...(dashed
          ? { backgroundColor: connected ? color : "transparent", backgroundClip: "content-box" }
          : { background: connected ? color : (shade ?? "transparent") }),
        borderColor: square && connected ? shade : color,
      }}
    />
  );
}
