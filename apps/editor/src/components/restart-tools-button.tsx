import { RotateCcwIcon } from "lucide-react";
import { ToolbarOverflowItem } from "@haptic/editor-kit";
import { useEditorTools } from "../context/editor-tools-context";
import { TOOLBAR_OVERFLOW_PRIORITY } from "../lib/toolbar-overflow-priority";
import { ActionFeedbackButton } from "./action-feedback-button";

/**
 * The main toolbar's Restart Tools: shown while a running Editor Utility Object, or code loaded with it, differs from
 * what runs. A tool may hold work its graph set up, so nothing restarts until this is pressed.
 */
export function RestartToolsButton() {
  const { restart } = useEditorTools();
  if (!restart) return null;
  return (
    <ToolbarOverflowItem
      id="restart-tools"
      priority={TOOLBAR_OVERFLOW_PRIORITY.documentAction}
      items={[{ id: "restart-tools", label: "Restart Tools", icon: <RotateCcwIcon />, onSelect: () => void restart().catch(() => { /* The Output Log says why. */ }) }]}
    >
      <ActionFeedbackButton
        icon={RotateCcwIcon}
        label="Restart Tools"
        hint="Shuts the editor tools down and starts them with the code as it is now. What they keep in memory is lost."
        className="chrome-action-button"
        data-testid="restart-editor-tools"
        onAction={restart}
      >
        <span className="chrome-optional-label">Restart Tools</span>
      </ActionFeedbackButton>
    </ToolbarOverflowItem>
  );
}
