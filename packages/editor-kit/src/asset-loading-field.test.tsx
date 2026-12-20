import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AssetLoadingField } from "./asset-loading-field";

afterEach(cleanup);

describe("AssetLoadingField", () => {
  it("defaults to Hard, lists Hard first, shows a stored Soft policy and reports the chosen policy", () => {
    const onChange = vi.fn();
    const { rerender } = render(<AssetLoadingField onChange={onChange} data-testid="loading" />);
    expect(screen.getByTestId("loading").textContent).toContain("Hard (Load With Owner)");
    expect(screen.getByLabelText("Loading")).toBe(screen.getByTestId("loading"));
    fireEvent.click(screen.getByTestId("loading"));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Hard (Load With Owner)",
      "Soft (Load on Demand)",
    ]);
    const soft = screen.getByRole("option", { name: "Soft (Load on Demand)" });
    fireEvent.pointerDown(soft);
    fireEvent.click(soft);
    expect(onChange).toHaveBeenCalledWith("soft");

    rerender(<AssetLoadingField value="soft" onChange={onChange} data-testid="loading" />);
    expect(screen.getByTestId("loading").textContent).toContain("Soft (Load on Demand)");
    fireEvent.click(screen.getByTestId("loading"));
    const hard = screen.getByRole("option", { name: "Hard (Load With Owner)" });
    fireEvent.pointerDown(hard);
    fireEvent.click(hard);
    expect(onChange).toHaveBeenLastCalledWith("hard");
  });

  it("shows no visible explanation and cannot be opened while disabled", () => {
    const { container } = render(<AssetLoadingField value="soft" disabled onChange={vi.fn()} data-testid="loading" />);
    expect(container.textContent).not.toMatch(/load on first use/i);
    const trigger = screen.getByTestId("loading") as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    expect(screen.queryByRole("option")).toBeNull();
  });
});
