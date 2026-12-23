import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CreateEventMemberPicker } from "./create-event-member-picker";

afterEach(cleanup);

it("names a Scene Layer's script by its layer, not by the class id its guid makes", () => {
  const candidate = { memberId: "m", kind: "function" as const, implicitSelf: true, pins: [] };
  render(
    <CreateEventMemberPicker
      nodeId="n"
      memberName=""
      canCreate={false}
      candidates={[{ ...candidate, id: "a", name: "Refresh", classId: "SceneLayer:0f3a" }, { ...candidate, id: "b", name: "Reset", classId: "Hero" }]}
      classLabel={(id) => (id === "SceneLayer:0f3a" ? "HUD" : undefined)}
      onPick={vi.fn()}
      onCreate={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByText("Function in HUD")).toBeTruthy();
  expect(screen.getByText("Function in Hero")).toBeTruthy();
});
