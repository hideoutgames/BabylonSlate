import type { EditCommand } from "./command";
import { CommandBatch } from "./session";
import {
  AddEdgeCommand,
  AddNodeCommand,
  MoveNodeCommand,
  RemoveEdgeCommand,
  RemoveNodeCommand,
  SetGraphMembersCommand,
  SetGraphActorDefaultsCommand,
  SetGraphClassDefaultsCommand,
  SetGraphGameInstanceDefaultsCommand,
  SetGraphOverlayDesignCommand,
  SetGraphComponentsCommand,
  SetGraphFunctionGraphsCommand,
  SetNodeDataCommand,
  createAddEdgeCommandFromJson,
  createAddNodeCommandFromJson,
  createMoveNodeCommandFromJson,
  createRemoveEdgeCommandFromJson,
  createRemoveNodeCommandFromJson,
  createSetGraphMembersCommandFromJson,
  createSetGraphComponentsCommandFromJson,
  createSetGraphFunctionGraphsCommandFromJson,
  createSetGraphActorDefaultsCommandFromJson,
  createSetGraphClassDefaultsCommandFromJson,
  createSetGraphGameInstanceDefaultsCommandFromJson,
  createSetGraphOverlayDesignCommandFromJson,
  createSetNodeDataCommandFromJson,
} from "./commands/graph";
import {
  createAddActorCommandFromJson,
  createAddComponentCommandFromJson,
  createRemoveActorCommandFromJson,
  createRemoveComponentCommandFromJson,
  createRenameActorCommandFromJson,
  createReorderActorCommandFromJson,
  createReorderComponentCommandFromJson,
  createReparentActorCommandFromJson,
  createReparentComponentCommandFromJson,
  createSetActorFlagsCommandFromJson,
  createSetActorTransformCommandFromJson,
  createSetActorsTransformsCommandFromJson,
  createSetComponentPropertyCommandFromJson,
  createSetComponentLinkageCommandFromJson,
  createSetComponentTransformCommandFromJson,
  createSetSceneNameCommandFromJson,
  createSetSceneSettingCommandFromJson,
  createSetViewportModeCommandFromJson,
  createAddFolderCommandFromJson,
  createRemoveFolderCommandFromJson,
  createRenameFolderCommandFromJson,
  createReparentFolderCommandFromJson,
  createSetActorFolderCommandFromJson,
} from "./commands/scene";
import {
  type SetAssetDocumentCommand,
  createSetAssetDocumentCommandFromJson,
} from "./commands/asset-document";
import { createPatchTilemapDocumentCommandFromJson } from "./commands/tilemap-document";
import { createReplaceSceneCommandFromJson } from "./commands/replace-scene";
import { createSetActorSuppressedComponentsCommandFromJson, createSetComponentMaterialInstanceCommandFromJson } from "./commands/scene-instance";
import {
  createReorderFolderCommandFromJson,
  createSetActorClassCommandFromJson,
  createSetActorFieldCommandFromJson,
  createSetActorPropertiesCommandFromJson,
  createSetComponentClassCommandFromJson,
  createSetComponentNameCommandFromJson,
  createSetComponentTransformPresenceCommandFromJson,
  createSetSceneOverlayEditorCommandFromJson,
  createSetSceneScriptCommandFromJson,
} from "./commands/scene-fields";
import {
  createAddTimelineClipCommandFromJson,
  createRemoveTimelineClipCommandFromJson,
  createReorderTimelineClipCommandFromJson,
  createSetTimelineClipCommandFromJson,
} from "./commands/scene-timeline";

export interface JournalLine {
  v: 1;
  docId: string;
  at: string;
  command: { type: string; [key: string]: unknown };
}

type CommandReviver = (
  payload: Record<string, unknown>,
) => EditCommand<unknown>;

const commandRevivers = new Map<string, CommandReviver>();

function registerCommandReviver(
  type: string,
  reviver: CommandReviver,
): void {
  commandRevivers.set(type, reviver);
}

export function reviveCommand(
  payload: { type: string; [key: string]: unknown },
): EditCommand<unknown> | null {
  if (payload.type === JOURNAL_CHECKPOINT_TYPE && payload.content && typeof payload.content === "object") {
    return createSetAssetDocumentCommandFromJson({ from: {}, to: payload.content });
  }
  if (payload.type === "edit.batch") {
    if (!Array.isArray(payload.commands)) return null;
    const commands: EditCommand<unknown>[] = [];
    for (const child of payload.commands) {
      if (!child || typeof child !== "object" || typeof child.type !== "string") return null;
      const command = reviveCommand(child);
      if (!command) return null;
      commands.push(command);
    }
    return new CommandBatch(commands);
  }
  const reviver = commandRevivers.get(payload.type);
  if (!reviver) {
    return null;
  }
  return reviver(payload);
}

