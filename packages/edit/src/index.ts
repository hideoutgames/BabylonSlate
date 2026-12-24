export type { EditCommand, StackEntry } from "./command";
export {
  DocumentEditStack,
  type ApplyResult,
  type DocumentEditStackOptions,
  type EditApplyResult,
  type HistoryAdmissionResult,
  type HistoryOutcome,
} from "./stack";
export { EditSession, DEFAULT_EDIT_BYTE_BUDGET } from "./session";
export { changedPathsMergeKey } from "./changed-paths";
export {
  SetNodeDataCommand,
} from "./commands/graph";
export { diffGraphCommands, graphEditMergeKey } from "./commands/graph-diff";
export {
  RemoveActorCommand,
  SetActorTransformCommand,
  SetActorsTransformsCommand,
  SetSceneNameCommand,
  SetViewportModeCommand,
  type ActorFlags,
  type ActorTransformEntry,
  type SceneEditCommand,
} from "./commands/scene";
export { diffSceneCommands, planSceneChange, sceneEditMergeKey } from "./commands/scene-diff";
export { ReplaceSceneCommand } from "./commands/replace-scene";
export {
  type JournalLine,
  JOURNAL_CHECKPOINT_TYPE,
  journalCheckpointLine,
  journalDiscardLine,
  journalRepathLine,
  parseJournalLine,
  reviveCommand,
  serializeJournalLine,
  commandToJournalPayload,
  coalesceJournalLines,
} from "./journal";
export {
  LinkedAssetDocumentCommand,
  SetAssetDocumentCommand,
} from "./commands/asset-document";
export {
  PatchTilemapDocumentCommand,
  diffTilemapDocument,
  type TilemapChunkPatch,
  type TilemapDocumentDelta,
} from "./commands/tilemap-document";
export {
  replayJournalLines,
  resolveJournalLines,
  type JournalReplayResult,
  type ReplayableDocument,
} from "./journal-replay";
