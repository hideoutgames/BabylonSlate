import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EditorReadOnlyContext } from "./editor-read-only";
import { NamedListEditor } from "./named-list-editor";

function StatefulList({ initial }: { initial: string[] }) {
  const [values, setValues] = useState(initial);
  return <NamedListEditor values={values} onChange={setValues} />;
}

afterEach(() => {
  cleanup();
});

describe("NamedListEditor", () => {
  it.each([
    ["typed names", undefined],
    ["picked rows", () => {}],
  ])("takes no change to %s where the editor is read-only", (_, onAdd) => {
    render(<EditorReadOnlyContext.Provider value><NamedListEditor values={["Default", "Loot"]} onChange={() => {}} onAdd={onAdd} /></EditorReadOnlyContext.Provider>);
    const controls = [...screen.getAllByRole<HTMLButtonElement>("button"), ...screen.queryAllByRole<HTMLInputElement>("textbox")];
    // Two rows, each a name with up, down and trash; then Add, with a field of its own for typed names.
    expect(controls).toHaveLength(onAdd ? 9 : 10);
    expect(controls.filter((control) => !control.disabled)).toEqual([]);
  });

  it("keeps a repeated name being added, and says so, where the list holds one of each", () => {
    const onChange = vi.fn();
    render(<NamedListEditor values={["Default", "Loot"]} onChange={onChange} itemLabel="Sorting Layer" uniqueNames />);
    const field = screen.getByTestId("named-list-add-value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: " Loot " } });
    fireEvent.click(screen.getByTestId("named-list-add"));
    expect(onChange).not.toHaveBeenCalled();
    expect(field.value).toBe(" Loot ");
    expect(screen.getByRole("alert").textContent).toBe('Sorting Layer "Loot" already exists.');
    // Typing on clears the message, and the new name is added.
    fireEvent.change(field, { target: { value: "Loot 2" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByTestId("named-list-add"));
    expect(onChange.mock.calls).toEqual([[["Default", "Loot", "Loot 2"]]]);
  });

  it("drops the message once the name is free again or was added, and says why a name cannot be one", () => {
    function Host() {
      const [values, setValues] = useState(["1", "2"]);
      return <NamedListEditor values={values} onChange={setValues} itemLabel="Case" uniqueNames checkName={(name) => /^\d+$/.test(name) ? undefined : "Enter a whole number."} />;
    }
    render(<Host />);
    const field = screen.getByTestId("named-list-add-value") as HTMLInputElement;
    const add = (name: string) => {
      fireEvent.change(field, { target: { value: name } });
      fireEvent.click(screen.getByTestId("named-list-add"));
    };
    add("two");
    expect([field.value, screen.getByRole("alert").textContent]).toEqual(["two", "Enter a whole number."]);
    add("2");
    expect(screen.getByRole("alert").textContent).toBe('Case "2" already exists.');
    fireEvent.click(screen.getByTestId("named-list-1-remove"));
    expect([screen.queryByRole("alert"), field.getAttribute("aria-invalid")]).toEqual([null, "false"]);
    fireEvent.click(screen.getByTestId("named-list-add"));
    expect([field.value, screen.queryByRole("alert")]).toEqual(["", null]);
  });

  it("edits, adds, removes, and reorders string rows", () => {
    const onChange = vi.fn();
    render(
      <NamedListEditor
        values={["Default", "Foreground"]}
        onChange={onChange}
        title="Sorting Layers"
      />,
    );

    const row = screen.getByTestId("named-list-0-value") as HTMLInputElement;
    fireEvent.change(row, { target: { value: " Background " } });
    // Once per edit: a host that drops blank and repeated names must never see a half-typed one.
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(row);
    expect(onChange.mock.calls).toEqual([[["Background", "Foreground"]]]);

    // Emptying a name is not a removal: the row shows the stored name again.
    onChange.mockClear();
    fireEvent.change(row, { target: { value: " " } });
    fireEvent.blur(row);
    expect(onChange).not.toHaveBeenCalled();
    expect(row.value).toBe("Default");

    onChange.mockClear();
    fireEvent.change(screen.getByTestId("named-list-add-value"), {
      target: { value: "UI" },
    });
    fireEvent.click(screen.getByTestId("named-list-add"));
    expect(onChange).toHaveBeenCalledWith(["Default", "Foreground", "UI"]);

    onChange.mockClear();
    const up = screen.getByTestId("named-list-1-move-up");
    expect(up.className).toMatch(/icon-sm|size-7/);
    fireEvent.click(up);
    expect(onChange).toHaveBeenCalledWith(["Foreground", "Default"]);

    onChange.mockClear();
    fireEvent.click(screen.getByTestId("named-list-0-remove"));
    expect(onChange).toHaveBeenCalledWith(["Foreground"]);
  });

  it("keeps the edited row focused while typing and after reordering", () => {
    render(<StatefulList initial={["Default", "Foreground"]} />);
    const input = screen.getByTestId("named-list-0-value") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "Defaults" } });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Defaults");

    fireEvent.click(screen.getByTestId("named-list-0-move-down"));
    expect(screen.getByTestId("named-list-1-value")).toBe(input);
    expect(input.value).toBe("Defaults");
  });

  it("renders a custom item control", () => {
    const onChange = vi.fn();
    render(
      <NamedListEditor
        values={["guid-a"]}
        onChange={onChange}
        renderItem={({ value, onChange: change }) => (
          <button
            type="button"
            data-testid="custom-item"
            onClick={() => change("guid-b")}
          >
            {value}
          </button>
        )}
      />,
    );
    fireEvent.click(screen.getByTestId("custom-item"));
    expect(onChange).toHaveBeenCalledWith(["guid-b"]);
  });

  it("uses a custom add action instead of a typed name field", () => {
    const onAdd = vi.fn();
    render(
      <NamedListEditor
        values={["guid-a"]}
        onChange={() => {}}
        onAdd={onAdd}
        addLabel="Add Fallback"
      />,
    );
    expect(screen.queryByTestId("named-list-add-value")).toBeNull();
    fireEvent.click(screen.getByTestId("named-list-add"));
    expect(onAdd).toHaveBeenCalled();
  });
});
