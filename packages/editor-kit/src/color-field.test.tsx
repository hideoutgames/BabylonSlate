import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ColorField } from "./color-field";
import { parseHexColor } from "./color-hex";
import { dispatchPointerEvent } from "./test-support/pointer-events";

afterEach(() => {
  cleanup();
});

describe("parseHexColor", () => {
  it("parses hash, bare, and 3-digit hex into 0–1 RGB", () => {
    expect(parseHexColor("#00ff00")).toEqual([0, 1, 0]);
    expect(parseHexColor("00ff00")).toEqual([0, 1, 0]);
    expect(parseHexColor("  #0f0  ")).toEqual([0, 1, 0]);
    expect(parseHexColor("#f80")).toEqual([1, 136 / 255, 0]);
  });

  it("rejects incomplete or non-hex text", () => {
    expect(parseHexColor("#ff")).toBeUndefined();
    expect(parseHexColor("not-a-color")).toBeUndefined();
    expect(parseHexColor("")).toBeUndefined();
  });
});

describe("ColorField", () => {
  it("shows the committed hex next to the picker swatch, and a neutral swatch for mixed values", () => {
    const { rerender } = render(
      <ColorField value={[1, 0, 0]} onChange={() => {}} aria-label="Tint" data-testid="tint" />,
    );
    const trigger = screen.getByTestId("tint");
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("title")).toBe("#ff0000");
    expect(screen.getByRole("button", { name: "Tint" })).toBe(trigger);
    expect((screen.getByTestId("tint-hex") as HTMLInputElement).value).toBe(
      "#ff0000",
    );
    rerender(<ColorField value={[1, 0, 0]} mixed onChange={() => {}} aria-label="Tint" data-testid="tint" />);
    expect(screen.getByTestId("tint").getAttribute("title")).toBe("Mixed Values");
    expect((screen.getByTestId("tint-hex") as HTMLInputElement).value).toBe("");
  });

  it("commits RGB from pasted or typed hex", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ColorField value={[1, 0, 0]} onChange={onChange} data-testid="tint" />,
    );
    const hex = () => screen.getByTestId("tint-hex") as HTMLInputElement;

    fireEvent.change(hex(), { target: { value: "#00ff00" } });
    expect(onChange).toHaveBeenLastCalledWith([0, 1, 0]);
    rerender(
      <ColorField value={[0, 1, 0]} onChange={onChange} data-testid="tint" />,
    );

    fireEvent.change(hex(), { target: { value: "0000ff" } });
    expect(onChange).toHaveBeenLastCalledWith([0, 0, 1]);
    rerender(
      <ColorField value={[0, 0, 1]} onChange={onChange} data-testid="tint" />,
    );

    onChange.mockClear();
    fireEvent.change(hex(), { target: { value: "#0f0" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(hex());
    expect(onChange).toHaveBeenLastCalledWith([0, 1, 0]);
    onChange.mockClear();
    fireEvent.change(hex(), { target: { value: "#f80" } });
    fireEvent.keyDown(hex(), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith([1, 136 / 255, 0]);
  });

  it("does not apply the three-digit prefix of a six-digit color being typed", () => {
    const onChange = vi.fn();
    render(
      <ColorField value={[1, 0, 0]} onChange={onChange} data-testid="tint" />,
    );
    const hex = screen.getByTestId("tint-hex") as HTMLInputElement;
    for (const typed of ["#00f", "#00ff", "#00ff0", "#00ff00"]) {
      fireEvent.change(hex, { target: { value: typed } });
    }
    expect(onChange.mock.calls).toEqual([[[0, 1, 0]]]);
  });

  it("keeps a partial hex draft and restores on blur", () => {
    const onChange = vi.fn();
    render(
      <ColorField value={[1, 0, 0]} onChange={onChange} data-testid="tint" />,
    );
    const hex = screen.getByTestId("tint-hex") as HTMLInputElement;

    fireEvent.change(hex, { target: { value: "#ff" } });
    expect(hex.value).toBe("#ff");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(hex);
    expect(hex.value).toBe("#ff0000");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/hex/i);
    expect(hex.getAttribute("aria-describedby")).toBe(
      screen.getByRole("alert").id,
    );
    fireEvent.change(hex, { target: { value: "#000" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers alpha only when set and keeps edits within 0–1", () => {
    const onAlphaChange = vi.fn();
    const { rerender } = render(
      <ColorField value={[1, 0, 0]} onChange={() => {}} aria-label="Tint" data-testid="tint" />,
    );
    expect(screen.queryByTestId("tint-alpha")).toBeNull();

    // A host that stores the alpha it is given, as every real one does: the adjustment note describes the stored value.
    function Host() {
      const [alpha, setAlpha] = useState(0.5);
      return (
        <ColorField
          value={[1, 0, 0]}
          onChange={() => {}}
          alpha={alpha}
          onAlphaChange={(next) => { onAlphaChange(next); setAlpha(next); }}
          aria-label="Tint"
          data-testid="tint"
        />
      );
    }
    rerender(<Host />);
    const alpha = screen.getByRole("textbox", { name: "Tint Alpha" }) as HTMLInputElement;
    expect(alpha.value).toBe("0.5");
    fireEvent.change(alpha, { target: { value: "2" } });
    expect(onAlphaChange).not.toHaveBeenCalled();
    expect(alpha.value).toBe("2");
    fireEvent.blur(alpha);
    expect(onAlphaChange).toHaveBeenLastCalledWith(1);
    expect(screen.getByRole("status").textContent).toContain("1");
    expect(alpha.getAttribute("aria-describedby")).toBe(screen.getByRole("status").id);
    fireEvent.change(alpha, { target: { value: "0.2" } });
    expect(onAlphaChange).toHaveBeenLastCalledWith(0.2);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("commits RGB from the picker once, on Done", () => {
    const onChange = vi.fn();
    render(
      <ColorField value={[1, 0, 0]} onChange={onChange} data-testid="tint" />,
    );
    fireEvent.click(screen.getByTestId("tint"));
    expect(screen.queryByTestId("tint-dialog-alpha")).toBeNull();
    fireEvent.change(screen.getByTestId("tint-dialog-hex"), { target: { value: "#0000ff" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange.mock.calls).toEqual([[[0, 0, 1]]]);
  });

  it("commits only what the picker changed when it edits alpha", () => {
    const onChange = vi.fn();
    const onAlphaChange = vi.fn();
    render(
      <ColorField value={[1, 0, 0]} alpha={0.5} onChange={onChange} onAlphaChange={onAlphaChange} data-testid="tint" />,
    );
    fireEvent.click(screen.getByTestId("tint"));
    fireEvent.change(screen.getByTestId("tint-dialog-alpha"), { target: { value: "0.25" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onAlphaChange.mock.calls).toEqual([[0.25]]);

    fireEvent.click(screen.getByTestId("tint"));
    fireEvent.change(screen.getByTestId("tint-dialog-hex"), { target: { value: "#00ff00" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange.mock.calls).toEqual([[[0, 1, 0]]]);
    expect(onAlphaChange).toHaveBeenCalledTimes(1);
  });

  it("hands a combined color and alpha change to onRgbaChange as one value", () => {
    const onChange = vi.fn();
    const onAlphaChange = vi.fn();
    const onRgbaChange = vi.fn();
    render(
      <ColorField value={[1, 0, 0]} alpha={0.5} onChange={onChange} onAlphaChange={onAlphaChange} onRgbaChange={onRgbaChange} data-testid="tint" />,
    );
    fireEvent.click(screen.getByTestId("tint"));
    fireEvent.change(screen.getByTestId("tint-dialog-hex"), { target: { value: "#0000ff" } });
    fireEvent.change(screen.getByTestId("tint-dialog-alpha"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onRgbaChange.mock.calls).toEqual([[[0, 0, 1, 1]]]);
    expect(onChange).not.toHaveBeenCalled();
    expect(onAlphaChange).not.toHaveBeenCalled();
  });

  it("applies the picked color to a mixed selection even when it matches the first item", () => {
    const onChange = vi.fn();
    render(<ColorField value={[1, 0, 0]} mixed onChange={onChange} data-testid="tint" />);
    fireEvent.click(screen.getByTestId("tint"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange.mock.calls).toEqual([[[1, 0, 0]]]);
  });

  it("selects the hex value on tap so typing overwrites it", async () => {
    render(
      <ColorField value={[1, 0, 0]} onChange={() => {}} data-testid="tint" />,
    );
    const hex = screen.getByTestId("tint-hex") as HTMLInputElement;
    dispatchPointerEvent(hex, "pointerdown", { pointerType: "touch" });
    hex.focus();
    hex.setSelectionRange(1, 1);
    dispatchPointerEvent(hex, "pointerup", { pointerType: "touch" });

    await waitFor(() => {
      expect(hex.selectionStart).toBe(0);
      expect(hex.selectionEnd).toBe(hex.value.length);
    });
  });
});
