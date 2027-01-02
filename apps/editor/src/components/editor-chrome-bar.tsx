import { BREAKPOINT_PAUSE_CODE } from "@haptic/bridge";
import { useBreakpointStop, useErrorStop } from "../lib/breakpoint-stop";
import type { GraphDebugStepPosition } from "../services/graph-debug-store";
import { SceneModeSelect } from "./scene-mode-select";
import type { SceneMode } from "../shell/scene-document-layout";
import { SourceControlDiffPickers } from "./source-control-diff-pickers";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDownIcon,
  HammerIcon,
  LayoutGridIcon,
  LibraryBigIcon,
  PackageIcon,
  PlayIcon,
  Redo2Icon,
  RefreshCwIcon,
  SaveAllIcon,
  SearchIcon,
  SettingsIcon,
  Undo2Icon,
  XIcon,
  BugIcon,
  Maximize2Icon,
  EllipsisIcon,
  CircleAlertIcon,
  BookOpenTextIcon,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CONTENT_BROWSER_ID,
  isChromeDocumentId,
  isChromeDocumentKind,
  isTransientDocumentKind,
  SOURCE_CONTROL_ID,
  type DocumentRef,
} from "@haptic/core";
import { ChromeDocumentIcon, TransientDocumentIcon } from "./chrome-document-icon";
import {
  dragArmDelayMs,
  ShortcutKeys,
  ToolbarOverflow,
  ToolbarOverflowItem,
  ToolbarOverflowMenu,
  ToolbarOverflowTrack,
  TypeVisualIcon,
  ariaKeyShortcuts,
  flushTextDrafts,
  useTouchUi,
  type NestedMenuItem,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Toggle } from "@haptic/ui/components/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@haptic/ui/components/sheet";
import { cn } from "@haptic/ui/lib/utils";
import { usePhoneLayout } from "../shell/use-platform-layout";
import { TOOLBAR_OVERFLOW_PRIORITY } from "../lib/toolbar-overflow-priority";
import { useOpenDocumentationPage } from "../lib/documentation-tab";
import { DOCUMENTATION_HOME } from "../lib/documentation-targets";
import { DocumentSwitcher } from "./document-switcher";
import { DocumentTitle, documentTooltip, useDocumentLock } from "./document-title";
import {
  useActiveDocumentState,
  useDocumentActions,
  useIntegratedSyncState,
  useOpenDocumentTabs,
  useProjectState,
  useRegistryState,
  useSaveState,
} from "../context/document-context";
import type { SaveAllOutcome } from "../context/document-context-types";
import { Badge } from "@haptic/ui/components/badge";
import { SourceControlPhoneTools } from "./source-control-phone-tools";
import { usePlay } from "../context/play-context";
import { useSimulationControls } from "../context/simulation-controls-context";
import { useGraphDebugStore } from "../context/graph-debug-context";
import { DebugStepToolbarControls, DebugStepToolbarReserve, PlayBreakToolbarControls, SimulationToolbarControls } from "./simulation-toolbar-controls";
import { GraphDebugInstanceSelect } from "./graph-debug-instance-select";
import { documentGraphDebugTarget } from "../lib/graph-debug-target";
import { isDockviewDocumentKind, resultsDockPanel } from "../shell/window-catalog";
import { useValidation } from "../context/validation-context";
import { ownsGraphRow } from "../lib/graph-diagnostics-scope";
import { useGraphNeedsCompile } from "../lib/graph-needs-compile";
import { PROJECT_FILES_GRAPH_ID } from "../lib/project-path-diagnostics";
import { isGraphDocumentKind, isScriptGraphDocumentKind } from "../services/open-graph-checks";
import type { OpenDocument } from "../services/document-service";
import { SettingsModal } from "./settings-modal";
import { PackagingDialog } from "./packaging-dialog";
import { useProvideProjectSettingsOpener } from "./project-settings-opener";
import { GlobalSearchDialog } from "./global-search-dialog";
import { useOpenErrors } from "../lib/open-errors";
import { useIsFeatureTestProject } from "../lib/use-is-feature-test-project";
import { gitBenchmarkAvailable } from "../lib/git-benchmark-hook";
import { useAppSettings, useDebugMode } from "../context/app-settings-context";
import { IconActionButton } from "./icon-action-button";
import { ActionFeedbackButton } from "./action-feedback-button";
import { CompilationErrorIndicator } from "./compilation-error-indicator";
import { WindowsMenu } from "./windows-menu";
import { PlayDebugMenuItems, type PlayLaunchMode } from "./play-debug-menu-items";
import { ExtensionDropdownMenuItems } from "./extension-commands";
import { useExtensionMenuItems } from "./use-extension-menu-items";
import { useExtensionAssetTypes } from "./use-extension-asset-types";

/** The Settings and Debug menus describe nothing in particular to extension commands. */
const noMenuContext = () => ({});
import { useDiagnosticResultsStore } from "../context/diagnostic-results-context";
import { useMaterialRenderControl } from "../context/material-render-control-context";
import { RestartToolsButton } from "./restart-tools-button";
import {
  playChromeLaunchAriaLabel,
  playChromeLaunchLabel,
} from "../lib/play-chrome-label";
import { canFocusLayout } from "../shell/layout-ops";
import {
  createDocumentTypeVisualResolver,
  type DocumentTypeVisualResolver,
} from "../lib/document-type-visual";
import { KEYBOARD_HOME_ATTRIBUTE, PLAY_LAUNCH_ATTRIBUTE } from "../lib/keep-keyboard-focus";
import { useKeybindChord, useKeybindCommand } from "../context/keybind-context";
import "../shell/editor-chrome.css";

// Only a Feature Test project in Debug Mode mounts the check, so other projects never load it or its report.
const FeatureTestCheckDialog = lazy(() =>
  import("./feature-test-check-dialog").then((module) => ({ default: module.FeatureTestCheckDialog })),
);
// Mounted on its first open; the runner and the Git core load only when it runs.
const GitBenchmarkDialog = lazy(() =>
  import("./git-benchmark-dialog").then((module) => ({ default: module.GitBenchmarkDialog })),
);

function kindIcon(ref: DocumentRef, resolveVisual: DocumentTypeVisualResolver) {
  if (isChromeDocumentKind(ref.kind)) {
    return <ChromeDocumentIcon kind={ref.kind} className="size-4 shrink-0" />;
  }
  if (isTransientDocumentKind(ref.kind)) {
    return <TransientDocumentIcon documentRef={ref} className="size-4 shrink-0" />;
  }
  const visual = resolveVisual(ref);
  return <TypeVisualIcon visual={visual} className="size-4 shrink-0" />;
}

