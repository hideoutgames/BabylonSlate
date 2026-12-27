import { BREAKPOINT_PAUSE_CODE, type CommandMessage } from "@haptic/bridge";
import { INFINITE_LOOP_DIAGNOSTIC_CODE, isInfiniteLoopError } from "@haptic/debugger";
import { RuntimeAssetLoadError } from "./asset-preloads";
import { diagnosticSourceKey, type RuntimeDiagnostic } from "./diagnostics";
import type { RuntimeComposition } from "./runtime-composition";
import type { BreakpointHit } from "./script-breakpoints";
import { debugInstanceLabel } from "./script-debug";
import { RuntimeContinuationCancelled } from "./simulation-waits";
import { mapStackToAnchor } from "./stack-map";

/** `RuntimeDriver.reportError`: records, logs and emits an uncaught error as a session diagnostic. */
export function reportRuntimeError(
  rt: RuntimeComposition,
  error: unknown,
  frameId: number,
  hint?: { btNodeId?: string; assetGuid?: string },
): RuntimeDiagnostic | null {
  if (error instanceof RuntimeContinuationCancelled && rt.stopped) return null;
  const err = error instanceof Error ? error : new Error(String(error));
  const stack = err.stack ?? "";
  const anchor = mapStackToAnchor(stack, rt.anchors);
  const location = isInfiniteLoopError(err) ? err.scriptLocation : undefined;
  // A load that failed in the project (a script of a loaded asset does not compile) is reported where its cause is,
  // not at the script that asked for the load, which is fine; the stack still shows that caller.
  const [source, ...furtherSources] = err instanceof RuntimeAssetLoadError ? err.sources : [];
  const diag: RuntimeDiagnostic = source ? {
    code: "runtime.uncaught",
    message: err.message,
    severity: "error",
    assetGuid: source.assetGuid,
    graphId: source.graphId,
    nodeId: source.nodeId,
    bodyLine: source.bodyLine,
    stack,
    frameId,
    tickIndex: rt.world.clock.tickIndex,
  } : {
    code: isInfiniteLoopError(err)
      ? INFINITE_LOOP_DIAGNOSTIC_CODE
      : "runtime.uncaught",
    message: err.message,
    severity: "error",
    assetGuid: hint?.assetGuid ?? rt.behaviourTrees.currentAssetGuid ?? location?.assetGuid ?? anchor?.assetGuid,
    graphId: location?.graphId ?? anchor?.graphId,
    nodeId: hint?.btNodeId ? undefined : location?.nodeId ?? anchor?.nodeId,
    bodyLine: anchor?.bodyLine,
    ...(anchor?.bodyColumn !== undefined ? { bodyColumn: anchor.bodyColumn } : {}),
    btNodeId: hint?.btNodeId ?? rt.behaviourTrees.currentNodeId ?? anchor?.btNodeId,
    stack,
    frameId,
    tickIndex: rt.world.clock.tickIndex,
  };
  recordDiagnostic(rt, diag);
  rt.logs.push({
    severity: "error",
    category: "runtime",
    message: err.message,
    frameId,
    tickIndex: rt.world.clock.tickIndex,
  });
  rt.emit({
    type: "diagnostic",
    code: diag.code,
    message: diag.message,
    assetGuid: diag.assetGuid,
    graphId: diag.graphId,
    nodeId: diag.nodeId,
    btNodeId: diag.btNodeId,
    bodyLine: diag.bodyLine,
    ...(diag.bodyColumn !== undefined ? { bodyColumn: diag.bodyColumn } : {}),
    stack: diag.stack,
    frameId,
    severity: "error",
  });
  // The load's further causes (more compile errors) each get their own row at their own node. They do not pause
  // again: the first already did, for the same failure.
  for (const further of furtherSources) {
    const extra: RuntimeDiagnostic = {
      code: further.code, message: further.message, severity: "error",
      assetGuid: further.assetGuid, graphId: further.graphId, nodeId: further.nodeId, bodyLine: further.bodyLine,
      frameId, tickIndex: rt.world.clock.tickIndex,
    };
    rt.diagnostics.push(extra);
    rt.emit({ type: "diagnostic", code: extra.code, message: extra.message, assetGuid: extra.assetGuid,
      graphId: extra.graphId, nodeId: extra.nodeId, bodyLine: extra.bodyLine, frameId, severity: "error" });
  }
  return diag;
}

/**
 * Every session diagnostic. With Pause on Errors, the first error from a source pauses the session
 * (at the end of the tick when one is running) and tells the editor what it paused on. A runaway
 * loop ends the session instead.
 */
export function recordDiagnostic(rt: RuntimeComposition, diagnostic: RuntimeDiagnostic): void {
  rt.diagnostics.push(diagnostic);
  if (!rt.pauseOnErrors || rt.stopped || diagnostic.severity !== "error" || diagnostic.code === INFINITE_LOOP_DIAGNOSTIC_CODE) return;
  const source = diagnosticSourceKey(diagnostic);
  if (rt.pausedErrorSources.has(source)) return;
  rt.pausedErrorSources.add(source);
  // The event under way runs to its end first, as one a breakpoint stops in does. What an earlier pause holds stays held.
  if (!rt.paused) rt.waits.admitScripts();
  rt.pause();
  const { code, message, assetGuid, graphId, nodeId, btNodeId, bodyLine, bodyColumn } = diagnostic;
  rt.emit({ type: "sessionPaused", paused: true, cause: {
    code, message, assetGuid, graphId, nodeId, btNodeId, bodyLine, ...(bodyColumn !== undefined ? { bodyColumn } : {}),
  } });
}

/**
 * A node with a breakpoint ran: the session pauses and tells the editor where and on which object. The scripts under
 * way run to their end first, as they would without the breakpoint: the tick when one is running, and until the next
 * task what they do after it or outside one. Later hits before the pause are not reported.
 */
export function breakpointHit(rt: RuntimeComposition, { assetGuid, graphId, nodeId, entryNodeId, instance, owner, event }: BreakpointHit): void {
  if (rt.stopped || rt.breakpointReported) return;
  rt.breakpointReported = true;
  rt.scriptDebug.stoppedOn(instance);
  rt.waits.admitScripts();
  const report: CommandMessage = { type: "sessionPaused", paused: true, cause: {
    code: BREAKPOINT_PAUSE_CODE,
    message: "Breakpoint",
    assetGuid,
    graphId,
    nodeId,
    ...(entryNodeId ? { entryNodeId } : {}),
    ...(instance ? { instanceId: instance.guid, instanceLabel: debugInstanceLabel(owner ?? instance) } : {}),
    ...(event ? { breakpointEvent: event } : {}),
  } };
  if (rt.ticks.processing) {
    rt.pause();
    rt.emit(report);
  } else {
    rt.pendingPauseChanges.set("user", true);
    rt.breakpointStop = report;
  }
}
