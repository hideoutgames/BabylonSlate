import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createMeshComponent, type SerializedActor, type SerializedComponent, type SerializedGraph, type SerializedScene } from "@haptic/core";
import type { EditCommand } from "../command";
import { commandToJournalPayload, reviveCommand } from "../journal";
import { EditSession } from "../session";
import { diffGraphCommands } from "./graph-diff";
import { planSceneChange } from "./scene-diff";

/**
 * The fields a document type declares, read from its source: the declaration is the contract here, so a field added to
 * it is tested without a list to keep up.
 */
function declaredFields(file: string, type: string): string[] {
  const path = new URL(`../../../core/src/${file}`, import.meta.url);
  const source = ts.createSourceFile(file, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find((statement): statement is ts.InterfaceDeclaration =>
    ts.isInterfaceDeclaration(statement) && statement.name.text === type);
  return declaration!.members.map((member) => member.name!.getText());
}

/** Values for the fields whose commands read their shape; any other field is edited to `PROBE`. */
const VALUES: Record<string, unknown> = {
  id: "renamed", name: "Renamed", classId: "Door", parentId: null, folderId: "folder", visible: false, locked: true, sourceId: "row",
  overrideKeys: ["size"], suppressedComponentSourceIds: ["row"],
  transform: { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  nodes: [{ id: "node", type: "debug.log", position: { x: 1, y: 0 }, data: {} }],
  edges: [{ id: "edge", source: "node", target: "node" }],
  members: [{ id: "speed", kind: "variable", name: "Speed", typeId: "float" }],
};
const PROBE = { probe: 1 };
const valueOf = (field: string) => structuredClone(field in VALUES ? VALUES[field] : PROBE);

/** The edit is stored as deltas that apply, undo and replay from the journal exactly. */
function expectDeltas<TDoc>(before: TDoc, after: TDoc, commands: readonly EditCommand<TDoc>[]): void {
  expect(commands.map((command) => command.type)).not.toContain("scene.replace");
  const session = new EditSession();
  const applied = session.applyBatch("doc", before, commands);
  expect(applied?.doc).toEqual(after);
  expect(session.undo("doc", applied!.doc)!.doc).toEqual(before);
  const replayed = commands.reduce<unknown>((doc, command) =>
    reviveCommand(JSON.parse(JSON.stringify(commandToJournalPayload(command))) as { type: string })!.apply(doc), before);
  expect(replayed).toEqual(after);
}

describe("every authored field has a delta", () => {
  const scene = (actor: SerializedActor): SerializedScene =>
    ({ ...createDefaultScene(), folders: [{ id: "folder", name: "Folder", parentFolderId: null }], actors: [createActor("root", "Root"), actor] });
  const mesh: SerializedComponent = { ...createMeshComponent("mesh", "box"), parentId: "body" };
  const actor = createActor("door", "Actor", { parentId: "root", components: [createMeshComponent("body", "box"), mesh] });

  it.each(declaredFields("scene.ts", "SerializedActor").filter((field) => field !== "components"))("of an actor: %s", (field) => {
    const before = scene(actor);
    const after = scene({ ...actor, [field]: valueOf(field) });
    expectDeltas(before, after, planSceneChange(before, after));
  });

  // A Scene never holds `category`: it belongs to the Class tree, and loading a Scene drops it.
  it.each(declaredFields("scene.ts", "SerializedComponent").filter((field) => field !== "category"))("of a component: %s", (field) => {
    const before = scene(actor);
    const after = scene({ ...actor, components: [actor.components[0]!, { ...mesh, [field]: valueOf(field) }] });
    expectDeltas(before, after, planSceneChange(before, after));
  });

  it.each(declaredFields("project.ts", "SerializedGraph"))("of a Class graph: %s", (field) => {
    const before: SerializedGraph = { nodes: [{ id: "node", type: "debug.log", position: { x: 0, y: 0 }, data: {} }], edges: [] };
    const after = { ...before, [field]: valueOf(field) };
    expectDeltas(before, after, diffGraphCommands(before, after));
  });
});
