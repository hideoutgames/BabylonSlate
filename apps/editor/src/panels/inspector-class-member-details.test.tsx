import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { GraphClassMember, SerializedGraph } from "@haptic/core";
import type { ComponentProps } from "react";
import { subclassClassEntries } from "../lib/component-property-rows";
import { ClassMemberDetails } from "./inspector-class-member-details";

vi.mock("../components/use-extension-asset-types", () => ({ useExtensionAssetTypes: () => [] }));

afterEach(cleanup);

const LOOT = {
  structs: { loot: { name: "Loot", fields: [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" }, { id: "count", name: "Count", typeId: "int" }] } },
  enums: {},
};

function renderMember(patch: Partial<GraphClassMember>, props: Partial<ComponentProps<typeof ClassMemberDetails>> = {}) {
  const member = { id: "m", kind: "variable", name: "Items", ...patch } as GraphClassMember;
  const onChange = vi.fn<(next: SerializedGraph) => void>();
  render(
    <ClassMemberDetails
      graph={{ nodes: [], edges: [], members: [member] }}
      member={member}
      interfaceAssets={[]}
      classEntries={[]}
      typeAssets={[{ guid: "loot", name: "Loot", type: "Structure" }]}
      pickerAssets={[{ guid: "coin", name: "Coin", type: "Texture" }]}
      schemas={LOOT as never}
      enumMembers={{}}
      onChange={onChange}
      {...props}
    />,
  );
  return () => onChange.mock.lastCall![0].members![0]!.defaultValue;
}

describe("the assets in a collection variable's default", () => {
  it.each([
    ["a Structure in an Array", { container: "array", defaultValue: [{ icon: "", count: 1 }, { icon: "", count: 7 }] },
      [{ icon: "", count: 1 }, { icon: "coin", count: 7 }]],
    ["a Structure in a Map", { container: "map", keyTypeId: "string", defaultValue: [{ key: "a", value: { icon: "", count: 7 } }] },
      [{ key: "a", value: { icon: "coin", count: 7 } }]],
  ] as const)("are picked into %s, keeping its other fields", async (_name, patch, expected) => {
    const written = renderMember({ typeId: "struct", typeClassId: "loot", ...structuredClone(patch) } as never);
    const icons = screen.getAllByRole("button").filter((button) => button.textContent === "Texture");
    await act(async () => { fireEvent.click(icons.at(-1)!); });
    fireEvent.click(await screen.findByText("Coin"));
    expect(written()).toEqual(expected);
  });

  it("are picked into an Array of assets", async () => {
    const written = renderMember({ typeId: "asset", typeClassId: "Texture", container: "array", defaultValue: ["", ""] });
    const items = screen.getAllByRole("button").filter((button) => button.textContent === "Texture");
    await act(async () => { fireEvent.click(items.at(-1)!); });
    fireEvent.click(await screen.findByText("Coin"));
    expect(written()).toEqual(["", "coin"]);
  });
});

it("names each field of a Structure in an Array, and no single value", () => {
  renderMember({ typeId: "struct", typeClassId: "loot", container: "array", defaultValue: [{ icon: "", count: 1 }, { icon: "", count: 7 }] });
  const labels = (item: HTMLElement) =>
    [...item.querySelectorAll('[data-slot="field-label"]')].map((label) => [label.textContent, label.classList.contains("sr-only")]);
  for (const name of ["Item 1", "Item 2"]) {
    expect(labels(screen.getByRole("group", { name }))).toEqual([["Icon", false], ["Count", false]]);
  }
  expect((within(screen.getByRole("group", { name: "Item 2" })).getByLabelText("Count") as HTMLInputElement).value).toBe("7");
  cleanup();

  renderMember({ typeId: "int", container: "array", defaultValue: [4] });
  expect(labels(screen.getByTestId("inspector-member-defaults"))).toEqual([["Item 1", true]]);
});

describe("a Class variable's Default", () => {
  const classes = ["Actor", "Hero", "Goblin", "Object"].map((id) => ({
    id, name: id, ancestry: id === "Object" ? [id] : id === "Actor" ? [id, "Object"] : [id, "Actor", "Object"],
  }));

  it("is picked from the classes its Class Type takes", async () => {
    const written = renderMember({ typeId: "class", typeClassId: "Actor", defaultValue: "Hero" }, { classEntries: classes });
    const pick = async (name: string) => {
      await act(async () => { fireEvent.click(document.getElementById("property-default")!); });
      fireEvent.click(await screen.findByTestId(`search-item-${name}`));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    expect(document.getElementById("property-default")!.textContent).toContain("Hero");
    await pick("Goblin");
    expect(written()).toBe("Goblin");
    await act(async () => { fireEvent.click(document.getElementById("property-default")!); });
    expect(await screen.findByTestId("search-item-Hero")).toBeTruthy();
    expect(screen.queryByTestId("search-item-Object")).toBeNull();
  });

  it.each([["Object", "Hero"], ["Goblin", "Goblin"]])("stays when the new Class Type %s takes it, else becomes that class", async (classType, expected) => {
    const written = renderMember({ typeId: "class", typeClassId: "Actor", defaultValue: "Hero" }, { classEntries: classes });
    fireEvent.click(screen.getByTestId("inspector-member-class-type"));
    fireEvent.click(await screen.findByTestId(`search-item-${classType}`));
    expect(written() ?? "Hero").toBe(expected);
  });
});

it("names a Scene Layer's class by its asset", () => {
  const guid = "3f2a9c1e-7b4d-4a10-9c55-0d8e6f1a2b3c";
  renderMember({ typeId: "object", typeClassId: `SceneLayer:${guid}` }, {
    classEntries: subclassClassEntries("Object", []),
    pickerAssets: [{ guid, name: "HUD", type: "SceneLayer" }],
  });
  const button = screen.getByTestId("inspector-member-class-type");
  expect(button.textContent).toContain("HUD");
  expect(button.textContent).not.toContain(guid);
});
