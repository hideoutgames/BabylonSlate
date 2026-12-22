import type {
  ComponentProps,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";
import { Card, CardHeader, CardTitle } from "@haptic/ui/components/card";
import { cn } from "@haptic/ui/lib/utils";
import { TypeVisualIcon, type TypeVisual } from "./type-visuals";

export interface CatalogCardProps
  extends Omit<ComponentProps<"div">, "children" | "onClick" | "onSelect" | "title"> {
  title: string;
  visual: TypeVisual;
  /** Thumbnail shown in the preview well; the type icon stands in without one. */
  imageUrl?: string | null;
  /** Click, tap, Enter or Space; the event carries the modifier keys. */
  onSelect: (
    event: ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>,
  ) => void;
  /** Selected cards take the Content Browser tile's selection ring. */
  selected?: boolean;
  /** Small mark after the title, such as a plugin glyph. */
  titleAdornment?: ReactNode;
}

/** Type icon size in a card's well. */
const CATALOG_CARD_ICON_SIZE = 28;

// `Card size="sm"` sets its title to text-sm through a group variant; override at that variant.
const CARD_TITLE = "truncate text-[11px] font-medium group-data-[size=sm]/card:text-[11px]";

/**
 * Pickable card for narrow docked panels, styled like the Content Browser
 * asset tile: the type's glyph or thumbnail, then the title. A non-button host
 * preserves touch scrolling.
 */
export function CatalogCard({
  title,
  visual,
  imageUrl,
  onSelect,
  selected = false,
  titleAdornment,
  className,
  onKeyDown,
  role = "button",
  tabIndex = 0,
  ...props
}: CatalogCardProps) {
  return (
    <Card
      size="sm"
      {...props}
      role={role}
      tabIndex={tabIndex}
      title={title}
      className={cn(
        "catalog-card content-tile w-full cursor-pointer select-none gap-0 py-0 text-left ring-0 outline-none touch-pan-y",
        "focus-visible:ring-2 focus-visible:ring-ring",
        selected && "content-tile-selected",
        className,
      )}
      data-selected={selected ? "true" : undefined}
      onClick={onSelect}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          (event.key !== "Enter" && event.key !== " ")
        )
          return;
        event.preventDefault();
        onSelect(event);
      }}
    >
      <span className="relative aspect-[4/3] w-full shrink-0">
        <span className="absolute inset-0 flex items-center justify-center overflow-hidden">
          {imageUrl ? (
            <img
              src={imageUrl}
              alt=""
              draggable={false}
              className="size-full object-contain"
              data-slot="catalog-card-image"
            />
          ) : (
            <TypeVisualIcon visual={visual} size={CATALOG_CARD_ICON_SIZE} />
          )}
        </span>
      </span>
      <CardHeader className="min-h-0 w-full gap-0.5 px-1.5 pt-0.5 pb-1.5">
        {titleAdornment ? (
          <span className="flex min-w-0 items-center gap-1">
            <CardTitle className={cn("min-w-0 flex-1", CARD_TITLE)}>{title}</CardTitle>
            {titleAdornment}
          </span>
        ) : (
          <CardTitle className={CARD_TITLE}>{title}</CardTitle>
        )}
      </CardHeader>
    </Card>
  );
}

/** Responsive grid of catalog cards, each near 4.5rem wide: three across a 260px column. */
export function CatalogCardGrid({
  label,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      {...props}
      className={cn("grid grid-cols-[repeat(auto-fill,minmax(min(4.5rem,100%),1fr))] gap-1.5", className)}
    >
      {children}
    </div>
  );
}

/** The 20px muted heading above a group of cards or rows (Place Actors, the Assets window's 2D groups). */
export function CatalogSectionHeading({
  className,
  ...props
}: ComponentProps<"h3">) {
  return (
    <h3
      {...props}
      className={cn("h-5 truncate px-0.5 text-xs leading-5 font-medium text-muted-foreground", className)}
    />
  );
}
