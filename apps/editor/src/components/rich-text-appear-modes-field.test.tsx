import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import type { Text2DAppearModeEntry } from "@haptic/core";
import { RichTextAppearModesField } from "./rich-text-appear-modes-field";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";

afterEach(cleanup);

describe("RichTextAppearModesField", () => {
  it("keeps focus on Instant when choosing it removes preceding modes", async () => {
    function ControlledModes() {
      const [value, setValue] = useState<Text2DAppearModeEntry[]>(["fade", "scale"]);
      return <RichTextAppearModesField value={value} onChange={setValue} />;
    }
    render(<ControlledModes />);
    const trigger = screen.getByRole("combobox", { name: "Appear Modes Mode 2" });
    trigger.focus();
    fireEvent.click(trigger);
    const instant = await screen.findByRole("option", { name: "Instant" });
    act(() => {
      dispatchPointerEvent(instant, "pointerdown", { pointerType: "mouse" });
      dispatchPointerEvent(instant, "pointerup", { pointerType: "mouse" });
    });
    fireEvent.click(instant, { detail: 1 });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.getByRole("combobox", { name: "Appear Modes Mode 1" })).toBe(trigger);
    expect(trigger.textContent).toContain("Instant");
  });

  it("resets to the supplied prefab modes or Off for class defaults", () => {
    const onChange = vi.fn();
    const { rerender } = render(<RichTextAppearModesField value={["scale"]} inheritedValue={["fade"]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Appear Modes" }));
    expect(onChange).toHaveBeenLastCalledWith(["fade"]);
    rerender(<RichTextAppearModesField value={["fade"]} inheritedValue={["fade"]} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Reset Appear Modes" })).toHaveProperty("disabled", true);
    rerender(<RichTextAppearModesField value={["fade"]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Appear Modes" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("offers the project's custom modes as '<Class> (Custom)' beside the built-in ones", async () => {
    const onChange = vi.fn();
    render(<RichTextAppearModesField value={["fade", "class:Gone"]} customClasses={[{ id: "Rise_2", name: "Rise" }]} onChange={onChange} />);
    // A stored mode whose Class no longer exists still shows what it is.
    expect(screen.getByRole("combobox", { name: "Appear Modes Mode 2" }).textContent).toContain("Gone (Custom)");
    fireEvent.click(screen.getByRole("combobox", { name: "Appear Modes Mode 1" }));
    const custom = await screen.findByRole("option", { name: "Rise (Custom)" });
    act(() => {
      dispatchPointerEvent(custom, "pointerdown", { pointerType: "mouse" });
      dispatchPointerEvent(custom, "pointerup", { pointerType: "mouse" });
    });
    fireEvent.click(custom, { detail: 1 });
    expect(onChange).toHaveBeenLastCalledWith(["class:Rise_2", "class:Gone"]);
  });

  it("shows the folder of each custom mode whose name another one has", async () => {
    render(<RichTextAppearModesField value={["fade"]} onChange={() => {}} customClasses={[
      { id: "Rise", name: "Rise", path: "Content/Rise.class.hasset" }, { id: "Rise_2", name: "Rise", path: "Content/Forest/Rise_2.class.hasset" },
    ]} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Appear Modes Mode 1" }));
    expect(await screen.findByRole("option", { name: "Rise (Content) (Custom)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Rise (Content/Forest) (Custom)" })).toBeTruthy();
  });

  it("combines different modes and makes Instant replace the combination", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<RichTextAppearModesField value={["fade"]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Mode" }));
    expect(onChange).toHaveBeenLastCalledWith(["fade", "scale"]);
    rerender(<RichTextAppearModesField value={["fade", "scale"]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Appear Modes Mode 2" }));
    const instant = await screen.findByRole("option", { name: "Instant" });
    act(() => {
      dispatchPointerEvent(instant, "pointerdown", { pointerType: "mouse" });
      dispatchPointerEvent(instant, "pointerup", { pointerType: "mouse" });
    });
    fireEvent.click(instant, { detail: 1 });
    expect(onChange).toHaveBeenLastCalledWith(["instant"]);
    rerender(<RichTextAppearModesField value={["instant"]} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Add Mode" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    rerender(<RichTextAppearModesField value={[]} onChange={onChange} />);
    expect(screen.getByText("Off")).toBeTruthy();
  });
});
