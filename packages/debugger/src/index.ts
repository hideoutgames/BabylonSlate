export type {
  CommandParamType,
  CommandParameter,
  CommandRegistry,
  CommandResult,
  CommandTier,
  ConsoleCommandHost,
  ConsoleCompleteKind,
  ConsoleCompletionContext,
  RegisteredCommand,
} from "./types";
export {
  createCommandRegistry,
  type CreateCommandRegistryOptions,
} from "./registry";
export { CORE_COMMAND_NAMES, DEBUG_COMMAND_NAMES, EDITOR_COMMAND_NAMES, MAX_TIME_DILATION, isReservedConsoleCommandName } from "./commands";
export { tokenize, tokenizeCommand, parseCommandArgs, matchCommandName, type CommandToken } from "./parser";
export {
  warnDebugTierConsoleCommands,
  warnReservedConsoleCommandNames,
  type ConsoleCommandDiagnostic,
  type ConsoleCommandGraph,
} from "./validation";
export { createUserCommand, type UserCommandDef } from "./user-commands";
export {
  applyConsoleCompletion,
  suggestConsoleCompletions,
} from "./autocomplete";
export {
  STAT_GROUP_LABELS,
  STAT_GROUPS,
  FRAME_BUDGET_HEADROOM_MS,
  MIN_FRAME_BUDGET_MS,
  STATS_COMMAND_INTERVAL_MS,
  UNMEASURED_FRAME_INTERVAL_MS,
  createMessageRateMeter,
  formatStatBytes,
  gameFrameBudgetMs,
  isFrameOverBudget,
  isStatGroup,
  mergeFpsSample,
  mergeStatsCommand,
  nextStatGroups,
  shouldEmitStatsCommand,
  STATS_GRAPH,
  STATS_GRAPH_INTERVAL_MS,
  STATS_GRAPH_WIDTH,
  statsGraphPaths,
  statsHudBlocks,
  statsHudModel,
  statsGraphSample,
  withGraphSample,
  type GameStats,
  type GameStatsCommand,
  type StatGroup,
  type StatsGraphSample,
  type StatsHudInput,
  type StatsHudMetric,
  type StatsHudModel,
  type StatsHudRendering,
  type StatsHudRow,
} from "./stats";
export { STATS_HUD_CSS } from "./stats-hud-css";
export {
  DEFAULT_INFINITE_LOOP_COUNT,
  INFINITE_LOOP_DIAGNOSTIC_CODE,
  InfiniteLoopError,
  createInfiniteLoopGuard,
  instrumentJsLoops,
  isInfiniteLoopError,
  type InfiniteLoopCounter,
  type InfiniteLoopGuard,
  type ScriptLoopLocation,
} from "./infinite-loop";
export {
  TraceRecorder,
  type TraceAnimGraphState,
  type TraceAudioState,
  type TraceBtState,
  type TraceFrame,
  type TraceInputEvent,
  type TraceSpriteClip,
  type TraceVoice,
  type TracePayload,
  type TraceRetention,
  type TraceStopReason,
  type TraceRecorderOptions,
} from "./trace-recorder";
export { CollectionCounter, formatCollections, nudgeCollector, type CollectionCounts } from "./collection-counter";
export { createPageMemoryCounters, type PageMemoryCounters } from "./page-memory";
export { ALLOCATION_REPORT_MS, AllocationAccount, formatAllocationReport, type AllocationReport } from "./allocation-account";
export * from "./performance-recorder";
export * from "./long-tasks";
export * from "./session-diagnostics";
export * from "./diagnostic-operation-client";
