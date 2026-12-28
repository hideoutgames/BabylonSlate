import { useState, type KeyboardEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NumberField } from "./number-field";
import { dispatchPointerEvent } from "./test-support/pointer-events";

function StatefulField({
  initial,
  min,
  max,
  onChange,
}: {
  initial: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <NumberField
      value={value}
      min={min}
      max={max}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      data-testid="field"
    />
  );
}

describe("NumberField", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps the field empty while typing and does not commit empty", () => {
    const onChange = vi.fn();
    render(<NumberField value={60} onChange={onChange} data-testid="field" />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "6" } });
    expect(onChange).toHaveBeenCalledWith(6);

    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("commits a new value typed after emptying", () => {
    const onChange = vi.fn();
    render(<NumberField value={60} onChange={onChange} data-testid="field" />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.change(input, { target: { value: "30" } });

    expect(onChange).toHaveBeenCalledWith(3);
    expect(onChange).toHaveBeenCalledWith(30);
    expect(onChange).not.toHaveBeenCalledWith(60);
  });

  it("restores the last committed value when blurred empty", () => {
    const onChange = vi.fn();
    render(<NumberField value={60} onChange={onChange} data-testid="field" />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    expect(input.value).toBe("60");
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("puts back the value from before the edit when a draft that sent values ends as no number", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={120} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.change(input, { target: { value: "9x" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(120);
    expect(input.value).toBe("120");
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("ends on the nearest limit, not on the part of a number typed on the way past it", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={60} min={1} max={240} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    for (const typed of ["9", "99", "999"]) fireEvent.change(input, { target: { value: typed } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(240);
    expect(input.value).toBe("240");
  });

  it("restores the pre-edit value when Escape cancels a live edit", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={120} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChange).toHaveBeenLastCalledWith(120);
    expect(input.value).toBe("120");
  });

  it("does not commit out-of-range drafts until blur, then clamps", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={1} min={0.25} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("0");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "0.5" } });
    expect(onChange).toHaveBeenCalledWith(0.5);

    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(0.25);
    expect(screen.getByRole("status").textContent).toContain("0.25");
    expect(input.getAttribute("aria-describedby")).toBe(
      screen.getByRole("status").id,
    );
  });

  it("selects the value on tap so typing overwrites it", async () => {
    render(
      <NumberField value={12.5} onChange={() => {}} data-testid="field" />,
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

  it("replaces arithmetic with its result on Enter and uses it for the next edit", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={30} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/2" } });
    expect(input.value).toBe("30/2");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("15");
    expect(onChange).toHaveBeenLastCalledWith(15);

    input.focus();
    fireEvent.change(input, { target: { value: "/3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("5");
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it("clamps an out-of-range expression on Enter and explains the adjustment", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={30} min={10} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/6" } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("10");
    expect(onChange).toHaveBeenLastCalledWith(10);
    expect(screen.getByRole("status").textContent).toContain("10");
  });

  it("drops the adjustment note once the value changes elsewhere", () => {
    const view = render(<NumberField value={30} min={10} onChange={() => {}} data-testid="field" />);
    const input = screen.getByTestId("field");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);
    view.rerender(<NumberField value={10} min={10} onChange={() => {}} data-testid="field" />);
    expect(screen.getByRole("status").textContent).toBe("Adjusted to 10 to stay within the allowed range.");
    view.rerender(<NumberField value={30} min={10} onChange={() => {}} data-testid="field" />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("restores invalid arithmetic on Enter without committing a value", () => {
    const onChange = vi.fn();
    render(<StatefulField initial={30} onChange={onChange} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/0" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(input.value).toBe("30");
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toMatch(/expression/i);
  });

  it("does not finish a numeric draft when Enter confirms IME composition", () => {
    render(<StatefulField initial={30} onChange={() => {}} />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/2" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(input.value).toBe("30/2");
    expect(document.activeElement).toBe(input);
  });

  it("lets a keyboard handler prevent Enter finalization", () => {
    const onEnter = vi.fn();
    const onKeyDown = vi.fn((event: KeyboardEvent<HTMLInputElement>) =>
      event.preventDefault(),
    );
    render(
      <NumberField
        value={30}
        onChange={() => {}}
        onKeyDown={onKeyDown}
        onEnter={onEnter}
        data-testid="field"
      />,
    );
    const input = screen.getByTestId("field") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "30/2" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(input.value).toBe("30/2");
    expect(document.activeElement).toBe(input);
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(onEnter).not.toHaveBeenCalled();
  });

  it("sends a commitOnEnd value once, when the edit ends, and nothing on Escape", () => {
    const onChange = vi.fn();
    render(<NumberField value={50} commitOnEnd onChange={onChange} data-testid="field" />);
    const input = screen.getByTestId("field") as HTMLInputElement;
    const type = () => {
      input.focus();
      for (const value of ["1", "10", "100"]) fireEvent.change(input, { target: { value } });
    };
    type();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("50");
    expect(onChange).not.toHaveBeenCalled();
    type();
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[100]]);
  });
});
