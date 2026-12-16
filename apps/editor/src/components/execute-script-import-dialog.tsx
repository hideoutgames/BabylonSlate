import { TablerCodeIcon } from "@haptic/editor-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { assetTypeLabel, type ExecuteScriptAsset } from "@haptic/core";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";

/** An asset the dialog lists; `plugin` names the plugin it comes from, when the batch spans plugins. */
export type ExecuteScriptReviewAsset = ExecuteScriptAsset & { plugin?: string };

export type ExecuteScriptImportDialogProps = {
  /** The assets of the batch that hold Execute Script; the dialog is open while there are any. */
  assets: readonly ExecuteScriptReviewAsset[] | null;
  /**
   * `import` (default): Import or Cancel, which imports nothing. `newProject`: a New Project's library
   * plugins, Include or Create Without, which creates the project without them.
   */
  purpose?: "import" | "newProject";
  /**
   * `newProject` only: whether the new project starts trusted on this computer (one created from
   * scratch), so the included code runs at Play; a project from a template waits for trust.
   */
  newProjectTrusted?: boolean;
  /** Extra classes for the dialog, such as a theme or a layer above the launcher's loading card. */
  className?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

/** "1 node", "3 nodes", or "Code" for a Code asset's source. */
function scriptCountLabel(asset: ExecuteScriptReviewAsset): string {
  const nodes = asset.nodes.filter((node) => node.kind !== "code").length;
  const code = asset.nodes.some((node) => node.kind === "code");
  const parts = [...(code ? ["Code"] : []), ...(nodes > 0 ? [nodes === 1 ? "1 node" : `${nodes} nodes`] : [])];
  return parts.join(", ");
}

/**
 * Discloses scripts before anything is written: Code assets and Execute Script nodes in what an
 * import brings in (Content Browser files, ZIPs and drops, or a `.hplugin`), or in the Engine Plugins
 * a New Project would copy. One dialog per batch, listing each asset with what it holds; View shows
 * its full source, read-only.
 */
export function ExecuteScriptImportDialog({
  assets, purpose = "import", newProjectTrusted = false, className, onConfirm, onCancel,
}: ExecuteScriptImportDialogProps) {
  const list = assets ?? [];
  const newProject = purpose === "newProject";
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (list.length === 0) setShown(null);
  }, [list.length]);
  return (
    <AlertDialog open={list.length > 0} onOpenChange={(open) => { if (!open) onCancel(); }}>
      <AlertDialogContent variant="warning" className={cn("data-[size=default]:sm:max-w-md", className)} data-testid="execute-script-import-dialog">
        <AlertDialogHeader>
          <AlertDialogMedia>
            <TablerCodeIcon />
          </AlertDialogMedia>
          <AlertDialogTitle>{newProject ? "Include Scripts?" : "Import Scripts?"}</AlertDialogTitle>
          {newProject ? (
            <AlertDialogDescription>
              Engine Plugins from your library contain Code assets or Execute Script nodes. Their code runs without a
              sandbox, with the same access as the game, when the project plays or is packaged. Include them only if you
              trust where they came from; otherwise the project is created without them.{" "}
              {newProjectTrusted
                ? "The new project is trusted on this computer, so this code runs when you press Play."
                : "A project made from a template is not trusted, so this code runs only once you trust the project."}
            </AlertDialogDescription>
          ) : (
            <AlertDialogDescription>
              {list.length === 1 ? "This asset contains" : "These assets contain"} code: Code assets or Execute Script
              nodes. Their code runs without a sandbox, with the same access as the game, when the project plays or is
              packaged. Import only if you trust where {list.length === 1 ? "it" : "they"} came from.
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <ul className="max-h-60 divide-y overflow-y-auto overscroll-y-contain rounded-md border bg-muted/30 text-sm"
          data-testid="execute-script-import-list">
          {list.map((asset, index) => {
            const key = `${asset.guid}:${index}`;
            const open = shown === key;
            return (
              <li key={key} className="flex flex-col px-3 py-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate" title={asset.path ?? asset.name}>
                    {asset.name} <span className="text-muted-foreground">({assetTypeLabel(asset.type)}){asset.plugin ? ` in ${asset.plugin}` : ""}</span>
                  </span>
                  <span className="flex shrink-0 items-baseline gap-2 text-xs text-muted-foreground tabular-nums">
                    {scriptCountLabel(asset)}
                    <Button type="button" variant="link" size="xs" className="h-auto p-0" aria-expanded={open}
                      onClick={() => setShown(open ? null : key)} data-testid="execute-script-import-view">
                      {open ? "Hide" : "View"}
                    </Button>
                  </span>
                </div>
                {open ? (
                  <div className="mt-1 flex flex-col gap-1" data-testid="execute-script-import-source">
                    {asset.nodes.map((node, nodeIndex) => (
                      <pre key={`${node.nodeId}:${nodeIndex}`} className="m-0 max-h-40 overflow-auto rounded-sm border bg-background px-2 py-1 font-mono text-xs leading-5 whitespace-pre select-text"
                        aria-label={node.kind === "code" ? `${asset.name} Code` : `${asset.name} Execute Script${node.functionName ? ` in ${node.functionName}` : ""}`}>
                        {node.body}
                      </pre>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="execute-script-import-cancel">{newProject ? "Create Without" : "Cancel"}</AlertDialogCancel>
          <AlertDialogAction data-testid="execute-script-import-confirm" onClick={onConfirm}>
            {newProject ? "Include" : "Import"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The question an import or New Project waits on: `review(assets)` shows the dialog and resolves true for
 * Import or Include, false for Cancel or Create Without. A newer question cancels the one still open, and
 * the host unmounting (its panel closed, the project closed) answers false, so a waiting import always
 * settles and writes nothing.
 */
export function useExecuteScriptReview(): {
  assets: ExecuteScriptReviewAsset[] | null;
  review: (assets: ExecuteScriptReviewAsset[]) => Promise<boolean>;
  answer: (confirmed: boolean) => void;
} {
  const [assets, setAssets] = useState<ExecuteScriptReviewAsset[] | null>(null);
  const answerRef = useRef<((confirmed: boolean) => void) | null>(null);
  const answer = useCallback((confirmed: boolean) => {
    const resolve = answerRef.current;
    answerRef.current = null;
    setAssets(null);
    resolve?.(confirmed);
  }, []);
  const review = useCallback((next: ExecuteScriptReviewAsset[]) => new Promise<boolean>((resolve) => {
    answerRef.current?.(false);
    answerRef.current = resolve;
    setAssets(next);
  }), []);
  useEffect(() => () => {
    const resolve = answerRef.current;
    answerRef.current = null;
    resolve?.(false);
  }, []);
  return { assets, review, answer };
}
