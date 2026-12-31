import { useEffect, useRef, useState, type ReactNode } from "react";
import { OctagonAlertIcon } from "lucide-react";
import type { SaveFileResult } from "@haptic/vfs";
import { Button } from "@haptic/ui/components/button";
import { Badge } from "@haptic/ui/components/badge";
import { Switch } from "@haptic/ui/components/switch";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@haptic/ui/components/alert";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@haptic/ui/components/field";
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
import { savedFileNotice } from "../lib/file-export";
import { resolvePluginIcon } from "../lib/plugin-icons";
import { SettingsSection } from "./settings-section";

export interface EngineLibrarySettingsEntry {
  bundled: boolean;
  enabledByDefault: boolean;
  /** Unreadable entries stay listed so they can be deleted, never exported or enabled. */
  invalid?: string;
  settings: {
    displayName: string;
    iconKey: string | null;
    experimental: boolean;
    beta: boolean;
    version: string;
    description: string;
  };
}

interface EngineLibrary<Entry> {
  list(): Promise<Entry[]>;
  export(guid: string): Promise<Uint8Array>;
  setEnabledByDefault(guid: string, enabled: boolean): Promise<void>;
  remove(guid: string): Promise<void>;
}

/** The open project. With one, a default switch that would change it asks where the change applies. */
export interface EngineLibraryProject<Entry> {
  /** The project's name, or a phrase naming it, for the prompt. */
  name: string;
  /** Whether the project has its copy enabled; false when it has none. */
  isEnabled(guid: string): boolean;
  /** Sentences the prompt adds about the project side, such as a copy to make or references a disable breaks. */
  notes(entry: Entry, enabled: boolean): string[];
  /**
   * Enables or disables it in the project; `archive` gives the package to copy in when the project has none.
   * Resolves false when the person declined the copy (its Execute Script), so nothing else changes.
   */
  setEnabled(guid: string, enabled: boolean, archive: () => Promise<Uint8Array>): Promise<boolean | void>;
}

type EnableScope = "engine" | "project" | "both";

