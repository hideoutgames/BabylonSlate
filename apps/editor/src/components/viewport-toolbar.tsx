import {
  useDensityScale,
  NestedMenu,
  ShortcutKeys,
  ariaKeyShortcuts,
  useContextMenuGesture,
  type NestedMenuItem,
  TablerPointer2Icon,
  useEditorReadOnly,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Separator } from "@haptic/ui/components/separator";
import { Toggle } from "@haptic/ui/components/toggle";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@haptic/ui/components/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import type { SerializedScene } from "@haptic/core";
import { isSceneWorkspaceKind, resolvePixelArtSettings, sceneDefaultCameraActor } from "@haptic/core";
import type { GizmoTool, ViewportShadingMode } from "@haptic/render";
import {
  ArrowDownToLineIcon,
  BoxIcon,
  ChevronDownIcon,
  EllipsisIcon,
  EyeIcon,
  GlobeIcon,
  MagnetIcon,
  MoveIcon,
  RotateCwIcon,
  ScalingIcon,
  Settings2Icon,
  SquareDashedMousePointerIcon,
  VideoIcon,
} from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  useDocumentActions,
  useProjectState,
  useOpenDocument,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useSceneEditing } from "../context/scene-editing-context";
import {
  CameraSpeedFields,
  GridSettingsFields,
  ViewportSettingsPopup,
  type SnapValues,
} from "./viewport-settings-panels";
import { anchorBelow } from "../lib/menu-anchor";
import { IconActionButton } from "./icon-action-button";
import { useKeybindings, useKeybindCommand } from "../context/keybind-context";
import type { EditorCommandId } from "../lib/editor-keybinds";
import {
  patchEngineViewportPrefs,
  useEditorViewportPrefs,
} from "../lib/viewport-engine-prefs";
import { viewportToolbarCollapseLevel } from "../lib/viewport-toolbar-layout";
import { BrushIslandControls, BrushRailTools, type ViewportBrush } from "./viewport-brush-controls";

const TOOLS: Array<{
  id: GizmoTool;
  /** The `gizmo-tool-<key>` test id. */
  key: string;
  label: string;
  icon: typeof MoveIcon;
  command: EditorCommandId;
}> = [
  // Select shows no transform gizmo; a click still selects.
  { id: "none", key: "select", label: "Select", icon: TablerPointer2Icon, command: "viewport.select" },
  { id: "translate", key: "translate", label: "Move", icon: MoveIcon, command: "viewport.translate" },
  { id: "rotate", key: "rotate", label: "Rotate", icon: RotateCwIcon, command: "viewport.rotate" },
  { id: "scale", key: "scale", label: "Scale", icon: ScalingIcon, command: "viewport.scale" },
];
const TRANSFORM_TOOLS = TOOLS.filter((tool) => tool.id !== "none");

function ToolbarSeparator() {
  return <Separator orientation="vertical" />;
}

/** The element's laid-out width, kept current by a `ResizeObserver`; 0 until measured. */
function useElementWidth(): [(element: HTMLElement | null) => void, number] {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!element) {
      setWidth(0);
      return;
    }
    const update = () => setWidth(element.getBoundingClientRect().width);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, width];
}

/**
 * The viewport toolbar: three islands that keep their place in every viewport. A tool rail at
 * the top-left edge (Select / Move / Rotate / Scale, or the Landscape and Foliage brush tools),
 * the top-left island beside it (gizmo space, snapping, Drag Select and Drop, or the brush target
 * and fields), and the view island at the top-right (host controls, 2D / 3D, View, Game Camera,
 * Viewport Settings) with the FPS readout under it. Narrow panels drop labels, then move
 * secondary controls into menus (`viewportToolbarCollapseLevel`). Render it inside the
 * viewport's `relative` frame.
 */
