import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StructFieldPicker } from "./struct-field-picker";

const FIELDS = [
  { id: "f-max-health", name: "maxHealth", typeId: "int" },
  { id: "f-rank", name: "Rank", typeId: "enum", typeClassId: "enum-rank" },
];
const data = (fieldId: string, extra: Record<string, unknown> = {}) => ({ structGuid: "struct-stats", fields: FIELDS, fieldId, ...extra });

afterEach(cleanup);

describe("StructFieldPicker", () => {
  it("lists the Structure's fields by display name with their types, and stores the picked field's id", async () => {
    const onPick = vi.fn();
    render(<StructFieldPicker nodeId="find" data={data("")} typeNames={{ "enum-rank": "Rank Tier" }} onPick={onPick} />);
    const trigger = screen.getByTestId("struct-field-find");
    expect(trigger.textContent).toBe("Choose Field");
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByTestId("search-item-f-max-health")).toBeTruthy());
    expect(screen.getByTestId("search-item-f-max-health").textContent).toContain("Max Health");
    expect(screen.getByTestId("search-item-f-max-health").textContent).toContain("Int");
    expect(screen.getByTestId("search-item-f-rank").textContent).toContain("Rank Tier");
    screen.getByTestId("search-item-f-rank").click();
    expect(onPick).toHaveBeenCalledWith("f-rank");
  });

  it("shows the picked field's current name: a renamed field reads its new name", () => {
    const { rerender } = render(<StructFieldPicker nodeId="find" data={data("f-max-health")} onPick={() => {}} />);
    expect(screen.getByTestId("struct-field-find").textContent).toBe("Max Health");
    rerender(<StructFieldPicker nodeId="find" data={data("f-max-health", { fields: [{ ...FIELDS[0], name: "Vitality" }] })} onPick={() => {}} />);
    expect(screen.getByTestId("struct-field-find").textContent).toBe("Vitality");
  });

  it("reads Missing Field for an id its Structure no longer has", () => {
    render(<StructFieldPicker nodeId="find" data={data("f-deleted")} onPick={() => {}} />);
    const trigger = screen.getByTestId("struct-field-find");
    expect(trigger.textContent).toBe("Missing Field");
    expect(trigger.querySelector(".text-destructive")).not.toBeNull();
    expect((trigger as HTMLButtonElement).disabled).toBe(false);
  });

  it("is disabled with a placeholder while no Array of a Structure is wired in, and while the editor is read-only", () => {
    const { rerender } = render(<StructFieldPicker nodeId="find" data={{ fieldId: "f-rank" }} onPick={() => {}} />);
    const trigger = screen.getByTestId("struct-field-find") as HTMLButtonElement;
    expect(trigger.textContent).toBe("Connect an Array of a Structure");
    expect(trigger.disabled).toBe(true);
    rerender(<StructFieldPicker nodeId="find" data={data("f-rank")} disabled onPick={() => {}} />);
    expect((screen.getByTestId("struct-field-find") as HTMLButtonElement).disabled).toBe(true);
  });
});
