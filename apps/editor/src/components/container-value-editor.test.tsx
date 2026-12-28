import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PropertyGrid } from "@haptic/editor-kit";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { classVariableValueRows, type LineageVariable } from "../lib/class-variable-value-rows";
import type { ValuePickRequest, ValueRowEditors } from "../lib/typed-value-rows";

afterEach(cleanup);

const LINEAGE = { classId: "Base" } as const;
const SCORES: LineageVariable = { ...LINEAGE, id: "v-scores", name: "Scores", typeId: "int", container: "array", defaultValue: [1, 2] };
const AMMO: LineageVariable = { ...LINEAGE, id: "v-ammo", name: "Ammo", typeId: "int", container: "map", keyTypeId: "string", defaultValue: [{ key: "bow", value: 3 }] };
const TARGET: LineageVariable = { ...LINEAGE, id: "v-target", name: "Target", typeId: "object", typeClassId: "Actor" };
const ALLIES: LineageVariable = { ...LINEAGE, id: "v-allies", name: "Allies", typeId: "object", typeClassId: "Actor", container: "array" };
const reference = (actorId: string) => ({ $sceneValue: "reference", actorId });

/** The Inspector's rows over a value store that keeps edits as a placed actor does. */
function show(variables: LineageVariable[], initial: Record<string, unknown> = {}, extra: Partial<ValueRowEditors> = {}, inherited?: Record<string, unknown>) {
  const store = { current: initial };
  const picks: ValuePickRequest[] = [];
  function Host() {
    const [stored, setStored] = useState(initial);
    store.current = stored;
    return <PropertyGrid rows={classVariableValueRows({
      idPrefix: "a0", ownerLabel: "Hero 1", className: "Base", variables, stored, showAll: true, ...(inherited ? { inherited } : {}),
      update: (id, value) => setStored((current) => {
        const next = { ...current, [id]: value };
        if (value === undefined) delete next[id];
        return next;
      }),
      editors: { schemas: mergeEngineTypeSchemas({}), enumMembers: {}, assetEntries: [], classEntries: [], onPick: (request) => picks.push(request), ...extra },
    })} />;
  }
  render(<Host />);
  return { store, picks };
}
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const type = (name: string, text: string) => {
  field(name).focus();
  fireEvent.change(field(name), { target: { value: text } });
  fireEvent.blur(field(name));
};

it("edits an Array value item by item, keeps it only while it differs, and resets to the Class's", () => {
  const { store } = show([SCORES]);
  expect([field("Item 1").value, field("Item 2").value]).toEqual(["1", "2"]);
  fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
  type("Item 3", "9");
  expect(store.current).toEqual({ "v-scores": [1, 2, 9] });
  fireEvent.click(screen.getByRole("button", { name: "Reset Scores" }));
  expect(store.current).toEqual({});
  expect(screen.queryByRole("textbox", { name: "Item 3" })).toBeNull();
  // Back to the Class's items by hand is no value of its own either.
  type("Item 1", "5");
  expect(store.current).toEqual({ "v-scores": [5, 2] });
  type("Item 1", "1");
  expect(store.current).toEqual({});
});

it("edits a Map value by entry and refuses a key another entry has", () => {
  const { store } = show([AMMO]);
  fireEvent.click(screen.getByRole("button", { name: "Add Entry" }));
  expect(store.current).toEqual({ "v-ammo": [{ key: "bow", value: 3 }, { key: "Key", value: 0 }] });
  const second = within(screen.getByTestId("class-variable-value-Ammo-entries-1-row"));
  const key = second.getByRole("textbox", { name: "Key" });
  fireEvent.change(key, { target: { value: "bow" } });
  fireEvent.blur(key);
  expect(screen.getByText("Another entry already uses this key. Choose a different key.")).toBeTruthy();
  expect(store.current["v-ammo"]).toEqual([{ key: "bow", value: 3 }, { key: "Key", value: 0 }]);
});

it("resets a component's list to the one its Prefab gives it", () => {
  const { store } = show([SCORES], { "v-scores": [7] }, {}, { "v-scores": [4] });
  fireEvent.click(screen.getByRole("button", { name: "Reset Scores" }));
  expect(store.current).toEqual({ "v-scores": [4] });
});

it("flags a list its variable no longer takes and shows the Class's", () => {
  show([SCORES], { "v-scores": 5 });
  expect(field("Item 2").value).toBe("2");
  expect(screen.getByText(/^Hero 1's Scores value 5 is not an Int Array any more/)).toBeTruthy();
});

it("lists an Object variable of an Actor Class only where a Scene's actors can be picked, and stores a reference", () => {
  const { store } = show([TARGET, ALLIES]);
  expect(screen.queryByText("Target")).toBeNull();
  expect(screen.queryByText("Allies")).toBeNull();
  expect(store.current).toEqual({});
  cleanup();

  const picked = show([TARGET, ALLIES], {}, { sceneActors: () => [{ actorId: "a1", actorName: "Gate", classId: "Actor" }] });
  fireEvent.click(within(screen.getByTestId("class-variable-value-Target")).getByTestId("property-a0-var-v-target"));
  expect(picked.picks).toMatchObject([{ kind: "actor", constraint: "Actor" }]);
  // An actor of another Scene, which a pasted row can name, is not taken.
  picked.picks[0]!.write("elsewhere");
  expect(picked.store.current).toEqual({});
});

it("shows the actor an Object variable holds by its name", () => {
  const { store } = show([TARGET, ALLIES], { "v-target": reference("a1"), "v-allies": [reference("a1"), null] },
    { sceneActors: () => [{ actorId: "a1", actorName: "Gate", classId: "Actor" }] });
  expect(within(screen.getByTestId("class-variable-value-Target")).getByText("Gate")).toBeTruthy();
  expect(within(screen.getByTestId("class-variable-value-Allies-entries-0-row")).getByText("Gate")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reset Target" }));
  expect(store.current).toEqual({ "v-allies": [reference("a1"), null] });
});