export function ViewportToolbar({
  testIdPrefix = "",
  showDragSelect = true,
  showViewportModeToggle = true,
  showGizmoTools = true,
  showGameCamera = true,
  showPixelArt = false,
  onDrop,
  dropDisabled = true,
  onResetCamera,
  resetCameraDisabled = true,
  extra,
  brush,
  fps,
}: {
  testIdPrefix?: string;
  showDragSelect?: boolean;
  /** World viewports: the 2D / 3D switch and the View menu's shading choice. */
  showViewportModeToggle?: boolean;
  showGizmoTools?: boolean;
  /** Only a Scene has a Default Camera to look through. */
  showGameCamera?: boolean;
  /**
   * A Scene's own viewport, the only one whose world draws as Pixel Art: the View menu's Show Pixel Art. A Prefab's or a
   * Timeline Clip's preview and a Scene Layer's tab never draw the mode, so the switch would change nothing there.
   */
  showPixelArt?: boolean;
  onDrop?: () => void;
  dropDisabled?: boolean;
  /** The View menu's Reset Editor Camera, for a viewport with an editor camera; disabled while it has none (Play). */
  onResetCamera?: () => void;
  resetCameraDisabled?: boolean;
  /** Host-specific controls at the start of the view island, before a separator. */
  extra?: ReactNode;
  /** Landscape or Foliage mode: brush tools replace the gizmo tools, snapping and selection controls. */
  brush?: ViewportBrush | null;
  /** The FPS readout, right-aligned under the view island. */
  fps?: ReactNode;
}) {
  const readOnly = useEditorReadOnly();
  const { documentId } = useDocumentWorkspace();
  const { applySceneChange } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const doc = useOpenDocument(documentId);
  const { flySpeed, gridSize, snapTranslate, snapRotateDeg, snapScale, showFps, joystickEnabled } =
    useEditorViewportPrefs();
  // Grid Settings opens as a context popup under its caret, or under Snap Grid on hold or
  // right-click; Camera Speed under Game Camera on hold or right-click.
  const [popup, setPopup] = useState<null | "grid" | "camera">(null);
  const snapValueId = useId();
  const [popupAnchor, setPopupAnchor] = useState<{ x: number; y: number } | null>(null);
  const openPopup = (kind: "grid" | "camera", fromTestId: string) => {
    const from = toolbarRef.current?.querySelector(`[data-testid="${testIdPrefix}${fromTestId}"]`);
    setPopupAnchor(from ? anchorBelow(from) : null);
    setPopup(kind);
  };
  const snapMenu = useContextMenuGesture({
    exclusive: true,
    suppressClickAfterHold: true,
    onMenu: () => { if (!gridLocked) openPopup("grid", "gizmo-snap-toggle"); },
  });
  const gameCameraMenu = useContextMenuGesture({
    exclusive: true,
    suppressClickAfterHold: true,
    onMenu: () => openPopup("camera", "viewport-game-camera-toggle"),
  });
  const {
    gizmoTool,
    setGizmoTool,
    gizmoSpace,
    setGizmoSpace,
    snapEnabled,
    setSnapEnabled,
    gridVisible,
    setGridVisible,
    navmeshVisible,
    setNavmeshVisible,
    collisionsVisible,
    setCollisionsVisible,
    outlinesVisible,
    setOutlinesVisible,
    pixelArtVisible,
    setPixelArtVisible,
    dragSelectActive,
    setDragSelectActive,
    viewportMode,
    setViewportMode,
    previewGameCamera,
    setPreviewGameCamera,
    pivotAroundCenter,
    setPivotAroundCenter,
    viewportShadingMode,
    setViewportShadingMode,
  } = useSceneEditing();

  const brushMode = brush?.mode ?? null;
  // Brush modes keep only the view island's View menu and Viewport Settings.
  const gizmoTools = showGizmoTools && !brushMode;
  const snapTools = !brushMode;
  const dragSelect = showDragSelect && !brushMode;
  const drop = onDrop && !brushMode ? onDrop : undefined;
  const modeSwitch = showViewportModeToggle && !brushMode;
  const gameCamera = showGameCamera && !brushMode;
  const rail = gizmoTools || brushMode !== null;

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [measureToolbar, toolbarWidth] = useElementWidth();
  const [measureExtra, extraWidth] = useElementWidth();
  // Touch Target Size enlarges the islands' buttons: they need the room of a panel that much narrower.
  const buttonScale = useDensityScale();
  const collapse = viewportToolbarCollapseLevel(toolbarWidth / buttonScale, {
    rail,
    brush: brushMode,
    gizmoSpace: gizmoTools,
    dragSelect,
    drop: Boolean(drop),
    extraPx: extra ? extraWidth / buttonScale : 0,
    modeSwitch,
    gameCamera,
    shadingLabel: showViewportModeToggle,
  });
  const labels = collapse === 0;
  const inline = collapse < 2;

  const bindings = useKeybindings();
  const snapChord = bindings.get("viewport.toggleSnap")?.[0];
  const dragSelectChord = bindings.get("viewport.toggleDragSelect")?.[0];
  const dropChord = bindings.get("viewport.drop")?.[0];
  const modeChord = bindings.get("viewport.toggleMode")?.[0];
  const gameCameraChord = bindings.get("viewport.toggleGameCamera")?.[0];
  const gizmoKeys = { enabled: gizmoTools, scopeRef: toolbarRef };
  useKeybindCommand("viewport.select", () => setGizmoTool("none"), gizmoKeys);
  useKeybindCommand("viewport.translate", () => setGizmoTool("translate"), gizmoKeys);
  useKeybindCommand("viewport.rotate", () => setGizmoTool("rotate"), gizmoKeys);
  useKeybindCommand("viewport.scale", () => setGizmoTool("scale"), gizmoKeys);
  // Move → Rotate → Scale → Move; any other tool (Select) starts the cycle at Move.
  useKeybindCommand("viewport.cycleTool", () => {
    const at = TRANSFORM_TOOLS.findIndex((tool) => tool.id === gizmoTool);
    setGizmoTool(TRANSFORM_TOOLS[(at + 1) % TRANSFORM_TOOLS.length]!.id);
  }, gizmoKeys);

  const scene = isSceneWorkspaceKind(doc?.ref.kind)
    ? (doc.content as SerializedScene)
    : null;
  const hasDefaultCamera = scene !== null && sceneDefaultCameraActor(scene) !== null;
  const snapIncrement =
    gizmoTool === "rotate"
      ? `${scene?.settings.grid.snapRotateDeg ?? snapRotateDeg}°`
      : gizmoTool === "scale"
        ? (scene?.settings.grid.snapScale ?? snapScale)
        : (scene?.settings.grid.snapTranslate ?? snapTranslate);
  // Select moves nothing; snapping then names the Move step a later drag uses.
  const snapToolLabel = TOOLS.find((tool) => tool.id === (gizmoTool === "none" ? "translate" : gizmoTool))?.label;

  // These switch this tab's view at once; a Scene that takes an edit keeps them too.
  const setMode = (next: "2d" | "3d") => {
    setViewportMode(next);
    if (scene && !readOnly && scene.viewportMode !== next) {
      void applySceneChange(documentId, { ...scene, viewportMode: next });
    }
  };

  /** The Joystick Engine Setting: every viewport and Engine Settings read the same value. */
  const toggleJoystick = (enabled: boolean) => {
    void patchEngineViewportPrefs({ viewportJoystickEnabled: enabled });
  };

  const toggleSnap = (enabled: boolean) => {
    setSnapEnabled(enabled);
    if (scene && !readOnly && scene.settings.grid.snapEnabled !== enabled) {
      void applySceneChange(documentId, {
        ...scene,
        settings: {
          ...scene.settings,
          grid: { ...scene.settings.grid, snapEnabled: enabled },
        },
      });
    }
  };

  const toggleGrid = (enabled: boolean) => {
    setGridVisible(enabled);
    if (scene && !readOnly && scene.settings.grid.showGrid !== enabled) {
      void applySceneChange(documentId, {
        ...scene,
        settings: {
          ...scene.settings,
          grid: { ...scene.settings.grid, showGrid: enabled },
        },
      });
    }
  };

  const toggleNavmesh = (enabled: boolean) => {
    setNavmeshVisible(enabled);
    if (scene && !readOnly && scene.settings.showNavmesh !== enabled) {
      void applySceneChange(documentId, {
        ...scene,
        settings: { ...scene.settings, showNavmesh: enabled },
      });
    }
  };

  const toggleSpace = () => setGizmoSpace(gizmoSpace === "world" ? "local" : "world");

  const viewportKeys = { scopeRef: toolbarRef };
  useKeybindCommand("viewport.toggleSnap", () => toggleSnap(!snapEnabled), {
    ...viewportKeys, enabled: snapTools,
  });
  useKeybindCommand("viewport.toggleGrid", () => toggleGrid(!gridVisible), viewportKeys);
  useKeybindCommand("viewport.toggleCollisions", () => setCollisionsVisible(!collisionsVisible), viewportKeys);
  useKeybindCommand("viewport.toggleOutlines", () => setOutlinesVisible(!outlinesVisible), viewportKeys);
  useKeybindCommand("viewport.toggleNavmesh", () => toggleNavmesh(!navmeshVisible), viewportKeys);
  useKeybindCommand("viewport.toggleGameCamera", () => setPreviewGameCamera(!previewGameCamera), {
    ...viewportKeys, enabled: gameCamera && hasDefaultCamera,
  });
  useKeybindCommand("viewport.toggleDragSelect", () => setDragSelectActive(!dragSelectActive), {
    ...viewportKeys, enabled: dragSelect,
  });
  useKeybindCommand("viewport.toggleMode", () => setMode(viewportMode === "3d" ? "2d" : "3d"), {
    ...viewportKeys, enabled: modeSwitch,
  });
  useKeybindCommand("viewport.drop", () => drop?.(), {
    ...viewportKeys, enabled: Boolean(drop) && !dropDisabled,
  });
  useKeybindCommand("viewport.resetCamera", () => onResetCamera?.(), {
    ...viewportKeys, enabled: Boolean(onResetCamera) && !resetCameraDisabled,
  });

  const litLabel = projectDocument?.settings.render.mode === "cel" ? "CEL" : "PBR";
  const shadingLabel =
    viewportShadingMode === "wireframe"
      ? "Wireframe"
      : viewportShadingMode === "unlit"
        ? "Unlit"
        : litLabel;
  const spaceLabel = gizmoSpace === "world" ? "World" : "Local";
  // A collapsed view island moves the 2D / 3D switch and Game Camera to the top of the View menu.
  const collapsedViewItems: NestedMenuItem[] = [
    ...(modeSwitch
      ? ([{
          type: "checkbox",
          id: "viewport-mode",
          label: "3D Viewport",
          shortcut: modeChord,
          checked: viewportMode === "3d",
          closeOnClick: false,
          testId: `${testIdPrefix}viewport-mode-toggle`,
          onCheckedChange: (checked: boolean) => setMode(checked ? "3d" : "2d"),
        }] satisfies NestedMenuItem[])
      : []),
    ...(gameCamera
      ? ([{
          type: "checkbox",
          id: "game-camera",
          label: "Game Camera",
          shortcut: gameCameraChord,
          checked: previewGameCamera && hasDefaultCamera,
          disabled: !hasDefaultCamera,
          closeOnClick: false,
          testId: `${testIdPrefix}viewport-game-camera-toggle`,
          onCheckedChange: setPreviewGameCamera,
        }] satisfies NestedMenuItem[])
      : []),
  ];
  // One View menu: how the scene draws, then which editor overlays draw on it.
  // SceneLayer and overlay-prefab viewports (no 3D / 2D toggle) are HUD
  // overlays that always draw Unlit, so they offer no shading choice.
  const viewItems: NestedMenuItem[] = [
    ...(!inline && collapsedViewItems.length
      ? [...collapsedViewItems, { type: "separator", id: "collapsed-separator" } satisfies NestedMenuItem]
      : []),
    ...(showViewportModeToggle
      ? ([
          {
            type: "radio-group",
            id: "viewport-shading",
            value: viewportShadingMode,
            closeOnClick: false,
            onValueChange: (value: string) =>
              setViewportShadingMode(value as ViewportShadingMode),
            items: [
              { id: "pbr", label: litLabel, value: "pbr", testId: `${testIdPrefix}viewport-shading-pbr` },
              { id: "unlit", label: "Unlit", value: "unlit", testId: `${testIdPrefix}viewport-shading-unlit` },
              { id: "wireframe", label: "Wireframe", value: "wireframe", testId: `${testIdPrefix}viewport-shading-wireframe` },
            ],
          },
          { type: "separator", id: "shading-separator" },
        ] satisfies NestedMenuItem[])
      : []),
    {
      type: "checkbox",
      id: "show-grid",
      label: "Show Grid",
      shortcut: bindings.get("viewport.toggleGrid")?.[0],
      checked: gridVisible,
      closeOnClick: false,
      testId: `${testIdPrefix}viewport-show-grid-toggle`,
      onCheckedChange: toggleGrid,
    },
    {
      // Selection outlines only: gizmos, handles and guides stay.
      type: "checkbox",
      id: "show-outlines",
      label: "Show Outlines",
      shortcut: bindings.get("viewport.toggleOutlines")?.[0],
      checked: outlinesVisible,
      closeOnClick: false,
      testId: `${testIdPrefix}viewport-show-outlines-toggle`,
      onCheckedChange: setOutlinesVisible,
    },
    // Only where the view draws its world as Pixel Art, by the project or the Scene: off shows it at the screen's resolution.
    ...(showPixelArt && resolvePixelArtSettings(projectDocument?.settings.render.pixelArt, scene?.settings.pixelArt).enabled
      ? ([{
          type: "checkbox",
          id: "show-pixel-art",
          label: "Show Pixel Art",
          checked: pixelArtVisible,
          closeOnClick: false,
          testId: `${testIdPrefix}viewport-show-pixel-art-toggle`,
          onCheckedChange: setPixelArtVisible,
        }] satisfies NestedMenuItem[])
      : []),
    {
      type: "checkbox",
      id: "show-navmesh",
      label: "Show Navmesh",
      shortcut: bindings.get("viewport.toggleNavmesh")?.[0],
      checked: navmeshVisible,
      closeOnClick: false,
      testId: `${testIdPrefix}viewport-show-navmesh-toggle`,
      onCheckedChange: toggleNavmesh,
    },
    {
      type: "checkbox",
      id: "show-collisions",
      label: "Show Collisions",
      shortcut: bindings.get("viewport.toggleCollisions")?.[0],
      checked: collisionsVisible,
      closeOnClick: false,
      testId: `${testIdPrefix}viewport-show-collisions-toggle`,
      onCheckedChange: setCollisionsVisible,
    },
    {
      // An editor preference: every viewport shows or hides its counter together.
      type: "checkbox",
      id: "show-fps",
      label: "Show FPS",
      checked: showFps,
      closeOnClick: false,
      testId: `${testIdPrefix}viewport-show-fps-toggle`,
      onCheckedChange: (enabled: boolean) => void patchEngineViewportPrefs({ viewportShowFps: enabled }),
    },
    ...(onResetCamera
      ? ([
          { type: "separator", id: "camera-separator" },
          {
            // View state only: never a scene edit, so no Undo step and no unsaved change.
            id: "reset-editor-camera",
            label: "Reset Editor Camera",
            shortcut: bindings.get("viewport.resetCamera")?.[0],
            disabled: resetCameraDisabled,
            testId: `${testIdPrefix}viewport-reset-editor-camera`,
            onSelect: onResetCamera,
          },
        ] satisfies NestedMenuItem[])
      : []),
  ];
  // A collapsed top-left island keeps Snap and Grid Settings; the rest goes in More.
  const moreItems: NestedMenuItem[] = [
    ...(gizmoTools
      ? ([{
          type: "checkbox",
          id: "local-space",
          label: "Local Space",
          checked: gizmoSpace === "local",
          closeOnClick: false,
          testId: `${testIdPrefix}gizmo-space-toggle`,
          onCheckedChange: (local: boolean) => setGizmoSpace(local ? "local" : "world"),
        }] satisfies NestedMenuItem[])
      : []),
    ...(dragSelect
      ? ([{
          type: "checkbox",
          id: "drag-select",
          label: "Drag Select",
          shortcut: dragSelectChord,
          checked: dragSelectActive,
          testId: `${testIdPrefix}viewport-drag-select`,
          onCheckedChange: setDragSelectActive,
        }] satisfies NestedMenuItem[])
      : []),
    ...(drop
      ? ([{
          id: "drop",
          label: "Drop",
          shortcut: dropChord,
          disabled: dropDisabled,
          testId: `${testIdPrefix}viewport-drop`,
          onSelect: drop,
        }] satisfies NestedMenuItem[])
      : []),
  ];
  const gridLocked = readOnly && scene !== null;
  const gridValue: SnapValues = {
    gridSize: scene?.settings.grid.tileSize ?? gridSize,
    snapTranslate: scene?.settings.grid.snapTranslate ?? snapTranslate,
    snapRotateDeg: scene?.settings.grid.snapRotateDeg ?? snapRotateDeg,
    snapScale: scene?.settings.grid.snapScale ?? snapScale,
  };
  // A scene stores its grid; other viewports (Prefab) keep it in editor preferences.
  const applyGridSettings = (value: SnapValues) => {
    if (scene) {
      void applySceneChange(documentId, {
        ...scene,
        settings: {
          ...scene.settings,
          grid: {
            ...scene.settings.grid,
            tileSize: value.gridSize,
            snapTranslate: value.snapTranslate,
            snapRotateDeg: value.snapRotateDeg,
            snapScale: value.snapScale,
          },
        },
      });
      return;
    }
    void patchEngineViewportPrefs({
      viewportGridSize: value.gridSize,
      viewportSnapTranslate: value.snapTranslate,
      viewportSnapRotateDeg: value.snapRotateDeg,
      viewportSnapScale: value.snapScale,
    });
  };
  const applyCameraSpeed = (value: number) => {
    void patchEngineViewportPrefs({ viewportFlySpeed: value });
  };
  const settingsItems: NestedMenuItem[] = [
    {
      type: "checkbox",
      id: "joystick",
      label: "Joystick",
      checked: joystickEnabled,
      closeOnClick: false,
      testId: `${testIdPrefix}gizmo-joystick-toggle`,
      onCheckedChange: toggleJoystick,
    },
    {
      type: "checkbox",
      id: "pivot-around-center",
      label: "Pivot Around Center",
      checked: pivotAroundCenter,
      closeOnClick: false,
      testId: `${testIdPrefix}viewport-pivot-around-center-toggle`,
      onCheckedChange: setPivotAroundCenter,
    },
    { type: "separator", id: "settings-separator" },
    {
      // Opens beside the menu like a submenu; the rows apply when the menu closes.
      type: "panel",
      id: "grid-size",
      label: "Grid Settings",
      disabled: gridLocked,
      testId: `${testIdPrefix}viewport-grid-size`,
      contentTestId: `${testIdPrefix}viewport-grid-settings-panel`,
      content: <GridSettingsFields value={gridValue} onSubmit={applyGridSettings} />,
    },
    {
      type: "panel",
      id: "camera-speed",
      label: "Camera Speed",
      testId: `${testIdPrefix}viewport-camera-speed`,
      contentTestId: `${testIdPrefix}viewport-camera-speed-panel`,
      content: <CameraSpeedFields value={flySpeed} onSubmit={applyCameraSpeed} />,
    },
  ];

  const gridSettingsOpen = popup === "grid";
  const selectionTools = (dragSelect || drop) && inline;

  return (
    <div
      ref={(element) => {
        toolbarRef.current = element;
        measureToolbar(element);
      }}
      className="pointer-events-none absolute inset-x-0 top-0 z-10"
      data-testid={`${testIdPrefix}viewport-toolbar`}
      data-collapse={collapse}
    >
      <div className="absolute top-2 left-2 flex items-start gap-1.5">
        {rail ? (
          <div
            role="toolbar"
            aria-orientation="vertical"
            aria-label={brushMode === "landscape" ? "Landscape Tools" : brushMode === "foliage" ? "Foliage Tools" : "Gizmo Tools"}
            className="pointer-events-auto toolbar-island toolbar-rail"
            data-testid={`${testIdPrefix}viewport-tool-rail`}
          >
            {brush ? <BrushRailTools brush={brush} /> : (
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                orientation="vertical"
                disabled={readOnly}
                value={[readOnly ? "none" : gizmoTool]}
                onValueChange={(value) => {
                  const next = value[0] as GizmoTool | undefined;
                  if (next) setGizmoTool(next);
                }}
                aria-label="Gizmo tool"
              >
                {TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  const chord = bindings.get(tool.command)?.[0];
                  return (
                    <Tooltip key={tool.id}>
                      <TooltipTrigger
                        render={
                          <ToggleGroupItem
                            value={tool.id}
                            className="toolbar-island-tool"
                            aria-label={tool.label}
                            aria-keyshortcuts={chord ? ariaKeyShortcuts(chord) : undefined}
                            data-testid={`${testIdPrefix}gizmo-tool-${tool.key}`}
                          >
                            <Icon />
                          </ToggleGroupItem>
                        }
                      />
                      <TooltipContent side="right">
                        {tool.label}
                        <ShortcutKeys chord={chord} decorative />
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </ToggleGroup>
            )}
          </div>
        ) : null}
        <div
          role="toolbar"
          aria-label={brushMode ? "Brush Settings" : "Snapping and Selection"}
          className="pointer-events-auto toolbar-island"
          data-testid={`${testIdPrefix}viewport-toolbar-start`}
        >
          {brush ? <BrushIslandControls brush={brush} collapse={collapse} /> : null}
          {gizmoTools && inline ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={toggleSpace}
                      aria-label={
                        gizmoSpace === "world"
                          ? "World Space; Switch to Local Space"
                          : "Local Space; Switch to World Space"
                      }
                      data-testid={`${testIdPrefix}gizmo-space-toggle`}
                    />
                  }
                >
                  {gizmoSpace === "world" ? <GlobeIcon /> : <BoxIcon />}
                  {labels ? <span>{spaceLabel}</span> : null}
                </TooltipTrigger>
                <TooltipContent>
                  {spaceLabel} Space. Click to Switch to {gizmoSpace === "world" ? "Local" : "World"} Space.
                </TooltipContent>
              </Tooltip>
              <ToolbarSeparator />
            </>
          ) : null}
          {snapTools ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Toggle
                      variant="outline"
                      size="sm"
                      className="toolbar-island-tool"
                      aria-label="Snap Grid"
                      aria-describedby={labels ? snapValueId : undefined}
                      aria-keyshortcuts={snapChord ? ariaKeyShortcuts(snapChord) : undefined}
                      {...snapMenu}
                      aria-haspopup="dialog"
                      pressed={snapEnabled}
                      onPressedChange={toggleSnap}
                      data-testid={`${testIdPrefix}gizmo-snap-toggle`}
                    >
                      <MagnetIcon />
                      {labels ? <span id={snapValueId} className="tabular-nums">{snapIncrement}</span> : null}
                    </Toggle>
                  }
                />
                <TooltipContent>
                  Snap {snapToolLabel} To {snapIncrement}. Hold or Right-Click for Grid Settings.
                  <ShortcutKeys chord={snapChord} decorative />
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="toolbar-island-caret-button"
                      aria-label="Grid Settings"
                      disabled={gridLocked}
                      aria-haspopup="dialog"
                      aria-expanded={gridSettingsOpen}
                      onClick={() => {
                        if (gridSettingsOpen) setPopup(null);
                        else openPopup("grid", "gizmo-grid-settings");
                      }}
                      data-testid={`${testIdPrefix}gizmo-grid-settings`}
                    />
                  }
                >
                  <ChevronDownIcon className="toolbar-island-caret" />
                </TooltipTrigger>
                <TooltipContent>Grid Settings</TooltipContent>
              </Tooltip>
            </>
          ) : null}
          {selectionTools ? <ToolbarSeparator /> : null}
          {dragSelect && inline ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Toggle
                    variant="outline"
                    size="sm"
                    className="toolbar-island-tool"
                    aria-label="Drag Select"
                    aria-keyshortcuts={dragSelectChord ? ariaKeyShortcuts(dragSelectChord) : undefined}
                    pressed={dragSelectActive}
                    onPressedChange={(pressed) => setDragSelectActive(pressed)}
                    data-testid={`${testIdPrefix}viewport-drag-select`}
                  >
                    <SquareDashedMousePointerIcon />
                  </Toggle>
                }
              />
              <TooltipContent>Drag Select <ShortcutKeys chord={dragSelectChord} decorative /></TooltipContent>
            </Tooltip>
          ) : null}
          {drop && inline ? (
            <IconActionButton
              type="button"
              size="sm"
              label="Drop"
              shortcut={dropChord}
              disabled={dropDisabled}
              onClick={drop}
              data-testid={`${testIdPrefix}viewport-drop`}
            >
              <ArrowDownToLineIcon />
            </IconActionButton>
          ) : null}
          {!inline && moreItems.length ? (
            <>
              <ToolbarSeparator />
              <NestedMenu
                items={moreItems}
                size="chrome"
                align="start"
                contentTestId={`${testIdPrefix}viewport-more-menu`}
                contentClassName="w-max min-w-44 whitespace-nowrap"
                trigger={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`More: ${moreItems.map((item) => ("label" in item ? item.label : "")).join(", ")}`}
                    data-testid={`${testIdPrefix}viewport-more`}
                  />
                }
              >
                <EllipsisIcon />
              </NestedMenu>
            </>
          ) : null}
        </div>
      </div>
      <div className="absolute top-2 right-2 flex flex-col items-end gap-1.5">
        <div
          role="toolbar"
          aria-label="View"
          className="pointer-events-auto toolbar-island"
          data-testid={`${testIdPrefix}viewport-toolbar-view`}
        >
          {extra ? (
            <>
              <div ref={measureExtra} className="flex items-center gap-0.5">{extra}</div>
              <ToolbarSeparator />
            </>
          ) : null}
          {modeSwitch && inline ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    // One switch: a press anywhere on the track flips the dimension.
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      role="switch"
                      aria-checked={viewportMode === "3d"}
                      aria-label="3D Viewport"
                      onClick={() => setMode(viewportMode === "3d" ? "2d" : "3d")}
                      className="toolbar-island-segmented"
                      aria-keyshortcuts={modeChord ? ariaKeyShortcuts(modeChord) : undefined}
                      data-testid={`${testIdPrefix}viewport-mode-toggle`}
                    />
                  }
                >
                  <span data-active={viewportMode === "2d"} data-testid={`${testIdPrefix}viewport-mode-2d`}>2D</span>
                  <span data-active={viewportMode === "3d"} data-testid={`${testIdPrefix}viewport-mode-3d`}>3D</span>
                </TooltipTrigger>
                <TooltipContent>
                  Switch 2D / 3D <ShortcutKeys chord={modeChord} decorative />
                </TooltipContent>
              </Tooltip>
              <ToolbarSeparator />
            </>
          ) : null}
          <NestedMenu
            items={viewItems}
            size="chrome"
            align="end"
            contentTestId={`${testIdPrefix}viewport-view-menu`}
            contentClassName="w-max min-w-56 whitespace-nowrap"
            trigger={
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={showViewportModeToggle ? `View: ${shadingLabel}` : "View"}
                data-testid={`${testIdPrefix}viewport-view`}
              />
            }
          >
            <EyeIcon />
            {showViewportModeToggle && labels ? <span>{shadingLabel}</span> : null}
            <ChevronDownIcon className="toolbar-island-caret" />
          </NestedMenu>
          {gameCamera && inline ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Toggle
                    variant="outline"
                    size="sm"
                    aria-label="Game Camera"
                    aria-keyshortcuts={gameCameraChord ? ariaKeyShortcuts(gameCameraChord) : undefined}
                    {...gameCameraMenu}
                    aria-haspopup="dialog"
                    className="toolbar-island-tool aria-disabled:opacity-[var(--label-disabled-control-opacity,50%)]"
                    // Not `disabled`: its tooltip and Camera Speed stay in reach.
                    aria-disabled={!hasDefaultCamera || undefined}
                    pressed={previewGameCamera && hasDefaultCamera}
                    onPressedChange={(pressed) => { if (hasDefaultCamera) setPreviewGameCamera(pressed); }}
                    data-testid={`${testIdPrefix}viewport-game-camera-toggle`}
                  >
                    <VideoIcon />
                  </Toggle>
                }
              />
              <TooltipContent>
                {hasDefaultCamera ? "Look Through the Game Camera." : "Game Camera Needs a Default Camera."} Hold or Right-Click for Camera Speed.
                <ShortcutKeys chord={gameCameraChord} decorative />
              </TooltipContent>
            </Tooltip>
          ) : null}
          <NestedMenu
            items={settingsItems}
            size="chrome"
            align="end"
            contentTestId={`${testIdPrefix}viewport-settings-menu`}
            contentClassName="w-max min-w-56 whitespace-nowrap"
            trigger={
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="Viewport Settings"
                data-testid={`${testIdPrefix}viewport-settings`}
              />
            }
          >
            <Settings2Icon />
          </NestedMenu>
        </div>
        {fps}
      </div>
      <ViewportSettingsPopup
        open={gridSettingsOpen}
        anchor={popupAnchor}
        onOpenChange={(open) => {
          if (!open) setPopup(null);
        }}
        title="Grid Settings"
        description="Grid Size sets the visible cell spacing. Grid Snap sets the movement increment when snapping is on. Both use world units."
        data-testid={`${testIdPrefix}viewport-grid-size-dialog`}
      >
        <GridSettingsFields value={gridValue} onSubmit={applyGridSettings} />
      </ViewportSettingsPopup>
      <ViewportSettingsPopup
        open={popup === "camera"}
        anchor={popupAnchor}
        onOpenChange={(open) => {
          if (!open) setPopup(null);
        }}
        title="Camera Speed"
        description="How fast the editor camera flies in world units per second."
        data-testid={`${testIdPrefix}viewport-camera-speed-popup`}
      >
        <CameraSpeedFields value={flySpeed} onSubmit={applyCameraSpeed} />
      </ViewportSettingsPopup>
    </div>
  );
}
