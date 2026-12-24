import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Button } from "@haptic/ui/components/button";
import { PinTypeMenu, PinTypePicker } from "./pin-type-picker";

afterEach(cleanup);

describe("PinTypePicker", () => {
  it("names the stored type even when the picker does not offer it", () => {
    render(
      <PinTypePicker value="string" types={["bool", "int", "float"]} onChange={() => {}} />,
    );
    const trigger = screen.getByTestId("pin-type-picker");
    expect(trigger.textContent).toBe("String");
  });

  it.each([
    ["Structure", "Structure"],
    ["data definition", "Structure"],
    ["struct", "Structure"],
  ])("finds the Structure type by typing %s, named as the product names it", (query, label) => {
    render(
      <PinTypeMenu open onSelect={() => {}} data-testid="types">
        <Button>Add Variable</Button>
      </PinTypeMenu>,
    );
    fireEvent.change(screen.getByTestId("types-query"), { target: { value: query } });
    expect(screen.getByTestId("search-item-struct").textContent).toBe(label);
  });

  const listedTypes = () =>
    screen.queryAllByTestId(/^search-item-/).map((item) => item.getAttribute("data-testid")!.slice("search-item-".length));

  it.each([
    // Pin menus and the docs call an Object an Object Reference, and an actor key or variable is an Object.
    ["Actor", ["object"]],
    ["Object Reference", ["object"]],
    ["Component", ["object"]],
    // A shown layer is an Object of the SceneLayer class; the layer to show is an Asset.
    ["Scene Layer", ["object", "asset"]],
    // Pin menus name all three reference types this way.
    ["Reference", ["object", "class", "asset"]],
    ["Ref", ["object", "class", "asset"]],
    ["Integer", ["int"]],
    ["Boolean", ["bool"]],
    // Existing queries keep their results.
    ["Vector", ["vec2", "vec3", "vec4"]],
    ["Struct", ["struct"]],
    ["Object", ["object"]],
    ["Class", ["class"]],
  ])("typing %s lists the types the product calls that", (query, types) => {
    render(
      <PinTypeMenu open onSelect={() => {}} data-testid="types">
        <Button>Add Key</Button>
      </PinTypeMenu>,
    );
    fireEvent.change(screen.getByTestId("types-query"), { target: { value: query } });
    expect(listedTypes()).toEqual(types);
  });
});
