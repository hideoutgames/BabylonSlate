import type { ReactElement } from "react";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import { TypeColorMark } from "./type-color-mark";
import { SearchDropdown } from "./search-dropdown";
import {
  PIN_PICKER_TYPES,
  pinPickerColorVar,
  pinPickerLabel,
  pinPickerShape,
  type PinPickerType,
} from "./pin-types";

export type PinTypeMenuProps = {
  onSelect: (type: PinPickerType) => void;
  children: ReactElement;
  title?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  types?: readonly string[];
  /** Contextual names for generic value shapes (for example Data Definition). */
  labels?: Readonly<Record<string, string>>;
  "data-testid"?: string;
};

/**
 * Other words a type is found by: the names pin menus and the docs use (Object Reference, Class Reference,
 * Asset Reference), what an Object holds (an actor, a component or a shown Scene Layer), the Scene Layer an Asset can
 * be, the long names of Bool and Int, and Structure's Data Definitions and Unreal's Struct.
 */
const PICKER_KEYWORDS: Readonly<Record<string, string>> = {
  bool: "Boolean",
  int: "Integer",
  object: "Object Reference Actor Component Scene Layer",
  class: "Class Reference",
  asset: "Asset Reference Scene Layer",
  struct: "Struct Data Definition Record",
};

/** Searchable, colored pin-type popup anchored to any trigger (type pickers, Add Variable / Add Field). */
export function PinTypeMenu({
  onSelect,
  children,
  title = "Pin Type",
  open,
  onOpenChange,
  types = PIN_PICKER_TYPES,
  labels,
  "data-testid": testId,
}: PinTypeMenuProps) {
  return (
    <SearchDropdown
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      items={types.map((type) => ({
        id: type,
        label: labels?.[type] ?? pinPickerLabel(type),
        keywords: PICKER_KEYWORDS[type],
        leading: <TypeColorMark colorVar={pinPickerColorVar(type)} shape={pinPickerShape(type)} />,
      }))}
      onSelect={(id) => onSelect(id as PinPickerType)}
      placeholder="Search types"
      data-testid={testId}
    >
      {children}
    </SearchDropdown>
  );
}

export type PinTypePickerProps = {
  value: PinPickerType | string;
  onChange: (type: PinPickerType) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  types?: readonly string[];
  /** Contextual names for generic value shapes (for example Data Definition). */
  labels?: Readonly<Record<string, string>>;
  /** Borderless row trigger for dense lists; the default is an outline button. */
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  "data-testid"?: string;
};

/** Colored searchable type picker (Unreal pin-type dropdown). */
export function PinTypePicker({
  value,
  onChange,
  open,
  onOpenChange,
  types = PIN_PICKER_TYPES,
  labels,
  compact = false,
  disabled = false,
  className,
  "data-testid": testId = "pin-type-picker",
}: PinTypePickerProps) {
  const label = labels?.[value] ?? pinPickerLabel(value);
  return (
    <PinTypeMenu
      open={open}
      onOpenChange={onOpenChange}
      types={types}
      labels={labels}
      onSelect={onChange}
      data-testid={`${testId}-menu`}
    >
      <Button
        type="button"
        variant={compact ? "ghost" : "outline"}
        size={compact ? "xs" : "sm"}
        disabled={disabled}
        className={cn(
          "justify-start",
          compact
            ? "h-6 shrink-0 px-1.5 font-normal text-muted-foreground hover:text-foreground pointer-coarse:min-h-[var(--touch-control)]"
            : "min-h-[var(--chrome-row,28px)]",
          className,
        )}
        title={compact ? label : undefined}
        data-testid={testId}
        aria-label="Pin type"
      >
        {/* Names the stored type, even one this picker does not offer. */}
        <TypeColorMark
          colorVar={pinPickerColorVar(value)}
          shape={pinPickerShape(value)}
          label={label}
        />
      </Button>
    </PinTypeMenu>
  );
}
