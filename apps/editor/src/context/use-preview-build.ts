import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { isErr } from "@haptic/core";
import {
  MISSING_STARTUP_SCENE_MESSAGE,
  isPreviewDiagnosticsMessage,
  isPreviewErrorMessage,
  isPreviewRequestPackMessage,
  previewPackFromFiles,
  PREVIEW_STOP_MESSAGE,
  PREVIEW_STOPPED_MESSAGE,
  PREVIEW_READY_MESSAGE,
  PREVIEW_RESTARTING_MESSAGE,
  createPreviewSaveStorageHost,
  createPreviewAssetServer,
} from "@haptic/exporter";
import { GAME_PAGE_STOP_TIMEOUT_MS } from "@haptic/bridge";
import type { SessionReportEntry } from "@haptic/runtime";
import { createSaveGameStorage } from "@haptic/vfs";
import type { PreviewPreparePhase } from "../components/preparing-preview-dialog";
import { playerPreviewSrc } from "../lib/player-host-url";
import { canSendPreviewPack, isExpectedPreviewMessage, previewTargetFromSrc } from "../lib/preview-build-handoff";
import { sessionEntriesFromPreviewDiagnostics } from "../lib/preview-diagnostics";
import { attachPreviewLifecycle } from "../lib/preview-lifecycle";
import { setEncodeQueuePauseReason } from "../services/encode-queue-pause";
import type { GameSessionOwner, GameSessionTicket } from "../services/game-session-owner";
import { loadPlayerDistFiles } from "../services/load-player-files";
import { resolvePreviewStartupGuid, type PlaySceneLoad } from "../services/play-physics";
import type { PlaySessionResult } from "../services/play-session";
import { prepareSaveGameConfiguration } from "../services/save-game-configuration";
import type { DocumentActions } from "./document-context-types";
import { readOnlyRefusal, type PlayRequestInputs, type PlayUnsavedPrompt } from "./play-context-hooks";
import { unsavedWorkLabels } from "../lib/dirty-document-prompts";

/**
 * The Play session state Preview Build shares with `PlayProvider`. Every
 * member is a ref, a state setter or a stable callback, except the three
 * values at the end, so the callbacks below keep their identity across renders.
 */
export interface PreviewBuildHost {
  sessionOwner: GameSessionOwner<PlaySessionResult>;
  sessionTicketRef: RefObject<GameSessionTicket | null>;
  sessionSourceDocumentRef: RefObject<string | null>;
  preparingRef: RefObject<boolean>;
  playRequestInputsRef: RefObject<PlayRequestInputs>;
  saveAll: DocumentActions["saveAll"];
  /** A read-only lock (a Pull) refuses the start. */
  getAuthoringLock: DocumentActions["getAuthoringLock"];
  exportGameArtifact: DocumentActions["exportGameArtifact"];
  setPreparing: Dispatch<SetStateAction<boolean>>;
  setPlayOpen: Dispatch<SetStateAction<boolean>>;
  setSessionPlayScene: Dispatch<SetStateAction<PlaySceneLoad | null>>;
  setStartupAlertOpen: Dispatch<SetStateAction<boolean>>;
  setUnsavedPrompt: Dispatch<SetStateAction<PlayUnsavedPrompt | null>>;
  appendLog: (line: string) => void;
  /** Opens the session report with a closed Preview Build's diagnostics. */
  showPreviewReport: (entries: SessionReportEntry[]) => void;
  loadSaveGameDefinition: (guid: string) => Promise<unknown>;
  playFromScene: boolean;
  traceByteBudget: number | undefined;
  projectOpen: boolean;
  /** Releases the open Scene viewports' authoring Scenes until the session ends; false when it could not. */
  releaseSceneViewports: (ticket: GameSessionTicket) => Promise<boolean>;
}

/**
 * Preview Build: prepares the packed game, presents it in the player iframe
 * and hands it the files, then reports its diagnostics once it closes.
 */
