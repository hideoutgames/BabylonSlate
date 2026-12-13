import { useState, useSyncExternalStore } from "react";
import { OctagonAlertIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { useDocumentActions, useProjectState } from "../context/document-context";
import { getEnginePluginCatalogProblem, subscribeEnginePluginCatalogProblem } from "../lib/engine-plugins";
import { retryBundledEnginePlugins } from "../lib/engine-plugin-library";

/** Why the bundled plugins could not be loaded, or null while they load. */
function useBundledPluginsProblem(): string | null {
  return useSyncExternalStore(subscribeEnginePluginCatalogProblem, getEnginePluginCatalogProblem);
}

/**
 * Shown while the plugins bundled with Haptic cannot be loaded: why, and **Retry**. A retry that loads them copies
 * the ones the open project has not been given into it, then calls `onLoaded`.
 */
export function BundledPluginsNotice({ onLoaded }: { onLoaded?: () => void }) {
  const problem = useBundledPluginsProblem();
  const { projectDocument } = useProjectState();
  const { repairBundledPlugins, updateProjectSettings } = useDocumentActions();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  if (!problem && !retryError) return null;

  const retry = async () => {
    setRetrying(true);
    setRetryError(null);
    try {
      if (await retryBundledEnginePlugins()) return;
      if (projectDocument) {
        const record = await repairBundledPlugins(projectDocument.settings.bundledPlugins);
        if (record) updateProjectSettings({ bundledPlugins: record });
      }
      onLoaded?.();
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : String(error));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <Alert variant="destructive" data-testid="bundled-plugins-unavailable">
      <OctagonAlertIcon aria-hidden />
      <AlertTitle>Bundled Plugins Could Not Be Loaded</AlertTitle>
      <AlertDescription>
        <span className="break-words">{retryError ?? problem}</span>
        <Button
          variant="outline"
          size="sm"
          className="mt-2 w-fit"
          disabled={retrying}
          onClick={() => void retry()}
          data-testid="bundled-plugins-retry"
        >
          Retry
        </Button>
      </AlertDescription>
    </Alert>
  );
}
