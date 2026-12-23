import { useEffect, useMemo, useState } from "react";
import { AppWindowIcon, ChevronDownIcon } from "lucide-react";
import { NestedMenu, useToolbarOverflowEntry, type NestedMenuItem } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  useActiveDocumentState,
  useDockWindowTick,
  useDocumentActions,
  useOpenDocumentTabs,
  useProjectState,
  useRegistryState,
} from "../context/document-context";
import {
  isDockviewDocumentKind,
  listDockWindows,
} from "../shell/window-catalog";
import { TOOLBAR_OVERFLOW_PRIORITY } from "../lib/toolbar-overflow-priority";
import { hasSceneModes } from "../shell/scene-document-layout";
import { usePhoneLayout } from "../shell/use-platform-layout";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import {
  classDocumentShowsPrefab,
  classParentLookup,
} from "../lib/content-browser-helpers";

export function WindowsMenu() {
  const { toggleDockWindow, resetDockLayout, isDockWindowOpen, getOpenDockWindowCount } =
    useDocumentActions();
  const bindings = useKeybindings();
  const phone = usePhoneLayout();
  const { projectName } = useProjectState();
  const openDocuments = useOpenDocumentTabs();
  const { activeDocumentId, sceneMode } = useActiveDocumentState();
  const { assetRegistry, registryEpoch } = useRegistryState();
  // Dock windows opening or closing: `isDockWindowOpen` and the count change.
  const dockWindowTick = useDockWindowTick();
  const [menuOpen, setMenuOpen] = useState(false);

  const activeDoc = openDocuments.find((doc) => doc.id === activeDocumentId);
  const activeKind = activeDoc?.ref.kind;
  const activePath = activeDoc?.ref.path;
  const canToggleWindows = isDockviewDocumentKind(activeKind);
  const sourceControlIntegrated = activeDoc?.sourceControlIntegrated;
  // Class ancestry only changes with the registry, not with document edits.
  const actorPrefab = useMemo(() => {
    void registryEpoch;
    if (activeKind !== "graph" || !activePath) return true;
    const indexed = assetRegistry?.getByPath(activePath);
    if (!indexed) return true;
    return classDocumentShowsPrefab(
      indexed.header.parentClass,
      classParentLookup(assetRegistry?.list() ?? []),
    );
  }, [activeKind, activePath, assetRegistry, registryEpoch]);
  const openDockWindowCount = getOpenDockWindowCount();
  // The phone shows one window at a time and has no layout to reset.
  const canResetLayout = Boolean(projectName) && canToggleWindows && !phone;
  useKeybindCommand("editor.resetLayout", () => resetDockLayout(), { enabled: canResetLayout });
  const resetLayoutShortcut = bindings.get("editor.resetLayout")?.[0];

  useEffect(() => {
    if (!projectName || !canToggleWindows) {
      setMenuOpen(false);
    }
  }, [canToggleWindows, projectName]);

  const items = useMemo((): NestedMenuItem[] => {
    // `isDockWindowOpen` answers for the document in front, as its windows are now.
    void activeDocumentId;
    void dockWindowTick;
    const windows = isDockviewDocumentKind(activeKind)
      ? listDockWindows(activeKind, {
          actorPrefab,
          sceneMode: hasSceneModes(activeKind) ? sceneMode : undefined,
          sourceControlIntegrated,
        })
      : [];
    const toggles = windows.map((entry): NestedMenuItem => {
      const open = isDockWindowOpen(entry.id);
      return {
        id: entry.id,
        type: "checkbox",
        label: entry.title,
        checked: open,
        closeOnClick: false,
        disabled: open && openDockWindowCount === 1,
        testId: `windows-menu-${entry.id}`,
        onCheckedChange: () => {
          toggleDockWindow(entry.id);
        },
      };
    });
    return [
      ...toggles,
      { type: "separator", id: "reset-layout-separator" },
      {
        id: "reset-layout",
        label: "Reset Layout",
        disabled: !canResetLayout,
        shortcut: resetLayoutShortcut,
        testId: "windows-menu-reset-layout",
        onSelect: () => resetDockLayout(),
      },
    ];
  }, [
    activeDocumentId,
    dockWindowTick,
    canResetLayout,
    resetDockLayout,
    resetLayoutShortcut,
    activeKind,
    actorPrefab,
    sceneMode,
    sourceControlIntegrated,
    isDockWindowOpen,
    openDockWindowCount,
    toggleDockWindow,
  ]);

  // Collapsed into the toolbar's More Actions menu when the bar is too narrow.
  useToolbarOverflowEntry("windows", TOOLBAR_OVERFLOW_PRIORITY.windows, [{
    type: "submenu",
    id: "windows",
    label: "Windows",
    icon: <AppWindowIcon />,
    disabled: !projectName || !canToggleWindows,
    items,
    contentTestId: "windows-menu-overflow-content",
  }]);

  return (
    <NestedMenu
      items={items}
      open={menuOpen}
      onOpenChange={setMenuOpen}
      align="end"
      contentTestId="windows-menu-content"
      contentClassName="min-w-44 duration-0 data-open:animate-none data-closed:animate-none"
      trigger={
        <Button
          size="sm"
          variant="outline"
          data-testid="windows-menu"
          className="chrome-action-button"
          aria-label="Windows"
          disabled={!projectName || !canToggleWindows}
        />
      }
    >
      <AppWindowIcon data-icon="inline-start" />
      <span className="chrome-wide-label">Windows</span>
      <ChevronDownIcon data-icon="inline-end" />
    </NestedMenu>
  );
}
