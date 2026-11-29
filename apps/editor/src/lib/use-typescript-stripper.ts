import { useEffect, useMemo, useState } from "react";
import { findExecuteTypeScriptNodes, type ScriptBodyTransform } from "@haptic/core";
import { loadTypeScriptStripper } from "./typescript-strip";

/**
 * The Execute TypeScript transform live validation of `document` needs: undefined when it holds no
 * body, `"loading"` until Sucrase has loaded (the caller then reports no body parse result), then the
 * transform. Sucrase loads only once a body is shown.
 */
export function useTypeScriptStripper(document: unknown): ScriptBodyTransform | "loading" | undefined {
  const needed = useMemo(() => findExecuteTypeScriptNodes(document).length > 0, [document]);
  const [loaded, setLoaded] = useState<ScriptBodyTransform | null>(null);
  useEffect(() => {
    if (!needed || loaded) return;
    let live = true;
    loadTypeScriptStripper().then(
      (transform) => { if (live) setLoaded(() => transform); },
      (error: unknown) => console.error("[graph] could not load the TypeScript stripper", error),
    );
    return () => { live = false; };
  }, [needed, loaded]);
  return needed ? (loaded ?? "loading") : undefined;
}
