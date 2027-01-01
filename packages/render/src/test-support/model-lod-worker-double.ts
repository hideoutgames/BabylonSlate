import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { setModelLodWorker } from "../model-lod";
import { simplifyLevels } from "../model-lod-simplify";
import type { ModelLodWorkerReply, ModelLodWorkerRequest } from "../model-lod.worker";

/** Automatic LOD's worker for Node, which has none: the same work (`model-lod.worker.ts`), answered a task later. */
class ModelLodWorkerDouble {
  onmessage: ((event: { data: ModelLodWorkerReply }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate(): void {}
  postMessage({ meshes }: ModelLodWorkerRequest): void {
    void MeshoptSimplifier.ready.then(() => {
      const levels = meshes.map((mesh) => { try { return simplifyLevels(MeshoptSimplifier, mesh); } catch { return []; } });
      this.onmessage?.({ data: { levels } });
    });
  }
}

/** The Babylon test project loads this file (`setupFiles`); a test that stubs `Worker` gets its own. */
setModelLodWorker(() => (typeof Worker === "undefined"
  ? new ModelLodWorkerDouble() as unknown as Worker
  : new Worker(new URL("../model-lod.worker.ts", import.meta.url), { type: "module" })));