/**
 * Journal-only marker, not an `EditCommand`: an open document moved from
 * `command.from` to `docId`. Replay gives the earlier lines under `from` to the
 * renamed document, so its unsaved edits and a later Undo replay together.
 */
export const JOURNAL_REPATH_TYPE = "document.repath";
export const JOURNAL_DISCARD_TYPE = "document.discard";
export const JOURNAL_CHECKPOINT_TYPE = "document.checkpoint";

/** One recoverable snapshot superseding every earlier edit to this document. */
export function journalCheckpointLine(docId: string, content: unknown, at: string): JournalLine {
  return { v: 1, docId, at, command: { type: JOURNAL_CHECKPOINT_TYPE, content } };
}

/** Ends recovery for earlier edits to this document, without clearing others. */
export function journalDiscardLine(docId: string, at: string): JournalLine {
  return { v: 1, docId, at, command: { type: JOURNAL_DISCARD_TYPE } };
}

export function journalRepathLine(
  oldId: string,
  newId: string,
  at: string,
): JournalLine {
  return { v: 1, docId: newId, at, command: { type: JOURNAL_REPATH_TYPE, from: oldId } };
}

export function serializeJournalLine(line: JournalLine): string {
  return JSON.stringify(line);
}

export function parseJournalLine(line: string): JournalLine {
  const parsed: unknown = JSON.parse(line);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("v" in parsed) ||
    parsed.v !== 1 ||
    !("docId" in parsed) ||
    typeof parsed.docId !== "string" ||
    !("at" in parsed) ||
    typeof parsed.at !== "string" ||
    !("command" in parsed) ||
    typeof parsed.command !== "object" ||
    parsed.command === null ||
    !("type" in parsed.command) ||
    typeof parsed.command.type !== "string"
  ) {
    throw new Error("Invalid journal line");
  }

  return parsed as JournalLine;
}

