/** Main/worker contract; readiness includes the consumer's runtime preparation. */
export type RuntimeAssetLoadState = "unloaded" | "loading" | "ready" | "failed";

/** Script-facing `engine:AssetLoadState` members. */
export const ASSET_LOAD_STATES = ["Unloaded", "Loading", "Loaded", "Failed"] as const;
export type AssetLoadStateName = (typeof ASSET_LOAD_STATES)[number];

/** Script-facing `engine:AssetLoadHandleState` members. */
export const ASSET_LOAD_HANDLE_STATES = ["Loading", "Loaded", "Failed", "Released"] as const;
export type AssetLoadHandleState = (typeof ASSET_LOAD_HANDLE_STATES)[number];

/** Script-facing `engine:AssetLoadPriority` members. */
export const ASSET_LOAD_PRIORITIES = ["Low", "Normal", "High"] as const;
export type AssetLoadPriorityName = (typeof ASSET_LOAD_PRIORITIES)[number];

/** The host scheduler's priorities (`AssetLoadingService`, native preparation). */
export type RuntimeAssetSchedulerPriority = "gameplay" | "preload" | "background";

/** Load priority a script chooses → the order the host schedules the work in. */
export const ASSET_LOAD_PRIORITY_SCHEDULING: Readonly<Record<AssetLoadPriorityName, RuntimeAssetSchedulerPriority>> = {
  High: "gameplay",
  Normal: "preload",
  Low: "background",
};

const HOST_STATE_NAMES: Readonly<Record<RuntimeAssetLoadState, AssetLoadStateName>> = {
  unloaded: "Unloaded",
  loading: "Loading",
  ready: "Loaded",
  failed: "Failed",
};

/** A host-published per-asset state as the script-facing enum member. */
export function assetLoadStateName(state: RuntimeAssetLoadState | undefined): AssetLoadStateName {
  return state ? HOST_STATE_NAMES[state] : "Unloaded";
}

/**
 * Where a failed load's cause lies in the project: a node of a script the load needed that does not compile, or
 * the reference to an asset that does not exist. The runtime reports the failure at this location, not at the
 * script that asked for the load.
 */
export interface RuntimeAssetLoadSource {
  /** The cause's own diagnostic code (`member.missing_function`, `play.missing_asset`). */
  code: string;
  /** The cause in the user's terms, naming its asset: `Class "Widget" does not compile. Widget no longer has the function Go.` */
  message: string;
  /** The asset, by guid or path, as session diagnostics name it. */
  assetGuid: string;
  graphId: string;
  nodeId?: string;
  bodyLine?: number;
}

/** What the host reports for a load request (`assetPreloadResult`): progress, then success or the failure. */
export interface RuntimeAssetPreloadHostResult {
  preloadId: string;
  success: boolean;
  /** The failure's cause in the user's terms, without the requested assets or the requester. */
  error?: string;
  progress?: number;
  /** A failure's requested assets as the editor names them: `Scene Layer "HUD"`. */
  assetLabel?: string;
  /** A failure's causes in the project; the first is the one `error` states. */
  sources?: RuntimeAssetLoadSource[];
}

/** A load request's result: the handle it created and how it settled. */
export interface RuntimeAssetPreloadResult {
  preloadId: string;
  success: boolean;
  progress: number;
  errorMessage: string;
  /** As `RuntimeAssetPreloadHostResult`; absent when the host names nothing. */
  assetLabel?: string;
  sources?: readonly RuntimeAssetLoadSource[];
}

export interface RuntimeAssetPreloadOptions {
  /** Otherwise ownership follows the calling scene or runtime object. */
  sessionWide?: boolean;
  /** Default Normal. */
  priority?: AssetLoadPriorityName;
}
