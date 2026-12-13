import { TypeVisualIcon, resolveTypeVisual, type NestedMenuItem } from "@haptic/editor-kit";
import { GroupIcon, ReplaceIcon } from "lucide-react";
import { wrapContainerSections } from "./wrap-and-replace";

/**
 * The Wrap With and Replace With submenus the Outliner and a SceneLayerActor Class's component tree share: the
 * containers by Add Component group with their titles and icons. A refused action keeps its submenu, which says why
 * above its greyed entries.
 */
function containerItems(prefix: string, options: { refusal: string | null; exclude?: string; onPick: (classId: string) => void }): NestedMenuItem[] {
  const items: NestedMenuItem[] = [];
  if (options.refusal) items.push({ type: "label", id: `${prefix}-reason`, label: options.refusal, testId: `${prefix}-reason` });
  wrapContainerSections().forEach((section, index) => {
    const elements = section.elements.filter((element) => element.key !== options.exclude);
    if (elements.length === 0) return;
    if (index > 0 || options.refusal) items.push({ type: "separator", id: `${prefix}-separator-${section.label}` });
    items.push({ type: "label", id: `${prefix}-group-${section.label}`, label: section.label });
    for (const element of elements) {
      items.push({
        id: `${prefix}-${element.key}`,
        label: element.title,
        icon: <TypeVisualIcon visual={resolveTypeVisual({ classId: element.key, family: "class" })} />,
        disabled: options.refusal !== null,
        testId: `${prefix}-${element.key}`,
        onSelect: () => options.onPick(element.key),
      });
    }
  });
  return items;
}

export function wrapWithMenuItem(prefix: string, refusal: string | null, onPick: (classId: string) => void): NestedMenuItem {
  return {
    type: "submenu",
    id: "wrap-with",
    label: "Wrap With",
    icon: <GroupIcon />,
    testId: `${prefix}-wrap-with`,
    contentTestId: `${prefix}-wrap-with-menu`,
    items: containerItems(`${prefix}-wrap`, { refusal, onPick }),
  };
}

export function replaceWithMenuItem(prefix: string, current: string, refusal: string | null, onPick: (classId: string) => void): NestedMenuItem {
  return {
    type: "submenu",
    id: "replace-with",
    label: "Replace With",
    icon: <ReplaceIcon />,
    testId: `${prefix}-replace-with`,
    contentTestId: `${prefix}-replace-with-menu`,
    items: containerItems(`${prefix}-replace`, { refusal, exclude: current, onPick }),
  };
}