export function commandToJournalPayload(
  command: EditCommand<unknown>,
): { type: string; [key: string]: unknown } {
  switch (command.type) {
    case "edit.batch": {
      const batch = command as CommandBatch<unknown>;
      return {
        type: command.type,
        commands: batch.commands.map(commandToJournalPayload),
        ...(batch.mergeKey ? { mergeKey: batch.mergeKey } : {}),
      };
    }
    // One document's replay: what a linked edit changed in other files (`LinkedAssetDocumentCommand`) is on disk already.
    case "asset.setDocument": {
      const set = command as SetAssetDocumentCommand;
      return { type: set.type, from: set.from, to: set.to, ...(set.mergeKey ? { mergeKey: set.mergeKey } : {}) };
    }
    case "graph.moveNode": {
      const move = command as MoveNodeCommand;
      return {
        type: move.type,
        nodeId: move.nodeId,
        from: move.from,
        to: move.to,
        mergeKey: move.mergeKey,
      };
    }
    case "graph.addEdge": {
      const add = command as AddEdgeCommand;
      return {
        type: add.type,
        edge: add.edge,
        index: add.index,
      };
    }
    case "graph.removeEdge": {
      const remove = command as RemoveEdgeCommand;
      return {
        type: remove.type,
        edge: remove.edge,
        index: remove.index,
      };
    }
    case "graph.setNodeData": {
      const setData = command as SetNodeDataCommand;
      return {
        type: setData.type,
        nodeId: setData.nodeId,
        from: setData.from,
        to: setData.to,
        mergeKey: setData.mergeKey,
      };
    }
    case "graph.addNode": {
      const add = command as AddNodeCommand;
      return {
        type: add.type,
        node: add.node,
        index: add.index,
      };
    }
    case "graph.removeNode": {
      const remove = command as RemoveNodeCommand;
      return {
        type: remove.type,
        node: remove.node,
        index: remove.index,
      };
    }
    case "graph.setMembers": {
      const members = command as SetGraphMembersCommand;
      return {
        type: members.type,
        from: members.from,
        to: members.to,
        ...(members.mergeKey ? { mergeKey: members.mergeKey } : {}),
      };
    }
    case "graph.setComponents": {
      const components = command as SetGraphComponentsCommand;
      return {
        type: components.type,
        from: components.from,
        to: components.to,
        ...(components.mergeKey ? { mergeKey: components.mergeKey } : {}),
      };
    }
    case "graph.setFunctionGraphs": {
      const functionGraphs = command as SetGraphFunctionGraphsCommand;
      return {
        type: functionGraphs.type,
        from: functionGraphs.from,
        to: functionGraphs.to,
        ...(functionGraphs.mergeKey ? { mergeKey: functionGraphs.mergeKey } : {}),
      };
    }
    case "graph.setActorDefaults": {
      const actorDefaults = command as SetGraphActorDefaultsCommand;
      return {
        type: actorDefaults.type,
        from: actorDefaults.from,
        to: actorDefaults.to,
        ...(actorDefaults.mergeKey ? { mergeKey: actorDefaults.mergeKey } : {}),
      };
    }
    case "graph.setClassDefaults": {
      const classDefaults = command as SetGraphClassDefaultsCommand;
      return {
        type: classDefaults.type,
        from: classDefaults.from,
        to: classDefaults.to,
        ...(classDefaults.mergeKey ? { mergeKey: classDefaults.mergeKey } : {}),
      };
    }
    case "graph.setGameInstanceDefaults": {
      const gameInstanceDefaults = command as SetGraphGameInstanceDefaultsCommand;
      return {
        type: gameInstanceDefaults.type,
        from: gameInstanceDefaults.from,
        to: gameInstanceDefaults.to,
        ...(gameInstanceDefaults.mergeKey ? { mergeKey: gameInstanceDefaults.mergeKey } : {}),
      };
    }
    case "graph.setOverlayDesign": {
      const overlayDesign = command as SetGraphOverlayDesignCommand;
      return {
        type: overlayDesign.type,
        from: overlayDesign.from,
        to: overlayDesign.to,
        ...(overlayDesign.mergeKey ? { mergeKey: overlayDesign.mergeKey } : {}),
      };
    }
    default: {
      if (
        command.type.startsWith("scene.") ||
        command.type.startsWith("asset.")
      ) {
        // Undo bookkeeping is not target identity; snapshot sizes vary during a
        // scrub. Spreading copies own fields only, so journaling never runs a
        // command's lazy `byteSize` measurement.
        const payload: { type: string; [key: string]: unknown } = { ...command };
        delete payload.byteSize;
        return payload;
      }
      return { type: command.type };
    }
  }
}

/**
 * Commands whose `apply` writes only `to` onto the target named by their other
 * payload fields, so a later record for the same target supersedes an earlier one.
 */
const SUPERSEDING_COMMAND_TYPES = new Set([
  "asset.setDocument",
  "graph.moveNode",
  "graph.setNodeData",
  "graph.setFunctionGraphs",
  "graph.setMembers",
  "graph.setComponents",
  "graph.setActorDefaults",
  "graph.setClassDefaults",
  "graph.setGameInstanceDefaults",
  "graph.setOverlayDesign",
  "scene.setActorTransform",
  "scene.setActorProperties",
  "scene.setActorField",
  "scene.setComponentProperty",
  "scene.setComponentMaterialInstance",
  "scene.setComponentTransform",
  "scene.setSceneSetting",
  "scene.setScript",
  "scene.setTimelineClip",
  "scene.renameActor",
  "scene.renameFolder",
]);

/**
 * Fold two consecutive journal records of one continuous gesture (same
 * document, command type, merge key and target) into one record carrying the
 * first `from` and the last `to`. Replay applies only `to` for these commands,
 * so recovering the folded record gives the same document as recovering both.
 * Returns null when the records must stay separate.
 */
export function coalesceJournalLines(
  previous: JournalLine,
  next: JournalLine,
): JournalLine | null {
  const earlier = previous.command;
  const later = next.command;
  if (
    previous.v !== next.v ||
    previous.docId !== next.docId ||
    earlier.type !== later.type ||
    typeof later.mergeKey !== "string" ||
    later.mergeKey.length === 0
  ) {
    return null;
  }
  if (later.type === "edit.batch") {
    return coalesceBatchLines(previous, next);
  }
  if (later.type === "scene.setActorsTransforms") {
    return coalesceActorsTransformsLines(previous, next);
  }
  if (!SUPERSEDING_COMMAND_TYPES.has(later.type)) return null;
  const { from, to: _earlierTo, ...earlierTarget } = earlier;
  const { from: _laterFrom, to: _laterTo, ...laterTarget } = later;
  void _earlierTo;
  void _laterFrom;
  void _laterTo;
  if (JSON.stringify(earlierTarget) !== JSON.stringify(laterTarget)) return null;
  return { ...next, command: { ...later, from } };
}