interface SortableTabProps {
  doc: OpenDocument;
  icon: ReactNode;
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
}

/**
 * A tab's select button: type icon, name (cut with an ellipsis at the
 * tab's widest), unsaved "*", lock glyph, and the name, type and lock
 * holder as its tooltip. Only it re-renders when the document's lock changes.
 */
function DocumentTabLabel({
  doc,
  icon,
  active,
  onSelect,
  children,
}: {
  doc: OpenDocument;
  icon: ReactNode;
  active: boolean;
  onSelect: () => void;
  children?: ReactNode;
}) {
  const lock = useDocumentLock(doc.ref);
  return (
    <Button
      variant="ghost"
      size="sm"
      data-testid={active ? "document-tab-active" : "document-tab-select"}
      className="chrome-tab-label"
      aria-current={active ? "page" : undefined}
      {...{ [KEYBOARD_HOME_ATTRIBUTE]: active ? "" : undefined }}
      title={documentTooltip(doc.ref, lock)}
      onClick={onSelect}
    >
      {icon}
      <DocumentTitle docRef={doc.ref} dirty={doc.dirty} lock={lock} />
      {children}
    </Button>
  );
}

function SortableDocumentTab({
  doc,
  icon,
  active,
  onSelect,
  onClose,
}: SortableTabProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: doc.id });

  // A document opened or picked while its tab is scrolled out of the bar brings the tab into view.
  const tabRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (active) tabRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);

  const style = {
    transform: transform
      ? CSS.Transform.toString({ ...transform, y: 0 })
      : undefined,
    transition,
  };

  return (
    <div
      ref={(node) => {
        tabRef.current = node;
        setNodeRef(node);
        // Enter and Space move the tab only on the tab itself; on its label and close button they press the button.
        setActivatorNodeRef(node);
      }}
      style={style}
      data-testid="document-tab"
      data-active={active ? "true" : "false"}
      data-document-kind={doc.ref.kind}
      className={cn(
        "chrome-tab chrome-tab-closable chrome-tab-document",
        active && "chrome-tab-active",
        isDragging && "chrome-tab-dragging",
      )}
      {...attributes}
      {...listeners}
      // It holds the label and Close buttons, so it is a group: dnd-kit's own "button" would hide them from a reader.
      role="group"
      aria-label={`Move ${doc.ref.label}`}
    >
      <DocumentTabLabel doc={doc} icon={icon} active={active} onSelect={onSelect} />
      <Button
        variant="ghost"
        size="icon-sm"
        data-testid="document-tab-close"
        className="chrome-tab-close"
        aria-label={`Close ${doc.ref.label}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClose}
      >
        <XIcon />
      </Button>
    </div>
  );
}

/** Integrated mode's uncommitted change count on the pinned Source Control tab; only it re-renders with the sync. */
function SourceControlTabCount() {
  const sync = useIntegratedSyncState();
  if (!sync.active || sync.rows.length === 0) return null;
  return (
    <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px] tabular-nums" data-testid="source-control-tab-count">
      {sync.rows.length}
    </Badge>
  );
}

/** Content Browser, the Scene and Source Control. Only the Scene, an asset, takes the document tab's width limit. */
function PinnedDocumentTab({
  doc,
  icon,
  active,
  onSelect,
  onClose,
  badge,
}: {
  doc: OpenDocument;
  icon: ReactNode;
  active: boolean;
  onSelect: () => void;
  onClose?: () => void;
  badge?: ReactNode;
}) {
  return (
    <div
      data-testid="document-tab"
      data-active={active ? "true" : "false"}
      data-document-kind={doc.ref.kind}
      data-pinned="true"
      className={cn(
        "chrome-tab chrome-tab-pinned",
        !isChromeDocumentKind(doc.ref.kind) && "chrome-tab-document",
        active && "chrome-tab-active",
      )}
    >
      <DocumentTabLabel doc={doc} icon={icon} active={active} onSelect={onSelect}>
        {badge}
      </DocumentTabLabel>
      {onClose ? (
        <Button
          variant="ghost"
          size="icon-sm"
          data-testid="document-tab-close"
          className="chrome-tab-close"
          aria-label={`Close ${doc.ref.label}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      ) : null}
    </div>
  );
}

