import { describe, expect, it } from "vitest";
import type { EditCommand } from "./command";
import { CommandBatch, EditSession } from "./session";
import {
  createActor,
  createDefaultScene,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { diffGraphCommands } from "./commands/graph-diff";
import { diffSceneCommands } from "./commands/scene-diff";
import { SetAssetDocumentCommand } from "./commands/asset-document";
import {
  SetActorTransformCommand,
  SetActorsTransformsCommand,
  SetComponentPropertyCommand,
  SetComponentTransformCommand,
  SetSceneSettingCommand,
} from "./commands/scene";
import { MoveNodeCommand } from "./commands/graph";
import { coalesceJournalLines, commandToJournalPayload, type JournalLine } from "./journal";

interface TestDoc {
  value: number;
}

class IncrementCommand implements EditCommand<TestDoc> {
  readonly type = "test.increment";

  constructor(
    readonly amount = 1,
    readonly byteSize = 0,
  ) {}

  apply(doc: TestDoc): TestDoc {
    return { value: doc.value + this.amount };
  }

  invert(): EditCommand<TestDoc> {
    return new IncrementCommand(-this.amount, this.byteSize);
  }
}

describe("EditSession", () => {
  it("does not evict another document's retained history when admission fails", () => {
    const session = new EditSession({ maxBytes: 100 });
    session.apply("closed", { value: 0 }, new IncrementCommand(3, 40));
    session.closeDocument("closed", () => "saved");
    session.apply("active", { value: 0 }, new IncrementCommand(1, 10));
    const undone = session.undo("active", { value: 1 })!;
    expect(session.applyWithHistoryAdmission("active", undone.doc, new IncrementCommand(9, 60)))
      .toMatchObject({ ok: false, reason: "history-budget", requiredBytes: 120 });
    expect(session.reopenDocument("closed", () => "saved")).toBe(true);
    expect(session.undo("closed", { value: 3 })?.doc).toEqual({ value: 0 });
    expect(session.redo("active", undone.doc)?.doc).toEqual({ value: 1 });
  });

  it("undoes and redoes a node deletion with every incident edge as one operation", () => {
    const session = new EditSession();
    const before: SerializedGraph = {
      nodes: [
        {
          id: "start",
          type: "flow.event.tick",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "middle",
          type: "debug.print",
          position: { x: 200, y: 0 },
          data: { value: "Keep me" },
        },
        {
          id: "end",
          type: "debug.print",
          position: { x: 400, y: 0 },
          data: { value: "Control" },
        },
      ],
      edges: [
        {
          id: "first",
          source: "start",
          target: "middle",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
        {
          id: "second",
          source: "start",
          target: "end",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };
    const after = {
      ...before,
      nodes: before.nodes.filter((node) => node.id !== "middle"),
      edges: before.edges.slice(1),
    };
    const applied = session.applyBatch(
      "graph",
      before,
      diffGraphCommands(before, after),
    );
    expect(applied?.doc).toEqual(after);
    expect(session.getStack("graph").undoDepth).toBe(1);
    const undone = session.undo("graph", applied!.doc)!;
    expect(undone.doc).toEqual(before);
    const redone = session.redo("graph", undone.doc)!;
    expect(redone.doc).toEqual(after);
    expect(session.undo("graph", redone.doc)?.doc).toEqual(before);
  });

  it("restores every deleted actor in its original order without touching another document", () => {
    const session = new EditSession();
    const before = {
      ...createDefaultScene(),
      actors: [
        createActor("parent", "Parent"),
        createActor("child", "Child", { parentId: "parent" }),
        createActor("control", "Control"),
      ],
    };
    const after = { ...before, actors: before.actors.slice(2) };
    session.apply("other", { value: 0 }, new IncrementCommand(5));
    const applied = session.applyBatch(
      "scene",
      before,
      diffSceneCommands(before, after),
    );
    expect(applied?.doc).toEqual(after);
    const undone = session.undo("scene", applied!.doc)!;
    expect(undone.doc).toEqual(before);
    expect(session.redo("scene", undone.doc)?.doc).toEqual(after);
    expect(session.undo("other", { value: 5 })?.doc).toEqual({ value: 0 });
  });

  it("folds keyed scene changes into one Undo step that redoes all of them", () => {
    const session = new EditSession();
    const before = { ...createDefaultScene(), actors: [createActor("ground", "Ground")] };
    const spawned = { ...before, actors: [...before.actors, createActor("box", "Box")] };
    const placed = {
      ...spawned,
      actors: spawned.actors.map((actor) =>
        actor.id === "box"
          ? { ...actor, transform: { ...actor.transform, position: [0, 0.5, 0] as [number, number, number] } }
          : actor,
      ),
    };
    const spawn = session.applyBatch("scene", before, diffSceneCommands(before, spawned), { mergeKey: "place:box" })!;
    // The rest arrives after the gesture ended (focus moved); amend still joins it.
    session.getStack("scene").endGesture();
    const rest = session.applyBatch("scene", spawn.doc, diffSceneCommands(spawned, placed), { mergeKey: "place:box", amend: true })!;
    expect(rest.doc).toEqual(placed);
    expect(session.getStack("scene").undoDepth).toBe(1);
    const undone = session.undo("scene", rest.doc)!;
    expect(undone.doc).toEqual(before);
    expect(session.redo("scene", undone.doc)?.doc).toEqual(placed);
    // A different key starts its own step, and so does a same-key change without amend once the gesture ended.
    const other = session.applyBatch("scene", placed, diffSceneCommands(placed, before), { mergeKey: "place:other" })!;
    expect(session.getStack("scene").undoDepth).toBe(2);
    session.getStack("scene").endGesture();
    session.applyBatch("scene", other.doc, diffSceneCommands(before, placed), { mergeKey: "place:other" });
    expect(session.getStack("scene").undoDepth).toBe(3);
  });

  it("folds a long keyed gesture measuring and inverting each edit a bounded number of times, and Undo and Redo replay all of it", () => {
    const counts = { measured: 0, inverted: 0 };
    class CountedCommand implements EditCommand<TestDoc> {
      readonly type = "test.counted";
      constructor(readonly amount: number) {}
      get byteSize(): number {
        counts.measured += 1;
        return 8;
      }
      apply(doc: TestDoc): TestDoc {
        return { value: doc.value + this.amount };
      }
      invert(): EditCommand<TestDoc> {
        counts.inverted += 1;
        return new CountedCommand(-this.amount);
      }
    }
    const session = new EditSession();
    const samples = 300;
    let doc: TestDoc = { value: 0 };
    for (let sample = 0; sample < samples; sample++) {
      doc = session.applyBatch("drag", doc, [new CountedCommand(1), new CountedCommand(2)], { mergeKey: "drag" })!.doc;
    }
    expect(doc).toEqual({ value: 3 * samples });
    const stack = session.getStack<TestDoc>("drag");
    expect(stack.undoDepth).toBe(1);
    // Every part of the gesture stays in history and is counted once.
    expect(stack.undoBytes).toBe(2 * samples * 8);
    const undone = session.undo("drag", doc)!;
    expect(undone.doc).toEqual({ value: 0 });
    expect(session.redo("drag", undone.doc)?.doc).toEqual({ value: 3 * samples });
    // Linear in the gesture's edits, not quadratic (600 parts would cost about 90,000 re-measures).
    expect(counts.measured).toBeLessThanOrEqual(2 * 2 * samples);
    expect(counts.inverted).toBeLessThanOrEqual(2 * 2 * samples);
  });

  it("budgets a multi-command deletion as one whole history entry", () => {
    const before = {
      ...createDefaultScene(),
      actors: [createActor("a", "A"), createActor("b", "B")],
    };
    const after = { ...before, actors: [] };
    const commands = diffSceneCommands(before, after);
    const bytes = commands.reduce(
      (sum, command) => sum + ("byteSize" in command ? command.byteSize : 0),
      0,
    );
    const session = new EditSession({ maxBytes: bytes - 1 });
    expect(session.applyBatch("scene", before, commands)?.doc).toEqual(after);
    expect(session.canUndo("scene")).toBe(false);
  });

  it("does not create history or clear redo for an empty batch", () => {
    const session = new EditSession();
    const applied = session.apply("doc", { value: 0 }, new IncrementCommand(1));
    const undone = session.undo("doc", applied.doc)!;
    expect(session.applyBatch("doc", undone.doc, [])).toBeNull();
    expect(session.redo("doc", undone.doc)?.doc).toEqual({ value: 1 });
  });

  it("keeps separate stacks per document id", () => {
    const session = new EditSession();
    let docA: TestDoc = { value: 0 };
    let docB: TestDoc = { value: 10 };

    ({ doc: docA } = session.apply("doc-a", docA, new IncrementCommand(1)));
    ({ doc: docB } = session.apply("doc-b", docB, new IncrementCommand(5)));

    expect(docA.value).toBe(1);
    expect(docB.value).toBe(15);
    expect(session.canUndo("doc-a")).toBe(true);
    expect(session.canUndo("doc-b")).toBe(true);

    const undoneA = session.undo("doc-a", docA);
    expect(undoneA?.doc.value).toBe(0);
    expect(session.canUndo("doc-b")).toBe(true);
  });

  it("undoes a renamed document's edits under its new id and keeps none under the old id", () => {
    const session = new EditSession();
    let doc: TestDoc = { value: 0 };
    ({ doc } = session.apply("scene:old", doc, new IncrementCommand(1)));
    session.getStack("scene:old").endGesture();
    ({ doc } = session.apply("scene:old", doc, new IncrementCommand(2)));

    session.rekeyDocument("scene:old", "scene:new");

    expect(session.canUndo("scene:old")).toBe(false);
    expect(session.undo("scene:old", { value: 40 })).toBeNull();
    const undone = session.undo("scene:new", doc);
    expect(undone?.doc).toEqual({ value: 1 });
    expect(session.redo("scene:new", undone!.doc)?.doc).toEqual({ value: 3 });
  });

  it("never gives a renamed document another document's history left under the new id", () => {
    const session = new EditSession();
    session.apply("scene:new", { value: 0 }, new IncrementCommand(100));
    session.apply("scene:old", { value: 0 }, new IncrementCommand(1));
    session.rekeyDocument("scene:old", "scene:new");
    expect(session.undo("scene:new", { value: 1 })?.doc).toEqual({ value: 0 });
    expect(session.canUndo("scene:new")).toBe(false);

    session.apply("scene:stale", { value: 0 }, new IncrementCommand(7));
    session.rekeyDocument("scene:untouched", "scene:stale");
    expect(session.canUndo("scene:stale")).toBe(false);
  });

  it("resumes a closed document's Undo and Redo when it reopens with the content it closed with", () => {
    const session = new EditSession();
    let doc: TestDoc = { value: 0 };
    ({ doc } = session.apply("scene:a", doc, new IncrementCommand(1)));
    ({ doc } = session.apply("scene:a", doc, new IncrementCommand(2)));
    doc = session.undo("scene:a", doc)!.doc;

    session.closeDocument("scene:a", () => "saved-1");
    expect(session.reopenDocument("scene:a", () => "saved-1")).toBe(true);

    expect(session.redo("scene:a", doc)?.doc).toEqual({ value: 3 });
    expect(session.undo("scene:a", { value: 3 })?.doc).toEqual({ value: 1 });
    expect(session.undo("scene:a", { value: 1 })?.doc).toEqual({ value: 0 });
  });

  it("drops closed history when the document reopens with other content or was never kept", () => {
    const session = new EditSession();
    session.apply("scene:a", { value: 0 }, new IncrementCommand(1));
    session.closeDocument("scene:a", () => "saved-1");
    expect(session.reopenDocument("scene:a", () => "changed")).toBe(false);
    expect(session.undo("scene:a", { value: 5 })).toBeNull();

    // History left behind without closeDocument has no recorded content.
    session.apply("scene:b", { value: 0 }, new IncrementCommand(1));
    expect(session.reopenDocument("scene:b", () => "anything")).toBe(false);
    expect(session.canUndo("scene:b")).toBe(false);
  });

  it("forgets closed history on drop and on clear", () => {
    const session = new EditSession();
    session.apply("scene:a", { value: 0 }, new IncrementCommand(1));
    session.closeDocument("scene:a", () => "saved");
    session.dropDocument("scene:a");
    expect(session.reopenDocument("scene:a", () => "saved")).toBe(false);

    session.apply("scene:b", { value: 0 }, new IncrementCommand(1));
    session.closeDocument("scene:b", () => "saved");
    session.clear();
    expect(session.reopenDocument("scene:b", () => "saved")).toBe(false);
  });

  it("forgets the history, open or closed, of the documents one of whose Undo or Redo steps matches", () => {
    const session = new EditSession();
    session.apply("undo", { value: 0 }, new IncrementCommand(7));
    session.apply("undo", { value: 7 }, new IncrementCommand(1));
    session.undo("redo", session.apply("redo", { value: 0 }, new IncrementCommand(7)).doc);
    session.apply("closed", { value: 0 }, new IncrementCommand(7));
    session.closeDocument("closed", () => "saved");
    session.apply("other", { value: 0 }, new IncrementCommand(1));
    session.apply("spared", { value: 0 }, new IncrementCommand(7));

    session.dropDocumentsWhere((documentId, command) => documentId !== "spared" && (command as IncrementCommand).amount === 7);

    expect(["undo", "redo", "other", "spared"].filter((id) => session.canUndo(id) || session.canRedo(id))).toEqual(["other", "spared"]);
    expect(session.reopenDocument("closed", () => "saved")).toBe(false);
  });

  it("moves a closed document's history with a rename and resumes it under the new id", () => {
    const session = new EditSession();
    session.apply("scene:old", { value: 0 }, new IncrementCommand(1));
    session.closeDocument("scene:old", () => "saved");

    session.rekeyDocument("scene:old", "scene:new");

    expect(session.reopenDocument("scene:old", () => "saved")).toBe(false);
    expect(session.reopenDocument("scene:new", () => "saved")).toBe(true);
    expect(session.undo("scene:new", { value: 1 })?.doc).toEqual({ value: 0 });
  });

  it("evicts closed history oldest close first, counting Redo, once all history exceeds the byte budget", () => {
    const session = new EditSession({ maxBytes: 100 });
    // 40 bytes waiting in Redo.
    const first = session.apply("doc:first", { value: 0 }, new IncrementCommand(1, 40));
    session.undo("doc:first", first.doc);
    session.closeDocument("doc:first", () => "first");
    session.apply("doc:second", { value: 0 }, new IncrementCommand(1, 40));
    session.closeDocument("doc:second", () => "second");

    // 80 + 30 bytes: only the oldest closed history has to go.
    session.apply("doc:open", { value: 0 }, new IncrementCommand(1, 30));

    expect(session.reopenDocument("doc:first", () => "first")).toBe(false);
    expect(session.reopenDocument("doc:second", () => "second")).toBe(true);
    expect(session.undo("doc:open", { value: 1 })?.doc).toEqual({ value: 0 });
  });

  it("applies a changed byte budget to documents that already have history", () => {
    const session = new EditSession({ maxBytes: 50 });
    const first = session.apply("doc", { value: 0 }, new IncrementCommand(1, 10));
    session.configure({ maxBytes: 500 });
    const second = session.apply("doc", first.doc, new IncrementCommand(1, 100));
    expect(second.history).toBe("recorded");
    expect(session.undo("doc", second.doc)?.doc).toEqual({ value: 1 });
    expect(session.undo("doc", { value: 1 })?.doc).toEqual({ value: 0 });
  });

  it("undoes a merged scrub of a large asset document to its pre-gesture state within the default budget", () => {
    const session = new EditSession();
    // About 0.6 MB per snapshot.
    const asset = (step: number) => ({ step, pixels: "x".repeat(600_000) });
    let doc: Record<string, unknown> = asset(0);
    for (let step = 1; step <= 20; step++) {
      const result = session.apply("tilemap", doc, new SetAssetDocumentCommand(doc, asset(step), "paint:stroke-1"));
      expect(result.history).toBe("recorded");
      doc = result.doc;
    }
    expect(session.undo("tilemap", doc)?.doc).toEqual(asset(0));
    expect(session.canUndo("tilemap")).toBe(false);
    expect(session.redo("tilemap", asset(0))?.doc).toEqual(asset(20));
  });

  it("folds pairwise CommandBatch scrubs in O(targets) and coalesces journal edit.batch lines", () => {
    const t = (x: number) => ({
      position: [x, 0, 0] as [number, number, number],
      rotation: [0, 0, 0, 1] as [number, number, number, number],
      scale: [1, 1, 1] as [number, number, number],
    });
    const makeScene = (x1: number, x2: number): SerializedScene => {
      const base = createDefaultScene("3d");
      return {
        ...base,
        actors: [
          { ...createActor("A1", "Actor"), id: "a1", transform: t(x1), components: [{ id: "c1", classId: "LightComponent", name: "Light", properties: { intensity: x1 } }] },
          { ...createActor("A2", "Actor"), id: "a2", transform: t(x2), components: [{ id: "c2", classId: "LightComponent", name: "Light", properties: { intensity: x2 } }] },
        ],
      };
    };

    let batch = new CommandBatch<SerializedScene>([
      new SetComponentPropertyCommand("a1", "c1", "intensity", 0, 1, { from: { sourceId: "s1", overrideKeys: [] }, to: { sourceId: "s1", overrideKeys: ["intensity"] } }),
      new SetComponentPropertyCommand("a2", "c2", "intensity", 0, 1),
    ], "multi:intensity");
    for (let step = 2; step <= 50; step++) {
      const nextBatch = new CommandBatch<SerializedScene>([
        new SetComponentPropertyCommand("a1", "c1", "intensity", step - 1, step),
        new SetComponentPropertyCommand("a2", "c2", "intensity", step - 1, step),
      ], "multi:intensity");
      batch = batch.coalesce(nextBatch) as CommandBatch<SerializedScene>;
    }
    // Pairwise folding keeps constant 2 commands instead of growing to 100.
    expect(batch.commands).toHaveLength(2);
    const firstCmd = batch.commands[0] as SetComponentPropertyCommand;
    expect(firstCmd.from).toBe(0);
    expect(firstCmd.to).toBe(50);
    expect(firstCmd.linkage).toEqual({ from: { sourceId: "s1", overrideKeys: [] }, to: { sourceId: "s1", overrideKeys: ["intensity"] } });

    const initial = makeScene(0, 0);
    const applied = batch.apply(initial);
    expect(applied.actors[0]!.components[0]!.properties.intensity).toBe(50);
    expect(batch.invert().apply(applied).actors[0]!.components[0]!.properties.intensity).toBe(0);

    // Individual scene/graph commands coalesce cleanly too.
    const moved = new SetActorTransformCommand("a1", t(0), t(5)).coalesce(new SetActorTransformCommand("a1", t(5), t(12)));
    expect(moved?.from.position).toEqual([0, 0, 0]);
    expect(moved?.to.position).toEqual([12, 0, 0]);

    const multiMoved = new SetActorsTransformsCommand([{ actorId: "a1", from: t(0), to: t(1) }, { actorId: "a2", from: t(0), to: t(2) }])
      .coalesce(new SetActorsTransformsCommand([{ actorId: "a1", from: t(1), to: t(10) }, { actorId: "a2", from: t(2), to: t(20) }]));
    expect(multiMoved?.entries.map((entry) => [entry.actorId, entry.from.position[0], entry.to.position[0]])).toEqual([["a1", 0, 10], ["a2", 0, 20]]);

    const compTransform = new SetComponentTransformCommand("a1", "c1", t(0), t(3)).coalesce(new SetComponentTransformCommand("a1", "c1", t(3), t(9)));
    expect(compTransform?.from.position[0]).toBe(0);
    expect(compTransform?.to.position[0]).toBe(9);

    const setting = new SetSceneSettingCommand("environmentColor", [0, 0, 0], [0.5, 0, 0]).coalesce(new SetSceneSettingCommand("environmentColor", [0.5, 0, 0], [1, 0, 0]));
    expect(setting?.from).toEqual([0, 0, 0]);
    expect(setting?.to).toEqual([1, 0, 0]);

    const nodeMove = new MoveNodeCommand("n1", { x: 0, y: 0 }, { x: 10, y: 5 }).coalesce(new MoveNodeCommand("n1", { x: 10, y: 5 }, { x: 40, y: 20 }));
    expect(nodeMove?.from).toEqual({ x: 0, y: 0 });
    expect(nodeMove?.to).toEqual({ x: 40, y: 20 });

    // Journal coalescing folds consecutive edit.batch lines with matching mergeKey.
    const line1: JournalLine = {
      v: 1,
      docId: "scene:main",
      at: "2026-01-01T00:00:00Z",
      command: commandToJournalPayload(new CommandBatch([new SetComponentPropertyCommand("a1", "c1", "intensity", 0, 1)], "multi:intensity")),
    };
    const line2: JournalLine = {
      v: 1,
      docId: "scene:main",
      at: "2026-01-01T00:00:01Z",
      command: commandToJournalPayload(new CommandBatch([new SetComponentPropertyCommand("a1", "c1", "intensity", 1, 9)], "multi:intensity")),
    };
    const folded = coalesceJournalLines(line1, line2);
    expect(folded).not.toBeNull();
    const foldedCommands = folded!.command.commands as Array<{ from: unknown; to: unknown }>;
    expect(foldedCommands).toHaveLength(1);
    expect(foldedCommands[0]).toMatchObject({ from: 0, to: 9 });
  });
});
