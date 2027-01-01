import { lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isChromeDocumentId } from "@haptic/core";
import { flushTextDrafts } from "@haptic/editor-kit";
import { setProjectCloseRequestHandler, type ProjectCloseAnswer } from "@haptic/vfs";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { EditorChromeBar } from "../components/editor-chrome-bar";
import { EditorStatusBar } from "../components/editor-status-bar";
import { DocumentWorkspace } from "../components/document-workspace";
import { ExternalChangeDialogs } from "../components/external-change-dialogs";
import { ProjectFolderMissingNotice } from "../components/project-folder-missing-notice";
import { SaveFailedDialog } from "../components/save-failed-dialog";
import { JournalPausedNotice } from "../components/journal-paused-notice";
import { ProjectTakenNotice } from "../components/project-taken-notice";
import { SourceControlActionsProvider } from "../components/source-control-actions";
import { ProjectSettingsOpenerProvider } from "../components/project-settings-opener";
import { ColorPalettesHost } from "../components/color-palettes-host";
import {
  useDocumentActions,
  useActiveDocumentId,
  useOpenDocumentTabs,
  useEditorShellState,
  useSaveState,
} from "../context/document-context";
import { AssetOpenDocumentsProvider } from "../context/asset-open-provider";
import { AssetThumbnailDocumentsProvider } from "../context/asset-thumbnail-provider";
import { AssetCreateDocumentsProvider } from "../context/asset-create-provider";
import { TagDocumentsProvider } from "../context/tag-documents-provider";
import { GraphPinDefaultsProvider } from "../context/graph-pin-defaults-provider";
import { BreakpointsProvider } from "../context/breakpoints-context";
import { WatchesProvider } from "../context/watches-context";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { useAuthoringLock } from "../lib/use-authoring-lock";
import { useLayoutWrites } from "../lib/use-layout-writes";
import { PlayProvider, usePlay } from "../context/play-context";
import { KeybindProvider } from "../context/keybind-context";
import { DocumentationProvider } from "../context/documentation-provider";
import { ProjectSearchProvider, useProjectSearch } from "../context/project-search-context";
import { useValidation, ValidationProvider } from "../context/validation-context";
import { MaterialRenderControlProvider } from "../context/material-render-control-context";
import { EditorUtilityRuntime } from "../components/editor-utility-runtime";
import { EditorToolsProvider } from "../context/editor-tools-context";
import { EditorExtensionsRuntime } from "../components/editor-extensions-runtime";
import { ExtensionCommandHost } from "../components/extension-commands";
import { ModelThumbnailCaptureHost } from "../components/model-thumbnail-capture-host";
import { TestAudioHostStats } from "../lib/test-audio-host-stats";
import { TestParticleHostStats } from "../lib/test-particle-host-stats";
import { profileRegion } from "../lib/render-profile";
import { useRetainedValue } from "../lib/use-retained-value";
import {
  shouldPromptBeforeUnload,
  unsavedWorkCount,
  unsavedWorkLabels,
} from "../lib/dirty-document-prompts";
import { tabCloseRequest } from "../lib/tab-close-request";

// Test builds only (`?gallery` needs test mode), so production editor builds
// never load the gallery's chunk; the app route's Suspense covers the load.
const ComponentGallery = lazy(() =>
  import("../components/component-gallery").then((module) => ({ default: module.ComponentGallery })),
);

function PromptList({ items, "data-testid": testId }: { items: string[]; "data-testid"?: string }) {
  return (
    <ul className="max-h-48 divide-y overflow-y-auto overscroll-y-contain rounded-md border bg-muted/30 text-sm" data-testid={testId}>
      {items.map((item, index) => (
        // Two documents can share a name.
        <li key={index} className="min-w-0 truncate px-3 py-1.5" title={item}>
          {item}
        </li>
      ))}
    </ul>
  );
}