export function EditorChromeBar({
  onCloseProject,
  onSaveProject,
  onCloseDocument,
  onCloseAllDocuments,
}: {
  onCloseProject?: () => void;
  onSaveProject?: () => Promise<SaveAllOutcome>;
  onCloseDocument?: (id: string) => void;
  onCloseAllDocuments?: () => void;
}) {
  const {
    setActiveDocument,
    closeDocument,
    reorderClosableTabs,
    saveAll,
    undoActiveDocument,
    redoActiveDocument,
    toggleLayoutFocus,
    compileGameScripts,
    checkOpenGraphs,
    activateDockPanel,
    getOpenDocuments,
    listRecentTraces,
    openTraceDocument,
  } = useDocumentActions();
  // Tabs re-render for opens, closes, moves, labels and dirty flags, not for
  // each content edit.
  const openDocuments = useOpenDocumentTabs();
  const openDocumentationPage = useOpenDocumentationPage();
  const { projectName } = useProjectState();
  const {
    activeDocumentId,
    sceneMode: activeSceneMode,
    canUndoActiveDocument,
    canRedoActiveDocument,
    isLayoutFocused,
  } = useActiveDocumentState();
  const { dirtyDocuments, unsavedAssets, projectDirty } = useSaveState();
  const unsaved = dirtyDocuments.length > 0 || unsavedAssets.length > 0 || projectDirty;
  const graphNeedsCompile = useGraphNeedsCompile(activeDocumentId);
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { control: materialRenderControl } = useMaterialRenderControl();
  const diagnosticResults = useDiagnosticResultsStore();

  const {
    requestPlay,
    playing,
    preparing,
    canPlay,
    startupSceneAdvice,
    sceneViewportLoading,
    previewBuild,
    setPreviewBuild,
    playFromScene,
    setPlayFromScene,
    pauseOnPlay,
    setPauseOnPlay,
    requestSimulate,
    simulationUnavailableReason,
    sessionState,
    sessionOwner,
    simulationDocumentId,
    openSessionSource,
  } = usePlay();
  // A running Simulation turns Simulate into Stop with its controls beside it.
  const simulationRunning = sessionState.mode === "simulate" && !sessionState.quarantined;
  const simulationControls = useSimulationControls();
  // Editor Play stopped at a breakpoint or an error shows the editor with Resume and Stop.
  const playBreakControls = sessionState.mode === "play" && simulationControls?.mode === "play" ? simulationControls : null;
  const breakpointStop = useBreakpointStop(simulationControls?.stoppedAt);
  const errorStop = useErrorStop(simulationControls?.stoppedAt);
  const graphDebug = useGraphDebugStore();
  // A paused Simulation, or stopped Play, steps in its own island left of the session controls.
  const debugStepControls = simulationRunning && simulationControls?.paused
    ? simulationControls
    : playBreakControls?.paused ? playBreakControls : null;
  const openStop = () => {
    const cause = simulationControls?.stoppedAt;
    if (cause) void openSessionSource({ severity: cause.code === BREAKPOINT_PAUSE_CODE ? "info" : "error", ...cause });
  };
  const focusStep = useCallback((position: GraphDebugStepPosition) => {
    void openSessionSource({
      severity: "info", code: "editor.step", message: "Step",
      assetGuid: position.assetGuid, graphId: position.graphId, nodeId: position.nodeId,
    });
  }, [openSessionSource]);
  const { errorCount: listedErrors, diagnostics, setDiagnostics, revealDiagnostics, buildPreview } = useValidation();
  const openErrors = useOpenErrors();
  const [settingsScope, setSettingsScope] = useState<
    "project" | "engine" | null
  >(null);
  // A closed Settings modal still runs all of its hooks on every document
  // edit, so each scope mounts on first open and then stays mounted.
  const [openedSettings, setOpenedSettings] = useState({
    project: false,
    engine: false,
  });
  if (settingsScope && !openedSettings[settingsScope]) {
    setOpenedSettings({ ...openedSettings, [settingsScope]: true });
  }
  /** Category the next Settings open starts on; unset opens where Settings was left. */
  const [settingsCategory, setSettingsCategory] = useState<string | undefined>();
  const [packagingOpen, setPackagingOpen] = useState(false);
  // Mounted on first open and kept, so a running package survives closing.
  const [packagingOpened, setPackagingOpened] = useState(false);
  if (packagingOpen && !packagingOpened) setPackagingOpened(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [featureTestCheckOpen, setFeatureTestCheckOpen] = useState(false);
  const featureTestProject = useIsFeatureTestProject();
  const debugMode = useDebugMode();
  const featureTestCheck = featureTestProject && debugMode;
  const gitBenchmark = debugMode && gitBenchmarkAvailable();
  const [gitBenchmarkOpen, setGitBenchmarkOpen] = useState(false);
  // Kept mounted after its first open, so a running benchmark and its result survive closing the dialog.
  const [gitBenchmarkOpened, setGitBenchmarkOpened] = useState(false);
  if (gitBenchmarkOpen && !gitBenchmarkOpened) setGitBenchmarkOpened(true);
  const phone = usePhoneLayout();
  const touch = useTouchUi();
  // Keeps its lazy class lookup until the registry changes, not per edit.
  const extensionAssetTypes = useExtensionAssetTypes();
  const resolveDocumentVisual = useMemo(() => {
    void registryEpoch;
    return createDocumentTypeVisualResolver(assetRegistry, extensionAssetTypes);
  }, [assetRegistry, extensionAssetTypes, registryEpoch]);

  // Sheet row editors retain canonical documents for save/history without
  // opening a visible standalone tab until the user explicitly opens it.
  const visibleDocuments = openDocuments.filter((doc) => !doc.background);
  const hasClosableDocuments = openDocuments.some((doc) => !isChromeDocumentId(doc.id));
  const contentBrowserDoc = visibleDocuments.find(
    (doc) => doc.id === CONTENT_BROWSER_ID,
  );
  // Only while the project's source control mode is not Off.
  const sourceControlDoc = visibleDocuments.find(
    (doc) => doc.id === SOURCE_CONTROL_ID,
  );
  const pinnedSceneDoc = visibleDocuments.find((doc) => doc.ref.kind === "scene");
  const scrollableDocs = visibleDocuments.filter(
    (doc) => !isChromeDocumentKind(doc.ref.kind) && doc.ref.kind !== "scene",
  );
  const activeKind = visibleDocuments.find((doc) => doc.id === activeDocumentId)
    ?.ref.kind;
  // A running Simulation, or stopped Play, debugs the focused graph against the live objects that run
  // it: a Class's instances, a Scene Script's Scenes, or the components that run a Behaviour Tree or Animation Graph. Play that
  // runs behind its view observes nothing.
  const activeRef = visibleDocuments.find((doc) => doc.id === activeDocumentId)?.ref;
  const activeRefKind = activeRef?.kind;
  const activeRefPath = activeRef?.path;
  const graphDebugging = simulationRunning || playBreakControls !== null;
  // The view a Scene was last in: while a session runs, Script and that view are the two it can show.
  const sceneViews = useRef(new Map<string, SceneMode>());
  if (activeDocumentId && activeSceneMode !== "script") sceneViews.current.set(activeDocumentId, activeSceneMode);
  const debugTarget = useMemo(() => {
    void registryEpoch;
    return graphDebugging && activeRefKind !== undefined && activeRefPath !== undefined
      ? documentGraphDebugTarget({ kind: activeRefKind, path: activeRefPath, sceneMode: activeSceneMode }, assetRegistry)
      : null;
  }, [graphDebugging, activeRefKind, activeRefPath, activeSceneMode, assetRegistry, registryEpoch]);
  useEffect(() => {
    graphDebug?.setTarget(debugTarget, graphDebugging ? activeRefPath : null);
  }, [graphDebug, debugTarget, graphDebugging, activeRefPath]);
  const canFocus = canFocusLayout(activeKind);

  // As every hold then drag, after half of Hold Time.
  const tabDragDelay = dragArmDelayMs();
  const tabDragActivation = useMemo(() => ({ delay: tabDragDelay, tolerance: 8 }), [tabDragDelay]);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: tabDragActivation,
    }),
    useSensor(TouchSensor, {
      activationConstraint: tabDragActivation,
    }),
    useSensor(KeyboardSensor),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const fromIndex = scrollableDocs.findIndex((doc) => doc.id === active.id);
    const toIndex = scrollableDocs.findIndex((doc) => doc.id === over.id);
    if (fromIndex < 0 || toIndex < 0) return;

    reorderClosableTabs(fromIndex, toIndex);
  };

  const searchChord = useKeybindChord("editor.search");
  const focusChord = useKeybindChord("editor.focusLayout");
  const playChord = useKeybindChord("play.start");
  const undoChord = useKeybindChord("editor.undo");
  const redoChord = useKeybindChord("editor.redo");
  const compileChord = useKeybindChord("graph.compile");
  const projectSettingsChord = useKeybindChord("editor.projectSettings");
  const engineSettingsChord = useKeybindChord("editor.engineSettings");
  const packagingChord = useKeybindChord("editor.packaging");
  const projectBrowserChord = useKeybindChord("editor.projectBrowser");
  // The Play Mode is a saved preference: Simulate wins over Preview Build.
  const { settings: appSettings, updateDebuggerDefaults } = useAppSettings();
  const simulateSelected = appSettings.debuggerDefaults.simulate;
  const setSimulateSelected = (simulate: boolean) => {
    if (simulate !== simulateSelected) void updateDebuggerDefaults({ simulate });
  };
  const launchMode: PlayLaunchMode = simulateSelected ? "simulate" : previewBuild ? "preview" : "play";
  const simulating = launchMode === "simulate";
  const playEnabled = Boolean(projectName) && !playing && !preparing && !sceneViewportLoading &&
    (simulating ? simulationUnavailableReason === null : canPlay);
  const launchPlay = () => {
    if (simulating) {
      void requestSimulate();
      return;
    }
    const inject =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("previewThrow") === "1";
    void requestPlay({ injectFixtureThrow: inject });
  };
  useKeybindCommand("editor.search", () => setSearchOpen((current) => !current), {
    enabled: Boolean(projectName),
    // The open Search Project dialog is the modal this chord toggles shut.
    allowInModal: searchOpen,
  });
  useKeybindCommand("editor.focusLayout", () => toggleLayoutFocus(), {
    enabled: Boolean(projectName) && canFocus && !phone,
  });
  useKeybindCommand("editor.projectSettings", () => setSettingsScope("project"), {
    enabled: Boolean(projectName),
  });
  useKeybindCommand("editor.engineSettings", () => setSettingsScope("engine"), {
    enabled: Boolean(projectName),
  });
  useKeybindCommand("editor.packaging", () => setPackagingOpen(true), {
    enabled: Boolean(projectName),
  });
  useKeybindCommand("editor.projectBrowser", () => onCloseProject?.(), {
    enabled: Boolean(projectName && onCloseProject),
  });
  useKeybindCommand("play.start", launchPlay, { enabled: playEnabled });

  const openSearch = () => {
    setToolsOpen(false);
    setSearchOpen(true);
  };
  const openSettings = (scope: "project" | "engine", categoryId?: string) => {
    setToolsOpen(false);
    setSettingsCategory(categoryId);
    setSettingsScope(scope);
  };
  // Other windows (the Source Control Diff) open Project Settings through this dialog too.
  useProvideProjectSettingsOpener(useCallback((categoryId?: string) => {
    setToolsOpen(false);
    setSettingsCategory(categoryId);
    setSettingsScope("project");
  }, []));
  const openPackaging = () => {
    setToolsOpen(false);
    setPackagingOpen(true);
  };
  const openProjectBrowser = () => {
    setToolsOpen(false);
    onCloseProject?.();
  };
  const openDocumentationHome = () => {
    setToolsOpen(false);
    openDocumentationPage(DOCUMENTATION_HOME.path);
  };
  const settingsExtensionItems = useExtensionMenuItems("settings", noMenuContext);
  const debugExtensionItems = useExtensionMenuItems("debug", noMenuContext);
  const debugMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="sm"
            variant={phone ? "outline" : "ghost"}
            data-testid="debug-menu"
            className="chrome-action-button chrome-subordinate-button"
            aria-label="Debug"
            disabled={!projectName}
          />
        }
      >
        <BugIcon data-icon="inline-start" />
        Debug
        <ChevronDownIcon data-icon="inline-end" className="chrome-menu-caret" />
      </DropdownMenuTrigger>
      <PlayDebugMenuItems
        mode={launchMode}
        onModeChange={(next) => {
          setSimulateSelected(next === "simulate");
          if (next !== "simulate") setPreviewBuild(next === "preview");
        }}
        simulateUnavailableReason={simulationUnavailableReason}
        pauseOnPlay={pauseOnPlay}
        playFromScene={playFromScene}
        sessionLocked={playing || preparing}
        onPauseOnPlayChange={setPauseOnPlay}
        onPlayFromSceneChange={setPlayFromScene}
        onOpenProfiler={diagnosticResults ? () => {
          setToolsOpen(false);
          diagnosticResults.open(diagnosticResults.getSnapshot().view);
        } : undefined}
        onRunFeatureTestCheck={featureTestCheck ? () => {
          setToolsOpen(false);
          setFeatureTestCheckOpen(true);
        } : undefined}
        onRunGitBenchmark={gitBenchmark ? () => {
          setToolsOpen(false);
          setGitBenchmarkOpen(true);
        } : undefined}
        listRecentTraces={listRecentTraces}
        recentTraceLimit={appSettings.tracesKept}
        onOpenTrace={(path) => {
          setToolsOpen(false);
          void openTraceDocument(path);
        }}
        extensionItems={<ExtensionDropdownMenuItems items={debugExtensionItems} onChoose={() => setToolsOpen(false)} />}
      />
    </DropdownMenu>
  );
  const activeGraphKind = activeKind && isGraphDocumentKind(activeKind) &&
    ((activeKind !== "scene" && activeKind !== "scene-layer") || activeSceneMode === "script") ? activeKind : undefined;
  // An asset graph's Compiler Results lists its own problems only, not those Play reported here for other assets.
  const errorCount = !activeGraphKind || isScriptGraphDocumentKind(activeGraphKind)
    ? listedErrors
    : diagnostics.filter((row) => row.severity === "error" && ownsGraphRow(row, activeDocumentId!, activeRef?.path ?? "")).length;
  const canCompile = Boolean(projectName) && graphNeedsCompile;
  /** The last Compile failed for problems it listed, not because it could not run. */
  const [compileListedErrors, setCompileListedErrors] = useState(false);
  // Compile's failure holds while the document still lists that compile's errors and has no edits a compile has not seen.
  const compileFailureStands = !compileListedErrors || (!graphNeedsCompile && activeDocumentId !== null && diagnostics.some((entry) =>
    entry.severity === "error" && (ownsGraphRow(entry, activeDocumentId, activeRef?.path ?? "") || (entry.source === "play" && entry.assetGuid === activeRef?.path))));

  /** Checks the focused document's graphs and shows what it finds; Compiler Results opens itself for a new problem. */
  const compileFocusedGraph = async () => {
    setCompileListedErrors(false);
    const focused = getOpenDocuments().find((doc) => doc.id === activeDocumentId);
    if (!focused || !isGraphDocumentKind(focused.ref.kind)) return;
    const { id, ref: { kind, path } } = focused;
    // The project's scripts compile, but Compiler Results shows only this document, as its live check does. Play
    // checks the assets it needs when it starts.
    const scripts = isScriptGraphDocumentKind(kind) ? await compileGameScripts() : null;
    const buildErrors = await buildPreview(id);
    const checks = await checkOpenGraphs([id]);
    // What only the compile finds (a node it could not generate code for); the check has the graphs' own problems.
    const compiled = scripts?.diagnostics.filter((entry) => entry.source === "play" && entry.assetGuid === path) ?? [];
    setDiagnostics(compiled, {
      replaces: (entry) => entry.source !== "content" && entry.graphId !== PROJECT_FILES_GRAPH_ID && !ownsGraphRow(entry, id, path),
    });
    revealDiagnostics(checks, { asked: true });
    const errors = [...compiled, ...checks.flatMap((entry) => entry.rows)].filter((entry) => entry.severity === "error").length + buildErrors;
    if (errors > 0) {
      setCompileListedErrors(true);
      throw new Error(`${errors} Error(s). See Compiler Results.`);
    }
  };
  const openCompilerResults = () => {
    const panel = activeKind && isDockviewDocumentKind(activeKind) ? resultsDockPanel(activeKind) : undefined;
    if (panel) activateDockPanel(panel);
  };
  // The phone's More Tools sheet already holds the utilities; the desktop toolbar collapses them
  // into More Actions, lowest tier first, when it is too narrow.
  const collapsible = (
    id: string,
    priority: number | undefined,
    items: NestedMenuItem[] | undefined,
    node: ReactNode,
  ) =>
    phone ? (
      node
    ) : (
      <ToolbarOverflowItem id={id} priority={priority} items={items}>
        {node}
      </ToolbarOverflowItem>
    );
  const utilityTools = (
    <>
      {phone && activeGraphKind ? (
        <CompilationErrorIndicator
          errorCount={errorCount}
          onOpenResults={() => {
            setToolsOpen(false);
            openCompilerResults();
          }}
        />
      ) : null}
      {collapsible("windows", undefined, undefined, <WindowsMenu />)}
      {!phone ? collapsible("focus", TOOLBAR_OVERFLOW_PRIORITY.focus, [{
        type: "checkbox",
        id: "focus",
        label: "Focus",
        checked: isLayoutFocused,
        shortcut: focusChord,
        closeOnClick: true,
        disabled: !projectName || !canFocus,
        onCheckedChange: () => toggleLayoutFocus(),
      }], (
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                variant="outline"
                size="sm"
                aria-label="Focus"
                aria-keyshortcuts={focusChord ? ariaKeyShortcuts(focusChord) : undefined}
                pressed={isLayoutFocused}
                disabled={!projectName || !canFocus}
                onPressedChange={() => toggleLayoutFocus()}
                data-testid="focus-layout"
                className="chrome-icon-button"
              >
                <Maximize2Icon />
              </Toggle>
            }
          />
          <TooltipContent>
            Focus
            <ShortcutKeys chord={focusChord} decorative />
          </TooltipContent>
        </Tooltip>
      )) : null}
      {phone ? (
        <Button
          variant="outline"
          size={touch ? "touch" : "sm"}
          data-testid="global-search"
          disabled={!projectName}
          onClick={openSearch}
        >
          <SearchIcon data-icon="inline-start" /> Search Project
        </Button>
      ) : collapsible("search", TOOLBAR_OVERFLOW_PRIORITY.search, [{
        id: "search",
        label: "Search Project",
        icon: <SearchIcon />,
        shortcut: searchChord,
        disabled: !projectName,
        onSelect: openSearch,
      }], (
        <IconActionButton
          label="Search Project"
          shortcut={searchChord}
          data-testid="global-search"
          className="chrome-icon-button"
          disabled={!projectName}
          onClick={openSearch}
        >
          <SearchIcon />
        </IconActionButton>
      ))}
      {collapsible("settings", TOOLBAR_OVERFLOW_PRIORITY.settings, [{
        type: "submenu",
        id: "settings",
        label: "Settings",
        icon: <SettingsIcon />,
        disabled: !projectName,
        items: [
          {
            id: "project-settings",
            label: "Project Settings",
            shortcut: projectSettingsChord,
            onSelect: () => openSettings("project"),
          },
          {
            id: "engine-settings",
            label: "Engine Settings",
            shortcut: engineSettingsChord,
            onSelect: () => openSettings("engine"),
          },
          { type: "separator", id: "packaging-separator" },
          {
            id: "packaging",
            label: "Packaging",
            icon: <PackageIcon />,
            shortcut: packagingChord,
            onSelect: openPackaging,
          },
          ...(onCloseProject ? [
            { type: "separator", id: "project-browser-separator" },
            {
              id: "project-browser",
              label: "Project Browser",
              icon: <LibraryBigIcon />,
              shortcut: projectBrowserChord,
              onSelect: openProjectBrowser,
            },
          ] satisfies NestedMenuItem[] : []),
          { type: "separator", id: "documentation-separator" },
          {
            id: "documentation",
            label: "Documentation",
            icon: <BookOpenTextIcon />,
            onSelect: openDocumentationHome,
          },
          ...settingsExtensionItems,
        ],
      }], (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="sm"
              variant="outline"
              data-testid="settings-menu"
              className="chrome-action-button"
              aria-label="Settings"
              disabled={!projectName}
            />
          }
        >
          <SettingsIcon data-icon="inline-start" />
          <span className="chrome-wide-label">Settings</span>
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max min-w-44 whitespace-nowrap">
          <DropdownMenuGroup>
            <DropdownMenuItem
              data-testid="project-settings"
              onClick={() => openSettings("project")}
            >
              Project Settings
              {projectSettingsChord ? (
                <DropdownMenuShortcut className="pl-4 tracking-normal">
                  <ShortcutKeys chord={projectSettingsChord} decorative />
                </DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="engine-settings"
              onClick={() => openSettings("engine")}
            >
              Engine Settings
              {engineSettingsChord ? (
                <DropdownMenuShortcut className="pl-4 tracking-normal">
                  <ShortcutKeys chord={engineSettingsChord} decorative />
                </DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem data-testid="packaging" onClick={openPackaging}>
              <PackageIcon />
              Packaging
              {packagingChord ? (
                <DropdownMenuShortcut className="pl-4 tracking-normal">
                  <ShortcutKeys chord={packagingChord} decorative />
                </DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {onCloseProject ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  data-testid="project-browser"
                  onClick={openProjectBrowser}
                >
                  <LibraryBigIcon />
                  Project Browser
                  {projectBrowserChord ? (
                    <DropdownMenuShortcut className="pl-4 tracking-normal">
                      <ShortcutKeys chord={projectBrowserChord} decorative />
                    </DropdownMenuShortcut>
                  ) : null}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem data-testid="documentation" onClick={openDocumentationHome}>
              <BookOpenTextIcon />
              Documentation
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <ExtensionDropdownMenuItems items={settingsExtensionItems} onChoose={() => setToolsOpen(false)} />
        </DropdownMenuContent>
      </DropdownMenu>
      ))}
    </>
  );

  return (
    <div className="editor-chrome-shell" data-phone={phone ? "true" : "false"}>
      <ToolbarOverflow
        className="editor-global-toolbar"
        data-testid="editor-global-toolbar"
      >
        <ToolbarOverflowTrack className="editor-global-toolbar-start">
          <span className="relative inline-flex">
            <ActionFeedbackButton
              key={`save:${projectName}`}
              icon={SaveAllIcon}
              iconOnly
              label={unsaved ? "Save All (unsaved changes)" : "Save All"}
              command="editor.saveAll"
              data-testid="save-all-project"
              className="chrome-icon-button"
              disabled={!projectName || !unsaved}
              // The key also runs with nothing unsaved: text still being typed (a Code tab's last words, a field
              // that commits on blur) becomes an edit only now. With none of it there is nothing to save or to show.
              commandEnabled={Boolean(projectName)}
              commandWaits={sceneViewportLoading}
              // Only a complete save shows success; Save Failed or the migration prompt explains the rest.
              onAction={async () => {
                if (!unsaved && !flushTextDrafts()) return false;
                return (await (onSaveProject ?? saveAll)()) === "saved";
              }}
            />
            {unsaved ? (
              <span
                data-testid="save-all-dirty"
                className="pointer-events-none absolute top-0.5 end-0.5 size-1.5 rounded-full bg-destructive"
              />
            ) : null}
          </span>
          <ToolbarOverflowItem
            id="undo"
            priority={TOOLBAR_OVERFLOW_PRIORITY.history}
            items={[{
              id: "undo",
              label: "Undo",
              icon: <Undo2Icon />,
              shortcut: undoChord,
              disabled: !canUndoActiveDocument,
              onSelect: () => undoActiveDocument(),
            }]}
          >
          <ActionFeedbackButton
            key={`undo:${activeDocumentId}`}
            icon={Undo2Icon}
            iconOnly
            showSuccessIcon={false}
            label="Undo"
            command="editor.undo"
            data-testid="undo-document"
            className="chrome-icon-button"
            disabled={!canUndoActiveDocument}
            onAction={() => undoActiveDocument()}
          />
          </ToolbarOverflowItem>
          <ToolbarOverflowItem
            id="redo"
            priority={TOOLBAR_OVERFLOW_PRIORITY.history}
            items={[{
              id: "redo",
              label: "Redo",
              icon: <Redo2Icon />,
              shortcut: redoChord,
              disabled: !canRedoActiveDocument,
              onSelect: () => redoActiveDocument(),
            }]}
          >
          <ActionFeedbackButton
            key={`redo:${activeDocumentId}`}
            icon={Redo2Icon}
            iconOnly
            showSuccessIcon={false}
            label="Redo"
            command="editor.redo"
            data-testid="redo-document"
            className="chrome-icon-button"
            disabled={!canRedoActiveDocument}
            onAction={() => redoActiveDocument()}
          />
          </ToolbarOverflowItem>
          {activeKind === "scene" || activeKind === "scene-layer" ? (
            <ToolbarOverflowItem id="scene-mode">
              <SceneModeSelect
                kind={activeKind}
                disabled={(playing || preparing) && !graphDebugging}
                only={graphDebugging ? [sceneViews.current.get(activeDocumentId ?? "") ?? "design", "script"] : undefined}
              />
            </ToolbarOverflowItem>
          ) : null}
          {/* On a phone the Diff window holds them. */}
          {activeKind === "source-control" && !phone ? (
            <ToolbarOverflowItem id="diff-versions">
              <SourceControlDiffPickers />
            </ToolbarOverflowItem>
          ) : null}
          {activeGraphKind ? (
            <>
              <ToolbarOverflowItem
                id="compile"
                priority={TOOLBAR_OVERFLOW_PRIORITY.documentAction}
                items={[{
                  id: "compile",
                  label: "Compile",
                  icon: <HammerIcon />,
                  shortcut: compileChord,
                  disabled: !canCompile,
                  // The toolbar button reports a failure on itself; here Compiler Results has it.
                  onSelect: () => { void compileFocusedGraph().catch(() => undefined); },
                }]}
              >
              <ActionFeedbackButton
                key={`compile:${activeDocumentId}`}
                icon={HammerIcon}
                command="graph.compile"
                data-testid="compile-graph"
                className="chrome-action-button"
                label="Compile"
                errorStands={compileFailureStands}
                disabled={!canCompile}
                onAction={compileFocusedGraph}
              >
                <span className="chrome-optional-label">Compile</span>
              </ActionFeedbackButton>
              </ToolbarOverflowItem>
              {!phone ? (
                <ToolbarOverflowItem
                  id="compilation-error"
                  priority={TOOLBAR_OVERFLOW_PRIORITY.compilationError}
                  items={errorCount > 0 ? [{
                    id: "compilation-error",
                    label: "Compilation Error",
                    icon: <CircleAlertIcon />,
                    onSelect: openCompilerResults,
                  }] : []}
                >
                  <CompilationErrorIndicator
                    errorCount={errorCount}
                    onOpenResults={openCompilerResults}
                  />
                </ToolbarOverflowItem>
              ) : null}
            </>
          ) : null}
          {activeKind === "material" ? (
            <ToolbarOverflowItem
              id="material-render"
              priority={TOOLBAR_OVERFLOW_PRIORITY.documentAction}
              items={[{
                id: "material-render",
                label: "Render",
                icon: <RefreshCwIcon />,
                disabled: !projectName || !materialRenderControl || materialRenderControl.disabled,
                onSelect: () => materialRenderControl?.requestRender(),
              }]}
            >
            <ActionFeedbackButton
              key={`render:${activeDocumentId}`}
              icon={RefreshCwIcon}
              feedback={materialRenderControl?.feedback}
              data-testid="material-render"
              className="chrome-action-button"
              label="Render"
              disabled={
                !projectName ||
                !materialRenderControl ||
                materialRenderControl.disabled
              }
              onAction={() => materialRenderControl?.requestRender()}
            >
              <span className="chrome-optional-label">Render</span>
            </ActionFeedbackButton>
            </ToolbarOverflowItem>
          ) : null}
          <RestartToolsButton />
        </ToolbarOverflowTrack>

        <ToolbarOverflowTrack className="editor-global-toolbar-center">
          {debugStepControls ? (
            <div className="editor-debug-island" role="group" aria-label="Debugging" data-testid="debug-step-island">
              <DebugStepToolbarControls
                controls={debugStepControls}
                stopping={sessionState.lifecycle === "stopping"}
                stop={breakpointStop ?? errorStop}
                onOpenStop={simulationControls?.stoppedAt?.assetGuid ? openStop : undefined}
                graphDebug={graphDebug}
                onFocusStep={focusStep}
              />
            </div>
          ) : null}
          {simulationRunning && !debugStepControls ? (
            <div className="editor-debug-island invisible" aria-hidden="true" inert data-testid="debug-step-reserve">
              <DebugStepToolbarReserve stepping={graphDebug !== null} />
            </div>
          ) : null}
          {/* One control, not a toggle: Play lies over a panel that holds Debug. */}
          <div
            className="editor-play-island toolbar-segmented"
            role="group"
            aria-label={phone ? "Play" : "Play and Debug"}
            data-testid="play-debug-island"
          >
            {simulationRunning ? (
              <>
                <SimulationToolbarControls
                  controls={simulationControls}
                  stopping={sessionState.lifecycle === "stopping"}
                  phone={phone}
                  onStop={() => { void sessionOwner.stop(); }}
                  onReturnToScene={simulationDocumentId && activeDocumentId !== simulationDocumentId
                    ? () => setActiveDocument(simulationDocumentId)
                    : undefined}
                />
                {debugTarget ? (
                  <ToolbarOverflowItem id="debug-instance">
                    <GraphDebugInstanceSelect />
                  </ToolbarOverflowItem>
                ) : null}
              </>
            ) : playBreakControls ? (
              <>
                <PlayBreakToolbarControls
                  controls={playBreakControls}
                  stopping={sessionState.lifecycle === "stopping"}
                  onStop={() => { void sessionOwner.stop(); }}
                />
                {debugTarget ? (
                  <ToolbarOverflowItem id="debug-instance">
                    <GraphDebugInstanceSelect />
                  </ToolbarOverflowItem>
                ) : null}
              </>
            ) : (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="sm"
                    data-testid="play-preview"
                    {...{ [PLAY_LAUNCH_ATTRIBUTE]: "" }}
                    className="chrome-action-button chrome-play-button"
                    aria-label={simulating
                      ? simulationUnavailableReason ? `Simulate (${simulationUnavailableReason})` : "Simulate"
                      : playChromeLaunchAriaLabel(previewBuild, canPlay, { playFromScene })}
                    title={
                      simulating
                        ? simulationUnavailableReason ?? undefined
                        : !canPlay
                        ? playFromScene && !previewBuild
                          ? "Open a scene to play"
                          : startupSceneAdvice
                        : sceneViewportLoading
                          ? "Wait for the scene to finish loading"
                          : undefined
                    }
                    aria-describedby={openErrors.summary ? "play-errors" : undefined}
                    aria-keyshortcuts={playChord ? ariaKeyShortcuts(playChord) : undefined}
                    disabled={!playEnabled}
                    onClick={launchPlay}
                  />
                }
              >
                <PlayIcon data-icon="inline-start" fill="currentColor" />
                {simulating
                  ? "Simulate"
                  : phone && previewBuild
                    ? "Build"
                    : playChromeLaunchLabel(previewBuild)}
                {openErrors.summary ? <>
                  <span
                    className="flex h-4 min-w-4 items-center justify-center rounded-sm bg-destructive px-1 text-[10px] font-semibold tabular-nums text-destructive-foreground"
                    data-testid="play-error-badge"
                  >
                    {openErrors.count > 9 ? "9+" : openErrors.count}
                  </span>
                  <span id="play-errors" className="sr-only">{openErrors.summary}</span>
                </> : null}
              </TooltipTrigger>
              {(simulating ? simulationUnavailableReason === null : canPlay) && !sceneViewportLoading ? (
                <TooltipContent className={openErrors.summary ? "flex-col items-start gap-1" : undefined}>
                  <span className="flex items-center gap-2.5">
                    {simulating ? "Simulate" : phone && previewBuild ? "Build" : playChromeLaunchLabel(previewBuild)}
                    <ShortcutKeys chord={playChord} decorative />
                  </span>
                  {openErrors.summary ? <span>{openErrors.summary}</span> : null}
                </TooltipContent>
              ) : null}
            </Tooltip>
            )}
            {!phone ? debugMenu : null}
          </div>
        </ToolbarOverflowTrack>

        <ToolbarOverflowTrack className="editor-global-toolbar-end">
          <ToolbarOverflowMenu
            touch={touch}
            className="chrome-icon-button"
            data-testid="toolbar-overflow"
          />
          {phone ? (
            <Sheet open={toolsOpen} onOpenChange={setToolsOpen}>
              <SheetTrigger
                render={
                  <Button
                    variant="outline"
                    size={touch ? "touch-icon" : "icon-sm"}
                    aria-label="More Tools"
                    data-testid="editor-more-tools"
                  />
                }
              >
                <EllipsisIcon />
              </SheetTrigger>
              <SheetContent
                side="bottom"
                className="editor-tools-sheet"
                data-testid="editor-tools-sheet"
              >
                <SheetHeader>
                  <SheetTitle>Editor Tools</SheetTitle>
                </SheetHeader>
                <div className="editor-tools-sheet-actions">
                  {debugMenu}
                  {utilityTools}
                  <SourceControlPhoneTools onAction={() => setToolsOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>
          ) : (
            utilityTools
          )}
        </ToolbarOverflowTrack>
      </ToolbarOverflow>

      <header className="editor-chrome-bar" data-testid="editor-chrome-bar">
        {phone ? (
          <div className="editor-phone-documents">
            <Button
              variant="ghost"
              size={touch ? "touch-icon" : "icon-sm"}
              aria-label="Content Browser"
              title="Content Browser"
              onClick={() => setActiveDocument(CONTENT_BROWSER_ID)}
              aria-current={
                activeDocumentId === CONTENT_BROWSER_ID ? "page" : undefined
              }
            >
              <LayoutGridIcon />
            </Button>
            {sourceControlDoc ? (
              <Button
                variant="ghost"
                size={touch ? "touch-icon" : "icon-sm"}
                aria-label="Source Control"
                title="Source Control"
                data-testid="phone-source-control"
                onClick={() => setActiveDocument(SOURCE_CONTROL_ID)}
                aria-current={
                  activeDocumentId === SOURCE_CONTROL_ID ? "page" : undefined
                }
              >
                <ChromeDocumentIcon kind="source-control" />
              </Button>
            ) : null}
            <DocumentSwitcher
              documents={visibleDocuments}
              resolveVisual={resolveDocumentVisual}
              activeDocumentId={activeDocumentId}
              onSelect={setActiveDocument}
              onClose={onCloseDocument ?? closeDocument}
              onCloseAll={onCloseAllDocuments}
              hasClosableDocuments={hasClosableDocuments}
              compact
            />
          </div>
        ) : (
          <div className="editor-chrome-tabs" data-testid="document-tab-bar">
            <div
              className="editor-chrome-tabs-pinned"
              data-testid="document-tab-pinned"
            >
              {contentBrowserDoc ? (
                <PinnedDocumentTab
                  doc={contentBrowserDoc}
                  icon={kindIcon(contentBrowserDoc.ref, resolveDocumentVisual)}
                  active={activeDocumentId === CONTENT_BROWSER_ID}
                  onSelect={() => setActiveDocument(CONTENT_BROWSER_ID)}
                />
              ) : null}
              {pinnedSceneDoc ? (
                <PinnedDocumentTab
                  doc={pinnedSceneDoc}
                  icon={kindIcon(pinnedSceneDoc.ref, resolveDocumentVisual)}
                  active={activeDocumentId === pinnedSceneDoc.id}
                  onSelect={() => setActiveDocument(pinnedSceneDoc.id)}
                  onClose={() =>
                    onCloseDocument
                      ? onCloseDocument(pinnedSceneDoc.id)
                      : closeDocument(pinnedSceneDoc.id)
                  }
                />
              ) : null}
            </div>

            <div
              className="editor-chrome-tabs-scroll scroll-fade-x"
              data-testid="document-tab-scroll"
            >
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={scrollableDocs.map((doc) => doc.id)}
                  strategy={horizontalListSortingStrategy}
                >
                  {scrollableDocs.map((doc) => (
                    <SortableDocumentTab
                      key={doc.id}
                      doc={doc}
                      icon={kindIcon(doc.ref, resolveDocumentVisual)}
                      active={doc.id === activeDocumentId}
                      onSelect={() => setActiveDocument(doc.id)}
                      onClose={() =>
                        onCloseDocument
                          ? onCloseDocument(doc.id)
                          : closeDocument(doc.id)
                      }
                    />
                  ))}
                </SortableContext>
              </DndContext>
            </div>
            {sourceControlDoc ? (
              <div
                className="editor-chrome-tabs-pinned editor-chrome-tabs-pinned-end"
                data-testid="document-tab-pinned-end"
              >
                <PinnedDocumentTab
                  doc={sourceControlDoc}
                  icon={kindIcon(sourceControlDoc.ref, resolveDocumentVisual)}
                  active={activeDocumentId === SOURCE_CONTROL_ID}
                  onSelect={() => setActiveDocument(SOURCE_CONTROL_ID)}
                  badge={<SourceControlTabCount />}
                />
              </div>
            ) : null}
            <DocumentSwitcher
              documents={visibleDocuments}
              resolveVisual={resolveDocumentVisual}
              activeDocumentId={activeDocumentId}
              onSelect={setActiveDocument}
              onClose={onCloseDocument ?? closeDocument}
              onCloseAll={onCloseAllDocuments}
              hasClosableDocuments={hasClosableDocuments}
            />
          </div>
        )}
      </header>

      <GlobalSearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      {featureTestCheck ? (
        <Suspense fallback={null}>
          <FeatureTestCheckDialog open={featureTestCheckOpen} onOpenChange={setFeatureTestCheckOpen} />
        </Suspense>
      ) : null}
      {gitBenchmark && gitBenchmarkOpened ? (
        <Suspense fallback={null}>
          <GitBenchmarkDialog open={gitBenchmarkOpen} onOpenChange={setGitBenchmarkOpen} />
        </Suspense>
      ) : null}
      {openedSettings.project ? (
        <SettingsModal
          open={settingsScope === "project"}
          onOpenChange={(open) => {
            if (open) return;
            setSettingsScope(null);
            setSettingsCategory(undefined);
          }}
          scope="project"
          initialCategoryId={settingsCategory}
        />
      ) : null}
      {openedSettings.engine ? (
        <SettingsModal
          open={settingsScope === "engine"}
          onOpenChange={(open) => {
            if (!open) setSettingsScope(null);
          }}
          scope="engine"
        />
      ) : null}
      {packagingOpened ? (
        <PackagingDialog
          open={packagingOpen}
          onOpenChange={setPackagingOpen}
          onOpenProjectSettings={(categoryId) => {
            setPackagingOpen(false);
            openSettings("project", categoryId);
          }}
        />
      ) : null}
    </div>
  );
}