/**
 * Pairwise folds consecutive `edit.batch` records that share a `mergeKey` and
 * target the same sequence of coalescable commands (e.g. multi-actor scrubs).
 */
function coalesceBatchLines(
  previous: JournalLine,
  next: JournalLine,
): JournalLine | null {
  const earlierCommands = previous.command.commands;
  const laterCommands = next.command.commands;
  if (
    previous.command.mergeKey !== next.command.mergeKey ||
    !Array.isArray(earlierCommands) ||
    !Array.isArray(laterCommands) ||
    earlierCommands.length === 0 ||
    earlierCommands.length !== laterCommands.length
  ) {
    return null;
  }
  const merged: Array<{ type: string; [key: string]: unknown }> = [];
  for (let index = 0; index < earlierCommands.length; index++) {
    const earlierCmd = earlierCommands[index] as { type: string; [key: string]: unknown } | null;
    const laterCmd = laterCommands[index] as { type: string; [key: string]: unknown } | null;
    if (!earlierCmd || typeof earlierCmd !== "object" || !laterCmd || typeof laterCmd !== "object") {
      return null;
    }
    const folded = coalesceJournalLines(
      { ...previous, command: earlierCmd },
      { ...next, command: laterCmd },
    );
    if (!folded) return null;
    merged.push(folded.command);
  }
  return { ...next, command: { ...next.command, commands: merged } };
}

/**
 * A multi-select transform writes each entry's `to` onto its actor, so two
 * records over the same actors fold into the later entries with the earlier
 * `from` values.
 */
function coalesceActorsTransformsLines(
  previous: JournalLine,
  next: JournalLine,
): JournalLine | null {
  const earlier = previous.command.entries;
  const later = next.command.entries;
  if (
    previous.command.mergeKey !== next.command.mergeKey ||
    !Array.isArray(earlier) ||
    !Array.isArray(later) ||
    earlier.length !== later.length
  ) {
    return null;
  }
  const firstFrom = new Map<string, unknown>();
  for (const entry of earlier as unknown[]) {
    if (!entry || typeof entry !== "object") return null;
    const { actorId, from } = entry as { actorId?: unknown; from?: unknown };
    if (typeof actorId !== "string" || firstFrom.has(actorId)) return null;
    firstFrom.set(actorId, from);
  }
  const entries: unknown[] = [];
  for (const entry of later as unknown[]) {
    if (!entry || typeof entry !== "object") return null;
    const { actorId } = entry as { actorId?: unknown };
    if (typeof actorId !== "string" || !firstFrom.has(actorId)) return null;
    entries.push({ ...entry, from: firstFrom.get(actorId) });
  }
  return { ...next, command: { ...next.command, entries } };
}

function registerGraphCommandRevivers(): void {
  registerCommandReviver("graph.moveNode", createMoveNodeCommandFromJson);
  registerCommandReviver("graph.addEdge", createAddEdgeCommandFromJson);
  registerCommandReviver("graph.removeEdge", createRemoveEdgeCommandFromJson);
  registerCommandReviver("graph.setNodeData", createSetNodeDataCommandFromJson);
  registerCommandReviver("graph.addNode", createAddNodeCommandFromJson);
  registerCommandReviver("graph.removeNode", createRemoveNodeCommandFromJson);
  registerCommandReviver(
    "graph.setMembers",
    createSetGraphMembersCommandFromJson,
  );
  registerCommandReviver(
    "graph.setComponents",
    createSetGraphComponentsCommandFromJson,
  );
  registerCommandReviver(
    "graph.setFunctionGraphs",
    createSetGraphFunctionGraphsCommandFromJson,
  );
  registerCommandReviver(
    "graph.setActorDefaults",
    createSetGraphActorDefaultsCommandFromJson,
  );
  registerCommandReviver(
    "graph.setClassDefaults",
    createSetGraphClassDefaultsCommandFromJson,
  );
  registerCommandReviver(
    "graph.setGameInstanceDefaults",
    createSetGraphGameInstanceDefaultsCommandFromJson,
  );
  registerCommandReviver(
    "graph.setOverlayDesign",
    createSetGraphOverlayDesignCommandFromJson,
  );
}

