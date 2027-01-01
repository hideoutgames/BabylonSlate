import { GAME_MANIFEST_FILE } from "./constants";

export const PREVIEW_PACK_MESSAGE = "haptic-preview-pack";
/** Player → editor: the pack listener is installed, send (or resend) the pack. */
export const PREVIEW_REQUEST_PACK_MESSAGE = "haptic-preview-request-pack";
export const PREVIEW_READY_MESSAGE = "haptic-preview-ready";
export const PREVIEW_DIAGNOSTICS_MESSAGE = "haptic-preview-diagnostics";
/** Player → editor: boot failed, so the overlay can explain the black canvas. */
export const PREVIEW_ERROR_MESSAGE = "haptic-preview-error";
/** Player → editor: the game lost its graphics while it started; this page goes and a new one asks for the pack. */
export const PREVIEW_RESTARTING_MESSAGE = "haptic-preview-restarting";
export const PREVIEW_STOP_MESSAGE = "haptic-preview-stop";
/** Player → editor, the answer to a stop: the game has ended and written its last save, so its frame can go. */
export const PREVIEW_STOPPED_MESSAGE = "haptic-preview-stopped";
export const PREVIEW_CONSOLE_REQUEST_MESSAGE =
  "haptic-preview-console-request";
export const PREVIEW_CONSOLE_RESULT_MESSAGE =
  "haptic-preview-console-result";
export const PREVIEW_CONSOLE_EVENT_MESSAGE =
  "haptic-preview-console-event";
export const PREVIEW_CONSOLE_CATALOG_MESSAGE =
  "haptic-preview-console-catalog";
/** Editor → player: request current live actor completion values. */
export const PREVIEW_CONSOLE_CONTEXT_MESSAGE =
  "haptic-preview-console-context";

export type PreviewConsoleRequest = {
  type: typeof PREVIEW_CONSOLE_REQUEST_MESSAGE;
  requestId: number;
  line: string;
};

export function isPreviewConsoleRequest(
  value: unknown,
): value is PreviewConsoleRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<PreviewConsoleRequest>;
  return (
    request.type === PREVIEW_CONSOLE_REQUEST_MESSAGE &&
    Number.isSafeInteger(request.requestId) &&
    typeof request.line === "string"
  );
}

/** The Preview handoff: the catalog only; the player requests every other file. */
export type PreviewPackMessage = {
  type: typeof PREVIEW_PACK_MESSAGE;
  files: Record<string, ArrayBuffer>;
  /** Editor session preference; never written to the game manifest. */
  traceByteBudget: number;
};

export type PreviewRequestPackMessage = {
  type: typeof PREVIEW_REQUEST_PACK_MESSAGE;
};

export type PreviewErrorMessage = {
  type: typeof PREVIEW_ERROR_MESSAGE;
  message: string;
};

export type PreviewDiagnosticsMessage = {
  type: typeof PREVIEW_DIAGNOSTICS_MESSAGE;
  diagnostics: Array<{
    message: string;
    severity: string;
    code?: string;
    assetGuid?: string;
    graphId?: string;
    nodeId?: string;
    btNodeId?: string;
    bodyLine?: number;
    bodyColumn?: number;
    stack?: string;
    /** How often it was reported; absent once. */
    count?: number;
  }>;
};

export function isPreviewPackMessage(
  value: unknown,
): value is PreviewPackMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as { type?: unknown; files?: unknown; traceByteBudget?: unknown };
  return (
    record.type === PREVIEW_PACK_MESSAGE &&
    !!record.files &&
    typeof record.files === "object" &&
    typeof record.traceByteBudget === "number" &&
    Number.isSafeInteger(record.traceByteBudget) && record.traceByteBudget > 0
  );
}

const isOptionalNumber = (value: unknown): boolean => value === undefined || typeof value === "number";
const isOptionalString = (value: unknown): boolean => value === undefined || typeof value === "string";

function isPreviewDiagnostic(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.message === "string" && typeof entry.severity === "string" &&
    isOptionalString(entry.code) && isOptionalString(entry.assetGuid) && isOptionalString(entry.graphId) &&
    isOptionalString(entry.nodeId) && isOptionalString(entry.btNodeId) && isOptionalString(entry.stack) &&
    isOptionalNumber(entry.bodyLine) && isOptionalNumber(entry.bodyColumn) && isOptionalNumber(entry.count);
}

export function isPreviewDiagnosticsMessage(
  value: unknown,
): value is PreviewDiagnosticsMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as { type?: unknown; diagnostics?: unknown };
  return record.type === PREVIEW_DIAGNOSTICS_MESSAGE && Array.isArray(record.diagnostics) &&
    record.diagnostics.every(isPreviewDiagnostic);
}

export function isPreviewRequestPackMessage(
  value: unknown,
): value is PreviewRequestPackMessage {
  if (!value || typeof value !== "object") return false;
  return (value as { type?: unknown }).type === PREVIEW_REQUEST_PACK_MESSAGE;
}

export function isPreviewErrorMessage(
  value: unknown,
): value is PreviewErrorMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as { type?: unknown; message?: unknown };
  return (
    record.type === PREVIEW_ERROR_MESSAGE && typeof record.message === "string"
  );
}

export function filesFromPreviewPack(
  message: PreviewPackMessage,
): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const [path, buffer] of Object.entries(message.files)) {
    files.set(path, new Uint8Array(buffer));
  }
  return files;
}

/** The handoff carries only the catalog; the player requests every other file. */
export function previewPackFromFiles(
  files: Map<string, Uint8Array>,
  traceByteBudget: number,
): PreviewPackMessage {
  const record: Record<string, ArrayBuffer> = {};
  const manifest = files.get(GAME_MANIFEST_FILE);
  if (manifest) {
    record[GAME_MANIFEST_FILE] = manifest.buffer.slice(
      manifest.byteOffset,
      manifest.byteOffset + manifest.byteLength,
    ) as ArrayBuffer;
  }
  return { type: PREVIEW_PACK_MESSAGE, files: record, traceByteBudget };
}
