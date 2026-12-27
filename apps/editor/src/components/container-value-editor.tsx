import { EntryListEditor, PropertyGrid, type PropertyRow } from "@haptic/editor-kit";
import type { ValueInheritance } from "@haptic/editor-kit";
import { parseMapDefaultEntries } from "@haptic/core";
import type { EnumMemberChoices } from "../lib/graph-inspector";
import { nextMapKey, useMapKeyEdits } from "../lib/map-default-keys";

/** The type of an Array's items, or of a Map's keys or values. */
export type ContainerEntryType = { typeId: string; typeClassId?: string };

export type ContainerValueEditorProps = {
  container: "array" | "map";
  /** An Array's items or a Map's values. */
  item: ContainerEntryType;
  /** A Map's keys. */
  mapKey: ContainerEntryType;
  value: unknown;
  onChange: (value: unknown) => void;
  /** The rows of one item, key or value. `pinId` tells it apart from the list's others. */
  rowsOf: (type: ContainerEntryType, value: unknown, onChange: (value: unknown) => void, options: { label: string; pinId: string }) => PropertyRow[];
  /** What a new item, key or value starts as. */
  seed: (type: ContainerEntryType) => unknown;
  enumMembers: EnumMemberChoices | undefined;
  title?: string;
  inheritance?: ValueInheritance;
  "data-testid"?: string;
};

/**
 * One value of an Array or Map variable, item by item: every item, key and value with its own type's rows. A Map refuses
 * a key another entry has (`useMapKeyEdits`).
 */
export function ContainerValueEditor({ container, item: itemType, mapKey, value, onChange, rowsOf, seed, enumMembers, title, inheritance, "data-testid": testId }: ContainerValueEditorProps) {
  const entries = container === "map" ? parseMapDefaultEntries(value) : [];
  const keys = useMapKeyEdits(entries);
  if (container === "map") {
    return (
      <EntryListEditor
        items={entries}
        onChange={onChange}
        onCreate={() => ({ key: nextMapKey(mapKey, entries, enumMembers, seed(mapKey)), value: seed(itemType) })}
        title={title}
        inheritance={inheritance}
        addLabel="Add Entry"
        countNoun={{ one: "entry", other: "entries" }}
        touchAdaptive
        data-testid={testId}
        renderItem={({ item, index, onChange: changeItem }) => (
          <PropertyGrid
            orientation="horizontal"
            density="compact"
            rows={[
              ...keys.rows(index, rowsOf(mapKey, item.key, keys.change(index, (key) => changeItem({ ...item, key })), { label: "Key", pinId: `key-${index}` })),
              ...rowsOf(itemType, item.value, (next) => changeItem({ ...item, value: next }), { label: "Value", pinId: `value-${index}` }),
            ]}
          />
        )}
      />
    );
  }
  return (
    <EntryListEditor
      items={Array.isArray(value) ? value as unknown[] : []}
      onChange={onChange}
      onCreate={() => seed(itemType)}
      title={title}
      inheritance={inheritance}
      addLabel="Add Item"
      touchAdaptive
      data-testid={testId}
      renderItem={({ item, index, onChange: changeItem }) => {
        const name = `Item ${index + 1}`;
        const rows = rowsOf(itemType, item, changeItem, { label: name, pinId: `item-${index}` });
        // One value needs no name beside it; a Structure's fields do, without the item's own in front.
        if (rows.every((row) => row.label === name)) return <PropertyGrid hideLabels orientation="horizontal" density="compact" rows={rows} />;
        return (
          <div role="group" aria-label={name}>
            <PropertyGrid orientation="horizontal" density="compact" rows={rows.map((row) => ({ ...row, label: row.label.replace(`${name} `, "") }))} />
          </div>
        );
      }}
    />
  );
}
