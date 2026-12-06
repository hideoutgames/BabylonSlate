import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { normalizeExtensionFields, type ExtensionFieldValue, type ExtensionFieldValues } from "@haptic/assets";
import { EditorExtensionHost, type EditorExtensionServices, type ExtensionPropertyEditorProps } from "../lib/editor-extension-host";
import { ExtensionFieldList } from "./extension-fields";

const harness = vi.hoisted(() => ({
  editors: new Map<string, unknown>(),
  revision: 0,
  listeners: new Set<() => void>(),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => {
  const assets = [
    { path: "assets/Hero.texture.hasset", header: { guid: "tex-hero", name: "Hero", type: "Texture" } },
    { path: "assets/Villain.texture.hasset", header: { guid: "tex-villain", name: "Villain", type: "Texture" } },
    { path: "assets/Theme.sound.hasset", header: { guid: "snd-theme", name: "Theme", type: "Sound" } },
  ];
  return {
    assetRegistry: {
      list: () => assets,
      getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
    } as never,
    extensionService: {
      subscribe: (listener: () => void) => {
        harness.listeners.add(listener);
        return () => harness.listeners.delete(listener);
      },
      getSnapshot: () => ({ uiRevision: harness.revision }),
      propertyEditor: (extensionGuid: string, id: string) => harness.editors.get(`${extensionGuid}/${id}`),
    } as never,
  };
}));

// Base UI checkboxes dispatch PointerEvent, which jsdom lacks.
beforeEach(() => vi.stubGlobal("PointerEvent", MouseEvent));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  harness.editors.clear();
  harness.listeners.clear();
});

/** Registers (or removes) a property editor and tells subscribers, as the service does. */
function setEditor(id: string, component: unknown) {
  act(() => {
    if (component) harness.editors.set(`dialogue/${id}`, component);
    else harness.editors.delete(`dialogue/${id}`);
    harness.revision += 1;
    for (const listener of harness.listeners) listener();
  });
}

/** The field list with its values in state, reporting each change. */
function Form({ fields, initial, onChange }: { fields: unknown[]; initial: ExtensionFieldValues; onChange?: (fieldId: string, value: ExtensionFieldValue) => void }) {
  const [values, setValues] = useState(initial);
  return <ExtensionFieldList extensionGuid="dialogue" fields={normalizeExtensionFields(fields)} values={values} idPrefix="form"
    onChange={(fieldId, value) => {
      onChange?.(fieldId, value);
      setValues((previous) => ({ ...previous, [fieldId]: value }));
    }} />;
}

function ChoicesEditor({ value, onChange, readOnly }: ExtensionPropertyEditorProps) {
  const count = Array.isArray(value) ? value.length : 0;
  return <button type="button" disabled={readOnly} onClick={() => onChange([...(Array.isArray(value) ? value : []), "New"])}>{count} Choices</button>;
}

