import { isCoarsePointerEnvironment } from "./prevent-document-overscroll";
import { useTouchUi } from "./touch-ui";

/**
 * Whether a popup list that `interaction` opened focuses its search, so typing starts at once: always, except from a tap
 * on a touch screen in the touch layout, where the on-screen keyboard would cover the list. A touch screen in Compact
 * Mode focuses it too (a hardware keyboard is likely).
 */
export function useSearchFocusOnOpen(): (interaction: string) => boolean {
  const touchUi = useTouchUi();
  const keepKeyboardDown = isCoarsePointerEnvironment() && touchUi;
  return (interaction) => !keepKeyboardDown || interaction === "keyboard";
}
