import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("finds a Class only by typing its name, listed after the types, and picks an Object of it", () => {
    const onSelect = vi.fn(), onSelectClass = vi.fn();
    render(
      <PinTypeMenu open onSelect={onSelect} onSelectClass={onSelectClass} data-testid="types"
        classes={[{ id: "Planet", name: "Planet", ancestry: ["Planet", "Actor"] }, { id: "string", name: "string" }]}>
        <Button>Add Variable</Button>
      </PinTypeMenu>,
    );
    const search = (value: string) => fireEvent.change(screen.getByTestId("types-query"), { target: { value } });
    expect(listedTypes()).not.toContain("class:Planet");
    // The word for all of them finds the Class type, not every Class.
    search("Class");
    expect(listedTypes()).toEqual(["class"]);
    search("string");
    expect(listedTypes()).toEqual(["string", "class:string"]);
    search("plan");
    expect(listedTypes()).toEqual(["class:Planet"]);
    fireEvent.click(screen.getByTestId("search-item-class:Planet"));
    expect(onSelectClass).toHaveBeenCalledExactlyOnceWith("Planet");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows the folder of each Class whose name another one has", () => {
    render(
      <PinTypeMenu open onSelect={() => {}} data-testid="types" classes={[
        { id: "Enemy", name: "Enemy", path: "Content/Enemy.class.hasset" },
        { id: "Enemy_2", name: "Enemy", classId: "Enemy_2", path: "Content/Forest/Enemy_2.class.hasset" },
      ]}>
        <Button>Add Variable</Button>
      </PinTypeMenu>,
    );
    fireEvent.change(screen.getByTestId("types-query"), { target: { value: "enemy" } });
    expect(screen.getAllByTestId(/^search-item-/).map((row) => row.textContent)).toEqual(["Enemy (Content)", "Enemy (Content/Forest)"]);
  });
});
