import { engineCommandBus, resolvePixelsPerUnit } from "@haptic/core";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDocumentActions, useProjectState } from "./document-context";
import { useDocumentWorkspace } from "./document-workspace-context";
import { NavBakeDialog } from "../components/nav-bake-dialog";
import {
  navBakeExtras,
  runNavBake,
  waitPaintedFrame,
  type NavBakeGeometry,
  type NavBakePhase,
} from "../lib/nav-bake";
import { navBakeTilemapChains } from "../lib/nav-bake-tilemaps";
import { createNavBakeWorker } from "../services/nav-bake-worker-host";
import {
  navMeshGenerateSettings,
  parseNavMeshActorSettings,
  type NavMeshActorSettings,
  type NavMeshPlane,
} from "@haptic/navigation";
import type { NavBakeCollectExtras } from "@haptic/render";
import type { SerializedScene } from "@haptic/core";
import type { ProjectSceneWriter } from "../services/project-write-admission";
import {
  navMeshAutoBakeProperties,
  registerNavBakeSaveFlush,
} from "../lib/nav-bake-save";

/** The Scene's Viewport as a bake reads it. */
export type NavBakeCollector = {
  /** Whether the Viewport holds the Scene now; one that is closed, or released by Play while hidden, does not. */
  ready: () => boolean;
  collect: (plane: NavMeshPlane, extras?: NavBakeCollectExtras) => NavBakeGeometry;
};

export type NavBakeContextValue = {
  registerCollector: (collector: NavBakeCollector | null) => void;
  startBake: (properties: Record<string, unknown>) => Promise<void>;
  /** The mesh a game builds of the Scene as it is now, for Show Navmesh and stored nowhere; null without any ground. */
  previewDynamic: (properties: Record<string, unknown>, signal: AbortSignal) => Promise<Uint8Array | null>;
  lastBytes: Uint8Array | null;
  baking: boolean;
};

/* eslint-disable react-refresh/only-export-components -- context module */

const NavBakeContext = createContext<NavBakeContextValue | null>(null);

