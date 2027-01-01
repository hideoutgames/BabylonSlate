import { NamedListEditor, NumberField, type ValueInheritance, useEditorReadOnly } from "@haptic/editor-kit";
import { parseOverlayGridPanelProperties } from "@haptic/core";

const ROW_CONTROL = "min-h-[var(--chrome-row,28px)] pointer-coarse:min-h-[var(--touch-control)]";

/**
 * A 2D Grid Panel's Column Fill and Row Fill: one weight per column or row, in order (0 sizes the track to its content,
 * more takes that share of the space Auto tracks leave). Each list adds a track at weight 1.
 */
export function GridPanelFillFields({ properties, onChange, inheritance, "data-testid": testId = "grid-panel-fill" }: {
  properties: Readonly<Record<string, unknown>>;
  onChange: (key: "columnFill" | "rowFill", value: number[]) => void;
  /** How each list follows its Class's. */
  inheritance?: (key: "columnFill" | "rowFill") => ValueInheritance | undefined;
  "data-testid"?: string;
}) {
  const readOnly = useEditorReadOnly();
  const fills = parseOverlayGridPanelProperties(properties);
  const list = (key: "columnFill" | "rowFill", title: string, item: string) => {
    const values = fills[key];
    return (
      <NamedListEditor
        title={title}
        inheritance={inheritance?.(key)}
        itemLabel={item}
        addLabel={`Add ${item}`}
        values={values.map(String)}
        onChange={(next) => onChange(key, next.map(Number))}
        onAdd={() => onChange(key, [...values, 1])}
        renderItem={({ value, index, onChange: change }) => (
          <NumberField
            aria-label={`${item} ${index + 1}`}
            className={ROW_CONTROL}
            value={Number(value)}
            disabled={readOnly}
            min={0}
            onChange={(next) => change(String(next))}
            data-testid={`${testId}-${key}-${index}`}
          />
        )}
        data-testid={`${testId}-${key}`}
      />
    );
  };
  return (
    <div className="flex flex-col gap-2 px-1 py-2" data-testid={testId}>
      {list("columnFill", "Column Fill", "Column")}
      {list("rowFill", "Row Fill", "Row")}
    </div>
  );
}