function registerSceneCommandRevivers(): void {
  registerCommandReviver("scene.setActorSuppressedComponents", createSetActorSuppressedComponentsCommandFromJson);
  registerCommandReviver("scene.setComponentMaterialInstance", createSetComponentMaterialInstanceCommandFromJson);
  registerCommandReviver("scene.setActorProperties", createSetActorPropertiesCommandFromJson);
  registerCommandReviver("scene.setActorField", createSetActorFieldCommandFromJson);
  registerCommandReviver("scene.setActorClass", createSetActorClassCommandFromJson);
  registerCommandReviver("scene.setComponentClass", createSetComponentClassCommandFromJson);
  registerCommandReviver("scene.setComponentName", createSetComponentNameCommandFromJson);
  registerCommandReviver("scene.setComponentTransformPresence", createSetComponentTransformPresenceCommandFromJson);
  registerCommandReviver("scene.reorderFolder", createReorderFolderCommandFromJson);
  registerCommandReviver("scene.setOverlayEditor", createSetSceneOverlayEditorCommandFromJson);
  registerCommandReviver("scene.setScript", createSetSceneScriptCommandFromJson);
  registerCommandReviver("scene.addTimelineClip", createAddTimelineClipCommandFromJson);
  registerCommandReviver("scene.removeTimelineClip", createRemoveTimelineClipCommandFromJson);
  registerCommandReviver("scene.setTimelineClip", createSetTimelineClipCommandFromJson);
  registerCommandReviver("scene.reorderTimelineClip", createReorderTimelineClipCommandFromJson);
  registerCommandReviver("scene.replace", createReplaceSceneCommandFromJson);
  registerCommandReviver("scene.setComponentLinkage", createSetComponentLinkageCommandFromJson);
  registerCommandReviver("scene.addActor", createAddActorCommandFromJson);
  registerCommandReviver("scene.removeActor", createRemoveActorCommandFromJson);
  registerCommandReviver(
    "scene.setActorTransform",
    createSetActorTransformCommandFromJson,
  );
  registerCommandReviver(
    "scene.setActorsTransforms",
    createSetActorsTransformsCommandFromJson,
  );
  registerCommandReviver("scene.renameActor", createRenameActorCommandFromJson);
  registerCommandReviver(
    "scene.reparentActor",
    createReparentActorCommandFromJson,
  );
  registerCommandReviver(
    "scene.reorderActor",
    createReorderActorCommandFromJson,
  );
  registerCommandReviver(
    "scene.setActorFlags",
    createSetActorFlagsCommandFromJson,
  );
  registerCommandReviver(
    "scene.addComponent",
    createAddComponentCommandFromJson,
  );
  registerCommandReviver(
    "scene.removeComponent",
    createRemoveComponentCommandFromJson,
  );
  registerCommandReviver(
    "scene.reorderComponent",
    createReorderComponentCommandFromJson,
  );
  registerCommandReviver(
    "scene.reparentComponent",
    createReparentComponentCommandFromJson,
  );
  registerCommandReviver(
    "scene.setComponentProperty",
    createSetComponentPropertyCommandFromJson,
  );
  registerCommandReviver(
    "scene.setComponentTransform",
    createSetComponentTransformCommandFromJson,
  );
  registerCommandReviver(
    "scene.setSceneSetting",
    createSetSceneSettingCommandFromJson,
  );
  registerCommandReviver(
    "scene.setViewportMode",
    createSetViewportModeCommandFromJson,
  );
  registerCommandReviver(
    "scene.setSceneName",
    createSetSceneNameCommandFromJson,
  );
  registerCommandReviver("scene.addFolder", createAddFolderCommandFromJson);
  registerCommandReviver(
    "scene.removeFolder",
    createRemoveFolderCommandFromJson,
  );
  registerCommandReviver(
    "scene.renameFolder",
    createRenameFolderCommandFromJson,
  );
  registerCommandReviver(
    "scene.reparentFolder",
    createReparentFolderCommandFromJson,
  );
  registerCommandReviver(
    "scene.setActorFolder",
    createSetActorFolderCommandFromJson,
  );
}

function registerAssetDocumentCommandRevivers(): void {
  registerCommandReviver(
    "asset.setDocument",
    createSetAssetDocumentCommandFromJson,
  );
  registerCommandReviver("asset.patchTilemap", createPatchTilemapDocumentCommandFromJson);
}

registerGraphCommandRevivers();
registerSceneCommandRevivers();
registerAssetDocumentCommandRevivers();