describe("ExtensionFieldList", () => {
  it("renders a custom field with the extension's property editor, passing its value and taking its changes", () => {
    setEditor("choices", ChoicesEditor);
    const onChange = vi.fn();
    render(<Form fields={[{ id: "choices", label: "Choices", type: "custom", editor: "choices", default: [] }]} initial={{ choices: ["Yes"] }} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "1 Choices" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("choices", ["Yes", "New"]);
    expect(screen.getByRole("button", { name: "2 Choices" })).toBeTruthy();
    // Reset writes the default back through the same change.
    fireEvent.click(screen.getByRole("button", { name: "Reset Choices" }));
    expect(onChange).toHaveBeenLastCalledWith("choices", []);
  });

  it("shows an error row while the editor is unregistered or after it throws, and recovers when another is registered", () => {
    const thrown = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Form fields={[
      { id: "choices", label: "Choices", type: "custom", editor: "choices" },
      { id: "name", label: "Name", type: "text", default: "Intro" },
    ]} initial={{}} />);
    expect(screen.getByText("Property editor choices is not available.")).toBeTruthy();

    setEditor("choices", () => { throw new Error("Broken editor"); });
    expect(screen.getByText("Property editor choices is not available.")).toBeTruthy();
    // The rest of the form keeps working.
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Intro");

    setEditor("choices", ChoicesEditor);
    expect(screen.queryByText("Property editor choices is not available.")).toBeNull();
    expect(screen.getByRole("button", { name: "0 Choices" })).toBeTruthy();
    thrown.mockRestore();
  });

  it("adds, reorders and removes struct list items, keeping each item's id", () => {
    const onChange = vi.fn();
    render(<Form
      fields={[{ id: "choices", label: "Choices", type: "list", maxItems: 3, fields: [{ id: "text", label: "Text", type: "text", default: "Choice" }] }]}
      initial={{ choices: [{ id: "item-1", text: "Yes" }, { id: "item-3", text: "No" }] }}
      onChange={onChange}
    />);
    const list = screen.getByTestId("property-form-choices");

    fireEvent.click(within(list).getByTestId("property-form-choices-add"));
    // The new item takes the smallest unused id and the item defaults.
    expect(onChange).toHaveBeenLastCalledWith("choices", [{ id: "item-1", text: "Yes" }, { id: "item-3", text: "No" }, { id: "item-2", text: "Choice" }]);
    expect((within(list).getByTestId("property-form-choices-add") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(list).getByTestId("property-form-choices-0-move-down"));
    expect(onChange).toHaveBeenLastCalledWith("choices", [{ id: "item-3", text: "No" }, { id: "item-1", text: "Yes" }, { id: "item-2", text: "Choice" }]);

    // Editing an item's field writes that item, id kept.
    fireEvent.change(screen.getByTestId("property-form-choices-item-1-text"), { target: { value: "Sure" } });
    expect(onChange).toHaveBeenLastCalledWith("choices", [{ id: "item-3", text: "No" }, { id: "item-1", text: "Sure" }, { id: "item-2", text: "Choice" }]);

    fireEvent.click(within(list).getByTestId("property-form-choices-0-remove"));
    expect(onChange).toHaveBeenLastCalledWith("choices", [{ id: "item-1", text: "Sure" }, { id: "item-2", text: "Choice" }]);
  });

  it("shows a list field that names a property editor with that editor, storing its changes as a resolved list", () => {
    const onChange = vi.fn();
    const fields = [{
      id: "choices", label: "Choices", type: "list", editor: "choices", maxItems: 2,
      fields: [{ id: "text", label: "Text", type: "text", default: "Choice" }],
    }];
    render(<Form fields={fields} initial={{ choices: [{ id: "item-1", text: "Yes" }] }} onChange={onChange} />);
    // Without the editor the built-in list stays usable under an error.
    expect(screen.getByText("Property editor choices is not available.")).toBeTruthy();
    expect(screen.getByTestId("property-form-choices-add")).toBeTruthy();

    setEditor("choices", ChoicesEditor);
    expect(screen.queryByText("Property editor choices is not available.")).toBeNull();
    expect(screen.queryByTestId("property-form-choices-add")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 Choices" }));
    // The editor's raw item becomes an item with an id and the item defaults.
    expect(onChange).toHaveBeenLastCalledWith("choices", [{ id: "item-1", text: "Yes" }, { id: "item-2", text: "Choice" }]);
    fireEvent.click(screen.getByRole("button", { name: "2 Choices" }));
    // maxItems holds whatever the editor writes.
    expect(onChange).toHaveBeenLastCalledWith("choices", [{ id: "item-1", text: "Yes" }, { id: "item-2", text: "Choice" }]);
  });

  it("picks an asset of an accepted type and shows its name", () => {
    const onChange = vi.fn();
    render(<Form fields={[{ id: "portrait", label: "Portrait", type: "asset", assetTypes: ["Texture"] }]} initial={{ portrait: "tex-hero" }} onChange={onChange} />);
    const row = screen.getByTestId("property-form-portrait");
    expect(row.textContent).toContain("Hero");

    fireEvent.click(row);
    // Only assets of the field's types are offered.
    expect(screen.queryByTestId("search-item-snd-theme")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-tex-villain"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("portrait", "tex-villain");
    expect(screen.getByTestId("property-form-portrait").textContent).toContain("Villain");
  });

  it("renders vector and colour fields as axis and RGBA rows", () => {
    const onChange = vi.fn();
    render(<Form fields={[
      { id: "offset", label: "Offset", type: "vector2" },
      { id: "spawn", label: "Spawn", type: "vector3", default: [1, 2, 3] },
      { id: "tint", label: "Tint", type: "color" },
    ]} initial={{}} onChange={onChange} />);
    expect(within(screen.getByTestId("property-vector3-form-offset")).queryByRole("textbox", { name: /Z/ })).toBeNull();
    fireEvent.change(within(screen.getByTestId("property-vector3-form-offset")).getAllByRole("textbox")[1]!, { target: { value: "4" } });
    expect(onChange).toHaveBeenLastCalledWith("offset", [0, 4]);
    fireEvent.change(screen.getByRole("textbox", { name: "Tint Alpha" }), { target: { value: "0.5" } });
    expect(onChange).toHaveBeenLastCalledWith("tint", [1, 1, 1, 0.5]);
  });

  it("renders a .tsx editor an extension registers, using React state from haptic:editor-ui", async () => {
    const host = new EditorExtensionHost({} as EditorExtensionServices);
    expect(await host.activate({ id: "dialogue", entry: "index.ts", files: [
      { path: "index.ts", source: `import { Counter } from "./code/counter";\nexport function activate(api) { api.ui.registerPropertyEditor("counter", Counter); }` },
      { path: "code/counter.tsx", source: [
        `import { React, Button, Badge } from "haptic:editor-ui";`,
        `export function Counter({ value, onChange, readOnly }: { value: number; onChange(value: number): void; readOnly: boolean }) {`,
        `  const [clicks, setClicks] = React.useState(0);`,
        `  return <div><Badge>{clicks} Clicks</Badge><Button size="sm" disabled={readOnly} onClick={() => { setClicks(clicks + 1); onChange(value + 1); }}>Add</Button></div>;`,
        `}`,
      ].join("\n") },
    ] })).toBe(true);
    expect(host.getDiagnostics()).toEqual([]);
    setEditor("counter", host.propertyEditor("dialogue", "counter"));
    const onChange = vi.fn();
    render(<Form fields={[{ id: "count", label: "Count", type: "custom", editor: "counter", default: 0 }]} initial={{ count: 4 }} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("1 Clicks")).toBeTruthy();
    expect(onChange).toHaveBeenCalledExactlyOnceWith("count", 5);
    await host.dispose();
  }, 30_000);
});
