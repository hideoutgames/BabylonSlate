import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GAME_WORKER_STOP_TIMEOUT_MS } from "@haptic/bridge";
import { createEmptyProject } from "@haptic/core";
import { PREVIEW_READY_MESSAGE, PREVIEW_STOPPED_MESSAGE } from "@haptic/exporter";
import { GameSessionOwner, type GameSessionTicket } from "../services/game-session-owner";
import type { PlaySessionResult } from "../services/play-session";
import { usePreviewBuild, type PreviewBuildHost } from "./use-preview-build";

vi.mock("../services/load-player-files", () => ({ loadPlayerDistFiles: async () => new Map() }));
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

/** A Preview Build whose game runs in the page's frame, stopped by the editor. */
async function stoppedPreview() {
  const project = createEmptyProject("Preview");
  project.settings.startupSceneGuid = "scene";
  const host = {
    sessionOwner: new GameSessionOwner<PlaySessionResult>(),
    sessionTicketRef: { current: null as GameSessionTicket | null }, sessionSourceDocumentRef: { current: null }, preparingRef: { current: false },
    playRequestInputsRef: { current: {
      assetRegistry: { getByGuid: () => ({ header: { type: "Scene" } }) }, dirtyDocuments: [], unsavedAssets: [], projectDirty: false,
      projectDocument: project, projectGuid: null, openPlaySceneGuid: null, openPlaySceneDocumentId: null,
    } },
    getAuthoringLock: () => ({ readOnly: false }), saveAll: vi.fn(),
    exportGameArtifact: async () => ({ ok: true, value: { files: new Map(), warnings: [] } }),
    setPreparing: vi.fn(), setPlayOpen: vi.fn(), setSessionPlayScene: vi.fn(), setStartupAlertOpen: vi.fn(), setUnsavedPrompt: vi.fn(),
    appendLog: vi.fn(), showPreviewReport: vi.fn(), loadSaveGameDefinition: async () => null, playFromScene: false,
    traceByteBudget: 1, projectOpen: true, releaseSceneViewports: async () => true,
  } as unknown as PreviewBuildHost;
  const { result } = renderHook(() => usePreviewBuild(host));
  const frame = document.body.appendChild(document.createElement("iframe"));
  result.current.previewIframeRef.current = frame;
  await act(async () => { await result.current.requestPreviewBuild(); });
  const fromPlayer = (type: string) => act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { type }, source: frame.contentWindow, origin: window.location.origin }));
  });
  fromPlayer(PREVIEW_READY_MESSAGE);
  expect(result.current.previewOpen).toBe(true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await act(async () => { result.current.closePreview(); });
  return { result, fromPlayer };
}

it("keeps a stopping Preview Build's frame a second longer than the player gives the game, whose clock starts later", async () => {
  const { result } = await stoppedPreview();
  act(() => { vi.advanceTimersByTime(GAME_WORKER_STOP_TIMEOUT_MS + 999); });
  // The player may still be handing over the last save of an Event On End that took all of its time.
  expect(result.current.previewOpen).toBe(true);
  act(() => { vi.advanceTimersByTime(1); });
  expect(result.current.previewOpen).toBe(false);
});

it("closes a stopping Preview Build as soon as the player says the game has ended", async () => {
  const { result, fromPlayer } = await stoppedPreview();
  expect(result.current.previewOpen).toBe(true);
  fromPlayer(PREVIEW_STOPPED_MESSAGE);
  expect(result.current.previewOpen).toBe(false);
});