export function NavBakeProvider({ children }: { children: ReactNode }) {
  const { getOpenDocuments, withSceneWrite, collectEditorTilemapContent } =
    useDocumentActions();
  const { projectDocument } = useProjectState();
  const { documentId } = useDocumentWorkspace();
  // Latest inputs for startBake and the Save flush, so neither changes (nor
  // re-registers) on every document edit. Open documents are read when they run.
  const latestRef = useRef({
    getOpenDocuments,
    documentId,
    projectDocument,
    withSceneWrite,
    collectEditorTilemapContent,
  });
  latestRef.current = {
    getOpenDocuments,
    documentId,
    projectDocument,
    withSceneWrite,
    collectEditorTilemapContent,
  };
  const collectorRef = useRef<NavBakeCollector | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // One bake at a time: each owns the dialog, its abort controller and its write.
  const bakeQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [phase, setPhase] = useState<NavBakePhase | null>(null);
  const [cancellable, setCancellable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastBytes, setLastBytes] = useState<Uint8Array | null>(null);

  const registerCollector = useCallback((collector: NavBakeCollector | null) => {
    collectorRef.current = collector;
  }, []);

  /** What a NavMesh with these settings is made from; null while the Scene's Viewport is not loaded. */
  const collect = useCallback(async (scene: SerializedScene, settings: NavMeshActorSettings): Promise<NavBakeGeometry | null> => {
    const { projectDocument, collectEditorTilemapContent } = latestRef.current;
    const extras = await navBakeExtras(settings, async () => {
      const { tilemaps, tilesets } = await collectEditorTilemapContent(scene);
      return navBakeTilemapChains(scene, tilemaps, tilesets, resolvePixelsPerUnit(projectDocument?.settings.twoD.pixelsPerUnit));
    });
    const collector = collectorRef.current;
    return collector?.ready() ? collector.collect(settings.plane, extras) : null;
  }, []);

  const previewDynamic = useCallback(async (properties: Record<string, unknown>, signal: AbortSignal): Promise<Uint8Array | null> => {
    const { getOpenDocuments, documentId } = latestRef.current;
    const scene = getOpenDocuments().find((entry) => entry.id === documentId)?.content as SerializedScene | undefined;
    const geometry = scene ? await collect(scene, parseNavMeshActorSettings(properties)) : null;
    if (signal.aborted || !geometry || geometry.indices.length === 0) return null;
    const worker = createNavBakeWorker();
    const stop = () => { worker.terminate(); };
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await worker.generate({ ...geometry, settings: navMeshGenerateSettings(properties) });
    } finally {
      signal.removeEventListener("abort", stop);
      worker.terminate();
    }
  }, [collect]);

  const startBake = useCallback(
    async (properties: Record<string, unknown>, admittedWriter?: ProjectSceneWriter) => {
      const bake = async ({ writeSceneNavmeshChunk }: ProjectSceneWriter) => {
        const {
          getOpenDocuments,
          documentId,
        } = latestRef.current;
        const doc = getOpenDocuments().find((entry) => entry.id === documentId);
        if (!doc || doc.ref.kind !== "scene" || !doc.content) {
          throw new Error("Open a scene before baking a navmesh.");
        }
        const parsed = parseNavMeshActorSettings(properties);
        const settings = navMeshGenerateSettings(properties);
        const controller = new AbortController();
        abortRef.current = controller;
        setError(null);
        setPhase("showing");
        setCancellable(false);
        const worker = createNavBakeWorker();
        let failed = false;
        try {
          const bytes = await runNavBake({
            waitPaintedFrame,
            collect: () => collect(doc.content as SerializedScene, parsed),
            generate: (input) => worker.generate(input),
            write: async (next) => {
              // The chunk travels with the Scene body as it is now, including
              // edits made while the worker generated.
              const current = latestRef.current
                .getOpenDocuments()
                .find((entry) => entry.id === doc.id);
              await writeSceneNavmeshChunk(
                current?.ref.path ?? doc.ref.path,
                next,
                (current?.content ?? doc.content) as Record<string, unknown>,
              );
              setLastBytes(next);
            },
            settings,
            onPhase: (next) => {
              setPhase(next);
              setCancellable(next === "generating");
            },
            signal: controller.signal,
          });
          setLastBytes(bytes);
        } catch (caught) {
          // Only Cancel aborts: an error that says "aborted" (the bake's own out of memory does) is a failure.
          failed = !controller.signal.aborted;
          if (failed) {
            const message = caught instanceof Error ? caught.message : String(caught);
            setError(message);
            console.error("[nav-bake]", message);
          }
        } finally {
          worker.terminate();
          if (abortRef.current === controller) abortRef.current = null;
          setCancellable(false);
          if (!failed) setPhase(null);
        }
      };
      const run = () =>
        admittedWriter ? bake(admittedWriter) : latestRef.current.withSceneWrite(bake);
      const queued = bakeQueueRef.current.then(run);
      bakeQueueRef.current = queued.catch(() => undefined);
      return queued;
    },
    [collect],
  );

  useEffect(() => {
    return registerNavBakeSaveFlush(async (writer) => {
      const { getOpenDocuments, documentId } = latestRef.current;
      const doc = getOpenDocuments().find((entry) => entry.id === documentId);
      if (!doc || doc.ref.kind !== "scene" || !doc.content) return;
      const scene = doc.content as SerializedScene;
      const autoBakes = navMeshAutoBakeProperties(scene);
      if (autoBakes.length > 0 && !collectorRef.current?.ready()) {
        // As in Script mode, where no Viewport may have been shown: the Scene keeps the navmesh it has.
        engineCommandBus.dispatch({
          type: "log",
          message: `Auto Bake on Save kept the last navmesh of ${doc.ref.label}: its Viewport is not loaded.`,
        });
        return;
      }
      for (const properties of autoBakes) {
        await startBake(properties, writer);
      }
    });
  }, [startBake]);

  const value = useMemo(
    () => ({
      registerCollector,
      startBake,
      previewDynamic,
      lastBytes,
      baking: phase !== null,
    }),
    [lastBytes, phase, previewDynamic, registerCollector, startBake],
  );

  return (
    <NavBakeContext.Provider value={value}>
      {children}
      {phase || error ? (
        <NavBakeDialog
          open
          phase={phase ?? "writing"}
          cancellable={cancellable && !error}
          error={error}
          onCancel={() => abortRef.current?.abort()}
          onDismiss={
            error
              ? () => {
                  setError(null);
                  setPhase(null);
                }
              : undefined
          }
        />
      ) : null}
    </NavBakeContext.Provider>
  );
}

export function useOptionalNavBake(): NavBakeContextValue | null {
  return useContext(NavBakeContext);
}
