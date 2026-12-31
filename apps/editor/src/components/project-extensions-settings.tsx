import { useRef, useState, useSyncExternalStore } from "react";
import { EXTENSIONS_DIR, type ExtensionCodeFile, type ExtensionDescriptor } from "@haptic/assets";
import { NamePromptDialog } from "@haptic/editor-kit";
import { pickImportFiles } from "@haptic/vfs";
import { Button } from "@haptic/ui/components/button";
import { Badge } from "@haptic/ui/components/badge";
import { Switch } from "@haptic/ui/components/switch";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@haptic/ui/components/alert-dialog";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
} from "../context/document-context";
import type { EditorExtensionCommandDescriptor } from "../lib/editor-extension-host";
import { resolvePluginIcon } from "../lib/plugin-icons";
import { assetsUsingExtension } from "../lib/plugin-ui";
import { assertFilesChangeable } from "../lib/file-change-refusal";
import { ExtensionCommandDialog, ExtensionEditorDialog, ExtensionExportDialog } from "./project-extension-dialogs";
import { SettingsSection } from "./settings-section";
import { ProjectTrustField } from "./project-trust-field";

export function ProjectExtensionsSettings() {
  const { getAuthoringLock, updateProjectSettings, getOpenDocuments, closeDocumentsForPaths, followReplacedFolder } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const { extensionService: service, assetRegistry } = useRegistryState();
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  const [newOpen, setNewOpen] = useState(false);
  const [enableTarget, setEnableTarget] = useState<ExtensionDescriptor | null>(null);
  /** An extension being turned off while `users`, the names of assets outside it, still need it. */
  const [disableTarget, setDisableTarget] = useState<{ entry: ExtensionDescriptor; users: string[] } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExtensionDescriptor | null>(null);
  const [exportTarget, setExportTarget] = useState<ExtensionDescriptor | null>(null);
  /** What the last export did, until something else is done here. */
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ entry: ExtensionDescriptor; files: ExtensionCodeFile[] } | null>(null);
  const [command, setCommand] = useState<EditorExtensionCommandDescriptor | null>(null);
  const [conflict, setConflict] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  /** After a replacement: the content folder's assets the imported version does not have. */
  const [keptAssets, setKeptAssets] = useState<string[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; retry(): void } | null>(null);
  const pendingRef = useRef(false);
  const overrides = projectDocument?.settings.extensionOverrides ?? {};

  const run = async (label: string, action: () => Promise<void>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(label);
    setError(null);
    setKeptAssets([]);
    setExportNotice(null);
    try { await action(); }
    catch (cause) { setError({ message: cause instanceof Error ? cause.message : String(cause), retry: () => { void run(label, action); } }); }
    finally { pendingRef.current = false; setPending(null); }
  };
  // Each change below is refused before its first step while the project is read-only: its Project Settings would not follow.
  const setEnabled = async (entry: ExtensionDescriptor, enabled: boolean) => {
    assertFilesChangeable(getAuthoringLock());
    const next = { ...service.getOverrides(), [entry.extensionGuid]: { enabled } };
    await service.refresh(next);
    updateProjectSettings({ extensionOverrides: next });
  };
  const disable = (entry: ExtensionDescriptor) => void run("Disabling Extension", () => setEnabled(entry, false));
  const requestDisable = (entry: ExtensionDescriptor) => {
    const users = assetRegistry ? assetsUsingExtension(assetRegistry, getOpenDocuments(), entry.extensionGuid) : [];
    if (users.length) setDisableTarget({ entry, users });
    else disable(entry);
  };
  const importArchive = async (bytes: Uint8Array, replace = false) => {
    assertFilesChangeable(getAuthoringLock());
    const result = await service.import(bytes, replace);
    if (result.status === "conflict") { setConflict({ name: result.name, bytes }); return; }
    setConflict(null);
    setKeptAssets(result.keptAssets);
    if (replace) await followReplacedFolder(EXTENSIONS_DIR);
    updateProjectSettings({ extensionOverrides: service.getOverrides() });
  };
  const remove = async (entry: ExtensionDescriptor) => {
    assertFilesChangeable(getAuthoringLock());
    // As for a deleted asset: a tab left open would write its file back into the deleted folder.
    closeDocumentsForPaths(getOpenDocuments().map((doc) => doc.ref.path).filter((path) => path.startsWith(`${entry.folderPath}/`)));
    await service.remove(entry.extensionGuid);
    updateProjectSettings({ extensionOverrides: service.getOverrides() });
  };
  const edit = async (entry: ExtensionDescriptor) => setEditor({ entry, files: await service.readFiles(entry.extensionGuid) });
  const maturity = enableTarget ? [enableTarget.settings.experimental ? "Experimental" : "", enableTarget.settings.beta ? "Beta" : ""].filter(Boolean).join(" / ") : "";

  return <FieldGroup data-testid="settings-extensions-panel">
    <SettingsSection id="installed" title="Installed Extensions">
      <div className="settings-row flex flex-col gap-2">
      <FieldDescription>TypeScript or JavaScript tools for the editor. An extension with Editor Only off also adds a game library and content to Play and packaged games.</FieldDescription>
      {snapshot.entries.some((entry) => entry.source === "project") ? <ProjectTrustField id="settings-extension-trust" className="" held={snapshot.untrusted} /> : null}
      {pending || exportNotice ? <p role="status">{pending ? `${pending}…` : exportNotice}</p> : null}
      {error ? <Alert variant="destructive"><AlertTitle>Extension Action Failed</AlertTitle><AlertDescription>{error.message}<Button variant="outline" size="sm" disabled={Boolean(pending)} onClick={error.retry}>Retry</Button></AlertDescription></Alert> : null}
      {keptAssets.length > 0 ? <Alert data-testid="settings-extension-kept-assets"><AlertTitle>Assets Kept</AlertTitle><AlertDescription>The imported version does not have these assets. Delete the ones you no longer need in the Content Browser.<ul className="list-disc pl-4">{keptAssets.map((path) => <li key={path}>{path}</li>)}</ul></AlertDescription></Alert> : null}
      {snapshot.diagnostics.length > 0 ? <Alert><AlertTitle>Extension Diagnostics</AlertTitle><AlertDescription><ul className="list-disc pl-4">{snapshot.diagnostics.map((message, index) => <li key={`${index}:${message}`}>{message}</li>)}</ul></AlertDescription></Alert> : null}
      {snapshot.entries.map((entry) => {
        const enabled = !entry.invalid && (overrides[entry.extensionGuid]?.enabled ?? entry.settings.enabledByDefault);
        const commands = entry.invalid ? [] : snapshot.commands.filter((value) => value.extensionId === entry.extensionGuid);
        const Icon = resolvePluginIcon(entry.settings.iconKey);
        return <Field key={entry.extensionGuid} className="rounded-md border border-border p-3" data-testid={`settings-extension-row-${entry.extensionGuid}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
              <span className="font-medium">{entry.settings.displayName}</span>
              <Badge variant="outline">{entry.source === "engine" ? "Engine" : "Project"}</Badge>
              {entry.settings.experimental ? <Badge variant="secondary">Experimental</Badge> : null}
              {entry.settings.beta ? <Badge variant="secondary">Beta</Badge> : null}
              {!entry.invalid && !entry.settings.editorOnly ? <Badge variant="secondary">Gameplay</Badge> : null}
              <span className="text-sm text-muted-foreground">v{entry.settings.version}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {!entry.readOnly ? <Button variant="outline" size="sm" disabled={Boolean(pending || entry.invalid)} aria-label={`Edit ${entry.settings.displayName}`} onClick={() => void run("Opening Extension", () => edit(entry))}>Edit</Button> : null}
              <Button variant="outline" size="sm" disabled={Boolean(pending || entry.invalid)} aria-label={`Export ${entry.settings.displayName}`} onClick={() => setExportTarget(entry)}>Export</Button>
              {!entry.readOnly ? <Button variant="outline" size="sm" disabled={Boolean(pending)} aria-label={`Delete ${entry.settings.displayName}`} onClick={() => setDeleteTarget(entry)}>Delete</Button> : null}
            </div>
          </div>
          {entry.invalid ? <Alert variant="destructive"><AlertTitle>Invalid Extension</AlertTitle><AlertDescription>{entry.invalid}</AlertDescription></Alert> : null}
          {entry.settings.description ? <FieldDescription>{entry.settings.description}</FieldDescription> : null}
          {entry.settings.extensionDependencies.length ? <FieldDescription>Dependencies: {entry.settings.extensionDependencies.map((dependency) => `${snapshot.entries.find((value) => value.extensionGuid === dependency.guid)?.settings.displayName ?? dependency.guid} (${dependency.version || "Any Version"})`).join(", ")}</FieldDescription> : null}
          <Field orientation="horizontal"><FieldContent><FieldLabel htmlFor={`extension-enabled-${entry.extensionGuid}`}>Enable {entry.settings.displayName}</FieldLabel></FieldContent>
            <Switch id={`extension-enabled-${entry.extensionGuid}`} aria-label={`Enable ${entry.settings.displayName}`} checked={enabled} disabled={Boolean(pending || entry.invalid)} onCheckedChange={(checked) => {
              if (checked) setEnableTarget(entry);
              else requestDisable(entry);
            }} />
          </Field>
          {commands.length ? <div className="flex flex-wrap gap-2">{commands.map((value) => <Button key={value.id} variant="outline" size="sm" disabled={Boolean(pending)} onClick={() => setCommand(value)}>{value.title}</Button>)}</div> : null}
        </Field>;
      })}
      {snapshot.entries.length === 0 ? <Empty><EmptyHeader><EmptyTitle>No Extensions</EmptyTitle><EmptyDescription>Create an editor tool or import a .hextension package.</EmptyDescription></EmptyHeader></Empty> : null}
      <div className="flex flex-wrap gap-2">
        <Button id="settings-extension-new" variant="outline" size="sm" disabled={Boolean(pending)} onClick={() => setNewOpen(true)}>New Extension</Button>
        <Button id="settings-extension-import" variant="outline" size="sm" disabled={Boolean(pending)} onClick={() => void run("Importing Extension", async () => { const [file] = await pickImportFiles({ multiple: false, accept: ".hextension" }); if (file) await importArchive(file.bytes); })}>Import Extension</Button>
      </div>
      </div>
    </SettingsSection>
    <NamePromptDialog open={newOpen} onOpenChange={setNewOpen} title="New Extension" label="Display Name" confirmLabel="Create" onSubmit={(name) => void run("Creating Extension", async () => { await edit(await service.create(name)); })} />
    {editor ? <ExtensionEditorDialog entry={editor.entry} entries={snapshot.entries} initialFiles={editor.files} service={service} onClose={() => setEditor(null)} /> : null}
    {command ? <ExtensionCommandDialog command={command} service={service} onClose={() => setCommand(null)} /> : null}
    {exportTarget ? <ExtensionExportDialog entry={exportTarget} service={service} onClose={(text) => { setExportTarget(null); setExportNotice(text ?? null); }} /> : null}
    <AlertDialog open={Boolean(enableTarget)} onOpenChange={(open) => { if (!open) setEnableTarget(null); }}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{`Enable ${maturity ? `${maturity} ` : ""}Extension`}</AlertDialogTitle><AlertDialogDescription>{enableTarget?.settings.displayName}{maturity ? ` is marked ${maturity}` : ""}. Its code runs in the editor and can modify project assets and code{enableTarget && !enableTarget.settings.editorOnly ? ", and its game library runs in Play and packaged games" : ""}. Enable only code you trust.</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { if (enableTarget) { const entry = enableTarget; setEnableTarget(null); void run("Enabling Extension", () => setEnabled(entry, true)); } }}>Enable</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    <AlertDialog open={Boolean(disableTarget)} onOpenChange={(open) => { if (!open) setDisableTarget(null); }}><AlertDialogContent data-testid="settings-extension-disable-refs-dialog">
      <AlertDialogHeader><AlertDialogTitle>Disable Extension</AlertDialogTitle><AlertDialogDescription>Other assets still use {disableTarget?.entry.settings.displayName}: {disableTarget?.users.join(", ")}. Play and exports that need them fail until it is on again.</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { if (disableTarget) { const { entry } = disableTarget; setDisableTarget(null); disable(entry); } }}>Disable</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}><AlertDialogContent variant="destructive">
      <AlertDialogHeader><AlertDialogTitle>Delete Extension</AlertDialogTitle><AlertDialogDescription>Permanently delete {deleteTarget?.settings.displayName} and its package files from this project. Created project assets remain. This cannot be undone.</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => { if (deleteTarget) { const entry = deleteTarget; setDeleteTarget(null); void run("Deleting Extension", () => remove(entry)); } }}>Delete</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    <AlertDialog open={Boolean(conflict)} onOpenChange={(open) => { if (!open) setConflict(null); }}><AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>Extension Already Installed</AlertDialogTitle><AlertDialogDescription>{conflict?.name} is already installed. Importing replaces its code and settings. Assets you added to its content folder stay; those with the same name take the imported version. The imported extension stays disabled until enabled again.</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel><AlertDialogAction onClick={() => { if (conflict) { const bytes = conflict.bytes; setConflict(null); void run("Replacing Extension", () => importArchive(bytes, true)); } }}>Replace</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
  </FieldGroup>;
}
