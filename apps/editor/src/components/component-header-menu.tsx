import type { ReactNode } from "react";
import {
  ContextMenuOverlay,
  primeSoftKeyboard,
  useContextMenu,
  useContextMenuGesture,
  useEditorReadOnly,
  type ContextMenuItem,
  type UseContextMenuGestureResult,
} from "@haptic/editor-kit";
import type { SerializedComponent } from "@haptic/core";
import { ClipboardPasteIcon, CopyIcon, PencilIcon } from "lucide-react";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { copyComponentData, type CopiedComponent } from "../lib/component-clipboard";

/**
 * The right-click / long-press menu of an Inspector component card's header: **Copy** puts the component's data on
 * the session's component clipboard, **Paste** (only for a copy of the same class) applies it with `paste`, and
 * **Rename**, where the card has one, starts its inline rename. Bind `bind` on the header's title; the hold is
 * exclusive and its release click is consumed, so a title that toggles the card stays as it is. Paste and Rename
 * show disabled without their callback, and where the card's rows are read-only (`useEditorReadOnly`: an authoring
 * lock such as Simulation Play); Copy stays available.
 */
export function useComponentHeaderMenu({
  component,
  paste,
  rename,
  extraItems,
}: {
  /** The component the card shows; a multi-selection card passes the first selected actor's. */
  component: Pick<SerializedComponent, "classId" | "properties" | "variables" | "materialInstance">;
  paste?: (copied: CopiedComponent) => void;
  rename?: () => void;
  /** Items the card adds after Copy, Paste and Rename. */
  extraItems?: () => ContextMenuItem[];
}): { bind: UseContextMenuGestureResult; overlay: ReactNode } {
  const sessionState = useEditorSessionState();
  const readOnly = useEditorReadOnly();
  const items = (): ContextMenuItem[] => [
    {
      id: "component-copy",
      label: "Copy",
      icon: <CopyIcon />,
      testId: "component-copy",
      onSelect: () => sessionState.copyComponent(copyComponentData(component)),
    },
    {
      id: "component-paste",
      label: "Paste",
      icon: <ClipboardPasteIcon />,
      testId: "component-paste",
      disabled: readOnly || !paste || !sessionState.hasCopiedComponent(component.classId),
      onSelect: () => {
        const copied = sessionState.readCopiedComponent();
        if (copied && paste) paste(copied);
      },
    },
    ...(rename
      ? [{
          id: "component-rename",
          label: "Rename",
          icon: <PencilIcon />,
          testId: "component-rename",
          disabled: readOnly,
          onSelect: () => {
            primeSoftKeyboard();
            rename();
          },
        }]
      : []),
    ...(extraItems?.() ?? []),
  ];
  const { menu, closeMenu, openMenuAt } = useContextMenu({ items });
  const bind = useContextMenuGesture({ onMenu: openMenuAt, exclusive: true, suppressClickAfterHold: true });
  return {
    bind,
    overlay: <ContextMenuOverlay menu={menu} onClose={closeMenu} contentTestId="component-context-menu" />,
  };
}
