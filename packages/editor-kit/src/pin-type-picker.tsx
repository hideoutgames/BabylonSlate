import { useMemo, type ReactElement } from "react";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";
import { TypeColorMark } from "./type-color-mark";
import type { ClassPickerEntry } from "./class-picker";
import { classSearchItem } from "./class-search-item";
import { SearchDropdown } from "./search-dropdown";
import { ValueButton } from "./value-button";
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
  /** Classes a search also finds, each picked as an Object of that Class (`onSelectClass`). */
  classes?: readonly ClassPickerEntry[];
  onSelectClass?: (classId: string) => void;
  "data-testid"?: string;
};

/** Row id prefix of a Class, whose id could be a type's. */
const CLASS_ROW_PREFIX = "class:";
const NO_CLASSES: readonly ClassPickerEntry[] = [];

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
  classes = NO_CLASSES,
  onSelectClass,
  "data-testid": testId,
}: PinTypeMenuProps) {
  const classItems = useMemo(
    () => classes.map((entry) => ({ ...classSearchItem(entry), id: `${CLASS_ROW_PREFIX}${entry.id}`, group: "Object of Class", searchOnly: true })),
    [classes],
  );
  return (
    <SearchDropdown
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      items={[...types.map((type) => ({
        id: type,
        label: labels?.[type] ?? pinPickerLabel(type),
        keywords: PICKER_KEYWORDS[type],
        leading: <TypeColorMark colorVar={pinPickerColorVar(type)} shape={pinPickerShape(type)} />,
      })), ...classItems]}
      onSelect={(id) => {
        if (id.startsWith(CLASS_ROW_PREFIX)) onSelectClass?.(id.slice(CLASS_ROW_PREFIX.length));
        else onSelect(id as PinPickerType);
      }}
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
  /** What the type is of: a row's label, or a list row's name and "Type". */
  "aria-label"?: string;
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
  "aria-label": ariaLabel = "Type",
  "data-testid": testId = "pin-type-picker",
}: PinTypePickerProps) {
  const readOnly = useEditorReadOnly();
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
      <ValueButton
        type="button"
        variant={compact ? "ghost" : "outline"}
        size={compact ? "xs" : "sm"}
        disabled={disabled || readOnly}
        className={cn(
          "justify-start",
          compact
            ? "h-6 shrink-0 px-1.5 font-normal text-muted-foreground hover:text-foreground pointer-coarse:min-h-[var(--touch-control)]"
            : "min-h-[var(--chrome-row,28px)]",
          className,
        )}
        title={compact ? label : undefined}
        data-testid={testId}
        aria-label={ariaLabel}
      >
        {/* Names the stored type, even one this picker does not offer. */}
        <TypeColorMark
          colorVar={pinPickerColorVar(value)}
          shape={pinPickerShape(value)}
          label={label}
        />
      </ValueButton>
    </PinTypeMenu>
  );
}
