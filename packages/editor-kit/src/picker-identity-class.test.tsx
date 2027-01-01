import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { classRowIdentity, selectedPickerIdentity } from "./picker-identity";
import { PropertyGrid } from "./property-grid";

afterEach(cleanup);

const titleOf = (text: string) => screen.getByText(text).closest("[title]")?.getAttribute("title");

it("names a picked Class on its button, with its id in the tooltip where that is another text", () => {
  const level = classRowIdentity({ id: "Level_c477a4", name: "日本 Level" });
  render(<>
    {selectedPickerIdentity(level)}
    {selectedPickerIdentity(classRowIdentity({ id: "Hero", name: "Hero" }))}
    {selectedPickerIdentity(classRowIdentity(undefined, "Gone_2"))}
    <PropertyGrid rows={[{ kind: "asset", id: "class", label: "Class", value: "Cave_2", ...classRowIdentity({ id: "Cave_2", name: "Cave" }), onPick: () => {}, onChange: () => {} }]} />
  </>);
  expect([titleOf("日本 Level"), titleOf("Hero"), titleOf("Gone_2"), titleOf("Cave")]).toEqual(["日本 Level (Level_c477a4)", undefined, undefined, "Cave (Cave_2)"]);
});