export function usePreviewBuild({
  sessionOwner,
  sessionTicketRef,
  sessionSourceDocumentRef,
  preparingRef,
  playRequestInputsRef,
  saveAll,
  getAuthoringLock,
  exportGameArtifact,
  setPreparing,
  setPlayOpen,
  setSessionPlayScene,
  setStartupAlertOpen,
  setUnsavedPrompt,
  appendLog,
  showPreviewReport,
  loadSaveGameDefinition,
  playFromScene,
  traceByteBudget,
  projectOpen,
  releaseSceneViewports,
}: PreviewBuildHost) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const initialPreviewTarget = useMemo(
    () => previewTargetFromSrc(playerPreviewSrc(0), window.location.href),
    [],
  );
  const [previewSrc, setPreviewSrc] = useState(initialPreviewTarget.src);
  const previewOriginRef = useRef(initialPreviewTarget.origin);
  const [previewPhase, setPreviewPhase] = useState<PreviewPreparePhase | null>(
    null,
  );
  const [previewError, setPreviewError] = useState<string | null>(null);
  /** Why the last preparation failed and the step it stopped at; no step when it was refused before the first. */
  const [previewFailure, setPreviewFailure] = useState<{ reason: string; phase: PreviewPreparePhase | null } | null>(null);
  const [previewCanCancel, setPreviewCanCancel] = useState(true);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const previewReleaseRef = useRef<(() => void) | null>(null);
  const previewSaveHostRef = useRef<ReturnType<typeof createPreviewSaveStorageHost> | null>(null);
  const previewAssetHostRef = useRef<ReturnType<typeof createPreviewAssetServer> | null>(null);
  const previewFilesRef = useRef<Map<string, Uint8Array> | null>(null);
  const previewTraceByteBudgetRef = useRef<number | undefined>(undefined);
  const previewRequestRef = useRef(0);
  const previewClosingRef = useRef(false);
  /** The player runs a game, which a stop lets end; before that, there is nothing to wait for. */
  const previewRunningRef = useRef(false);
  /** Closes a stopping Preview Build; set while its game ends. */
  const previewCloseRef = useRef<(() => void) | null>(null);
  const previewDiagnosticsRef = useRef<SessionReportEntry[]>([]);

  const finishPreviewPresentation = useCallback(() => {
    previewClosingRef.current = true;
    previewAssetHostRef.current?.dispose();
    previewAssetHostRef.current = null;
    previewFilesRef.current = null;
    previewTraceByteBudgetRef.current = undefined;
    const close = () => {
      window.clearTimeout(timeout);
      previewCloseRef.current = null;
      previewSaveHostRef.current?.dispose();
      previewSaveHostRef.current = null;
      setPreviewOpen(false);
      setPreviewPhase(null);
      setPreviewError(null);
      setPreviewCanCancel(true);
      setPlayOpen(false);
      setSessionPlayScene(null);
      window.setTimeout(() => {
        previewClosingRef.current = false;
        const diagnostics = previewDiagnosticsRef.current;
        previewDiagnosticsRef.current = [];
        if (diagnostics.length > 0) {
          showPreviewReport(diagnostics);
        }
      }, 100);
    };
    // The game's end (Event On End, its saves) runs in the frame: the frame and its save host stay until the player says
    // it is over, or for a little longer than the player waits for a worker that never does.
    const timeout = window.setTimeout(() => previewCloseRef.current?.(), GAME_PAGE_STOP_TIMEOUT_MS);
    previewCloseRef.current = close;
    const player = previewIframeRef.current?.contentWindow;
    player?.postMessage({ type: PREVIEW_STOP_MESSAGE }, previewOriginRef.current);
    if (!player || !previewRunningRef.current) close();
    previewRunningRef.current = false;
  }, [setPlayOpen, setSessionPlayScene, showPreviewReport]);

  const closePreview = useCallback(() => {
    if (sessionTicketRef.current?.mode === "preview") void sessionOwner.stop(sessionTicketRef.current);
  }, [sessionOwner, sessionTicketRef]);

  const registerPreviewBeforeStop = useCallback((beforeStop: () => Promise<void>) => {
    const ticket = sessionTicketRef.current;
    if (!ticket || ticket.mode !== "preview") return () => {};
    const attached = sessionOwner.setBeforeStop(ticket, async () => { await beforeStop(); return true; });
    return () => { if (attached) sessionOwner.setBeforeStop(ticket, async () => true); };
  }, [sessionOwner, sessionTicketRef]);

  const sendPreviewPack = useCallback(() => {
    const files = previewFilesRef.current;
    const frame = previewIframeRef.current?.contentWindow;
    const traceByteBudget = previewTraceByteBudgetRef.current;
    const handoff = { files, closing: previewClosingRef.current };
    if (!canSendPreviewPack(handoff) || !frame || traceByteBudget === undefined) {
      return;
    }
    try {
      previewAssetHostRef.current?.dispose();
      previewAssetHostRef.current = createPreviewAssetServer({
        files: handoff.files,
        send: (message, transfer) => frame.postMessage(message, previewOriginRef.current, transfer),
      });
      frame.postMessage(previewPackFromFiles(handoff.files, traceByteBudget), previewOriginRef.current);
    } catch (error) {
      setPreviewError(
        `Preview Build could not send the game data: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, []);

  // Closing the project ends a Preview Build preparation: the request it holds is no longer current.
  useEffect(() => {
    if (projectOpen) return;
    previewRequestRef.current += 1;
    setPreviewOpen(false);
    setPreviewPhase(null);
  }, [projectOpen]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isExpectedPreviewMessage(
        event,
        previewIframeRef.current?.contentWindow,
        previewOriginRef.current,
      )) return;
      if (previewAssetHostRef.current?.receive(event.data)) return;
      previewSaveHostRef.current?.receive(event);
      if (event.data?.type === PREVIEW_STOPPED_MESSAGE) {
        previewCloseRef.current?.();
        return;
      }
      if (event.data?.type === PREVIEW_RESTARTING_MESSAGE) {
        // No page listens until the new one has loaded, so a Stop waits for no answer.
        previewRunningRef.current = false;
        return;
      }
      if (event.data?.type === PREVIEW_READY_MESSAGE) {
        previewRunningRef.current = true;
        lifecycle.sync();
        return;
      }
      // The player asks once its listener exists, which removes the race
      // between iframe `load` and the player module evaluating.
      if (isPreviewRequestPackMessage(event.data)) {
        sendPreviewPack();
        return;
      }
      if (isPreviewErrorMessage(event.data)) {
        setPreviewError(event.data.message);
        appendLog(`Preview Build failed: ${event.data.message}`);
        return;
      }
      if (!isPreviewDiagnosticsMessage(event.data)) return;
      previewDiagnosticsRef.current = sessionEntriesFromPreviewDiagnostics(event.data.diagnostics);
    };
    const lifecycle = attachPreviewLifecycle(() => {
      if (previewClosingRef.current || previewOriginRef.current !== window.location.origin) return null;
      const frame = previewIframeRef.current?.contentWindow;
      try {
        return frame && frame.location.origin === window.location.origin ? frame : null;
      } catch {
        return null;
      }
    });
    window.addEventListener("message", onMessage);
    return () => {
      previewAssetHostRef.current?.dispose();
      previewAssetHostRef.current = null;
      previewSaveHostRef.current?.dispose();
      previewSaveHostRef.current = null;
      lifecycle.dispose();
      window.removeEventListener("message", onMessage);
    };
  }, [appendLog, sendPreviewPack]);

  const requestPreviewBuild = useCallback(async (saveConfirmed = false) => {
    if (!sessionOwner.canStart() || preparingRef.current) return;
    // An editor operation holds the documents (a Pull until its files are reloaded): the content is about to change.
    const authoring = getAuthoringLock();
    if (authoring.readOnly) {
      appendLog(`Preview Build did not start: ${authoring.reason}.`);
      // Shown where Preview Build was pressed, with what to do; Retry presses it again.
      setPreviewFailure({ reason: readOnlyRefusal(authoring.reason), phase: null });
      return;
    }
    // Read at call time (see playRequestInputsRef); shadows the render values.
    const {
      assetRegistry,
      dirtyDocuments,
      unsavedAssets,
      projectDirty,
      projectDocument,
      openPlaySceneGuid,
      openPlaySceneDocumentId,
    } = playRequestInputsRef.current;
    const effectiveStartup = resolvePreviewStartupGuid({
      playFromScene,
      openSceneGuid: openPlaySceneGuid,
      startupSceneGuid: projectDocument?.settings.startupSceneGuid ?? null,
    });
    const asset = effectiveStartup
      ? assetRegistry?.getByGuid(effectiveStartup)
      : undefined;
    if (!effectiveStartup || asset?.header.type !== "Scene") {
      setStartupAlertOpen(true);
      return;
    }
    setPreviewFailure(null);
    // Never-saved new assets count too: Preview Build plays saved files only.
    const dirtyNames = unsavedWorkLabels({ dirtyDocuments, unsavedAssets, projectDirty });
    const needsSave = dirtyNames.length > 0;
    if (needsSave && !saveConfirmed) {
      setUnsavedPrompt({
        dirtyNames,
        previewBuild: true,
      });
      return;
    }
    const ticket = sessionOwner.begin("preview");
    if (!ticket) return;
    sessionTicketRef.current = ticket;
    sessionSourceDocumentRef.current = playFromScene ? openPlaySceneDocumentId : null;
    const requestId = ++previewRequestRef.current;
    const isCurrentRequest = () => previewRequestRef.current === requestId && sessionOwner.isCurrent(ticket);
    let phase: PreviewPreparePhase = "Saving";
    const enter = (next: PreviewPreparePhase) => {
      phase = next;
      setPreviewPhase(next);
    };
    const fail = (message: string) => {
      const reason = message || "Preview Build could not prepare the game.";
      setPreviewFailure({ reason, phase });
      appendLog(`Preview Build failed: ${reason}`);
    };
    previewClosingRef.current = false;
    previewRunningRef.current = false;
    preparingRef.current = true;
    setPreparing(true);
    setPreviewCanCancel(true);
    enter("Saving");
    try {
      if (needsSave) {
        const outcome = await saveAll("preview");
        if (!isCurrentRequest()) return;
        // As Play: documents someone else has locked are named in Save Failed.
        if (outcome !== "saved") return;
      }
      if (!isCurrentRequest()) return;
      await prepareSaveGameConfiguration({
        projectId: playRequestInputsRef.current.projectGuid,
        settings: projectDocument?.settings.saveGame,
        loadDefinition: loadSaveGameDefinition,
      });
      if (!isCurrentRequest()) return;
      enter("Collecting Assets");
      const playerFiles = await loadPlayerDistFiles();
      if (!isCurrentRequest()) return;
      const packed = await exportGameArtifact({
        // Preview Build plays the web game in the editor's own page.
        platform: "web",
        previewBuild: true,
        playerFiles,
        startupSceneGuid: effectiveStartup,
        onPhase: (next) => {
          if (isCurrentRequest()) enter(next);
        },
      });
      if (!isCurrentRequest()) return;
      if (isErr(packed)) {
        if (packed.error === MISSING_STARTUP_SCENE_MESSAGE) {
          setStartupAlertOpen(true);
        } else {
          fail(packed.error);
        }
        return;
      }
      for (const warning of packed.value.warnings) {
        appendLog(`Preview Build warning: ${warning}`);
      }
      const previewTarget = previewTargetFromSrc(playerPreviewSrc(Date.now()), window.location.href);
      previewFilesRef.current = packed.value.files;
      previewTraceByteBudgetRef.current = traceByteBudget;
      setPreviewCanCancel(false);
      enter("Launching");
      if (!await releaseSceneViewports(ticket) || !isCurrentRequest()) {
        // A failed release ended the session, so the request is no longer current; it still reports why.
        const { error } = sessionOwner.getSnapshot();
        if (previewRequestRef.current === requestId && sessionOwner.owns(ticket) && error) {
          previewFilesRef.current = null;
          fail(`A Scene Viewport was not released. Reload the editor before starting another session. ${error}`);
        }
        return;
      }
      setEncodeQueuePauseReason("play", true);
      setPlayOpen(true);
      setPreviewError(null);
      previewOriginRef.current = previewTarget.origin;
      previewSaveHostRef.current?.dispose();
      const previewProjectId = playRequestInputsRef.current.projectGuid;
      previewSaveHostRef.current = previewProjectId ? createPreviewSaveStorageHost(createSaveGameStorage(), previewProjectId, {
        source: () => previewIframeRef.current?.contentWindow,
        origin: () => previewOriginRef.current,
        send: (message) => previewIframeRef.current?.contentWindow?.postMessage(message, previewOriginRef.current),
      }) : null;
      setPreviewSrc(previewTarget.src);
      sessionOwner.attach(ticket, () => {
        // The iframe owns a separate Engine. Its passive unmount callback
        // confirms browsing-context destruction; a timer does not.
        const frame = previewIframeRef.current;
        const released = new Promise<{ textureCountAfter: number; textureLeak: boolean; quarantined: boolean }>((resolve) => {
          const detached = () => resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false });
          if (!frame?.isConnected) detached();
          else previewReleaseRef.current = detached;
        });
        finishPreviewPresentation();
        return {
          diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
          released,
          runtimeMode: "in-process", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
        };
      });
      setPreviewOpen(true);
    } catch (error) {
      if (isCurrentRequest()) {
        previewFilesRef.current = null;
        fail(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (previewRequestRef.current === requestId) {
        setPreviewPhase(null);
        if (sessionOwner.owns(ticket)) {
          preparingRef.current = false;
          setPreparing(false);
          if (sessionOwner.getSnapshot().lifecycle === "preparing") void sessionOwner.stop(ticket);
        }
      }
    }
  }, [
    appendLog,
    traceByteBudget,
    playFromScene,
    sessionOwner,
    finishPreviewPresentation,
    loadSaveGameDefinition,
    playRequestInputsRef,
    saveAll,
    getAuthoringLock,
    exportGameArtifact,
    preparingRef,
    sessionSourceDocumentRef,
    sessionTicketRef,
    setPlayOpen,
    setPreparing,
    setStartupAlertOpen,
    setUnsavedPrompt,
    releaseSceneViewports,
  ]);

  const cancelPreviewPreparation = useCallback(() => {
    previewRequestRef.current += 1;
    void sessionOwner.stop(sessionTicketRef.current ?? undefined);
    setPreviewPhase(null);
    setPreviewFailure(null);
    preparingRef.current = false;
    setPreparing(false);
  }, [preparingRef, sessionOwner, sessionTicketRef, setPreparing]);

  // The overlay calls this once its iframe has unmounted, which settles the session's release.
  const onPreviewDetached = useCallback(() => {
    previewReleaseRef.current?.();
    previewReleaseRef.current = null;
  }, []);

  return {
    previewOpen,
    previewSrc,
    previewIframeRef,
    previewError,
    previewPhase,
    previewFailure,
    previewCanCancel,
    closePreview,
    registerPreviewBeforeStop,
    requestPreviewBuild,
    cancelPreviewPreparation,
    onPreviewDetached,
  };
}
