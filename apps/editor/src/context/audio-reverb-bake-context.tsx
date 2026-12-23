import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  bakeAudioReverb,
  type AudioReverbGeometry,
} from "@haptic/assets";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
} from "./document-context";
import { usePlayDiagnosticsActions } from "./play-context";
import { playSceneLibraryPaths } from "../lib/plugin-ui";
import {
  collectAudioReverbFlushScenes,
  createAudioReverbBakeController,
  createOpenSceneBakeScheduler,
  registerAudioReverbSaveFlush,
  sceneFromDocument,
  staticAudioGeometryFingerprint,
  type AudioReverbBakeController,
} from "../lib/audio-reverb-bake";
import {
  createAudioReverbWorker,
  type AudioReverbWorkerHost,
} from "../services/audio-reverb-worker-host";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";

const SCENE_KINDS = ["scene"] as const;

/** Concurrent bake workers, leaving a core for the editor's main thread. */
function audioReverbBakeSlots(): number {
  if (typeof Worker === "undefined") return 1;
  const cores = typeof navigator === "undefined" ? 0 : navigator.hardwareConcurrency || 0;
  return Math.max(1, cores - 1);
}

/**
 * Each bake gets its own worker, stopped when the bake settles or is aborted
 * (timed out or superseded), so a stopped bake stops computing.
 */
function createBakeFn(live: Set<AudioReverbWorkerHost>): (
  geometry: AudioReverbGeometry,
  signal: AbortSignal,
) => Promise<Uint8Array> {
  if (typeof Worker === "undefined") {
    return async (geometry) => bakeAudioReverb(geometry);
  }
  return async (geometry, signal) => {
    let host: AudioReverbWorkerHost;
    try {
      host = createAudioReverbWorker();
    } catch {
      return bakeAudioReverb(geometry);
    }
    live.add(host);
    try {
      return await host.bake(geometry, signal);
    } finally {
      live.delete(host);
      host.terminate();
    }
  };
}

export function AudioReverbBakeProvider({ children }: { children: ReactNode }) {
  const { writeSceneAudioReverbChunk, stageSceneAudioReverb, withSceneWrite, loadAssetDocument } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const { assetRegistry } = useRegistryState();
  const { appendLog } = usePlayDiagnosticsActions();
  // Only Scene edits can change static audio geometry.
  const sceneDocuments = useOpenDocumentsOfKinds(SCENE_KINDS);
  const controllerRef = useRef<AudioReverbBakeController | null>(null);
  // The bake controller and Save flush outlive renders and read these when
  // they run. Updated after commit, never during render.
  const latest = {
    write: writeSceneAudioReverbChunk,
    stage: stageSceneAudioReverb,
    withSceneWrite,
    loadAssetDocument,
    projectDocument,
    assetRegistry,
    appendLog,
  };
  const latestRef = useRef(latest);
  useLayoutEffect(() => {
    latestRef.current = latest;
  });

  const scheduler = useRef<ReturnType<typeof createOpenSceneBakeScheduler> | null>(null);
  // Scene edits replace the document content, so an unchanged Scene keeps its
  // object and its fingerprint while other open Scenes change.
  const fingerprintByContent = useRef(new WeakMap<object, string>());

  useEffect(() => {
    const workers = new Set<AudioReverbWorkerHost>();
    const onDiagnostic = ({ message }: { message: string }) => latestRef.current.appendLog(message);
    const controller = createAudioReverbBakeController({
      bake: createBakeFn(workers),
      bakeSlots: audioReverbBakeSlots(),
      withWrite: work => latestRef.current.withSceneWrite(writer => work(entry =>
        writer.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload))),
      write: async (entry) => {
        await latestRef.current.write(entry.path, entry.bytes, entry.payload);
      },
      onDiagnostic,
    });
    controllerRef.current = controller;
    // Opened Scenes bake into memory only, for Play, through a controller of their own: the file controller's
    // results are what it wrote, so a Save still bakes and writes the Scene's chunk.
    const staging = createAudioReverbBakeController({
      bake: createBakeFn(workers),
      write: async (entry) => latestRef.current.stage(entry.path, entry.bytes, entry.payload),
      onDiagnostic,
    });
    scheduler.current = createOpenSceneBakeScheduler({
      opened: (path, scene) => staging.schedule(path, scene),
      edited: (path, scene) => controller.schedule(path, scene),
    });
    registerAudioReverbSaveFlush(async (persistedScenes, writer) => {
      const write = writer ? (entry: import("../lib/audio-reverb-bake").AudioReverbBakeWrite) =>
        writer.writeSceneAudioReverbChunk(entry.path, entry.bytes, entry.payload) : undefined;
      if (persistedScenes) return controller.flushAll(persistedScenes, write);
      const { projectDocument, assetRegistry } = latestRef.current;
      const paths = playSceneLibraryPaths(
        projectDocument?.scenes ?? [],
        assetRegistry?.list() ?? [],
      );
      const { scenes } = await collectAudioReverbFlushScenes({
        paths,
        load: (path) => latestRef.current.loadAssetDocument("scene", path),
      });
      return controller.flushAll(scenes, write);
    });
    return () => {
      registerAudioReverbSaveFlush(null);
      controller.dispose();
      staging.dispose();
      for (const worker of [...workers]) worker.terminate();
      workers.clear();
      controllerRef.current = null;
      scheduler.current = null;
    };
  }, []);

  // Opening a Scene bakes into memory; only edits bake for its file.
  useEffect(() => {
    scheduler.current?.update(sceneDocuments.flatMap((doc) => {
      const scene = sceneFromDocument(doc.content);
      if (!scene) return [];
      let fingerprint = fingerprintByContent.current.get(scene);
      if (fingerprint === undefined) {
        fingerprint = staticAudioGeometryFingerprint(scene);
        fingerprintByContent.current.set(scene, fingerprint);
      }
      return [{ path: doc.ref.path, scene, fingerprint }];
    }));
  }, [sceneDocuments]);

  return children;
}
