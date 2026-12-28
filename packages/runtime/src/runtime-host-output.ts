import type { CommandMessage } from "@haptic/bridge";
import type { RuntimeDiagnostic } from "./diagnostics";
import type { ScriptHostServices } from "./script-host";
import { deepStack, mapStackToAnchor, type AnchorEntry } from "./stack-map";
import { cloneCommandValue } from "./plain-data";
import { DESTROYED_ACCESS_DIAGNOSTIC_CODE, NULL_ACCESS_DIAGNOSTIC_CODE, destroyedAccessMessage } from "./destroyed-access";

interface OutputHostDeps {
  frameId(): number;
  tickIndex(): number;
  /** Compiled script anchors, read when an error log maps its stack. */
  anchors: ReadonlyMap<string, readonly AnchorEntry[]>;
  recordDiagnostic(diagnostic: RuntimeDiagnostic): void;
  /** This tick's Print String entries (the stats overlay reads them). */
  recordPrint(print: { message: string; key: string }): void;
  emit(command: CommandMessage): void;
  /** Play stopped: the World's end destroys every object, and touching one then is no script error. */
  stopped(): boolean;
}

/** Script output: logs (errors also become diagnostics), failed asserts, prints, debug draws and the cursor. */
export function createOutputHostBindings(deps: OutputHostDeps): Pick<ScriptHostServices,
  "log" | "assertFailed" | "print" | "drawDebug" | "setCursorVisible" | "reportDestroyedAccess" | "reportNullAccess" |
  "reportCodeMistake" | "locateScriptNode" | "reportScriptDiagnostic"> {
  /** Null and destroyed accesses already logged this session, by code, asset, node and what was touched. */
  const loggedAccesses = new Set<string>();
  /**
   * An error line in the Output Log plus a diagnostic attributed to `location`, else to the script node on the
   * stack.
   */
  const reportError = (code: string, category: string, message: string,
    location?: Pick<AnchorEntry, "assetGuid" | "graphId" | "nodeId" | "bodyLine">, severity: "error" | "warning" = "error") => {
    deps.emit({
      type: "log",
      severity,
      category,
      message,
      frameId: deps.frameId(),
    });
    const stack = new Error().stack ?? "";
    const anchor: Pick<AnchorEntry, "assetGuid" | "graphId" | "nodeId" | "bodyLine" | "bodyColumn"> | null = location ?? mapStackToAnchor(stack, deps.anchors);
    const diag: RuntimeDiagnostic = {
      code,
      message,
      severity,
      assetGuid: anchor?.assetGuid,
      graphId: anchor?.graphId,
      nodeId: anchor?.nodeId,
      bodyLine: anchor?.bodyLine,
      ...(anchor?.bodyColumn !== undefined ? { bodyColumn: anchor.bodyColumn } : {}),
      stack,
      frameId: deps.frameId(),
      tickIndex: deps.tickIndex(),
    };
    deps.recordDiagnostic(diag);
    deps.emit({
      type: "diagnostic",
      code: diag.code,
      message: diag.message,
      assetGuid: diag.assetGuid,
      graphId: diag.graphId,
      nodeId: diag.nodeId,
      bodyLine: diag.bodyLine,
      ...(diag.bodyColumn !== undefined ? { bodyColumn: diag.bodyColumn } : {}),
      stack: diag.stack,
      frameId: deps.frameId(),
      severity,
      logged: true,
    });
  };
  /**
   * A null or destroyed access, which a node can repeat every tick: logged once per node and what it touched, while
   * every repeat still reaches the session's diagnostics, so its Session Report entry counts them. Located where the
   * compiled node says when its script is loaded, else where the stack shows (an engine function a Code asset calls
   * is compiled outside any asset), else at the node. A Code mistake (a wrong member name) is reported the same way.
   */
  const reportAccess = (code: string, message: string, key: string,
    located: Pick<AnchorEntry, "assetGuid" | "graphId" | "nodeId"> | undefined, severity: "error" | "warning" = "error") => {
    if (deps.stopped()) return;
    const stack = deepStack();
    const location: Pick<AnchorEntry, "assetGuid" | "graphId" | "nodeId" | "bodyLine"> | null =
      located && deps.anchors.has(located.assetGuid) ? located : mapStackToAnchor(stack, deps.anchors) ?? located ?? null;
    const logKey = `${code}|${location?.assetGuid ?? ""}|${location?.graphId ?? ""}|${location?.nodeId ?? ""}|` +
      `${location?.bodyLine ?? ""}|${key}`;
    if (!loggedAccesses.has(logKey)) {
      loggedAccesses.add(logKey);
      reportError(code, "Script", message, location ?? undefined, severity);
      return;
    }
    const diag: RuntimeDiagnostic = {
      code, message, severity,
      assetGuid: location?.assetGuid, graphId: location?.graphId, nodeId: location?.nodeId, bodyLine: location?.bodyLine,
      frameId: deps.frameId(), tickIndex: deps.tickIndex(),
    };
    deps.recordDiagnostic(diag);
    deps.emit({
      type: "diagnostic", code, message, assetGuid: diag.assetGuid, graphId: diag.graphId, nodeId: diag.nodeId,
      bodyLine: diag.bodyLine, frameId: diag.frameId, severity, logged: true,
    });
  };
  return {
    log: (severity, category, message) => {
      if (severity === "error") {
        reportError("runtime.log", category, message);
        return;
      }
      deps.emit({
        type: "log",
        severity,
        category,
        message,
        frameId: deps.frameId(),
      });
    },
    assertFailed: (message) => reportError("runtime.assert", "Assert", message),
    reportDestroyedAccess: (access) => reportAccess(DESTROYED_ACCESS_DIAGNOSTIC_CODE, destroyedAccessMessage(access),
      `${access.kind}|${access.member}|${access.classId}`, access.location),
    reportNullAccess: (access) => reportAccess(NULL_ACCESS_DIAGNOSTIC_CODE, access.message, access.message, access.location),
    reportCodeMistake: ({ severity, code, message }) => reportAccess(code, message, message, undefined, severity),
    locateScriptNode: () => mapStackToAnchor(new Error().stack ?? "", deps.anchors),
    reportScriptDiagnostic: ({ severity, code, category, message, location }) => {
      if (deps.stopped()) return;
      // Located where the script ran (`locateScriptNode`): a load that settles later has no script frame on its stack.
      reportError(code, category, message, location ?? undefined, severity);
    },
    print: (message, key, duration, color) => {
      deps.recordPrint({ message, key });
      deps.emit({
        type: "print",
        message,
        key,
        duration,
        // Copied at emit: a queued command must not see later edits to the script's color.
        color: cloneCommandValue(color),
        frameId: deps.frameId(),
      });
    },
    drawDebug: (payload) => {
      deps.emit({
        type: "debugDraw",
        // Vectors can alias live Actor transforms that the same pump keeps moving in place.
        ...(cloneCommandValue(payload) as Record<string, unknown>),
        frameId: deps.frameId(),
      } as CommandMessage);
    },
    setCursorVisible: (visible) => {
      deps.emit({
        type: "setCursorVisible",
        visible: visible === true,
        frameId: deps.frameId(),
      });
    },
  };
}
