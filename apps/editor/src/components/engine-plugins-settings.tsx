import { useMemo, useState } from "react";
import type { ExecuteScriptAsset } from "@haptic/core";
import { resolveDescriptorEnabled } from "@haptic/assets";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
} from "../context/document-context";
import {
  ensureEnginePluginLibrary,
  type EnginePluginEntry,
} from "../lib/engine-plugin-library";
import { savePluginArchive } from "../lib/plugin-download";
import { inboundRefsFromOtherRoots, pluginRootId } from "../lib/plugin-ui";
import { BundledPluginsNotice } from "./bundled-plugins-notice";
import { EngineLibrarySettings, type EngineLibraryProject } from "./engine-library-settings";
import { ExecuteScriptImportDialog, useExecuteScriptReview } from "./execute-script-import-dialog";

const pluginGuidOf = (entry: EnginePluginEntry) => entry.pluginGuid;

/** The open project's side of an Engine Plugin: its copy (a project copy or the bundled fallback) and enable override. */
function usePluginProject(
  confirmExecuteScript: (assets: ExecuteScriptAsset[]) => Promise<boolean>,
): EngineLibraryProject<EnginePluginEntry> | undefined {
  const { projectDocument, projectName } = useProjectState();
  const { getOpenDocuments, updateProjectSettings, applyPluginOverrides, importPlugin } = useDocumentActions();
  const { pluginDescriptors, assetRegistry } = useRegistryState();
  return useMemo(() => {
    if (!projectDocument) return undefined;
    const name = projectName ?? "the open project";
    const overrides = projectDocument.settings.pluginOverrides ?? {};
    const find = (guid: string) => pluginDescriptors.find((plugin) => plugin.pluginGuid === guid);
    return {
      name,
      isEnabled: (guid) => {
        const plugin = find(guid);
        return Boolean(plugin && resolveDescriptorEnabled(plugin, overrides[guid]?.enabled));
      },
      notes: (entry, enabled) => {
        if (enabled) return find(entry.pluginGuid) ? [] : [`It is not in ${name} yet, so a project choice copies it in.`];
        const inbound = assetRegistry
          ? inboundRefsFromOtherRoots(assetRegistry, getOpenDocuments(), pluginRootId(entry.pluginGuid))
          : [];
        return inbound.length > 0
          ? [`Other assets in ${name} still reference it: ${inbound.map((asset) => asset.name).join(", ")}.`]
          : [];
      },
      setEnabled: async (guid, enabled, archive) => {
        let target = guid;
        if (!find(guid)) {
          if (!enabled) return;
          // Only content bundled with Haptic copies in unasked. Whether an entry is bundled comes from where the library
          // reads it (the app's own catalog), never from the archive; any other entry discloses its Execute Script.
          const bundled = (await (await ensureEnginePluginLibrary()).list()).some((entry) => entry.pluginGuid === guid && entry.bundled);
          const bytes = await archive();
          let result = await importPlugin(bytes, undefined, { allowExecuteScript: bundled });
          if (result.status === "executeScript") {
            if (!await confirmExecuteScript(result.assets)) return false;
            result = await importPlugin(bytes, undefined, { allowExecuteScript: true });
          }
          if (result.status !== "imported") {
            const existing = result.status === "conflict" ? result.incoming.settings.displayName : guid;
            throw new Error(`${name} already has a plugin named ${existing}. Import this one in Project Settings > Plugins to replace it.`);
          }
          target = result.descriptor.pluginGuid;
        }
        const next = { ...overrides, [target]: { enabled } };
        // Mount or unmount first so Content Browser roots never resolve as enabled before they exist.
        await applyPluginOverrides(next);
        updateProjectSettings({ pluginOverrides: next });
      },
    };
  }, [applyPluginOverrides, assetRegistry, confirmExecuteScript, getOpenDocuments, importPlugin, pluginDescriptors, projectDocument, projectName, updateProjectSettings]);
}

export function EnginePluginsSettings() {
  const { assets, review, answer } = useExecuteScriptReview();
  const project = usePluginProject(review);
  // Lists the library again once a retry loads the bundled plugins.
  const [listing, setListing] = useState(0);
  return (
    <>
      <EngineLibrarySettings
        key={listing}
        notice={<BundledPluginsNotice onLoaded={() => setListing((value) => value + 1)} />}
        kind="Plugin"
        ensureLibrary={ensureEnginePluginLibrary}
        guidOf={pluginGuidOf}
        save={savePluginArchive}
        project={project}
      />
      <ExecuteScriptImportDialog assets={assets} onConfirm={() => answer(true)} onCancel={() => answer(false)} />
    </>
  );
}
