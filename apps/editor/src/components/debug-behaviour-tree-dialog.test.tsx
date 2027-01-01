import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { TagProvider } from "@haptic/editor-kit";
import { DebugBehaviourTreeDialog } from "./debug-behaviour-tree-dialog";

afterEach(cleanup);

const patrol = {
  actorGuid: "guard",
  actorName: "Guard",
  treeGuid: "patrol",
  treeName: "Patrol",
  slotId: 1,
  status: "running" as const,
  btNodeId: "move",
  lastResults: { move: "running" },
  blackboard: { Goal: "Gate" },
  stack: [{ nodeId: "root", childIndex: 0, opened: true }],
  nodes: [
    {
      id: "root",
      kind: "sequence",
      classId: "Sequence",
      children: ["move"],
      decorators: [],
      services: [],
    },
    {
      id: "move",
      kind: "task",
      classId: "Move to",
      children: [],
      decorators: [],
      services: [],
    },
  ],
};

describe("behaviour tree debugger", () => {
  it("shows a composite as running while anything under it runs, and by its result otherwise", () => {
    const composite = (id: string, children: string[]) => ({ ...patrol.nodes[0]!, id, children });
    const trees = [{
      ...patrol,
      lastResults: { ...patrol.lastResults, done: "success" },
      nodes: [composite("root", ["inner", "done", "later"]), composite("inner", ["move"]), patrol.nodes[1]!, composite("done", []), composite("later", [])],
    }];
    const view = render(<DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={trees} />);
    const status = (id: string) => view.getByTestId(`bt-debug-node-${id}`).querySelector('[data-slot="badge"]')!.textContent;
    expect(["root", "inner", "move", "done", "later"].map(status)).toEqual(["Running", "Running", "Running", "Success", "Idle"]);
  });

  it("names custom tasks, decorators and services as the tree's editor does", () => {
    const named: Record<string, string> = { Gate_c477a4: "日本 Gate", Night_2: "Night", Look_2: "Look" };
    const trees = [{ ...patrol, nodes: [{ ...patrol.nodes[0]!, decorators: [{ id: "d", classId: "Night_2" }], services: [{ id: "s", classId: "Look_2" }] }, { ...patrol.nodes[1]!, classId: "Gate_c477a4" }] }];
    const view = render(<DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={trees} classTitle={(classId) => named[classId] ?? classId} />);
    expect(view.getByTestId("bt-debug-node-move").textContent).toContain("日本 Gate");
    const root = view.getByTestId("bt-debug-node-root").textContent;
    for (const text of ["Children: 日本 Gate", "Decorator: Night,", "Service: Look,"]) expect(root).toContain(text);
  });

  it("shows readonly Tag names for typed blackboard values and collection entries", () => {
    const view = render(
      <TagProvider entries={[
        { id: 1, path: "State", parentId: 0 },
        { id: 2, path: "State.Ready", parentId: 1 },
        { id: 3, path: "State.Moving", parentId: 1 },
      ]}>
        <DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={[{
          ...patrol,
          blackboard: {
            Current: 2,
            Allowed: { Tags: [2, 3] },
            History: [2, 3],
            Groups: [{ Tags: [3] }],
            Lookup: [{ key: 2, value: { Tags: [3] } }],
          },
          blackboardTypes: {
            Current: "tag",
            Allowed: "struct:engine:TagContainer",
            History: "array:tag",
            Groups: "array:struct:engine:TagContainer",
            Lookup: "map:tag=>struct:engine:TagContainer",
          },
        }]} />
      </TagProvider>,
    );
    const current = view.getByRole("button", { name: "Current" });
    expect(current.textContent).toContain("State.Ready");
    expect(current.hasAttribute("disabled")).toBe(true);
    const allowed = view.getByRole("button", { name: "Allowed" });
    expect(allowed.textContent).toContain("State.Ready, State.Moving");
    expect(view.getAllByRole("button", { name: /^History / }).map((button) => button.textContent))
      .toEqual([expect.stringContaining("State.Ready"), expect.stringContaining("State.Moving")]);
    expect(view.getByRole("button", { name: /^Groups / }).textContent).toContain("State.Moving");
    expect(view.getByRole("button", { name: /^Lookup .* Key$/ }).textContent).toContain("State.Ready");
    expect(view.getByRole("button", { name: /^Lookup .* Value$/ }).textContent).toContain("State.Moving");
  });

  it("keeps the inspector usable for cyclic and bigint blackboard values", () => {
    const cyclic: Record<string, unknown> = { name: "Gate" };
    cyclic.self = cyclic;
    const view = render(<DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={[{ ...patrol, blackboard: { Counter: BigInt(42), Goal: cyclic } }]} />);
    expect(view.getByText(/42n/)).toBeTruthy();
    expect(view.getByRole("combobox", { name: "Behaviour Tree" })).toBeTruthy();
  });
  it("shows actor/tree identity, active logic and current blackboard, and clears removed trees", () => {
    const view = render(
      <DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={[patrol]} />,
    );
    expect(
      view.getByRole("combobox", { name: "Behaviour Tree" }).textContent,
    ).toContain("Guard (Patrol)");
    expect(view.getByText("Move to")).toBeTruthy();
    expect(view.getByText('"Gate"')).toBeTruthy();
    expect(
      view.getByTestId("bt-debug-node-move").getAttribute("data-active"),
    ).toBe("true");
    view.rerender(
      <DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={[]} />,
    );
    expect(view.getByText("No Running Behaviour Trees")).toBeTruthy();
    expect(view.queryByText('"Gate"')).toBeNull();
  });

  it("names nodes as the tree editor does and keys as the Blackboard spells them", () => {
    const [root, move] = patrol.nodes;
    const view = render(<DebugBehaviourTreeDialog open onOpenChange={vi.fn()} trees={[{
      ...patrol,
      blackboard: { patrol_point: "Gate" },
      nodes: [
        { ...root!, classId: "bt.composite.sequence" },
        {
          ...move!,
          classId: "bt.task.moveTo",
          decorators: [{ id: "limit", classId: "bt.decorator.timeLimit" }],
          services: [{ id: "set", classId: "bt.service.setBlackboard" }],
        },
      ] as typeof patrol.nodes,
    }]} />);
    expect(view.getByText("Active: Move to")).toBeTruthy();
    expect(view.getByText("Sequence")).toBeTruthy();
    expect(view.getByText("Decorator: Time Limit, Idle")).toBeTruthy();
    expect(view.getByText("Service: Set Blackboard, Idle")).toBeTruthy();
    expect(view.getByText("patrol_point")).toBeTruthy();
  });

  it("switches between actors running the same tree without mixing blackboards", async () => {
    const view = render(
      <DebugBehaviourTreeDialog
        open
        onOpenChange={vi.fn()}
        trees={[
          patrol,
          {
            ...patrol,
            actorGuid: "scout",
            actorName: "Scout",
            slotId: 2,
            blackboard: { Goal: "Tower" },
          },
        ]}
      />,
    );
    fireEvent.click(view.getByRole("combobox", { name: "Behaviour Tree" }));
    const option = await view.findByRole("option", { name: "Scout (Patrol)" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    expect(view.getByText('"Tower"')).toBeTruthy();
    expect(view.queryByText('"Gate"')).toBeNull();
  });
});
