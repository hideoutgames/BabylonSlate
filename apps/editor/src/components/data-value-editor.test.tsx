import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import type { useDataCatalog } from "../lib/use-data-catalog";
import { DataValueEditor } from "./data-value-editor";

afterEach(cleanup);

const catalogOf = (schemas: ReturnType<typeof mergeEngineTypeSchemas>): ReturnType<typeof useDataCatalog> => ({
  assets: [], byGuid: new Map(), schemas, enumMembers: {}, pickerAssets: [], propertyAssets: [], classEntries: [],
  types: { structures: [], enums: [], dataDefinitions: [] },
});

it("stops mutually recursive Definition branches without suppressing editable sibling values", () => {
  const schemas = mergeEngineTypeSchemas({ dataDefinitions: {
    a: { name: "A", fields: [
      { id: "first", name: "First", typeId: "struct", typeClassId: "b" },
      { id: "second", name: "Second", typeId: "struct", typeClassId: "b" },
    ] },
    b: { name: "B", fields: [
      { id: "amount", name: "Amount", typeId: "float" },
      { id: "loop", name: "Loop", typeId: "struct", typeClassId: "a" },
    ] },
  } });
  const catalog = catalogOf(schemas);
  render(<DataValueEditor field={{ id: "Root", name: "Root", typeId: "struct", typeClassId: "a" }}
    value={{ first: { amount: 1 }, second: { amount: 2 } }} defaultValue={{}}
    onChange={() => undefined} label="Root" path="root" disabled={false} catalog={catalog} issues={[]} />);
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  expect((screen.getByRole("textbox", { name: "Root First Amount" }) as HTMLInputElement).value).toBe("1");
  expect((screen.getByRole("textbox", { name: "Root Second Amount" }) as HTMLInputElement).value).toBe("2");
});

it("refuses a Map key another entry has, says so on a key stored twice, and adds entries under a free key", () => {
  let stored: unknown;
  function Host({ initial }: { initial: unknown }) {
    const [value, setValue] = useState(initial);
    stored = value;
    return <DataValueEditor field={{ id: "ammo", name: "Ammo", typeId: "int", container: "map", keyTypeId: "string" }} value={value} defaultValue={[]}
      onChange={setValue} label="Ammo" path="ammo" disabled={false} catalog={catalogOf(mergeEngineTypeSchemas({}))} issues={[]} />;
  }
  const key = (index: number) => screen.getByRole("textbox", { name: `Ammo Key ${index}` }) as HTMLInputElement;
  const error = "Another entry already uses this key. Choose a different key.";
  const view = render(<Host initial={[{ key: "bow", value: 1 }, { key: "gun", value: 2 }]} />);
  // Typing through a taken key on the way to a free one is fine: an edit counts when it ends.
  const type = (index: number, text: string) => { key(index).focus(); fireEvent.change(key(index), { target: { value: text } }); };
  type(2, "bow");
  expect(screen.queryByText(error)).toBeNull();
  fireEvent.blur(key(2));
  expect(stored).toEqual([{ key: "bow", value: 1 }, { key: "gun", value: 2 }]);
  expect(key(2).value).toBe("gun");
  expect(screen.getAllByText(error)).toHaveLength(1);
  type(2, "bows");
  fireEvent.blur(key(2));
  expect(stored).toEqual([{ key: "bow", value: 1 }, { key: "bows", value: 2 }]);
  expect(screen.queryByText(error)).toBeNull();
  for (let added = 0; added < 2; added += 1) fireEvent.click(screen.getByRole("button", { name: "Add Entry" }));
  expect((stored as { key: string }[]).map((entry) => entry.key)).toEqual(["bow", "bows", "Key", "Key_1"]);
  expect(screen.queryByText(error)).toBeNull();
  view.unmount();
  render(<Host initial={[{ key: "bow", value: 1 }, { key: "bow", value: 2 }]} />);
  expect(screen.getAllByText(error)).toHaveLength(1);
});