/** Engine Settings page for an app-owned library (Engine Plugins, Engine Extensions) of new-project defaults. */
export function EngineLibrarySettings<Entry extends EngineLibrarySettingsEntry>({
  kind,
  ensureLibrary,
  guidOf,
  save,
  project,
  notice,
}: {
  kind: "Plugin" | "Extension";
  ensureLibrary: () => Promise<EngineLibrary<Entry>>;
  guidOf: (entry: Entry) => string;
  save: (bytes: Uint8Array, displayName: string) => Promise<SaveFileResult>;
  /** Absent while no project is open: the switch then changes only the default. */
  project?: EngineLibraryProject<Entry>;
  /** Shown above the entries, such as why the bundled ones could not be loaded. */
  notice?: ReactNode;
}) {
  const id = kind.toLowerCase();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  /** What the last export did, until something else is done here. */
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Entry | null>(null);
  // The prompt keeps its last change while it animates closed, so its text never blanks.
  const [scopePrompt, setScopePrompt] = useState<{ entry: Entry; enabled: boolean } | null>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void ensureLibrary()
      .then((library) => library.list())
      .then((listed) => {
        if (active) setEntries(listed);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ensureLibrary, loadVersion]);

  const run = async (action: (library: EngineLibrary<Entry>) => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setExportNotice(null);
    try {
      // One library per action: an uncached fallback library re-reads the bundled index.
      const library = await ensureLibrary();
      await action(library);
      setEntries(await library.list());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const setDefault = (entry: Entry, enabled: boolean) => {
    const guid = guidOf(entry);
    // Ask only when the open project would change too; otherwise the switch keeps meaning the default.
    if (project && project.isEnabled(guid) !== enabled) {
      setScopePrompt({ entry, enabled });
      setScopeOpen(true);
      return;
    }
    void run((library) => library.setEnabledByDefault(guid, enabled));
  };

  const applyScope = (scope: EnableScope) => {
    if (!scopePrompt || !project) return;
    const { entry, enabled } = scopePrompt;
    const guid = guidOf(entry);
    setScopeOpen(false);
    void run(async (library) => {
      if (scope !== "engine" && await project.setEnabled(guid, enabled, () => library.export(guid)) === false) return;
      if (scope !== "project") await library.setEnabledByDefault(guid, enabled);
    });
  };

  const promptNotes = scopePrompt && project ? scopeNotes(scopePrompt.entry, scopePrompt.enabled, project) : [];
  const promptVerb = scopePrompt?.enabled ? "Enable" : "Disable";

  return (
    <>
    <SettingsSection id="library" title="Library">
    <div className="settings-row flex flex-col gap-2" data-testid={`engine-${id}s-settings`}>
      <FieldDescription>
        Copied into new projects. Existing projects keep their own copies.
      </FieldDescription>
      {notice}
      {loading ? <p role="status">Loading Engine {kind}s…</p> : null}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Engine {kind} Action Failed</AlertTitle>
          <AlertDescription>
            {error}
            <Button
              variant="outline"
              size="sm"
              className="mt-2 w-fit"
              disabled={busy || loading}
              onClick={() => setLoadVersion((value) => value + 1)}
            >
              Reload
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {exportNotice ? <p role="status" className="text-sm text-muted-foreground">{exportNotice}</p> : null}
      {entries.map((entry) => {
        const guid = guidOf(entry);
        const Icon = resolvePluginIcon(entry.settings.iconKey);
        return (
          <Field
            key={guid}
            className="rounded-md border border-border p-3"
            data-testid={`engine-${id}-row-${guid}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-medium">
                  {entry.settings.displayName}
                </span>
                {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
                <Badge variant="outline">
                  {entry.bundled ? "Bundled" : "User Added"}
                </Badge>
                {entry.settings.experimental ? (
                  <Badge variant="secondary">Experimental</Badge>
                ) : null}
                {entry.settings.beta ? (
                  <Badge variant="secondary">Beta</Badge>
                ) : null}
                <span className="text-sm text-muted-foreground">
                  v{entry.settings.version}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || loading || Boolean(entry.invalid)}
                  onClick={() =>
                    void run(async (library) => {
                      setExportNotice(savedFileNotice(entry.settings.displayName, await save(await library.export(guid), entry.settings.displayName)));
                    })
                  }
                >
                  Export
                </Button>
                {!entry.bundled ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || loading}
                    onClick={() => setConfirmDelete(entry)}
                  >
                    Delete
                  </Button>
                ) : null}
              </div>
            </div>
            {entry.invalid ? (
              <Alert variant="destructive">
                <AlertTitle>Invalid {kind}</AlertTitle>
                <AlertDescription>{entry.invalid}</AlertDescription>
              </Alert>
            ) : null}
            {entry.settings.description ? (
              <FieldDescription>{entry.settings.description}</FieldDescription>
            ) : null}
            <Field orientation="horizontal" className="pt-1">
              <FieldContent>
                {/* The label names the switch (it overrides aria-label), so keep it unique per row. */}
                <FieldLabel htmlFor={`engine-${id}-default-${guid}`}>
                  Enable {entry.settings.displayName} by Default
                </FieldLabel>
              </FieldContent>
              <Switch
                id={`engine-${id}-default-${guid}`}
                aria-label={`Enable ${entry.settings.displayName} by Default`}
                checked={!entry.invalid && entry.enabledByDefault}
                disabled={busy || loading || Boolean(entry.invalid)}
                onCheckedChange={(enabled) => setDefault(entry, enabled === true)}
              />
            </Field>
          </Field>
        );
      })}
      {!loading && !error && entries.length === 0 ? (
        <FieldDescription>
          No Engine {kind}s. Export a project {id} to Engine {kind}s to add
          one.
        </FieldDescription>
      ) : null}
    </div>
    </SettingsSection>
      <AlertDialog
        open={scopeOpen}
        onOpenChange={setScopeOpen}
      >
        <AlertDialogContent data-testid={`engine-${id}-scope-dialog`}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {promptVerb} {scopePrompt?.entry.settings.displayName}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Engine Only changes the default for new projects. Project Only
              changes {project?.name}. Project &amp; Engine changes both.
              {promptNotes.map((note) => ` ${note}`).join("")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="outline" onClick={() => applyScope("engine")}>
              Engine Only
            </AlertDialogAction>
            <AlertDialogAction variant="outline" onClick={() => applyScope("project")}>
              Project Only
            </AlertDialogAction>
            <AlertDialogAction onClick={() => applyScope("both")}>
              Project &amp; Engine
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
        <AlertDialogContent variant="destructive">
          <AlertDialogHeader>
            <AlertDialogMedia>
              <OctagonAlertIcon />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete Engine {kind}</AlertDialogTitle>
            <AlertDialogDescription>
              Delete {confirmDelete?.settings.displayName} from Engine {kind}s?
              Existing projects keep their copies. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (!confirmDelete) return;
                const guid = guidOf(confirmDelete);
                setConfirmDelete(null);
                void run((library) => library.remove(guid));
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function scopeNotes<Entry extends EngineLibrarySettingsEntry>(
  entry: Entry,
  enabled: boolean,
  project: EngineLibraryProject<Entry>,
): string[] {
  const maturity = [entry.settings.experimental ? "Experimental" : "", entry.settings.beta ? "Beta" : ""].filter(Boolean);
  return [
    ...(enabled && maturity.length > 0 ? [`${entry.settings.displayName} is marked ${maturity.join(" and ")}.`] : []),
    ...project.notes(entry, enabled),
  ];
}
