import { useMemo } from "react";
import { ArrayProperty, classListLabels } from "@haptic/editor-kit";
import {
  TEXT2D_APPEAR_MODES, TEXT2D_APPEAR_MODE_LABELS, text2DCustomAppearMode, text2DCustomAppearModeClassId,
  type Text2DAppearModeEntry,
} from "@haptic/core";
import { RICH_TEXT_2D_APPEAR_MODE_CLASS_ID } from "@haptic/object-model";
import { useRegistryState } from "../context/document-context";
import { subclassClassEntries } from "../lib/component-property-rows";

type AppearModesFieldProps = {
  value: readonly Text2DAppearModeEntry[];
  /** The Class's modes, which these follow until changed; without it, Reset gives none. */
  inheritedValue?: readonly Text2DAppearModeEntry[];
  onChange: (modes: Text2DAppearModeEntry[]) => void;
  /** The project's Rich Text 2D Appear Mode Classes. */
  customClasses?: readonly { id: string; name: string; path?: string }[];
  "data-testid"?: string;
};

/** Shared Scene/Prefab constraint on the reusable array property. */
export function RichTextAppearModesField({ value, onChange, inheritedValue, customClasses = [], "data-testid": testId }: AppearModesFieldProps) {
  // A chosen Class that no longer exists keeps its entry, so the list still shows what is stored.
  const labels = classListLabels(customClasses);
  const names = new Map(customClasses.map(({ id }, index) => [id, labels[index]!]));
  const classIds = [...new Set([...names.keys(), ...value.flatMap((mode) => text2DCustomAppearModeClassId(mode) ?? [])])];
  return <div className="p-2">
    <ArrayProperty<Text2DAppearModeEntry>
      label="Appear Modes" itemLabel="Mode" addLabel="Add Mode"
      value={value} onChange={(next) => onChange(next.includes("instant") ? ["instant"] : next)}
      options={[
        ...TEXT2D_APPEAR_MODES.map((mode) => ({ id: mode, value: mode as Text2DAppearModeEntry, label: TEXT2D_APPEAR_MODE_LABELS[mode] })),
        ...classIds.map((classId) => ({ id: text2DCustomAppearMode(classId), value: text2DCustomAppearMode(classId) as Text2DAppearModeEntry, label: `${names.get(classId) ?? classId} (Custom)` })),
      ]}
      unique maxItems={value.includes("instant") ? 1 : TEXT2D_APPEAR_MODES.length - 1 + classIds.length} defaultValue={inheritedValue ?? []} inherits={inheritedValue !== undefined} emptyLabel="Off"
      description="Combine Fade, Scale, Slide and custom modes once each. Instant replaces the other modes. An empty array disables appearing."
      data-testid={testId ?? "rich-text-appear-modes"}
    />
  </div>;
}

/** The field with the open project's Rich Text 2D Appear Mode Classes as its custom modes. */
export function ProjectRichTextAppearModesField(props: Omit<AppearModesFieldProps, "customClasses">) {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const customClasses = useMemo(() => {
    void registryEpoch;
    return subclassClassEntries(RICH_TEXT_2D_APPEAR_MODE_CLASS_ID, assetRegistry?.list() ?? [])
      .filter((entry) => entry.id !== RICH_TEXT_2D_APPEAR_MODE_CLASS_ID);
  }, [assetRegistry, registryEpoch]);
  return <RichTextAppearModesField {...props} customClasses={customClasses} />;
}
