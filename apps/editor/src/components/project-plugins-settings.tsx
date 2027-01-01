import { useMemo, useRef, useState } from "react";
import { OctagonAlertIcon } from "lucide-react";
import { LabelHint, NamePromptDialog, SelectableText, PhosphorPuzzlePieceIcon } from "@haptic/editor-kit";
import type { PluginDescriptor } from "@haptic/assets";
import { hostImportAccept, isMobilePlatform, pickImportFiles } from "@haptic/vfs";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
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
import { documentKindForAssetType, type ExecuteScriptAsset } from "@haptic/core";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
} from "../context/document-context";
import {
  inboundRefsFromOtherRoots,
  isHpluginFile,
  pluginDependencyStatus,
  pluginEnableNeedsConfirm,
  pluginRootId,
} from "../lib/plugin-ui";
import { isBuiltInPlugin, resolveDescriptorEnabled } from "@haptic/assets";
import { resolvePluginIcon } from "../lib/plugin-icons";
import { BundledPluginsNotice } from "./bundled-plugins-notice";
import { PluginExportDialog } from "./plugin-export-dialog";
import { ExecuteScriptImportDialog } from "./execute-script-import-dialog";
import { settingReset } from "../lib/setting-reset";
import { assertFilesChangeable } from "../lib/file-change-refusal";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";

const SHOW_PLUGIN_CONTENT_HINT = "Hiding plugin folders in the Content Browser keeps their assets available.";

function maturityLabels(plugin: PluginDescriptor) {
  return [
    ...(plugin.settings.experimental ? ["Experimental"] : []),
    ...(plugin.settings.beta ? ["Beta"] : []),
  ];
}

