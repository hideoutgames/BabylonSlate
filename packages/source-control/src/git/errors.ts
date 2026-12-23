import { CredentialOriginError, NoCredentialError } from "../credentials";
import { SyncError } from "../sync-port";

/** A request that never got a response: no credential for its origin, or the host could not be reached. */
export function requestError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  if (error instanceof NoCredentialError) return new SyncError("auth", error.message, { code: "no-credential", cause: error });
  if (error instanceof CredentialOriginError) return new SyncError("auth", error.message, { cause: error });
  return new SyncError("network", error instanceof Error ? error.message : String(error), { cause: error });
}

/**
 * A response the operation cannot use. `credentialed`: the request carried
 * the saved sign-in (`authorizedHttp`), so a 401 means the host refused it,
 * as renewal could not answer it either.
 */
export function statusError(status: number, what: string, kind: "lfs" | "network" = "lfs", credentialed = false): SyncError {
  if (status === 401 && credentialed) {
    return new SyncError("auth", `${what} refused the saved sign-in (HTTP 401).`, { status, code: "credential-refused" });
  }
  if (status === 401 || status === 403) return new SyncError("auth", `${what}: access refused (HTTP ${status}).`, { status });
  if (status === 404) return new SyncError("not-found", `${what}: not found (HTTP 404).`, { status });
  return new SyncError(kind, `${what} failed (HTTP ${status}).`, { status });
}

/** What a server says of a ref that is no longer where the push found it: someone else's push landed first. */
const REMOTE_MOVED = /non-fast-forward|fetch first|incorrect old value|reference already exists|is at [0-9a-f]+ but expected|failed to update ref/;
/** The server's text shown at most, in characters. */
const REFUSAL_TEXT = 500;

/**
 * A push the server answered with a refusal (`GitPushError`: a protected
 * branch, a hook, a size limit), with its reason for the ref and the text it
 * sent beside it (`said`, line by line), where hosts explain themselves. Only
 * a ref that moved meanwhile asks to pull first.
 */
export function pushRefusal(error: unknown, said: readonly string[] = []): SyncError {
  const { ok, error: unpack, refs = {} } = (error as { data?: { result?: { ok?: boolean; error?: string; refs?: Record<string, { ok: boolean; error: string }> } } }).data?.result ?? {};
  const reason = (ok === false ? unpack : undefined) ?? Object.values(refs).find((ref) => !ref.ok)?.error ?? "";
  if (REMOTE_MOVED.test(reason)) return remoteMovedError(error);
  // Without the progress counts (`Resolving deltas: 100% (3/3)`) and Git's own prefixes.
  const lines = said.map((line) => line.trim().replace(/^(remote|error):\s*/, "")).filter((line) => line !== "" && !/\d+% \(\d+\/\d+\)/.test(line));
  const text = lines.join(" ");
  const shown = text.length > REFUSAL_TEXT ? `${text.slice(0, REFUSAL_TEXT)}…` : text;
  const what = `The server refused the push${reason ? ` (${reason})` : ""}`;
  return new SyncError("conflict", shown ? `${what}: ${shown}` : `${what}.`, { code: "push-refused", cause: error });
}

function remoteMovedError(cause: unknown): SyncError {
  return new SyncError("conflict", "The remote branch has commits this copy lacks. Pull first.", { code: "push-rejected", cause });
}

/**
 * An isomorphic-git failure as the UI phrases it. Anything else (a storage
 * failure, a bug) passes through unchanged.
 */
export function toSyncError(error: unknown): unknown {
  if (error instanceof SyncError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  switch (code) {
    case "HttpError": {
      const status = Number((error as { data?: { statusCode?: unknown } }).data?.statusCode);
      // Git requests always carry the saved sign-in.
      return Object.assign(statusError(status, "The Git server", "network", true), { cause: error });
    }
    case "NotFoundError":
      return new SyncError("not-found", message, { cause: error });
    case "PushRejectedError":
      return remoteMovedError(error);
    case "GitPushError":
      return pushRefusal(error);
    case "SmartHttpError":
    case "UnknownTransportError":
    case "RemoteCapabilityError":
      return new SyncError("network", message, { cause: error });
    default:
      return error;
  }
}
