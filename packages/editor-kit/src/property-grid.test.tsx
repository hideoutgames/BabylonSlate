import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { flushTextDrafts } from "./text-draft";
import { PropertyGrid, type Color4Value, type PropertyRow, type RangeValue, type Vector3Value } from "./property-grid";
import { mergePropertyRows } from "./merge-property-rows";
import { EditorReadOnlyContext } from "./editor-read-only";
import { AssetOpenProvider } from "./asset-picker-control";
import {
  formatEventMemberName,
  formatEventTitle,
  humanizePropertyLabel,
} from "./humanize-property-label";
import {
  dispatchPointerEvent,
  dispatchTouchEvent,
  stubPointerCapture,
} from "./test-support/pointer-events";
import { strayReferences } from "./test-support/stray-references";

describe("PropertyGrid", () => {
  afterEach(() => {
    cleanup();
  });

  it("sets only the clicked Collision Responses layer on each selected item and shows layers that differ unchecked", () => {
    const onChange = [vi.fn(), vi.fn()];
    // Layers 1 to 3: the first blocks all, the second ignores 2 and overlaps 3.
    const tables = [{ mask: 0b111, overlapMask: 0 }, { mask: 0b001, overlapMask: 0b100 }];
    const rows = mergePropertyRows(tables.map((value, index): PropertyRow[] => [{
      kind: "collision-responses", id: "responses", label: "Collision Responses", labels: ["Default", "Props", "Water"], value, onChange: onChange[index]!,
    }]), { batch: (apply) => apply() });
    render(<PropertyGrid rows={rows} />);
    const checked = (name: string) => screen.getByRole("radio", { name }).getAttribute("aria-checked");
    expect([checked("Default Block"), checked("Props Block"), checked("Props Ignore"), checked("Water Block")]).toEqual(["true", "false", "false", "false"]);

    // Block is what the first item already has: the second takes it, and Water stays each one's own.
    fireEvent.click(screen.getByRole("radio", { name: "Props Block" }));
    expect(onChange.map((change) => change.mock.lastCall)).toEqual([[{ mask: 0b111, overlapMask: 0 }], [{ mask: 0b011, overlapMask: 0b100 }]]);

    fireEvent.click(screen.getByRole("button", { name: "Set All Layers to Overlap" }));
    expect(onChange.map((change) => change.mock.lastCall)).toEqual([[{ mask: 0, overlapMask: 0b111 }], [{ mask: 0, overlapMask: 0b111 }]]);
  });

  it("toggles one bit on every item of a multi-selection, and Reset clears the bits they do not share", async () => {
    const onChange = [vi.fn(), vi.fn()];
    // One item locks X, the other Y: no bit is shared.
    const rows = mergePropertyRows([0b01, 0b10].map((value, index): PropertyRow[] => [{
      kind: "flags", id: "lock", label: "Lock Position", labels: ["X", "Y", "Z"], bitCount: 3, value, defaultValue: 0, onChange: onChange[index]!,
    }]), { batch: (apply) => apply() });
    render(<PropertyGrid rows={rows} />);
    fireEvent.click(screen.getByTestId("property-lock-bit-2"));
    expect(onChange.map((change) => change.mock.lastCall)).toEqual([[0b101], [0b110]]);
    fireEvent.click(screen.getByRole("button", { name: /Reset Lock Position/ }));
    expect(onChange.map((change) => change.mock.lastCall)).toEqual([[0], [0]]);
  });

  it("restores a text edit on Escape and does not commit the cancelled draft", () => {
    const onCommit = vi.fn();
    function Editor() {
      const [value, setValue] = useState("Camera");
      return <PropertyGrid rows={[{ kind: "text", id: "name", label: "Name", value, onChange: setValue, onCommit }]} />;
    }
    render(<Editor />);
    const input = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "Player" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("Camera");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("takes back the text a required row had when it is left blank, and never sends the blank", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    function Editor() {
      const [value, setValue] = useState("Camera");
      return <PropertyGrid rows={[{ kind: "text", id: "name", label: "Name", required: true, value,
        onChange: (next) => { onChange(next); setValue(next); }, onCommit }]} />;
    }
    render(<Editor />);
    const input = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const type = (...texts: string[]) => {
      input.focus();
      for (const value of texts) fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
    };
    type("Ca", "", " ");
    expect(input.value).toBe("Camera");
    expect(onChange.mock.calls).toEqual([["Ca"], ["Camera"]]);
    // A name cleared at once changes nothing, so it leaves no edit.
    type("");
    expect(input.value).toBe("Camera");
    expect(onChange).toHaveBeenCalledTimes(2);
    // Nor does it count as text that Save All has to write or Leave Site has to ask about.
    input.focus();
    fireEvent.change(input, { target: { value: "" } });
    let committed = true;
    act(() => { committed = flushTextDrafts(); });
    expect(committed).toBe(false);
    expect(onCommit).not.toHaveBeenCalled();
    type("", "Player");
    expect(input.value).toBe("Player");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("Player");
  });

  it("commits a text row on blur only after typing", () => {
    const onCommit = vi.fn();
    render(
      <PropertyGrid
        rows={[{ kind: "text", id: "name", label: "Name", value: "Camera", onChange: () => {}, onCommit }]}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Player" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("Player");
  });

  it("shows readable Bool states and toggles from the value label", () => {
    const onChange = vi.fn();
    const row: PropertyRow = {
      kind: "boolean",
      id: "enabled",
      label: "Enabled",
      value: false,
      onChange,
    };
    const { rerender } = render(<PropertyGrid rows={[row]} />);
    expect(screen.getByRole("checkbox", { name: "Enabled" })).toBeTruthy();
    fireEvent.click(screen.getByText("Off"));
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<PropertyGrid rows={[{ ...row, value: true }]} />);
    expect(screen.getByText("On")).toBeTruthy();
    rerender(<PropertyGrid rows={[{ ...row, mixed: true, disabled: true }]} />);
    expect(screen.getByText("Mixed Values")).toBeTruthy();
    onChange.mockClear();
    fireEvent.click(screen.getByText("Mixed Values"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("edits a vector3 row per axis and commits the finished axis value", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const rows: PropertyRow[] = [
      {
        kind: "vector3",
        id: "position",
        label: "Position",
        value: [1, 2, 3],
        onChange,
        onCommit,
      },
    ];
    render(<PropertyGrid rows={rows} />);

    const y = screen.getByRole("textbox", { name: "Position Y" });
    fireEvent.change(y, { target: { value: "9" } });
    expect(onChange).toHaveBeenCalledWith([1, 9, 3]);
    fireEvent.blur(y);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith([1, 9, 3], "typed");
  });

  it("names compound color and slider controls with their property context", async () => {
    // Base UI's inset thumb needs a measured track before it becomes accessible.
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 20));
    try {
      render(
        <PropertyGrid
          rows={[
            {
              kind: "color",
              id: "light-color",
              label: "Light Color",
              value: [1, 0, 0],
              onChange: () => {},
            },
            {
              kind: "slider",
              id: "intensity",
              label: "Intensity",
              value: 0.5,
              min: 0,
              max: 1,
              onChange: () => {},
            },
          ]}
        />,
      );
      expect(
        screen.getByRole("textbox", { name: "Light Color Hex" }),
      ).toBeTruthy();
      expect(await screen.findByRole("slider", { name: "Intensity" })).toBeTruthy();
    } finally {
      bounds.mockRestore();
    }
  });

  it("reports the edited axis separately for a shared vector and resets the entire row", () => {
    const onChange = vi.fn();
    const onAxisChange = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "vector3",
            id: "position",
            label: "Position",
            value: [1, 2, 3],
            defaultValue: [0, 0, 0],
            onChange,
            onAxisChange,
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByTestId("property-position-y"), {
      target: { value: "9" },
    });
    expect(onAxisChange).toHaveBeenCalledWith(1, 9);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("property-position-reset"));
    expect(onChange).toHaveBeenCalledWith([0, 0, 0]);
  });

  describe("linked vector rows", () => {
    function renderLinked(
      value: Vector3Value,
      extra: Partial<Extract<PropertyRow, { kind: "vector3" }>> = {},
    ) {
      const onChange = vi.fn();
      const onCommit = vi.fn();
      const grid = (next: Vector3Value) => (
        <PropertyGrid
          rows={[
            { kind: "vector3", id: "scale", label: "Scale", value: next, linked: true, onLinkedChange: () => {}, onChange, onCommit, ...extra },
          ]}
        />
      );
      const view = render(grid(value));
      return { onChange, onCommit, show: (next: Vector3Value) => view.rerender(grid(next)) };
    }
    const link = () => screen.getByRole("button", { name: "Link Scale Axes" });
    const axis = (name: string) => screen.getByRole("textbox", { name: `Scale ${name}` });

    it("shows the row's link state and reports presses", () => {
      const onLinkedChange = vi.fn();
      const onChange = vi.fn();
      const view = render(
        <PropertyGrid
          rows={[{ kind: "vector3", id: "scale", label: "Scale", value: [2, 4, 1], linked: false, onLinkedChange, onChange }]}
        />,
      );
      expect(link().getAttribute("aria-pressed")).toBe("false");
      // The touch layout keeps the panel header actions' 28px button (16px icon) and gets a
      // hit area instead of growing to the touch target; only phones grow it (data-link-axes).
      expect(link().className).toContain("pointer-coarse:size-7");
      expect(link().className).toContain("pointer-coarse:[&_svg:not([class*='size-'])]:size-4");
      expect(link().className).toContain("pointer-coarse:after:absolute");
      expect(link().className).not.toContain("touch-target");
      expect(link().hasAttribute("data-link-axes")).toBe(true);
      fireEvent.change(axis("X"), { target: { value: "1" } });
      expect(onChange).toHaveBeenLastCalledWith([1, 4, 1]);
      fireEvent.click(link());
      expect(onLinkedChange).toHaveBeenCalledExactlyOnceWith(true);
      view.rerender(
        <PropertyGrid
          rows={[{ kind: "vector3", id: "scale", label: "Scale", value: [2, 4, 1], linked: true, onLinkedChange, onChange }]}
        />,
      );
      expect(link().getAttribute("aria-pressed")).toBe("true");
      fireEvent.change(axis("Y"), { target: { value: "8" } });
      expect(onChange).toHaveBeenLastCalledWith([4, 8, 2]);
    });

    it("scales from where the edit began, so a typed 0 prefix keeps the proportions", () => {
      const { onChange, onCommit, show } = renderLinked([2, 4, 1]);
      fireEvent.change(axis("X"), { target: { value: "0" } });
      expect(onChange).toHaveBeenLastCalledWith([0, 0, 0]);
      show([0, 0, 0]);
      fireEvent.change(axis("X"), { target: { value: "0.5" } });
      expect(onChange).toHaveBeenLastCalledWith([0.5, 1, 0.25]);
      show([0.5, 1, 0.25]);
      fireEvent.blur(axis("X"));
      expect(onCommit).toHaveBeenCalledExactlyOnceWith([0.5, 1, 0.25], "typed");
    });

    it("starts the next linked edit from values changed elsewhere", () => {
      const { onChange, show } = renderLinked([1, 2, 4]);
      fireEvent.change(axis("X"), { target: { value: "3" } });
      show([3, 6, 12]);
      fireEvent.keyDown(axis("X"), { key: "Escape" });
      expect(onChange).toHaveBeenLastCalledWith([1, 2, 4]);
      show([1, 2, 4]);
      // A gizmo or undo replaces the values before the next edit.
      show([2, 2, 2]);
      fireEvent.change(axis("Y"), { target: { value: "4" } });
      expect(onChange).toHaveBeenLastCalledWith([4, 4, 4]);
    });

    it("gives every shown axis the value when the edited axis was zero, and leaves hidden axes alone", () => {
      const { onChange } = renderLinked([0, 3, 7], { axes: ["X", "Y"] });
      fireEvent.change(axis("X"), { target: { value: "2" } });
      expect(onChange).toHaveBeenLastCalledWith([2, 2, 7]);
    });

    it("scales each linked item by its own factor and only sets the axis on unlinked items", () => {
      const onItemValuesChange = vi.fn();
      const { onChange } = renderLinked([1, 2, 4], {
        linked: false,
        itemValues: [[1, 2, 4], [4, 2, 1], [4, 2, 1]],
        itemLinked: [true, true, false],
        onItemValuesChange,
      });
      expect(link().getAttribute("aria-pressed")).toBe("false");
      fireEvent.change(axis("X"), { target: { value: "2" } });
      expect(onItemValuesChange).toHaveBeenLastCalledWith([[2, 4, 8], [2, 1, 0.5], [2, 2, 1]]);
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  it("hides the Z axis when only two axes are supplied", () => {
    const rows: PropertyRow[] = [
      {
        kind: "vector3",
        id: "position",
        label: "Position",
        value: [1, 2, 3],
        axes: ["X", "Y"],
        onChange: () => {},
      },
    ];
    render(<PropertyGrid rows={rows} />);
    expect(screen.queryByTestId("property-position-z")).toBeNull();
  });

  it("shows a W axis when four axes are supplied", () => {
    const onChange = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "vector3",
            id: "offset",
            label: "Offset",
            value: [1, 2, 3, 4],
            axes: ["X", "Y", "Z", "W"],
            onChange,
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByTestId("property-offset-w"), {
      target: { value: "9" },
    });
    expect(onChange).toHaveBeenCalledWith([1, 2, 3, 9]);
  });

  it("enables reset only when a row differs from its default", () => {
    const onChange = vi.fn();
    const rows: PropertyRow[] = [
      {
        kind: "number",
        id: "speed",
        label: "Speed",
        value: 5,
        defaultValue: 1,
        onChange,
      },
      {
        kind: "number",
        id: "mass",
        label: "Mass",
        value: 1,
        defaultValue: 1,
        onChange: () => {},
      },
    ];
    render(<PropertyGrid rows={rows} />);

    expect(
      (screen.getByTestId("property-mass-reset") as HTMLButtonElement).disabled,
    ).toBe(true);
    screen.getByTestId("property-speed-reset").click();
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it("renders Alignment and Margin rows, which reset like any row: an unset alignment, and the margin's four sides at once", () => {
    const onAlign = vi.fn(), onMargin = vi.fn(), onMarginCommit = vi.fn();
    const rows: PropertyRow[] = [
      {
        kind: "alignment", id: "align", label: "Horizontal Alignment", axis: "horizontal", value: "right", inheritedValue: "center", defaultValue: null,
        options: [{ value: "left", label: "Left", glyph: "start" }, { value: "center", label: "Center", glyph: "center" }, { value: "right", label: "Right", glyph: "end" }],
        onChange: onAlign,
      },
      { kind: "alignment", id: "unset", label: "Vertical Alignment", axis: "vertical", value: null, inheritedValue: "top", defaultValue: null,
        options: [{ value: "top", label: "Top", glyph: "start" }], onChange: () => {} },
      { kind: "margin", id: "margin", label: "Margin", value: [1, 2, 3, 4], defaultValue: [0, 0, 0, 0], onChange: onMargin, onCommit: onMarginCommit },
    ];
    render(<PropertyGrid rows={rows} />);
    expect(screen.getByRole("group", { name: "Horizontal Alignment" })).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Margin" }) as HTMLInputElement).value).toBe("1, 2, 3, 4");
    expect((screen.getByTestId("property-unset-reset") as HTMLButtonElement).disabled).toBe(true);
    screen.getByTestId("property-align-reset").click();
    expect(onAlign).toHaveBeenCalledWith(null);
    screen.getByTestId("property-margin-reset").click();
    expect(onMargin).toHaveBeenCalledWith([0, 0, 0, 0]);
    expect(onMarginCommit).toHaveBeenCalledWith([0, 0, 0, 0]);
  });

  it("greys a field that follows a value set elsewhere, and offers Reset only once it has its own", () => {
    const onReset = vi.fn(), onChange = vi.fn();
    const rows = (value: number, overridden?: boolean): PropertyRow[] => [
      { id: "own", kind: "number", label: "Own", value, defaultValue: 1, onChange },
      { id: "class", kind: "number", label: "Class", value, defaultValue: 1, inherits: true, onChange },
      { id: "scene", kind: "number", label: "Scene", value, defaultValue: 1, inherits: true, overridden, onReset, onChange },
    ];
    const followed = (id: string) => screen.getByTestId(`property-row-${id}`).hasAttribute("data-inherited");
    const reset = (id: string) => screen.getByTestId<HTMLButtonElement>(`property-${id}-reset`);
    const { container, rerender } = render(<PropertyGrid rows={rows(1, false)} />);
    // Only a row that follows something is greyed at its default; it stays editable and says nothing.
    expect(["own", "class", "scene"].map(followed)).toEqual([false, true, true]);
    expect(["own", "class", "scene"].map((id) => reset(id).disabled)).toEqual([true, true, true]);
    expect(screen.getByLabelText("Class")).toHaveProperty("disabled", false);
    expect(container.textContent).toBe("OwnClassScene");
    // A host that stores its overrides keeps one that equals the inherited value.
    rerender(<PropertyGrid rows={rows(1, true)} />);
    expect(["class", "scene"].map(followed)).toEqual([true, false]);
    fireEvent.click(reset("scene"));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    rerender(<PropertyGrid rows={rows(2, true)} />);
    expect(["class", "scene"].map(followed)).toEqual([false, false]);
    fireEvent.click(reset("class"));
    expect(onChange).toHaveBeenLastCalledWith(1);
    // Read-only, it still shows which values are its own, without Reset.
    rerender(<PropertyGrid rows={rows(1, false)} readOnly />);
    expect(["own", "class", "scene"].map(followed)).toEqual([false, true, true]);
    expect(screen.queryByTestId("property-scene-reset")).toBeNull();
  });

  it("keeps a following number row following when its edit comes back to where it began, as Escape does", () => {
    function Host() {
      const [own, setOwn] = useState<number>();
      return <PropertyGrid rows={[{
        id: "distance", kind: "number", label: "Distance", value: own ?? 200, defaultValue: 200, inherits: true,
        overridden: own !== undefined, onReset: () => setOwn(undefined), onChange: setOwn,
      }]} />;
    }
    render(<Host />);
    const field = screen.getByLabelText<HTMLInputElement>("Distance");
    const follows = () => screen.getByTestId("property-row-distance").hasAttribute("data-inherited");
    const type = (value: string, key: "Enter" | "Escape") => {
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value } });
      expect(follows()).toBe(false);
      fireEvent.keyDown(field, { key });
      fireEvent.blur(field);
    };
    type("5", "Escape");
    expect([field.value, follows()]).toEqual(["200", true]);
    type("5", "Enter");
    expect([field.value, follows()]).toEqual(["5", false]);
    // Escape on a value of its own goes back to that value, also to the followed one typed on purpose.
    type("7", "Escape");
    expect([field.value, follows()]).toEqual(["5", false]);
    type("200", "Enter");
    expect(follows()).toBe(false);
  });

  it("still offers Reset on an override that has no effect now, but none on a row that is only disabled or read-only", () => {
    const onReset = vi.fn();
    const row = (id: string, overridden: boolean): PropertyRow =>
      ({ id, kind: "number", label: id, value: 2, defaultValue: 1, disabled: true, inherits: true, overridden, onReset, onChange: () => {} });
    const { rerender } = render(<PropertyGrid rows={[row("own", true), row("follows", false)]} />);
    expect(screen.queryByTestId("property-follows-reset")).toBeNull();
    fireEvent.click(screen.getByTestId("property-own-reset"));
    expect(onReset).toHaveBeenCalledTimes(1);
    rerender(<PropertyGrid rows={[row("own", true)]} readOnly />);
    expect(screen.queryByTestId("property-own-reset")).toBeNull();
  });

  it("omits reset for rows without a default", () => {
    render(
      <PropertyGrid
        rows={[
          {
            kind: "text",
            id: "name",
            label: "Name",
            value: "A",
            onChange: () => {},
          },
        ]}
      />,
    );
    expect(screen.queryByTestId("property-name-reset")).toBeNull();
  });

  it("commits a number scrub once on drag end", () => {
    const onCommit = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "number",
            id: "speed",
            label: "Speed",
            value: 0,
            sensitivity: 1,
            onChange: () => {},
            onCommit,
          },
        ]}
      />,
    );
    const scrub = screen.getByTestId("property-speed-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 4 });
    dispatchPointerEvent(scrub, "pointerup", { clientX: 4 });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("renders boolean, text, color and asset rows", () => {
    const onPick = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "boolean",
            id: "visible",
            label: "Visible",
            value: true,
            onChange: () => {},
          },
          {
            kind: "text",
            id: "name",
            label: "Name",
            value: "Cube",
            onChange: () => {},
          },
          {
            kind: "color",
            id: "tint",
            label: "Tint",
            value: [1, 0, 0],
            onChange: () => {},
          },
          {
            kind: "asset",
            id: "mesh",
            label: "Mesh",
            value: null,
            placeholder: "None",
            onPick,
            onChange: () => {},
          },
        ]}
      />,
    );

    expect(screen.getByTestId("property-visible")).toBeTruthy();
    expect(
      (screen.getByTestId("property-name") as HTMLInputElement).value,
    ).toBe("Cube");
    expect(screen.getByTestId("property-tint").getAttribute("title")).toBe("#ff0000");
    expect(
      (screen.getByTestId("property-tint-hex") as HTMLInputElement).value,
    ).toBe("#ff0000");
    screen.getByTestId("property-mesh").click();
    expect(onPick).toHaveBeenCalled();
  });

  it("shows an asset display label instead of the raw guid", () => {
    render(
      <PropertyGrid
        rows={[
          {
            kind: "asset",
            id: "mesh",
            label: "Mesh",
            value: "guid-rock",
            displayLabel: "Rock",
            placeholder: "None",
            onPick: () => {},
            onChange: () => {},
          },
        ]}
      />,
    );
    const button = screen.getByLabelText("Mesh");
    expect(button.textContent).toContain("Rock");
    expect(button.textContent).not.toContain("guid-rock");
    expect(button).toBe(screen.getByTestId("property-mesh"));
  });

  it("shows Missing Asset for a stored asset the host finds no name for", () => {
    render(
      <PropertyGrid
        rows={[{
          kind: "asset", id: "channel", label: "Audio Channel", value: "3f0c1b9a-7d52-4c1e-9f6e-0a8b2c4d6e8f",
          displayType: "AudioChannel", placeholder: "None", onPick: () => {}, onChange: () => {},
        }]}
      />,
    );
    expect(screen.getByLabelText("Audio Channel").textContent).toContain("Missing Asset");
    expect(screen.getByLabelText("Audio Channel").textContent).not.toContain("3f0c1b9a");
  });

  it("shows Open Asset beside an openable asset picker", () => {
    const openAsset = vi.fn();
    render(
      <AssetOpenProvider
        value={{
          canOpen: (guid) => guid === "guid-grass",
          openAsset,
        }}
      >
        <PropertyGrid
          rows={[
            {
              kind: "asset",
              id: "texture",
              label: "Texture",
              value: "guid-grass",
              displayLabel: "Grass",
              displayType: "Texture",
              visual: { assetType: "Texture" },
              placeholder: "None",
              onPick: () => {},
              onChange: () => {},
            },
          ]}
        />
      </AssetOpenProvider>,
    );
    screen.getByTestId("property-texture-open").click();
    expect(openAsset).toHaveBeenCalledWith("guid-grass");
    expect(screen.getByTestId("property-texture").textContent).toContain(
      "Grass",
    );
  });

  it("humanizes camelCase property keys as Title Case", () => {
    expect(humanizePropertyLabel("meshKind")).toBe("Mesh Kind");
    expect(humanizePropertyLabel("fixedTimestepMs")).toBe("Fixed Timestep MS");
    expect(humanizePropertyLabel("Name")).toBe("Name");
    // Z-Order keeps its hyphen on Inspector rows and pins alike, however it is keyed.
    for (const key of ["Z-Order", "zOrder", "z_order", "layerZOrder"]) expect(humanizePropertyLabel(key)).toMatch(/Z-Order$/);
  });

  it("keeps 2D/3D acronyms and Title Cases Details labels", () => {
    expect(humanizePropertyLabel("2D camera width")).toBe("2D Camera Width");
    expect(humanizePropertyLabel("2 d camera width")).toBe("2D Camera Width");
    expect(humanizePropertyLabel("2dCameraWidth")).toBe("2D Camera Width");
    expect(humanizePropertyLabel("2DCameraWidth")).toBe("2D Camera Width");
    expect(humanizePropertyLabel("cameraBounds2D")).toBe("Camera Bounds 2D");
    expect(humanizePropertyLabel("3D (Havok)")).toBe("3D (Havok)");
    expect(humanizePropertyLabel("Execute Script")).toBe(
      "Execute Script",
    );
  });

  it("formats Event member names and node titles", () => {
    expect(formatEventMemberName("on hit")).toBe("On Hit");
    expect(formatEventMemberName("beginPlay")).toBe("Begin Play");
    expect(formatEventMemberName("Event beginPlay")).toBe("Begin Play");
    expect(formatEventMemberName("eventBeginPlay")).toBe("Begin Play");
    // A duplicate's copy index keeps its underscore; other underscores still split words.
    expect(formatEventMemberName("open_door_2")).toBe("Open Door_2");
    expect(formatEventMemberName("On Damaged_1")).toBe("On Damaged_1");
    expect(formatEventMemberName("_3")).toBe("3");
    expect(formatEventTitle("Open Door_1")).toBe("Event Open Door_1");
    expect(formatEventTitle("on hit")).toBe("Event On Hit");
    expect(formatEventTitle("Event Begin Play")).toBe("Event Begin Play");
    expect(formatEventTitle("camera2D")).toBe("Event Camera 2D");
    expect(formatEventTitle("On Begin Overlap", "Collider")).toBe(
      "Event On Begin Overlap (Collider)",
    );
    expect(formatEventTitle("On Foo", "Inherited")).toBe(
      "Event On Foo (Inherited)",
    );
    expect(formatEventTitle("Begin Play")).toBe("Event Begin Play");
  });

  it("hides reset on disabled rows even when a default is present", () => {
    render(
      <PropertyGrid
        rows={[
          {
            kind: "number",
            id: "speed",
            label: "Speed",
            value: 5,
            defaultValue: 1,
            disabled: true,
            onChange: () => {},
          },
        ]}
      />,
    );
    expect(screen.queryByTestId("property-speed-reset")).toBeNull();
  });

  it("keeps read-only text selectable for native copy without edits or resets", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<PropertyGrid rows={[{
      kind: "text", id: "entry-id", label: "Entry ID", value: "first-tint",
      defaultValue: "other", readOnly: true, onChange, onCommit,
    }]} />);
    const input = screen.getByRole("textbox", { name: "Entry ID" }) as HTMLInputElement;
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(true);
    fireEvent.focus(input);
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe("first-tint");
    fireEvent.change(input, { target: { value: "changed" } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /^Reset / })).toBeNull();
  });

  it("keeps the value of the next object shown when its enum row has other options than the one just chosen in", async () => {
    // A Behaviour Tree's Inspector: a composite, then a task whose Class changes, then the composite again.
    const composites = ["Selector", "Sequence"], tasks = ["Succeed", "Wait"];
    const onChange = vi.fn();
    const grid = (value: string, names: string[]) => <PropertyGrid rows={[{
      kind: "enum", id: "class", label: "Class", value, options: names.map((name) => ({ value: name, label: name })), onChange,
    }]} />;
    const { rerender } = render(grid("Selector", composites));
    rerender(grid("Succeed", tasks));
    fireEvent.click(screen.getByTestId("property-class"));
    const option = await screen.findByRole("option", { name: "Wait" });
    dispatchPointerEvent(option, "pointerdown", { pointerType: "mouse" });
    fireEvent.click(option);
    expect(onChange.mock.calls).toEqual([["Wait"]]);
    rerender(grid("Wait", tasks));
    rerender(grid("Sequence", composites));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    expect(onChange.mock.calls).toEqual([["Wait"]]);
    // Typing on the closed field still chooses.
    const trigger = screen.getByTestId("property-class");
    act(() => trigger.focus());
    // The closed field mounts its items a moment after it takes focus, and typing is matched against them.
    await screen.findByRole("option", { name: "Selector", hidden: true });
    fireEvent.keyDown(trigger, { key: "s" });
    fireEvent.keyDown(trigger, { key: "e" });
    fireEvent.keyDown(trigger, { key: "l" });
    expect(onChange.mock.lastCall).toEqual(["Selector"]);
  });

  it.each(["explicit", "inherited"])("keeps %s read-only live values current while blocking edits, picks, and resets", (policy) => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const onPick = vi.fn();
    const rows: PropertyRow[] = [
      { kind: "text", id: "name", label: "Name", value: "Hero", defaultValue: "Actor", onChange, onCommit },
      { kind: "number", id: "health", label: "Health", value: 10, defaultValue: 100, onChange, onCommit },
      { kind: "vector3", id: "position", label: "Position", value: [1, 2, 3], onChange, onCommit },
      { kind: "boolean", id: "alive", label: "Alive", value: true, onChange },
      { kind: "enum", id: "mode", label: "Mode", value: "idle", options: [{ value: "idle", label: "Idle" }], onChange },
      { kind: "asset", id: "target", label: "Target", value: "actor-1", onChange, onPick },
    ];
    const grid = (values: PropertyRow[]) => <EditorReadOnlyContext.Provider value={policy === "inherited"}>
      <PropertyGrid rows={values} readOnly={policy === "explicit"} />
    </EditorReadOnlyContext.Provider>;
    const { rerender } = render(grid(rows));
    for (const id of ["name", "health", "position-x", "position-y", "position-z", "target", "mode"]) {
      expect((screen.getByTestId(`property-${id}`) as HTMLInputElement | HTMLButtonElement).disabled).toBe(true);
    }
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByTestId("property-target"));
    // Even a programmatic change/blur must not escape the read-only contract.
    fireEvent.change(screen.getByTestId("property-name"), { target: { value: "Changed" } });
    fireEvent.blur(screen.getByTestId("property-name"));
    expect(screen.queryByRole("button", { name: /^Reset / })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();

    rerender(grid(rows.map((row) => row.id === "health" ? { ...row, value: 11 } as PropertyRow : row)));
    expect((screen.getByTestId("property-health") as HTMLInputElement).value).toBe("11");
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(rows.every((row) => row.disabled === undefined)).toBe(true);
  });

  it("renders a bounded slider beside the numeric field and commits its changes", async () => {
    // Base UI's inset thumb needs a measured track before it becomes accessible.
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 20));
    const onChange = vi.fn();
    const onCommit = vi.fn();
    try {
      render(
        <PropertyGrid
          rows={[
            {
              kind: "slider",
              id: "friction",
              label: "Friction",
              value: 0.5,
              min: 0,
              max: 1,
              onChange,
              onCommit,
            },
          ]}
        />,
      );
      expect(screen.getByTestId("property-friction-slider")).toBeTruthy();
      fireEvent.change(screen.getByTestId("property-friction"), {
        target: { value: "0.25" },
      });
      expect(onChange).toHaveBeenCalledWith(0.25);
      const thumb = await screen.findByRole("slider", { name: "Friction" });
      fireEvent.keyDown(thumb, { key: "End" });
      expect(onCommit).toHaveBeenLastCalledWith(1);
    } finally {
      bounds.mockRestore();
    }
  });

  it("lets a slider row's field go past the track up to its field limit", async () => {
    // Break caught: a lamp's Intensity typed above the track's end is refused, or dragged back onto the track.
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 20));
    const onChange = vi.fn();
    const row = (value: number) => ({
      kind: "slider" as const, id: "intensity", label: "Intensity", value, min: 0, max: 16, fieldMax: 1000, onChange,
    });
    try {
      const view = render(<PropertyGrid rows={[row(1)]} />);
      const field = screen.getByTestId("property-intensity");
      fireEvent.change(field, { target: { value: "500" } });
      expect(onChange).toHaveBeenLastCalledWith(500);
      // Past the field limit the value is still refused.
      fireEvent.change(field, { target: { value: "5000" } });
      expect(onChange).not.toHaveBeenCalledWith(5000);
      fireEvent.blur(field);

      // A value past the track shows as typed, with the thumb at the track's end and nothing written back.
      onChange.mockClear();
      view.rerender(<PropertyGrid rows={[row(500)]} />);
      expect((screen.getByTestId("property-intensity") as HTMLInputElement).value).toBe("500");
      const thumb = await screen.findByRole("slider", { name: "Intensity" });
      expect(thumb.getAttribute("aria-valuenow")).toBe("16");
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      bounds.mockRestore();
    }
  });

  describe("slider pointer input", () => {
    // A 100px control with a 16px edge-aligned thumb: values map to
    // 8px + value * 84px, so 0.5 centres the thumb at 50px.
    let restorePointerCapture = () => {};

    function renderFrictionSlider() {
      restorePointerCapture = stubPointerCapture();
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function (this: HTMLElement) {
          return this.dataset.slot === "slider-thumb"
            ? new DOMRect(42, 2, 16, 16)
            : new DOMRect(0, 0, 100, 20);
        },
      );
      const onChange = vi.fn();
      const onCommit = vi.fn();
      render(
        <PropertyGrid
          rows={[
            {
              kind: "slider",
              id: "friction",
              label: "Friction",
              value: 0.5,
              min: 0,
              max: 1,
              onChange,
              onCommit,
            },
          ]}
        />,
      );
      const slider = screen.getByTestId("property-friction-slider");
      return {
        onChange,
        onCommit,
        track: slider.querySelector('[data-slot="slider-track"]')!,
        thumb: slider.querySelector('[data-slot="slider-thumb"]')!,
      };
    }

    afterEach(() => {
      restorePointerCapture();
      vi.restoreAllMocks();
    });

    it.each(["touch", "pen"] as const)(
      "leaves the value alone when a %s swipe starts on the track",
      (pointerType) => {
        const { onChange, onCommit, track } = renderFrictionSlider();
        act(() => {
          dispatchPointerEvent(track, "pointerdown", { pointerType, clientX: 92, clientY: 10, buttons: 1 });
          dispatchTouchEvent(track, "touchstart", { clientX: 92, clientY: 10 });
          dispatchTouchEvent(track, "touchmove", { clientX: 90, clientY: 60 });
          dispatchPointerEvent(track, "pointercancel", { pointerType, clientX: 92, clientY: 10 });
          dispatchTouchEvent(track, "touchend", { clientX: 90, clientY: 60 });
        });
        expect(onChange).not.toHaveBeenCalled();
        expect(onCommit).not.toHaveBeenCalled();
      },
    );

    it("changes the value when a touch drags the thumb and commits on release", () => {
      const { onChange, onCommit, thumb } = renderFrictionSlider();
      act(() => {
        dispatchPointerEvent(thumb, "pointerdown", { clientX: 50, clientY: 10, buttons: 1 });
        dispatchTouchEvent(thumb, "touchstart", { clientX: 50, clientY: 10 });
        dispatchPointerEvent(thumb, "pointermove", { clientX: 71, clientY: 10, buttons: 1 });
        dispatchTouchEvent(thumb, "touchmove", { clientX: 71, clientY: 10 });
        dispatchPointerEvent(thumb, "pointerup", { clientX: 71, clientY: 10 });
        dispatchTouchEvent(thumb, "touchend", { clientX: 71, clientY: 10 });
      });
      expect(onChange).toHaveBeenLastCalledWith(0.75);
      expect(onCommit).toHaveBeenCalledExactlyOnceWith(0.75);
    });

    it("jumps to a mouse click on the track", () => {
      const { onChange, onCommit, track } = renderFrictionSlider();
      act(() => {
        dispatchPointerEvent(track, "pointerdown", { pointerType: "mouse", clientX: 29, clientY: 10, buttons: 1 });
        dispatchPointerEvent(track, "pointerup", { pointerType: "mouse", clientX: 29, clientY: 10 });
      });
      expect(onChange).toHaveBeenCalledExactlyOnceWith(0.25);
      expect(onCommit).toHaveBeenCalledExactlyOnceWith(0.25);
    });
  });

  it("renders flag bits and toggles a mask value", () => {
    const onChange = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "flags",
            id: "layer",
            label: "Layer",
            value: 1,
            bitCount: 4,
            onChange,
          },
        ]}
      />,
    );
    expect(
      screen.getByTestId("property-layer-bit-0").getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByTestId("property-layer-bit-1").getAttribute("aria-pressed"),
    ).toBe("false");
    fireEvent.click(screen.getByTestId("property-layer-bit-1"));
    expect(onChange).toHaveBeenCalledWith(3);
  });

  it("selects text row values on tap so typing overwrites them", async () => {
    render(
      <PropertyGrid
        rows={[
          {
            kind: "text",
            id: "name",
            label: "Name",
            value: "Cube",
            onChange: () => {},
          },
        ]}
      />,
    );
    const input = screen.getByTestId("property-name") as HTMLInputElement;
    dispatchPointerEvent(input, "pointerdown", { pointerType: "touch" });
    input.focus();
    input.setSelectionRange(1, 1);
    dispatchPointerEvent(input, "pointerup", { pointerType: "touch" });

    await waitFor(() => {
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
    });
  });

  it("shows short units after the value and long ones after the label, beside the label accessory", () => {
    render(
      <PropertyGrid
        rows={[
          {
            kind: "number",
            id: "lifetime",
            label: "lifetime",
            unit: "s",
            labelAccessory: <button type="button">Value Mode</button>,
            value: 1,
            onChange: () => {},
          },
          {
            kind: "number",
            id: "duration",
            label: "Duration",
            unit: "ms",
            value: 250,
            onChange: () => {},
          },
          {
            kind: "number",
            id: "span",
            label: "Span",
            unit: "scene units",
            value: 2,
            onChange: () => {},
          },
          {
            kind: "margin",
            id: "padding",
            label: "Padding",
            unit: "px",
            value: [30, 30, 30, 30],
            onChange: () => {},
          },
        ]}
      />,
    );
    // A four-sided field leaves its width to its four values: its label names the unit.
    expect(screen.getByTestId("property-row-padding").querySelector("label")?.textContent).toBe("Padding (px)");
    expect((screen.getByTestId("property-padding") as HTMLInputElement).value).toBe("30, 30, 30, 30");

    expect((screen.getByRole("textbox", { name: "Lifetime" }) as HTMLInputElement).value).toBe("1 s");
    expect((screen.getByRole("textbox", { name: "Duration" }) as HTMLInputElement).value).toBe("250 ms");
    expect((screen.getByRole("textbox", { name: "Span (scene units)" }) as HTMLInputElement).value).toBe("2");
    expect(
      within(screen.getByTestId("property-row-lifetime")).getByRole("button", {
        name: "Value Mode",
      }),
    ).toBeTruthy();
  });

  it("keeps a range ordered when Min passes Max or Max passes Min", () => {
    const onChange = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "range",
            id: "lifetime",
            label: "Lifetime",
            value: [1, 2],
            onChange,
          },
        ]}
      />,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Lifetime Min" }), {
      target: { value: "5" },
    });
    expect(onChange).toHaveBeenLastCalledWith([5, 5]);
    fireEvent.change(screen.getByRole("textbox", { name: "Lifetime Max" }), {
      target: { value: "0" },
    });
    expect(onChange).toHaveBeenLastCalledWith([0, 0]);
  });

  it("edits and resets an RGBA color as one value", () => {
    const onChange = vi.fn();
    render(
      <PropertyGrid
        rows={[
          {
            kind: "color4",
            id: "tint",
            label: "Tint",
            value: [0, 1, 0, 0.5],
            defaultValue: [1, 1, 1, 1],
            onChange,
          },
        ]}
      />,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Tint Alpha" }), {
      target: { value: "0.25" },
    });
    expect(onChange).toHaveBeenLastCalledWith([0, 1, 0, 0.25]);
    fireEvent.change(screen.getByRole("textbox", { name: "Tint Hex" }), {
      target: { value: "#ff0000" },
    });
    expect(onChange).toHaveBeenLastCalledWith([1, 0, 0, 0.5]);

    onChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Reset Tint" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([1, 1, 1, 1]);
  });

  it("renders a custom row's host control and resets it to a structurally equal copy of its default", () => {
    const render_ = vi.fn((control: { id: string; name: string; disabled: boolean }) => (
      <span data-testid="custom-control" id={control.id} data-disabled={String(control.disabled)}>{control.name}</span>
    ));
    const onChange = vi.fn();
    const defaultValue = { choices: [{ id: "item-1", text: "Yes" }] };
    const { rerender } = render(
      <PropertyGrid rows={[{ kind: "custom", id: "choices", label: "Choices", value: { choices: [] }, defaultValue, onChange, render: render_ }]} />,
    );
    const control = screen.getByTestId("custom-control");
    expect(screen.getByText("Choices", { selector: "label" }).getAttribute("for")).toBe(control.id);
    expect(control.textContent).toBe("Choices");
    expect(control.dataset.disabled).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Reset Choices" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(defaultValue);
    // A copy, so the control cannot change the default it was reset to.
    expect(onChange.mock.calls[0]![0]).not.toBe(defaultValue);

    // A structurally equal value is at its default.
    rerender(
      <PropertyGrid rows={[{ kind: "custom", id: "choices", label: "Choices", value: { choices: [{ text: "Yes", id: "item-1" }] }, defaultValue, onChange, render: render_ }]} />,
    );
    expect((screen.getByRole("button", { name: "Reset Choices" }) as HTMLButtonElement).disabled).toBe(true);

    // Without onChange nothing can reset it, so no Reset is offered.
    rerender(<PropertyGrid rows={[{ kind: "custom", id: "choices", label: "Choices", value: 1, defaultValue: 2, render: render_ }]} />);
    expect(screen.queryByRole("button", { name: "Reset Choices" })).toBeNull();
    rerender(<PropertyGrid rows={[{ kind: "custom", id: "choices", label: "Choices", value: 1, defaultValue: 2, onChange, disabled: true, render: render_ }]} />);
    expect(screen.getByTestId("custom-control").dataset.disabled).toBe("true");
    expect(screen.queryByRole("button", { name: "Reset Choices" })).toBeNull();
  });

  it("applies a mixed text row's edit when it finishes, and Escape leaves every item's own text", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(<PropertyGrid rows={[{ kind: "text", id: "name", label: "Name", value: "Hero", mixed: true, onChange, onCommit }]} />);
    const input = screen.getByTestId("property-name") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Mixed Values");
    input.focus();
    fireEvent.change(input, { target: { value: "Guard" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChange).not.toHaveBeenCalled();
    input.focus();
    fireEvent.change(input, { target: { value: "Guard" } });
    fireEvent.blur(input, { target: { value: "Guard" } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Guard");
    expect(onCommit).toHaveBeenCalledWith("Guard");
  });

  describe("a multi-selection's cancelled number edits", () => {
    type VectorRow = Extract<PropertyRow, { kind: "vector3" }>;
    /** Items the host selects together, each edited through its own row, merged as an Inspector does. */
    function Selection<T>({ initial, row, seen }: { initial: T[]; row: (value: T, onChange: (next: T) => void) => PropertyRow; seen: T[][] }) {
      const [items, setItems] = useState(initial);
      seen.push(items);
      const rows = items.map((item, index) =>
        [row(item, (next) => setItems((current) => current.map((value, at) => at === index ? next : value)))]);
      return <PropertyGrid rows={mergePropertyRows(rows, { batch: (apply) => apply() })} />;
    }
    const scaleRow = (value: Vector3Value, onChange: (next: Vector3Value) => void): VectorRow =>
      ({ kind: "vector3", id: "scale", label: "Scale", value, linked: true, onLinkedChange: () => {}, onChange });
    const typeAndEscape = (name: string, text: string) => {
      const input = screen.getByRole("textbox", { name });
      act(() => input.focus());
      fireEvent.change(input, { target: { value: text } });
      fireEvent.keyDown(input, { key: "Escape" });
    };

    it("puts each item's linked Scale back on Escape and when the platform cancels a scrub", () => {
      const seen: Vector3Value[][] = [];
      const initial: Vector3Value[] = [[1, 1, 1], [2, 4, 2]];
      render(<Selection initial={initial} row={scaleRow} seen={seen} />);
      typeAndEscape("Scale X", "3");
      expect(seen).toContainEqual([[3, 3, 3], [3, 6, 3]]);
      expect(seen.at(-1)).toEqual(initial);
      seen.length = 0;
      const scrub = screen.getByTestId("property-scale-x-scrub");
      dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
      act(() => dispatchPointerEvent(scrub, "pointermove", { clientX: 100 }));
      expect(seen.at(-1)).not.toEqual(initial);
      act(() => dispatchPointerEvent(scrub, "pointercancel", { clientX: 100 }));
      expect(seen.at(-1)).toEqual(initial);
    });

    it("puts a linked Scale with a zero axis back on Escape", () => {
      const seen: Vector3Value[][] = [];
      render(<Selection initial={[[0, 3, 7]]} row={scaleRow} seen={seen} />);
      typeAndEscape("Scale X", "2");
      expect(seen).toContainEqual([[2, 2, 2]]);
      expect(seen.at(-1)).toEqual([[0, 3, 7]]);
    });

    it("edits one end of each item's own range, and puts each back on Escape", () => {
      const seen: RangeValue[][] = [];
      const initial: RangeValue[] = [[2, 5], [10, 20]];
      render(<Selection initial={initial} seen={seen}
        row={(value, onChange) => ({ kind: "range", id: "life", label: "Life", value, onChange })} />);
      typeAndEscape("Life Min", "12");
      expect(seen).toContainEqual([[12, 12], [12, 20]]);
      expect(seen.at(-1)).toEqual(initial);
      const min = screen.getByRole("textbox", { name: "Life Min" });
      act(() => min.focus());
      fireEvent.change(min, { target: { value: "4" } });
      act(() => min.blur());
      expect(seen.at(-1)).toEqual([[4, 5], [4, 20]]);
    });

    it("edits each item's own alpha, keeping its color, and puts each back on Escape", () => {
      const seen: Color4Value[][] = [];
      const initial: Color4Value[] = [[1, 0, 0, 1], [0, 1, 0, 0.5]];
      render(<Selection initial={initial} seen={seen}
        row={(value, onChange) => ({ kind: "color4", id: "tint", label: "Tint", value, onChange })} />);
      typeAndEscape("Tint Alpha", "0.25");
      expect(seen).toContainEqual([[1, 0, 0, 0.25], [0, 1, 0, 0.25]]);
      expect(seen.at(-1)).toEqual(initial);
    });
  });
});

// The stored value leaves the list once another is picked, which Base UI's Select answers by resetting itself.
it("replaces an enum value its list no longer has with the picked one", async () => {
  const written: string[] = [];
  function Host() {
    const [value, setValue] = useState("gone");
    const options = [{ value: "axe", label: "Axe" }, { value: "bow", label: "Bow" }, ...(value === "gone" ? [{ value: "gone", label: "Missing Member" }] : [])];
    return <PropertyGrid rows={[{ kind: "enum", id: "blade", label: "Blade", value, options, onChange: (next) => { written.push(next); setValue(next); } }]} />;
  }
  render(<Host />);
  const pick = async (name: string) => {
    fireEvent.click(screen.getByTestId("property-blade"));
    const option = await screen.findByRole("option", { name });
    act(() => {
      dispatchPointerEvent(option, "pointerdown", { pointerType: "mouse" });
      dispatchPointerEvent(option, "pointerup", { pointerType: "mouse" });
    });
    fireEvent.click(option, { detail: 1 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  };
  await pick("Bow");
  await pick("Axe");
  expect(written).toEqual(["bow", "axe"]);
  expect(screen.getByTestId("property-blade").textContent).toContain("Axe");
  // Typing on the closed list picks as well.
  fireEvent.keyDown(screen.getByTestId("property-blade"), { key: "b" });
  await waitFor(() => expect(written).toEqual(["bow", "axe", "bow"]));
});

describe("PropertyGrids mounted at once with the same rows, as in two open tabs", () => {
  afterEach(cleanup);
  const noop = () => {};
  const mountTwice = (rows: (grid: "hidden" | "shown") => PropertyRow[]) => {
    render(<>
      <PropertyGrid rows={rows("hidden")} data-testid="hidden" />
      <PropertyGrid rows={rows("shown")} data-testid="shown" />
    </>);
    return screen.getByTestId("shown");
  };

  it("edits its own row when the name or the On beside a checkbox is pressed", () => {
    const changed = { hidden: vi.fn(), shown: vi.fn() };
    const shown = mountTwice((grid) => [{ kind: "boolean", id: "hits", label: "Generate Hit Events", value: true, onChange: changed[grid] }]);
    fireEvent.click(within(shown).getByText("On"));
    expect(changed.shown.mock.calls).toEqual([[false]]);
    fireEvent.click(within(shown).getByText("Generate Hit Events"));
    expect(changed.shown.mock.calls).toEqual([[false], [false]]);
    expect(changed.hidden).not.toHaveBeenCalled();
  });

  it("names every kind of control from its own label, and keeps the row's test id", () => {
    const shown = mountTwice(() => [
      { kind: "boolean", id: "hits", label: "Hits", value: true, onChange: noop },
      { kind: "text", id: "title", label: "Title", value: "Rock", onChange: noop },
      { kind: "text", id: "body", label: "Body", value: "Rock", multiline: true, onChange: noop },
      { kind: "number", id: "mass", label: "Mass", value: 1, onChange: noop },
      { kind: "slider", id: "mix", label: "Mix", value: 1, min: 0, max: 2, onChange: noop },
      { kind: "enum", id: "mode", label: "Mode", value: "a", options: [{ value: "a", label: "A" }], onChange: noop },
      { kind: "asset", id: "mesh", label: "Mesh", value: null, onPick: noop, onChange: noop },
      { kind: "custom", id: "own", label: "Own", value: "x", render: ({ id }) => <input id={id} data-testid="property-own" /> },
    ] as PropertyRow[]);
    expect(strayReferences(shown)).toEqual([]);
    for (const [id, name] of [["title", "Title"], ["body", "Body"], ["mass", "Mass"], ["mode", "Mode"], ["mesh", "Mesh"], ["own", "Own"]] as const) {
      expect(within(shown).getByLabelText(name), id).toBe(within(shown).getByTestId(`property-${id}`));
    }
    expect(within(shown).getByRole("checkbox", { name: "Hits" })).toBe(within(shown).getByTestId("property-hits"));
  });
});