/** `onDocumentOpened` runs once **Open** has opened a plugin's settings document, so the settings screen can uncover it. */
export function ProjectPluginsSettings({ onDocumentOpened }: { onDocumentOpened?: () => void } = {}) {
  const {
    getAuthoringLock,
    getOpenDocuments,
    updateProjectSettings,
    applyPluginOverrides,
    createProjectPlugin,
    deleteProjectPlugin,
    exportPlugin,
    importPlugin,
    openDocument,
    setShowPluginContent,
  } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const {
    pluginDescriptors,
    pluginDiagnostics,
    assetRegistry,
    showPluginContent,
  } = useRegistryState();
  const [newOpen, setNewOpen] = useState(false);
  const [exportTarget, setExportTarget] = useState<PluginDescriptor | null>(null);
  /** What the last export did, until something else is done here. */
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [confirmEnable, setConfirmEnable] = useState<PluginDescriptor | null>(
    null,
  );
  const [confirmDisable, setConfirmDisable] = useState<{
    plugin: PluginDescriptor;
    names: string[];
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PluginDescriptor | null>(
    null,
  );
  const [importConflict, setImportConflict] = useState<{
    displayName: string;
    bytes: Uint8Array;
  } | null>(null);
  /** A plugin whose Execute Script waits for the user, with the Keep / Replace choice already made. */
  const [importReview, setImportReview] = useState<{
    assets: ExecuteScriptAsset[];
    bytes: Uint8Array;
    decision?: "keep" | "replace";
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [operationError, setOperationError] = useState<{ message: string; retry: () => void } | null>(null);

  const run = async (label: string, action: () => Promise<unknown>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(label);
    setOperationError(null);
    setExportNotice(null);
    try {
      await action();
    } catch (error) {
      setOperationError({
        message: error instanceof Error ? error.message : String(error),
        retry: () => { void run(label, action); },
      });
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  };

  const overrides = projectDocument?.settings.pluginOverrides ?? {};

  const rows = useMemo(
    () =>
      // Built-in Engine Content is not a plugin to switch: it is always on and is not listed.
      pluginDescriptors.filter((plugin) => !isBuiltInPlugin(plugin)).map((plugin) => {
        const enabled = resolveDescriptorEnabled(
          plugin,
          overrides[plugin.pluginGuid]?.enabled,
        );
        return { plugin, enabled };
      }),
    [overrides, pluginDescriptors],
  );

  const setEnabled = async (plugin: PluginDescriptor, enabled: boolean) => {
    // The setting would be refused after the plugin had mounted or unmounted.
    assertFilesChangeable(getAuthoringLock());
    const next = {
      ...overrides,
      [plugin.pluginGuid]: { enabled },
    };
    // Mount/unmount before flipping project settings so Content Browser roots
    // never resolve as enabled while the registry root is still missing.
    await applyPluginOverrides(next);
    updateProjectSettings({ pluginOverrides: next });
  };

  const requestEnableChange = (plugin: PluginDescriptor, enabled: boolean) => {
    if (enabled && pluginEnableNeedsConfirm(plugin.settings)) {
      setConfirmEnable(plugin);
      return;
    }
    if (!enabled && assetRegistry) {
      const inbound = inboundRefsFromOtherRoots(assetRegistry, getOpenDocuments(), pluginRootId(plugin.pluginGuid));
      if (inbound.length > 0) {
        setConfirmDisable({
          plugin,
          names: inbound.map((entry) => entry.name),
        });
        return;
      }
    }
    void run(enabled ? "Enabling Plugin" : "Disabling Plugin", () => setEnabled(plugin, enabled));
  };

  const runImport = async (
    bytes: Uint8Array,
    decision?: "keep" | "replace",
    allowExecuteScript = false,
  ) => {
    const result = await importPlugin(bytes, decision, { allowExecuteScript });
    if (result.status === "conflict") {
      setImportConflict({
        displayName: result.incoming.settings.displayName,
        bytes,
      });
      return;
    }
    setImportConflict(null);
    // Nothing was written: the plugin installs only once its Execute Script is confirmed.
    if (result.status === "executeScript") setImportReview({ assets: result.assets, bytes, decision });
  };

  const handleImportClick = async () => {
    if (isMobilePlatform()) {
      await run("Importing Plugin", async () => {
      const files = await pickImportFiles({
        multiple: false,
        accept: ".hplugin",
      });
      const file =
        files.find((entry) => isHpluginFile(entry.name)) ?? files[0];
      if (file) await runImport(file.bytes);
      });
      return;
    }
    importInputRef.current?.click();
  };

  return (
    <FieldGroup data-testid="settings-plugins-panel">
      <SettingsSection id="contentBrowser" title="Content Browser">
        <SettingsField name="Show Plugin Content" orientation="horizontal" reset={settingReset(showPluginContent, false, setShowPluginContent)}>
          <LabelHint hint={SHOW_PLUGIN_CONTENT_HINT}>
            <FieldLabel htmlFor="settings-show-plugin-content">
              Show Plugin Content
            </FieldLabel>
          </LabelHint>
          <Switch
            id="settings-show-plugin-content"
            aria-describedby="settings-show-plugin-content-description"
            checked={showPluginContent}
            onCheckedChange={(checked) =>
              setShowPluginContent(checked === true)
            }
            data-testid="settings-show-plugin-content"
            aria-label="Show Plugin Content"
          />
          <FieldDescription id="settings-show-plugin-content-description" className="sr-only">
            {SHOW_PLUGIN_CONTENT_HINT}
          </FieldDescription>
        </SettingsField>
      </SettingsSection>
      <SettingsSection id="installed" title="Installed Plugins">
        <div className="settings-row flex flex-col gap-2">
        <BundledPluginsNotice />
        {pending || exportNotice ? <p role="status" className="text-sm text-muted-foreground">{pending ? `${pending}…` : exportNotice}</p> : null}
        {operationError ? (
          <Alert variant="destructive">
            <AlertTitle>Plugin Action Failed</AlertTitle>
            <AlertDescription>
              {operationError.message}
              <Button variant="outline" size="sm" className="mt-2 w-fit" disabled={Boolean(pending)} onClick={operationError.retry}>Retry</Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {rows.map(({ plugin, enabled }) => {
          const maturity = maturityLabels(plugin);
          const Icon = resolvePluginIcon(plugin.settings.iconKey) ?? PhosphorPuzzlePieceIcon;
          const status = pluginDependencyStatus(
            plugin.pluginGuid,
            pluginDiagnostics,
          );
          const warnings = pluginDiagnostics.filter((diagnostic) =>
            diagnostic.pluginGuid === plugin.pluginGuid && diagnostic.severity === "warning",
          );
          return (
            <Field
              key={plugin.pluginGuid}
              className="rounded-md border border-border p-3"
              data-testid={`settings-plugin-row-${plugin.pluginGuid}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {plugin.settings.displayName}
                    </span>
                    <Icon
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <Badge
                      variant="outline"
                      data-testid={`settings-plugin-source-${plugin.pluginGuid}`}
                    >
                      {plugin.source === "engine" ? "Engine" : "Project"}
                    </Badge>
                    {maturity.map((label) => (
                      <Badge key={label} variant="secondary">{label}</Badge>
                    ))}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    v{plugin.settings.version}
                    {status !== "ok" ? ` (${status})` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Switch
                    checked={enabled}
                    disabled={Boolean(pending)}
                    onCheckedChange={(checked) =>
                      requestEnableChange(plugin, checked === true)
                    }
                    data-testid={`settings-plugin-enable-${plugin.pluginGuid}`}
                    aria-label={`Enable ${plugin.settings.displayName}`}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-[var(--chrome-row,28px)]"
                    data-testid={`settings-plugin-open-${plugin.pluginGuid}`}
                    disabled={Boolean(pending)}
                    onClick={() => {
                      const kind = documentKindForAssetType("PluginSettings");
                      if (!kind) return;
                      void openDocument({
                        kind,
                        path: plugin.settingsPath,
                        label: plugin.settings.displayName,
                      }).then(onDocumentOpened);
                    }}
                  >
                    Open
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-[var(--chrome-row,28px)]"
                    data-testid={`settings-plugin-export-${plugin.pluginGuid}`}
                    disabled={Boolean(pending)}
                    onClick={() => setExportTarget(plugin)}
                  >
                    Export
                  </Button>
                  {plugin.source === "project" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-[var(--chrome-row,28px)]"
                      data-testid={`settings-plugin-delete-${plugin.pluginGuid}`}
                      disabled={Boolean(pending)}
                      onClick={() => setConfirmDelete(plugin)}
                    >
                      Delete
                    </Button>
                  ) : null}
                </div>
              </div>
              {warnings.length > 0 ? (
                <FieldDescription>
                  <SelectableText>Warning: {warnings.map((warning) => warning.message).join(" ")}</SelectableText>
                </FieldDescription>
              ) : null}
            </Field>
          );
        })}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-[var(--chrome-row,28px)] w-fit"
            data-testid="settings-plugin-new"
            id="settings-plugin-new"
            disabled={Boolean(pending)}
            onClick={() => setNewOpen(true)}
          >
            New Plugin
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-[var(--chrome-row,28px)] w-fit"
            data-testid="settings-plugin-import"
            id="settings-plugin-import"
            disabled={Boolean(pending)}
            onClick={() => void handleImportClick()}
          >
            Import Plugin
          </Button>
        </div>
        <input
          ref={importInputRef}
          type="file"
          // iPadOS Safari opens this input too, and greys out `.hplugin` behind a filter.
          accept={hostImportAccept(".hplugin,application/zip")}
          className="hidden"
          data-testid="import-plugin-input"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void run("Importing Plugin", async () => runImport(new Uint8Array(await file.arrayBuffer())));
          }}
        />
        </div>
      </SettingsSection>
      {exportTarget ? (
        <PluginExportDialog
          plugin={exportTarget}
          onClose={(text) => {
            setExportTarget(null);
            setExportNotice(text ?? null);
          }}
          exportPlugin={exportPlugin}
        />
      ) : null}
      <NamePromptDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="New Plugin"
        label="Display Name"
        confirmLabel="Create"
        data-testid="settings-plugin-new-dialog"
        onSubmit={(name) => {
          // A new plugin is switched on, as its folder is only in the Content Browser while it is; Retry creates it once.
          let created: PluginDescriptor | undefined;
          void run("Creating Plugin", async () => {
            created ??= await createProjectPlugin(name);
            await setEnabled(created, true);
          });
        }}
      />
      <AlertDialog
        open={Boolean(confirmEnable)}
        onOpenChange={(open) => {
          if (!open) setConfirmEnable(null);
        }}
      >
        <AlertDialogContent data-testid="settings-plugin-experimental-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {`Enable ${confirmEnable ? maturityLabels(confirmEnable).join(" / ") : "Experimental"} Plugin`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmEnable && pluginEnableNeedsConfirm(confirmEnable.settings)
                ? ` ${confirmEnable.settings.displayName} is marked ${maturityLabels(confirmEnable).join(" and ")}.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmEnable) void run("Enabling Plugin", () => setEnabled(confirmEnable, true));
                setConfirmEnable(null);
              }}
            >
              Enable
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(confirmDisable)}
        onOpenChange={(open) => {
          if (!open) setConfirmDisable(null);
        }}
      >
        <AlertDialogContent data-testid="settings-plugin-disable-refs-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Disable Plugin</AlertDialogTitle>
            <AlertDialogDescription>
              Other assets still reference this plugin:{" "}
              {confirmDisable?.names.join(", ")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDisable) {
                  const plugin = confirmDisable.plugin;
                  void run("Disabling Plugin", () => setEnabled(plugin, false));
                }
                setConfirmDisable(null);
              }}
            >
              Disable
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
      >
        <AlertDialogContent
          variant="destructive"
          data-testid="settings-plugin-delete-dialog"
        >
          <AlertDialogHeader>
            <AlertDialogMedia>
              <OctagonAlertIcon />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete Plugin</AlertDialogTitle>
            <AlertDialogDescription>
              Permanently delete {confirmDelete?.settings.displayName} from
              disk. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="settings-plugin-delete-confirm"
              onClick={() => {
                if (!confirmDelete) return;
                const guid = confirmDelete.pluginGuid;
                void run("Deleting Plugin", async () => {
                  await deleteProjectPlugin(guid);
                  const next = { ...overrides };
                  delete next[guid];
                  updateProjectSettings({ pluginOverrides: next });
                });
                setConfirmDelete(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(importConflict)}
        onOpenChange={(open) => {
          if (!open) setImportConflict(null);
        }}
      >
        <AlertDialogContent data-testid="settings-plugin-import-conflict">
          <AlertDialogHeader>
            <AlertDialogTitle>Plugin Already Installed</AlertDialogTitle>
            <AlertDialogDescription>
              {importConflict?.displayName} is already in this project at the
              same version. Keep the existing plugin or replace it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(pending)} data-testid="settings-plugin-import-keep">
              Keep
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="settings-plugin-import-replace"
              disabled={Boolean(pending)}
              onClick={() => {
                if (!importConflict) return;
                const bytes = importConflict.bytes;
                setImportConflict(null);
                void run("Replacing Plugin", () => runImport(bytes, "replace"));
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ExecuteScriptImportDialog
        assets={importReview?.assets ?? null}
        onCancel={() => setImportReview(null)}
        onConfirm={() => {
          if (!importReview) return;
          const { bytes, decision } = importReview;
          setImportReview(null);
          void run("Importing Plugin", () => runImport(bytes, decision, true));
        }}
      />
    </FieldGroup>
  );
}
