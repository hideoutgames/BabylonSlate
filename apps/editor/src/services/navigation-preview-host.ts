import type { ModelPayload } from "@haptic/assets";
import type { NavigationPreviewAnswer, NavigationPreviewRequest } from "@haptic/runtime/editor/navigation-preview-worker";

type Build = Extract<NavigationPreviewRequest, { type: "build" }>;

export interface NavigationPreviewHost {
  /** The navmesh a game builds of `input`; null when a newer one was asked for meanwhile. */
  build(input: Build["input"], revisions: Build["revisions"]): Promise<Uint8Array | null>;
  terminate(): void;
}

/** The worker that builds what Show Navmesh draws of a Dynamic NavMesh. `readModel` has what the editor stores of a Model. */
export function createNavigationPreviewHost(
  readModel: (assetGuid: string) => Promise<{ source: Uint8Array; payload: ModelPayload } | null>,
): NavigationPreviewHost {
  const worker = new Worker(new URL("@haptic/runtime/editor/navigation-preview-worker", import.meta.url), { type: "module" });
  const waiting = new Map<number, { resolve: (bytes: Uint8Array | null) => void; reject: (error: Error) => void }>();
  let last = 0, failure: Error | null = null;
  const post = (request: NavigationPreviewRequest) => { worker.postMessage(request); };
  const fail = (error: Error) => {
    failure ??= error;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<NavigationPreviewAnswer>) => {
    if (data.type === "needModel") {
      const { assetGuid, revision } = data;
      void readModel(assetGuid).catch(() => null).then((model) => { post({ type: "model", assetGuid, revision, source: model?.source ?? null, payload: model?.payload ?? null }); });
      return;
    }
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.type === "built") asked?.resolve(data.bytes);
    else asked?.reject(new Error(data.error));
  };
  worker.onerror = (event) => { fail(new Error(event.message || "The worker that builds the NavMesh preview failed.")); };
  return {
    build(input, revisions) {
      if (failure) return Promise.reject(failure);
      const id = ++last;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        post({ type: "build", id, input, revisions });
      });
    },
    terminate() {
      worker.terminate();
      for (const { resolve } of waiting.values()) resolve(null);
      waiting.clear();
    },
  };
}
