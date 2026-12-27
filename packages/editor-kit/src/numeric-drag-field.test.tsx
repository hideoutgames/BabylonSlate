import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NumericDragField } from "./numeric-drag-field";
import { dispatchPointerEvent } from "./test-support/pointer-events";

function StatefulField({
  initial,
  onChange,
  onDragEnd,
  validate,
}: {
  initial: number;
  onChange?: (value: number) => void;
  onDragEnd?: (value: number) => void;
  validate?: (value: number) => string | undefined;
}) {
  const [value, setValue] = useState(initial);
  return (
    <NumericDragField
      label="X"
      value={value}
      validate={validate}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      onDragEnd={onDragEnd}
      data-testid="field"
    />
  );
}

describe("NumericDragField", () => {
  afterEach(() => {
    cleanup();
  });

  it("drops the message about text it could not read once the value is changed from elsewhere", () => {
    const field = (value: number) => <NumericDragField label="X" value={value} onChange={() => {}} data-testid="field" />;
    const { rerender } = render(field(5));
    const input = screen.getByTestId("field");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.blur(input);
    expect(screen.getByText("Invalid expression. Restored the previous value.")).toBeTruthy();
    rerender(field(5));
    expect(screen.queryByText(/Invalid expression/)).not.toBeNull();
    rerender(field(7));
    expect(screen.queryByText(/Invalid expression/)).toBeNull();
  });

  it("is blank while empty, sends a typed 0, and is empty again after Escape or when its text is deleted", () => {
    const calls: Array<number | "empty"> = [];
    function Host() {
      const [value, setValue] = useState<number | undefined>(undefined);
      return <NumericDragField value={value ?? 0} empty={value === undefined} data-testid="field"
        onChange={(next) => { calls.push(next); setValue(next); }}
        onEmpty={() => { calls.push("empty"); setValue(undefined); }} />;
    }
    render(<Host />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    expect(input.value).toBe("");
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect([calls, input.value]).toEqual([[7, "empty"], ""]);
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.change(input, { target: { value: "" } });
    act(() => input.blur());
    expect([calls.slice(2), input.value]).toEqual([[7, "empty"], ""]);
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "0" } });
    act(() => input.blur());
    expect([calls.slice(4), input.value]).toEqual([[0], "0"]);
  });

  it("puts items without a value back to none when an edit of several is cancelled", () => {
    const onItemsChange = vi.fn(), onItemsRestore = vi.fn();
    const field = (values: number[], none: boolean[]) => <NumericDragField value={values[0]!} mixed itemValues={values} emptyItems={none}
      onChange={() => {}} onItemsChange={onItemsChange} onItemsRestore={onItemsRestore} data-testid="field" />;
    const { rerender } = render(field([0, 5], [true, false]));
    const input = screen.getByTestId("field") as HTMLInputElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "7" } });
    expect(onItemsChange).toHaveBeenCalledExactlyOnceWith([7, 7]);
    // The host shows the edit by now: neither item is blank any more.
    rerender(field([7, 7], [false, false]));
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onItemsRestore).toHaveBeenCalledExactlyOnceWith([0, 5], [true, false]);
    expect(onItemsChange).toHaveBeenCalledTimes(1);
  });

  it("shows Mixed Values until a shared value is entered", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        value={2}
        mixed
        onChange={onChange}
        data-testid="field"
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Mixed Values");
    fireEvent.change(input, { target: { value: "7" } });
    expect(onChange).toHaveBeenCalledWith(7);
  });

  it("edits each selected item from its own value: Mixed Values+4, a plain number, and Escape", () => {
    const onItemsChange = vi.fn();
    const onItemsEnd = vi.fn();
    const onChange = vi.fn();
    render(
      <NumericDragField
        value={1}
        mixed
        itemValues={[1, 5, 10]}
        onItemsChange={onItemsChange}
        onItemsEnd={onItemsEnd}
        onChange={onChange}
        data-testid="field"
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;
    expect(input.value).toBe("Mixed Values");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Mixed Values+4" } });
    expect(onItemsChange).toHaveBeenLastCalledWith([5, 9, 14]);
    fireEvent.blur(input);
    expect(onItemsEnd).toHaveBeenLastCalledWith([5, 9, 14], "typed");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "*2" } });
    expect(onItemsChange).toHaveBeenLastCalledWith([2, 10, 20]);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onItemsChange).toHaveBeenLastCalledWith([1, 5, 10]);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "3" } });
    expect(onItemsChange).toHaveBeenLastCalledWith([3, 3, 3]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("scrubs each selected item by the same drag from its own value", () => {
    const onItemsChange = vi.fn();
    const onItemsEnd = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={0}
        mixed
        sensitivity={1}
        itemValues={[0, 100]}
        onItemsChange={onItemsChange}
        onItemsEnd={onItemsEnd}
        onChange={() => {}}
        data-testid="field"
      />,
    );
    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { pointerId: 1, clientX: 0, button: 0, isPrimary: true });
    dispatchPointerEvent(scrub, "pointermove", { pointerId: 1, clientX: 30 });
    const [first, second] = onItemsChange.mock.lastCall![0] as number[];
    expect(second! - first!).toBe(100);
    expect(first).toBeGreaterThan(0);
    dispatchPointerEvent(scrub, "pointerup", { pointerId: 1, clientX: 30 });
    expect(onItemsEnd).toHaveBeenCalledWith([first, second], "drag");
  });

  it("explains a rejected expression on blur and clears the feedback when corrected", () => {
    render(
      <NumericDragField
        label="Scale"
        value={3}
        onChange={() => {}}
        data-testid="field"
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1/" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(input);
    expect(input.value).toBe("3");
    expect(screen.getByRole("alert").textContent).toMatch(/expression/i);
    expect(input.getAttribute("aria-describedby")).toBe(
      screen.getByRole("alert").id,
    );
    fireEvent.change(input, { target: { value: "6" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("scrubs the value by horizontal drag distance", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={1}
        sensitivity={1}
        onChange={onChange}
        data-testid="field"
      />,
    );

    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 100 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 105 });

    expect(onChange).toHaveBeenCalledWith(6);
  });

  it("holds a scrub briefly on a round value, then moves on", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={0.95}
        onChange={onChange}
        data-testid="field"
      />,
    );

    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 5 });
    expect(onChange).toHaveBeenLastCalledWith(1);
    dispatchPointerEvent(scrub, "pointermove", { clientX: 9 });
    expect(onChange).toHaveBeenCalledTimes(1);
    dispatchPointerEvent(scrub, "pointermove", { clientX: 10 });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.lastCall?.[0]).toBeCloseTo(1.01, 10);
  });

  it("reports drag end once per gesture", () => {
    const onDragEnd = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={0}
        sensitivity={1}
        onChange={() => {}}
        onDragEnd={onDragEnd}
        data-testid="field"
      />,
    );

    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 5 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 9 });
    dispatchPointerEvent(scrub, "pointerup", { clientX: 9 });

    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenCalledWith(9, "drag");
  });

  it("restores the starting value when the platform cancels a scrub", () => {
    const onChange = vi.fn();
    const onDragEnd = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={2}
        sensitivity={1}
        onChange={onChange}
        onDragEnd={onDragEnd}
        data-testid="field"
      />,
    );
    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 5 });
    dispatchPointerEvent(scrub, "pointercancel", { clientX: 5 });

    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(onDragEnd).toHaveBeenCalledExactlyOnceWith(2, "drag");
  });

  it("scrubs only with the primary button and pointer", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={0}
        sensitivity={1}
        onChange={onChange}
        data-testid="field"
      />,
    );
    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { pointerType: "mouse", button: 2, clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { pointerType: "mouse", clientX: 5 });
    expect(onChange).not.toHaveBeenCalled();

    dispatchPointerEvent(scrub, "pointerdown", { pointerId: 1, clientX: 0 });
    dispatchPointerEvent(scrub, "pointerdown", { pointerId: 2, isPrimary: false, clientX: 50 });
    dispatchPointerEvent(scrub, "pointermove", { pointerId: 1, clientX: 5 });
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it("clamps scrubbed values to the configured range", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="Scale"
        value={1}
        sensitivity={1}
        min={0}
        max={2}
        onChange={onChange}
        data-testid="field"
      />,
    );

    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 100 });
    expect(onChange).toHaveBeenLastCalledWith(2);
    dispatchPointerEvent(scrub, "pointermove", { clientX: -100 });
    expect(onChange).toHaveBeenLastCalledWith(0);
  });

  it("sends nothing for scrub moves that leave the value unchanged", () => {
    const onChange = vi.fn();
    const onDragEnd = vi.fn();
    render(
      <NumericDragField
        label="Scale"
        value={1}
        sensitivity={1}
        max={2}
        onChange={onChange}
        onDragEnd={onDragEnd}
        data-testid="field"
      />,
    );

    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0, clientY: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 0, clientY: 30 });
    expect(onChange).not.toHaveBeenCalled();
    dispatchPointerEvent(scrub, "pointermove", { clientX: 100 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 150 });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
    dispatchPointerEvent(scrub, "pointerup", { clientX: 150 });
    expect(onDragEnd).toHaveBeenCalledExactlyOnceWith(2, "drag");
  });

  it("gives a mixed selection the baseline on its first scrub move", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={3}
        mixed
        sensitivity={1}
        onChange={onChange}
        data-testid="field"
      />,
    );

    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0, clientY: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 0, clientY: 30 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 0, clientY: 60 });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(3);
  });

  it("ignores pointer moves from an unrelated pointer", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={0}
        onChange={onChange}
        data-testid="field"
      />,
    );
    const scrub = screen.getByTestId("field-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { pointerId: 1, clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { pointerId: 2, clientX: 50 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not commit zero when the typed draft is emptied", () => {
    const onChange = vi.fn();
    render(
      <NumericDragField
        label="X"
        value={60}
        onChange={onChange}
        data-testid="field"
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(input.value).toBe("60");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("cancels a live typed value with Escape without committing on blur", () => {
    const onChange = vi.fn();
    const onDragEnd = vi.fn();
    render(<StatefulField initial={12} onChange={onChange} onDragEnd={onDragEnd} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "27" } });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(input.value).toBe("27");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("12");
    expect(onChange).toHaveBeenLastCalledWith(12);
    expect(onDragEnd).not.toHaveBeenCalled();

    // The cancelled value must not end a later edit that sends nothing.
    input.focus();
    fireEvent.change(input, { target: { value: "1+" } });
    fireEvent.blur(input);
    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("puts back the value from before a typed edit that ends failing validation", () => {
    const onDragEnd = vi.fn();
    render(
      <StatefulField
        initial={5}
        onDragEnd={onDragEnd}
        validate={(next) => (next === 13 ? "No." : undefined)}
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.change(input, { target: { value: "13" } });
    fireEvent.blur(input);

    expect(input.value).toBe("5");
    expect(onDragEnd).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps out-of-range text as a draft and explains clamping on blur", () => {
    const onChange = vi.fn();
    function ClampedField() {
      const [value, setValue] = useState(1);
      return <NumericDragField value={value} min={0.001} onChange={(next) => { setValue(next); onChange(next); }} data-testid="field" />;
    }
    render(<ClampedField />);
    const input = screen.getByTestId("field");
    fireEvent.change(input, { target: { value: "0" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(0.001);
    expect(screen.getByRole("status").textContent).toContain("0.001");
  });

  it("keeps the clamping note while the field shows the adjusted value and drops it when the value changes elsewhere", () => {
    const view = render(<NumericDragField value={2} min={0} onChange={() => {}} data-testid="field" />);
    const input = screen.getByTestId("field");
    fireEvent.change(input, { target: { value: "-1" } });
    fireEvent.blur(input);
    view.rerender(<NumericDragField value={0} min={0} onChange={() => {}} data-testid="field" />);
    // Saving or re-rendering the same value keeps the note about the last commit.
    view.rerender(<NumericDragField value={0} min={0} onChange={() => {}} data-testid="field" />);
    expect(screen.getByRole("status").textContent).toBe("Adjusted to 0 to stay within the allowed range.");
    // Undo or another selection shows a value the note no longer describes.
    view.rerender(<NumericDragField value={2} min={0} onChange={() => {}} data-testid="field" />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("selects the value on tap so typing overwrites it", async () => {
    render(
      <NumericDragField
        label="X"
        value={12.5}
        onChange={() => {}}
        data-testid="field"
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("text");

    dispatchPointerEvent(input, "pointerdown", { pointerType: "touch" });
    input.focus();
    input.setSelectionRange(2, 2);
    dispatchPointerEvent(input, "pointerup", { pointerType: "touch" });

    await waitFor(() => {
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
    });
  });

  it("shows at most two decimal places while idle", () => {
    render(
      <NumericDragField
        label="X"
        value={1.22338899332}
        onChange={() => {}}
        data-testid="field"
      />,
    );
    expect((screen.getByTestId("field") as HTMLInputElement).value).toBe(
      "1.22",
    );
  });

  it("shows the value itself, selected, while it is edited, without arithmetic noise", () => {
    render(
      <>
        <NumericDragField label="Pitch" value={1.125} onChange={vi.fn()} data-testid="pitch" />
        <NumericDragField label="Sum" value={0.1 + 0.2} onChange={vi.fn()} data-testid="sum" />
      </>,
    );
    const field = screen.getByTestId("pitch") as HTMLInputElement;
    act(() => field.focus());
    expect(field.value).toBe("1.125");
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe("1.125");
    act(() => field.blur());
    expect(field.value).toBe("1.13");
    const sum = screen.getByTestId("sum") as HTMLInputElement;
    act(() => sum.focus());
    expect(sum.value).toBe("0.3");
  });

  it("commits a complete arithmetic expression and shows two decimals after blur", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={1} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1+2" } });
    expect(input.value).toBe("1+2");
    expect(onChange).toHaveBeenCalledWith(3);

    fireEvent.blur(input);
    expect(input.value).toBe("3");
  });

  it("shows the evaluated result on Enter and ends the edit once", () => {
    const onDragEnd = vi.fn();
    render(<StatefulField initial={30} onDragEnd={onDragEnd} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/2" } });
    expect(input.value).toBe("30/2");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("15");
    expect(onDragEnd).toHaveBeenCalledExactlyOnceWith(15, "typed");

    input.focus();
    fireEvent.change(input, { target: { value: "/3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("5");
    expect(onDragEnd).toHaveBeenLastCalledWith(5, "typed");
  });

  it("restores the last value with feedback when Enter finishes an invalid expression", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={30} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(input.value).toBe("30");
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toMatch(/expression/i);
  });

  it("keeps editing when Enter confirms IME composition", () => {
    const onDragEnd = vi.fn();
    render(<StatefulField initial={30} onDragEnd={onDragEnd} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/2" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(input.value).toBe("30/2");
    expect(document.activeElement).toBe(input);
    expect(onDragEnd).not.toHaveBeenCalled();
  });

  it("applies a leading * to the value from when editing started", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={1.5} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "*" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "*2" } });
    expect(onChange).toHaveBeenCalledWith(3);

    fireEvent.blur(input);
    expect(input.value).toBe("3");
  });

  it("does not commit an incomplete formula and restores the previous display on blur", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={1.5} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1+" } });
    expect(input.value).toBe("1+");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(input.value).toBe("1.5");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a commitOnEnd edit to itself until it ends, and sends nothing on Escape", () => {
    const onChange = vi.fn();
    function Field() {
      const [value, setValue] = useState(64);
      return (
        <NumericDragField
          label="X"
          value={value}
          sensitivity={1}
          commitOnEnd
          onChange={(next) => { setValue(next); onChange(next); }}
          data-testid="field"
        />
      );
    }
    render(<Field />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    const type = () => {
      act(() => input.focus());
      for (const value of ["1", "12", "128"]) fireEvent.change(input, { target: { value } });
    };

    type();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("64");
    expect(onChange).not.toHaveBeenCalled();
    type();
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[128]]);

    // A scrub shows its value and sends the last one; one the platform takes away sends none.
    const scrub = screen.getByTestId("field-scrub");
    const move = (target: Element, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", clientX: number) =>
      act(() => dispatchPointerEvent(target, type, { pointerType: "mouse", clientX }));
    move(scrub, "pointerdown", 0);
    move(scrub, "pointermove", 25);
    move(scrub, "pointermove", 45);
    const shown = input.value;
    expect(shown).not.toBe("128");
    expect(onChange).toHaveBeenCalledTimes(1);
    move(scrub, "pointerup", 45);
    expect(onChange.mock.calls).toEqual([[128], [Number(shown)]]);
    move(scrub, "pointerdown", 0);
    move(scrub, "pointermove", 45);
    move(scrub, "pointercancel", 45);
    expect(input.value).toBe(shown);
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
