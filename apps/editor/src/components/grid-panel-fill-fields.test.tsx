import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { GridPanelFillFields } from "./grid-panel-fill-fields";

afterEach(cleanup);

describe("GridPanelFillFields", () => {
  const renderFields = (properties: Record<string, unknown>) => {
    const onChange = vi.fn();
    render(<GridPanelFillFields properties={properties} onChange={onChange} />);
    return { onChange, columns: within(screen.getByTestId("grid-panel-fill-columnFill")), rows: within(screen.getByTestId("grid-panel-fill-rowFill")) };
  };

  it("shows each list empty with only its Add button when there are no tracks", () => {
    const { columns, rows, onChange } = renderFields({});
    expect(columns.getByText("Column Fill")).toBeTruthy();
    expect(rows.getByText("Row Fill")).toBeTruthy();
    expect(columns.queryAllByRole("textbox")).toHaveLength(0);
    expect(rows.queryAllByRole("textbox")).toHaveLength(0);
    expect(columns.getByRole("button", { name: "Add Column" })).toBeTruthy();
    expect(rows.getByRole("button", { name: "Add Row" })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("adds a track at weight 1 and removes one, each as one change of its own list", () => {
    const { columns, rows, onChange } = renderFields({ columnFill: [0, 2], rowFill: [1] });
    fireEvent.click(columns.getByRole("button", { name: "Add Column" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("columnFill", [0, 2, 1]);
    fireEvent.click(rows.getByRole("button", { name: "Remove row 1" }));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith("rowFill", []);
  });

  it("reorders tracks with the row actions", () => {
    const { columns, onChange } = renderFields({ columnFill: [0, 2, 3] });
    fireEvent.click(columns.getByRole("button", { name: "Move row 1 down" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("columnFill", [2, 0, 3]);
    fireEvent.click(columns.getByRole("button", { name: "Move row 3 up" }));
    expect(onChange).toHaveBeenLastCalledWith("columnFill", [0, 3, 2]);
  });

  it("edits a weight in place as one change holding every track", () => {
    const { columns, onChange } = renderFields({ columnFill: [0, 2] });
    const weight = columns.getByRole("textbox", { name: "Column 2" });
    expect((weight as HTMLInputElement).value).toBe("2");
    fireEvent.change(weight, { target: { value: "4" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("columnFill", [0, 4]);
  });

  it("reads stored weights as non-negative numbers", () => {
    const { columns } = renderFields({ columnFill: [-1, "x", 1.5] });
    expect(columns.getAllByRole("textbox").map((input) => (input as HTMLInputElement).value)).toEqual(["0", "0", "1.5"]);
  });
});
