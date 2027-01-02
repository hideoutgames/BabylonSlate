import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClassPicker } from "./class-picker";
import { AssetCreateProvider, type AssetCreateApi } from "./asset-create-context";

afterEach(() => {
  cleanup();
});

describe("ClassPicker", () => {
  const classes = [
    { id: "GameInstance", name: "Game Instance", group: "Engine" },
    { id: "MyGame", name: "My Game", group: "Project", description: "assets/MyGame.class.hasset" },
    { id: "Actor", name: "Actor", group: "Engine" },
  ];

  it("filters to the provided list and can clear the reference", () => {
    const onPick = vi.fn();
    render(
      <ClassPicker
        open
        onOpenChange={() => {}}
        classes={classes.filter((entry) => entry.group === "Engine" || entry.id === "MyGame")}
        onPick={onPick}
      />,
    );
    expect(screen.getByTestId("search-item-MyGame")).toBeTruthy();
    screen.getByTestId("search-item-__none__").click();
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it("passes the picked class id through", () => {
    const onPick = vi.fn();
    render(
      <ClassPicker
        open
        onOpenChange={() => {}}
        classes={classes}
        allowNone={false}
        onPick={onPick}
      />,
    );
    screen.getByTestId("search-item-MyGame").click();
    expect(onPick).toHaveBeenCalledWith("MyGame");
  });

  it("shows a project class with the glyph of the engine base in its ancestry", () => {
    render(
      <ClassPicker
        open
        onOpenChange={() => {}}
        classes={[
          {
            id: "Weather",
            name: "Weather",
            group: "Project",
            ancestry: ["Weather", "SceneSubsystem", "Subsystem", "Object"],
          },
          { id: "Loose", name: "Loose", group: "Project" },
          { id: "GameSubsystem", name: "GameSubsystem", group: "Engine" },
        ]}
        allowNone={false}
        onPick={() => {}}
      />,
    );
    const glyph = (id: string) =>
      screen
        .getByTestId(`search-item-${id}`)
        .querySelector("[data-type-icon]")
        ?.getAttribute("data-type-icon");
    expect(glyph("Weather")).toBe("SceneSubsystem");
    expect(glyph("Loose")).toBe("File");
    expect(glyph("GameSubsystem")).toBe("GameSubsystem");
  });

  it("shows Class as the type line instead of Engine or Project", () => {
    render(
      <ClassPicker
        open
        onOpenChange={() => {}}
        classes={[
          { id: "main", name: "Main", group: "Project" },
          { id: "Actor", name: "Actor", group: "Engine" },
        ]}
        allowNone={false}
        onPick={() => {}}
      />,
    );
    const projectRow = screen.getByTestId("search-item-main");
    expect(projectRow.textContent).toContain("Main");
    expect(projectRow.textContent).toContain("Class");
    expect(projectRow.textContent).not.toContain("Project");
    const engineRow = screen.getByTestId("search-item-Actor");
    expect(engineRow.textContent).toContain("Class");
    expect(engineRow.textContent).not.toContain("Engine");
    expect(projectRow.querySelector("[data-type-family]")?.getAttribute("data-type-family")).toBe(
      "class",
    );
  });
});

describe("ClassPicker names", () => {
  it("shows a class by its name with its id in the tooltip, and finds it by either", () => {
    render(
      <ClassPicker
        open
        onOpenChange={() => {}}
        classes={[
          { id: "2DTextComponent", name: "2D Text", classId: "2DTextComponent", idLine: true, group: "Engine" },
          { id: "2DTextActor", name: "2D Text Actor", classId: "2DTextActor", group: "Engine" },
          { id: "MeshComponent", name: "Mesh", classId: "MeshComponent", idLine: true, group: "Engine" },
          { id: "Level_c477a4", name: "日本 Level", classId: "Level_c477a4", group: "Project" },
          { id: "Hero", name: "Hero", group: "Project" },
        ]}
        allowNone={false}
        onPick={() => {}}
      />,
    );
    const text = screen.getByTestId("search-item-2DTextComponent");
    expect(text.textContent).toContain("2D Text");
    expect(text.querySelector('[data-slot="picker-description"]')?.textContent).toBe("2DTextComponent");
    const level = screen.getByTestId("search-item-Level_c477a4");
    expect([level.textContent, level.title, screen.getByTestId("search-item-Hero").title]).toEqual(["日本 LevelClass", "日本 Level (Level_c477a4)", "Hero (Project)"]);
    const found = (typed: string) => {
      fireEvent.change(screen.getByTestId("class-picker-query"), { target: { value: typed } });
      return screen.queryAllByTestId(/^search-item-/).map((row) => row.getAttribute("data-testid"));
    };
    expect(found("2D Text")).toEqual(["search-item-2DTextComponent", "search-item-2DTextActor"]);
    expect(found("meshcomp")).toEqual(["search-item-MeshComponent"]);
    expect(found("level_c4")).toEqual(["search-item-Level_c477a4"]);
  });
});

describe("Classes of one name", () => {
  const classes = [
    { id: "EnemyBase", name: "EnemyBase", path: "Content/EnemyBase.hasset", group: "Project" },
    { id: "Enemy", name: "Enemy", path: "Content/Enemy.hasset", group: "Project" },
    { id: "Enemy_2", name: "Enemy", classId: "Enemy_2", path: "Content/Boss/Enemy_2.hasset", group: "Project" },
  ];
  const query = (typed: string) => {
    const field = screen.getByTestId("class-picker-query");
    fireEvent.change(field, { target: { value: typed } });
    return field;
  };

  it("are found and taken by their name: Enter takes the one typed, not one whose name only starts so", () => {
    const onPick = vi.fn();
    render(<ClassPicker open onOpenChange={() => {}} classes={classes} allowNone={false} onPick={onPick} />);
    fireEvent.keyDown(query("Enemy"), { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith("Enemy");
  });

  it("show their folder, which the search leaves alone", () => {
    render(<ClassPicker open onOpenChange={() => {}} classes={classes} allowNone={false} onPick={() => {}} />);
    expect(screen.getByTestId("search-item-Enemy_2").textContent).toContain("Enemy (Content/Boss)");
    query("boss");
    expect(screen.queryAllByTestId(/^search-item-/)).toEqual([]);
  });
});

describe("ClassPicker Create New Class", () => {
  const classes = [
    { id: "GameInstance", name: "Game Instance", group: "Engine" },
    { id: "MyGame", name: "My Game", group: "Project" },
  ];

  it("creates a child of createBaseClass named after the search text and picks its class id", async () => {
    const createClass = vi.fn(async () => "Arcade_Game");
    const api: AssetCreateApi = {
      canCreate: () => true,
      typeLabel: (type) => type,
      createAsset: vi.fn(async () => "unused"),
      createClass,
      openCreated: vi.fn(),
    };
    const onPick = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <AssetCreateProvider value={api}>
        <ClassPicker
          open
          onOpenChange={onOpenChange}
          classes={classes}
          createBaseClass="GameInstance"
          createOptions={{ ownerPath: null }}
          onPick={onPick}
        />
      </AssetCreateProvider>,
    );
    const row = screen.getByTestId("search-item-__create__Class");
    expect(row.textContent).toContain("Create New Class");
    expect(row.textContent).toContain("Child of Game Instance");
    fireEvent.change(screen.getByTestId("class-picker-query"), {
      target: { value: "Arcade Game" },
    });
    // Two activations before React renders the busy row start one create.
    act(() => {
      screen.getByTestId("search-item-__create__Class").click();
      screen.getByTestId("search-item-__create__Class").click();
    });

    await waitFor(() => expect(onPick).toHaveBeenCalledWith("Arcade_Game"));
    expect(createClass).toHaveBeenCalledTimes(1);
    expect(createClass).toHaveBeenCalledWith({
      parentClass: "GameInstance",
      name: "Arcade Game",
      ownerPath: null,
    });
    expect(api.createAsset).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // The field takes the Class before its tab comes to the front.
    expect(api.openCreated).toHaveBeenCalledExactlyOnceWith("Arcade_Game");
    expect(vi.mocked(api.openCreated!).mock.invocationCallOrder[0]).toBeGreaterThan(onPick.mock.invocationCallOrder[0]!);
  });

  it("offers no create row to type and parent choosers without createBaseClass", () => {
    render(
      <AssetCreateProvider
        value={{
          canCreate: () => true,
          typeLabel: (type) => type,
          createAsset: async () => "unused",
          createClass: async () => "unused",
        }}
      >
        <ClassPicker open onOpenChange={() => {}} classes={classes} onPick={() => {}} />
      </AssetCreateProvider>,
    );
    expect(screen.getByTestId("search-item-MyGame")).toBeTruthy();
    expect(screen.queryByTestId("search-item-__create__Class")).toBeNull();
  });

  it("offers the create row only for a base the host can subclass", () => {
    const api: AssetCreateApi = {
      canCreate: () => true,
      typeLabel: (type) => type,
      createAsset: async () => "unused",
      createClass: async () => "unused",
      canCreateClass: (parent) => parent === "GameInstance",
    };
    const picker = (base: string) => (
      <AssetCreateProvider value={api}>
        <ClassPicker
          open
          onOpenChange={() => {}}
          classes={classes}
          createBaseClass={base}
          onPick={() => {}}
        />
      </AssetCreateProvider>
    );
    const view = render(picker("MeshComponent"));
    expect(screen.getByTestId("search-item-MyGame")).toBeTruthy();
    expect(screen.queryByTestId("search-item-__create__Class")).toBeNull();

    view.rerender(picker("GameInstance"));
    expect(screen.getByTestId("search-item-__create__Class")).toBeTruthy();
  });
});

it("tells the Classes of a list that share a name apart by their folders, and leaves the others as they are", () => {
  render(<ClassPicker open onOpenChange={() => {}} allowNone={false} onPick={() => {}} classes={[
    { id: "Enemy", name: "Enemy", group: "Project", path: "Content/Enemy.class.hasset" },
    { id: "Enemy_2", name: "Enemy", classId: "Enemy_2", group: "Project", path: "Content/Forest/Enemy_2.class.hasset" },
    { id: "Hero", name: "Hero", group: "Project", path: "Content/Hero.class.hasset" },
  ]} />);
  const rows = screen.getAllByTestId(/^search-item-/);
  expect(rows.map((row) => [row.textContent, row.title])).toEqual([
    ["Enemy (Content)Class", "Enemy (Enemy)"],
    ["Enemy (Content/Forest)Class", "Enemy (Enemy_2)"],
    ["HeroClass", "Hero (Project)"],
  ]);
});