function DirtyCloseDialog({
  dirtyNames,
  open,
  onSave,
  onDiscard,
  onCancel,
  saving,
  saveError,
  askedByOtherTab = false,
}: {
  dirtyNames: string[];
  open: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
  saving: boolean;
  /** Why the last Save All here failed; the documents listed are still unsaved. */
  saveError: string | null;
  /** The close was asked for by another tab that wants to open this project. */
  askedByOtherTab?: boolean;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogContent data-testid="dirty-close-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Unsaved Documents</AlertDialogTitle>
          <AlertDialogDescription>
            {askedByOtherTab ? "Another tab asked to open this project. " : ""}
            Save changes to these documents before closing?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <PromptList items={dirtyNames} />
        {saveError !== null ? (
          <Alert variant="destructive" data-testid="dirty-save-error">
            <AlertTitle>Save Failed</AlertTitle>
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="dirty-cancel">
            Cancel
          </AlertDialogCancel>
          <Button
            variant="secondary"
            data-testid="dirty-discard"
            onClick={onDiscard}
            disabled={saving}
          >
            Discard
          </Button>
          <AlertDialogAction data-testid="dirty-save" onClick={onSave} disabled={saving}>
            {saving ? "Saving…" : "Save All"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type CloseError = { title: string; message: string };

function CloseErrorDialog({
  error,
  onDismiss,
}: {
  error: CloseError | null;
  onDismiss: () => void;
}) {
  // Kept while the dialog fades out.
  const shown = useRetainedValue<CloseError | null>(error, null);
  return (
    <AlertDialog
      open={error !== null}
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
    >
      <AlertDialogContent data-testid="close-error-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{shown?.title}</AlertDialogTitle>
          <AlertDialogDescription>{shown?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction data-testid="close-error-ok" onClick={onDismiss}>
            OK
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const projectCloseError = (message: string): CloseError => ({ title: "Could Not Close Project", message });

const SESSION_KEPT_PROJECT_OPEN =
  "The running Play or Simulate session did not stop, so the project stays open.";

/**
 * The recovery choice, asked before editing starts: a modal, so no edit or
 * save lands on a document before its unsaved edits from the last session are
 * recovered or discarded (recovered edits replay onto the saved files). When
 * Recover still finds documents changed since the project opened (an
 * open-time update, or a save), it asks before replacing them; and it says so
 * when the last session's records could not be read.
 */
function RecoveryDialog() {
  const { keepRecovery, dismissRecovery, dismissRecoveryNotice } = useDocumentActions();
  const { recoveryAvailable, recoveryDocuments, recoveryNotice } = useEditorShellState();
  const [discarding, setDiscarding] = useState(false);
  if (recoveryNotice?.kind === "unreadable") {
    return (
      <AlertDialog open>
        <AlertDialogContent data-testid="recovery-unreadable">
          <AlertDialogHeader>
            <AlertDialogTitle>Unsaved Edits Could Not Be Read</AlertDialogTitle>
            <AlertDialogDescription>
              The last session closed before saving, and the edits it recorded could not be read, so they were discarded. Your saved files are unchanged.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction data-testid="recovery-unreadable-ok" onClick={dismissRecoveryNotice}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  if (!recoveryAvailable) return null;
  if (recoveryNotice?.kind === "changed") {
    return (
      <AlertDialog open>
        <AlertDialogContent data-testid="recovery-changed">
          <AlertDialogHeader>
            <AlertDialogTitle>Replace Changes Since Opening?</AlertDialogTitle>
            <AlertDialogDescription>
              These documents changed after the project opened. Recovering replaces their unsaved changes with the recovered edits; a document saved since then can't be recovered, and its edits from the last session are discarded.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <PromptList items={recoveryNotice.documents} data-testid="recovery-changed-documents" />
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="recovery-cancel" onClick={dismissRecoveryNotice}>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="recovery-replace-changed" onClick={() => keepRecovery({ replaceChanged: true })}>
              Recover Edits
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  return (
    <AlertDialog open>
      <AlertDialogContent data-testid="recovery-prompt">
        <AlertDialogHeader>
          <AlertDialogTitle>Recover Unsaved Edits?</AlertDialogTitle>
          <AlertDialogDescription>
            The last session closed before these edits were saved. Edits to saved assets are restored. Assets created but never saved are not restored.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {recoveryDocuments.length > 0 ? <PromptList items={recoveryDocuments} data-testid="recovery-documents" /> : null}
        <AlertDialogFooter>
          <Button
            variant="secondary"
            data-testid="dismiss-journal"
            disabled={discarding}
            onClick={() => {
              setDiscarding(true);
              // A failed clear keeps the journal, so the prompt stays for a retry.
              dismissRecovery()
                .catch((error: unknown) => console.error("[editor] could not discard the recovery journal", error))
                .finally(() => setDiscarding(false));
            }}
          >
            Discard
          </Button>
          <Button data-testid="recover-journal" disabled={discarding} onClick={() => keepRecovery()}>
            Recover Edits
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The chrome bar and the prompts its requests open: unsaved documents and
 * external changes. It subscribes to the dirty lists
 * those prompts show, so EditorLayout and the workspace beside it do not
 * re-render on every edit. Request handlers read open documents when they run.
 */
function EditorChromeAndPrompts() {
  const { dirtyDocuments, unsavedAssets, projectDirty } = useSaveState();
  const { pendingExclusiveScene, externalChangePrompt } = useEditorShellState();
  const {
    setAutoSavePaused,
    closeProject,
    releaseSessionsForProjectClose,
    forceCloseProject,
    saveAll,
    confirmExclusiveSceneOpen,
    cancelExclusiveSceneOpen,
    openDocument,
    closeDocument,
    documentCloseRefusal,
    getOpenDocuments,
    confirmExternalChangeReloadProject,
    confirmExternalChangeReloadDocs,
    dismissExternalChange,
  } = useDocumentActions();
  const { dropSearchResult } = useProjectSearch();
  // A lock that ends while the prompt is open (a Simulation stopping by itself) lets more tabs close: the prompt lists them before Discard takes them.
  useAuthoringLock();
  /** Close Project found unsaved work; the prompt lists it live. */
  const [projectClosePrompt, setProjectClosePrompt] = useState(false);
  const closeRequest = useRef(0);
  const [closeError, setCloseError] = useState<CloseError | null>(null);
  const [savingBeforeClose, setSavingBeforeClose] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** The tabs a close request will close, listed by whichever of them are unsaved. */
  const [pendingTabClose, setPendingTabClose] = useState<string[] | null>(null);


  /**
   * Another tab's request to close this project (to open it there): answered
   * once this tab's own Close Project flow, prompt included, closes the project
   * or keeps it open.
   */
  const closeAskedByTab = useRef<((answer: ProjectCloseAnswer) => void) | null>(null);
  const [askedByOtherTab, setAskedByOtherTab] = useState(false);
  const answerOtherTab = (answer: ProjectCloseAnswer) => {
    const pending = closeAskedByTab.current;
    closeAskedByTab.current = null;
    setAskedByOtherTab(false);
    pending?.(answer);
  };

  /** A failed close keeps the project open; Close Project can be asked again. */
  const reportCloseFailure = (error: unknown) => {
    console.error("[editor] Close Project failed", error);
    setProjectClosePrompt(false);
    setCloseError(projectCloseError(errorMessage(error)));
    answerOtherTab("kept");
  };

  const requestClose = async () => {
    const result = await closeProject();
    if (result.outcome === "unsaved") {
      setProjectClosePrompt(true);
      return;
    }
    setProjectClosePrompt(false);
    if (result.outcome === "refused") setCloseError(projectCloseError(SESSION_KEPT_PROJECT_OPEN));
    answerOtherTab(result.outcome === "closed" ? "closed" : "kept");
  };

  // The handlers read live state through this ref, so registering once is enough.
  const closeForOtherTab = useRef({ requestClose, reportCloseFailure });
  closeForOtherTab.current = { requestClose, reportCloseFailure };
  useEffect(() => {
    const unregister = setProjectCloseRequestHandler(() => new Promise<ProjectCloseAnswer>((resolve) => {
      closeAskedByTab.current = resolve;
      setAskedByOtherTab(true);
      // Best effort: browsers may refuse to bring a background tab forward.
      try { window.focus(); } catch { /* The prompt still waits in this tab. */ }
      const { requestClose: close, reportCloseFailure: report } = closeForOtherTab.current;
      void close().catch(report);
    }));
    return () => {
      unregister();
      // Unmounted with the project closed (or this window gone): the lock tells the other tab.
      closeAskedByTab.current?.("closed");
      closeAskedByTab.current = null;
    };
  }, []);

  /**
   * An authoring lock (a Simulation, or Play stopped in the editor) refuses to
   * close unsaved documents and Scenes; the other tabs still close.
   */
  const closeTabs = (ids: readonly string[]) => {
    let refusal: string | null = null;
    for (const id of ids) {
      try {
        // Changes a Simulation keeps as the close stops it go to the unsaved-changes prompt.
        closeDocument(id, { onUnsaved: () => setPendingTabClose((pending) => [...new Set([...(pending ?? []), id])]) });
      } catch (error) {
        console.error("[editor] document close was refused", error);
        refusal ??= errorMessage(error);
      }
    }
    if (refusal !== null) setCloseError({ title: "Could Not Close Documents", message: refusal });
  };

  const exclusiveDirtyNames = pendingExclusiveScene
    ? dirtyDocuments
        .filter((doc) => doc.ref.kind === "scene")
        .map((doc) => doc.ref.label)
    : [];
  // Listed from the live dirty state, so a save that lands while the prompt is
  // open (an auto-save already running) shortens the list instead of leaving
  // names that Discard no longer discards.
  const promptNames = pendingTabClose
    ? dirtyDocuments.filter((doc) => pendingTabClose.includes(doc.id) && documentCloseRefusal(doc.id) === null).map((doc) => doc.ref.label)
    : projectClosePrompt
      ? unsavedWorkLabels({ dirtyDocuments, unsavedAssets, projectDirty })
      : exclusiveDirtyNames;

  const requestCloseTabs = (ids: readonly string[]) => {
    closeRequest.current += 1;
    const request = tabCloseRequest(ids, getOpenDocuments, documentCloseRefusal);
    if (!request) return;
    if (request.decision === "prompt") setPendingTabClose(request.ids);
    else closeTabs(request.ids);
  };
  const requestCloseDocument = (id: string) => requestCloseTabs([id]);
  const requestCloseAllDocuments = () =>
    requestCloseTabs(getOpenDocuments().filter((doc) => !isChromeDocumentId(doc.id)).map((doc) => doc.id));

  const closePromptOpen =
    projectClosePrompt ||
    pendingExclusiveScene !== null ||
    pendingTabClose !== null;

  // An auto-save under the prompt would save what Discard is about to drop.
  // Cancel resumes it with a new interval; closing the project ends it anyway.
  useEffect(() => {
    if (!closePromptOpen) setSaveError(null);
    setAutoSavePaused(closePromptOpen);
    return () => setAutoSavePaused(false);
  }, [closePromptOpen, setAutoSavePaused]);

  // Everything listed was saved anyway (an auto-save that began before the
  // prompt opened): close, or open the Scene, as if nothing had been unsaved.
  const nothingListed = promptNames.length === 0;
  useEffect(() => {
    if (!nothingListed || savingBeforeClose) return;
    if (pendingTabClose) {
      const tabs = getOpenDocuments().filter((doc) => pendingTabClose.includes(doc.id));
      if (tabs.some((doc) => doc.dirty && documentCloseRefusal(doc.id) === null)) return;
      setPendingTabClose(null);
      closeTabs(tabs.map((doc) => doc.id));
    } else if (projectClosePrompt) {
      setProjectClosePrompt(false);
      void requestClose().catch(reportCloseFailure);
    } else if (pendingExclusiveScene) {
      // The normal open, not Discard: a Scene the replace gate's stop leaves
      // dirty asks again instead of being dropped.
      const ref = pendingExclusiveScene;
      cancelExclusiveSceneOpen();
      void openDocument(ref).catch((error: unknown) => console.error("[editor] could not open the Scene", error));
    }
    // The handlers only read refs and live state, so they need not retrigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nothingListed, savingBeforeClose, pendingTabClose, projectClosePrompt, pendingExclusiveScene]);

  const saveBeforeClose = () => {
    const request = ++closeRequest.current;
    setSavingBeforeClose(true);
    setSaveError(null);
    void (async () => {
      try {
        if (pendingExclusiveScene && !pendingTabClose) {
          await confirmExclusiveSceneOpen("save");
          return;
        }
        // A running session's authoring lock refuses Save All, so it stops
        // only now that the user chose to save, not when the prompt opened.
        if (projectClosePrompt && !await releaseSessionsForProjectClose()) {
          if (request !== closeRequest.current) return;
          setProjectClosePrompt(false);
          setCloseError(projectCloseError(SESSION_KEPT_PROJECT_OPEN));
          answerOtherTab("kept");
          return;
        }
        if (request !== closeRequest.current) return;
        const outcome = await saveAll();
        if (request !== closeRequest.current) return;
        // Documents someone else has locked stay listed here under Save Failed:
        // Discard Changes there lets the close finish.
        if (outcome !== "saved") return;
        if (pendingTabClose) {
          const tabs = getOpenDocuments().filter((doc) => pendingTabClose.includes(doc.id));
          // A successful write can leave newer edits dirty. Keep the
          // request open until those edits are saved or discarded.
          if (tabs.some((doc) => doc.dirty)) {
            setPendingTabClose(tabs.map((doc) => doc.id));
            return;
          }
          setPendingTabClose(null);
          closeTabs(tabs.map((doc) => doc.id));
        } else await requestClose().catch(reportCloseFailure);
      } catch (error) {
        // The documents stay dirty and the prompt stays open to retry or discard.
        console.error("[editor] Save All before closing failed", error);
        if (request === closeRequest.current) setSaveError(errorMessage(error));
      } finally {
        if (request === closeRequest.current) setSavingBeforeClose(false);
      }
    })();
  };

  return (
    <>
      {profileRegion(
        "editor-chrome-bar",
        <EditorChromeBar
          onCloseProject={() => void requestClose().catch(reportCloseFailure)}
          onSaveProject={() => saveAll()}
          onCloseDocument={requestCloseDocument}
          onCloseAllDocuments={requestCloseAllDocuments}
        />,
      )}
      {/* In the shell's flow under the toolbar: it pushes the workspace down, covering no panel. */}
      <ProjectFolderMissingNotice />
      <DirtyCloseDialog
        saving={savingBeforeClose}
        saveError={saveError}
        dirtyNames={promptNames}
        open={closePromptOpen}
        askedByOtherTab={askedByOtherTab && projectClosePrompt}
        onCancel={() => {
          closeRequest.current += 1;
          setSavingBeforeClose(false);
          if (projectClosePrompt) answerOtherTab("kept");
          setProjectClosePrompt(false);
          setPendingTabClose(null);
          // A search result in the Scene that stays closed must not take over when it is opened later.
          if (pendingExclusiveScene) dropSearchResult();
          cancelExclusiveSceneOpen();
        }}
        onDiscard={() => {
          closeRequest.current += 1;
          if (pendingTabClose) {
            setPendingTabClose(null);
            closeTabs(pendingTabClose);
            return;
          }
          if (pendingExclusiveScene) {
            void confirmExclusiveSceneOpen("discard");
            return;
          }
          setProjectClosePrompt(false);
          void forceCloseProject().then((closed) => {
            if (!closed) setCloseError(projectCloseError(SESSION_KEPT_PROJECT_OPEN));
            answerOtherTab(closed ? "closed" : "kept");
          }, reportCloseFailure);
        }}
        onSave={saveBeforeClose}
      />
      <CloseErrorDialog error={closeError} onDismiss={() => setCloseError(null)} />
      <ProjectTakenNotice onCloseProject={() => void requestClose().catch(reportCloseFailure)} />
      <SaveFailedDialog />
      <ExternalChangeDialogs
        prompt={externalChangePrompt}
        onReloadProject={() => {
          void confirmExternalChangeReloadProject();
        }}
        onReloadDocs={(paths) => {
          void confirmExternalChangeReloadDocs(paths);
        }}
        onKeepEdits={dismissExternalChange}
        onDismiss={dismissExternalChange}
      />
    </>
  );
}

/** Browser leave protection and the dirty count while anything is unsaved. */
function UnsavedChangesGuard() {
  const { dirtyDocuments, unsavedAssets, projectDirty } = useSaveState();
  const work = { dirtyDocuments, unsavedAssets, projectDirty };
  const unsaved = unsavedWorkCount(work);
  const prompt = shouldPromptBeforeUnload(work);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // Text still being typed commits first, so leaving with only that unsaved still asks.
      const typed = flushTextDrafts();
      if (!prompt && !typed) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [prompt]);

  return (
    <span className="sr-only" data-testid="dirty-count">
      {unsaved}
    </span>
  );
}

/**
 * Subscribes to no document state: edits re-render only the children that
 * read documents themselves, not this frame or the workspace mount.
 */
function EditorLayout() {
  return (
    <div className="safe-frame flex h-full min-h-0 flex-col overflow-clip bg-background text-foreground">
      <ProjectSettingsOpenerProvider>
        {/* Below the opener, so a picker's palette menu can open Project Settings; every picker is below it. */}
        <ColorPalettesHost>
          <SourceControlActionsProvider>
            <EditorChromeAndPrompts />
            <RecoveryDialog />
            <JournalPausedNotice />
            <main className="flex min-h-0 flex-1 flex-col">
              {profileRegion("document-workspace", <DocumentWorkspace />)}
            </main>
            {profileRegion("editor-status-bar", <EditorStatusBar />)}
          </SourceControlActionsProvider>
        </ColorPalettesHost>
      </ProjectSettingsOpenerProvider>
      <UnsavedChangesGuard />
    </div>
  );
}

/** Keeps `layout.json`'s open tabs and remembered editor cameras current between saves. */
function LayoutWriter() {
  useLayoutWrites();
  return null;
}

function PlayAwareKeybinds({ children }: { children: ReactNode }) {
  const { playing } = usePlay();
  return <KeybindProvider suspended={playing}>{children}</KeybindProvider>;
}

function DocumentValidationProvider({ children }: { children: ReactNode }) {
  const activeDocumentId = useActiveDocumentId();
  // Each open document keeps its Compiler Results; a closed one's are dropped.
  const openDocuments = useOpenDocumentTabs();
  const openDocumentIds = useMemo(() => openDocuments.map((doc) => doc.id), [openDocuments]);
  return (
    <ValidationProvider scopeKey={activeDocumentId ?? undefined} retainScopeKeys={openDocumentIds}>
      <SavedGraphProblems />
      {children}
    </ValidationProvider>
  );
}

/** Lists what Compile on Save, a Preview Build and an export find on the open graphs. Compile and Play list theirs. */
function SavedGraphProblems() {
  const { subscribeDocumentIdentity, subscribeGraphChecks } = useDocumentActions();
  const { moveDocument, revealDiagnostics } = useValidation();
  useEffect(() => subscribeDocumentIdentity((event) => {
    if (event.type === "repathed") moveDocument(event.oldId, event.newId);
  }), [moveDocument, subscribeDocumentIdentity]);
  useEffect(() => subscribeGraphChecks(revealDiagnostics), [revealDiagnostics, subscribeGraphChecks]);
  return null;
}

export default function EditorRoute({
  gallery = false,
}: {
  gallery?: boolean;
}) {
  // A stable action: document edits do not re-render this route.
  const { subscribeDocumentIdentity } = useDocumentActions();
  // Homepage is the only way into a project and closing one returns there,
  // so this route (and the session view state it owns) mounts once per project.
  return profileRegion(
    "editor-route",
    <EditorSessionStateProvider
      subscribeDocumentIdentity={subscribeDocumentIdentity}
    >
      <AssetOpenDocumentsProvider>
        <AssetThumbnailDocumentsProvider>
          <AssetCreateDocumentsProvider>
            <TagDocumentsProvider>
              <GraphPinDefaultsProvider>
                <DocumentValidationProvider>
                  <BreakpointsProvider>
                    <WatchesProvider>
                      <PlayProvider>
                        <MaterialRenderControlProvider>
                          <EditorToolsProvider>
                            <EditorUtilityRuntime />
                            <LayoutWriter />
                            <EditorExtensionsRuntime />
                            <TestAudioHostStats />
                            <TestParticleHostStats />
                            <ModelThumbnailCaptureHost />
                            <ProjectSearchProvider>
                              <ExtensionCommandHost>
                                <PlayAwareKeybinds>
                                  <DocumentationProvider>
                                    {gallery
                                      ? <ComponentGallery />
                                      : profileRegion("editor-layout", <EditorLayout />)}
                                  </DocumentationProvider>
                                </PlayAwareKeybinds>
                              </ExtensionCommandHost>
                            </ProjectSearchProvider>
                          </EditorToolsProvider>
                        </MaterialRenderControlProvider>
                      </PlayProvider>
                    </WatchesProvider>
                  </BreakpointsProvider>
                </DocumentValidationProvider>
              </GraphPinDefaultsProvider>
            </TagDocumentsProvider>
          </AssetCreateDocumentsProvider>
        </AssetThumbnailDocumentsProvider>
      </AssetOpenDocumentsProvider>
    </EditorSessionStateProvider>,
  );
}
