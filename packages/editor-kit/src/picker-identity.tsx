import { useContext, type ReactNode } from "react";
import { isThumbnailableAssetType } from "@haptic/assets";
import { assetTypeLabel } from "@haptic/core";
import { AssetThumbnail, PickerAssetGuidContext, useAssetThumbnailUrl } from "./asset-thumbnail";
import type { ClassPickerEntry } from "./class-picker";
import { classListLabels, classTooltip } from "./class-search-item";
import { TypeVisualIcon, resolveTypeVisual, type TypeVisualQuery } from "./type-visuals";

export interface PickerIdentityProps {
  label: string;
  description?: string;
  /** What the label does not say, such as a Class's id. */
  tooltip?: string;
  leading?: ReactNode;
  visual?: TypeVisualQuery;
}

/** Icon + name + muted type line shared by picker triggers and SearchDialog rows. */
export function PickerIdentity({
  label,
  description,
  tooltip,
  leading,
  visual,
}: PickerIdentityProps) {
  // A closed asset picker shows the asset's thumbnail in place of the type icon.
  const pickedGuid = useContext(PickerAssetGuidContext);
  const assetType = visual?.assetType;
  const thumbnailUrl = useAssetThumbnailUrl(!leading && assetType && isThumbnailableAssetType(assetType) ? pickedGuid : null);
  const glyph =
    leading ??
    (thumbnailUrl ? <AssetThumbnail url={thumbnailUrl} type={assetType} className="size-[22px]" data-testid="picker-thumbnail" />
      : visual ? <TypeVisualIcon visual={resolveTypeVisual(visual)} /> : null);
  return (
    <span className="flex min-w-0 items-center gap-2" title={tooltip}>
      {glyph}
      <span className="flex min-w-0 flex-col text-left">
        <span className="truncate">{label}</span>
        {description ? (
          <span data-slot="picker-description" className="truncate text-xs text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
    </span>
  );
}

export function assetRowIdentity(
  asset: { name: string; type: string } | undefined,
): {
  displayLabel?: string;
  displayType?: string;
  visual?: TypeVisualQuery;
} {
  if (!asset) return {};
  return {
    displayLabel: asset.name,
    displayType: assetTypeLabel(asset.type),
    visual: { assetType: asset.type },
  };
}

/** The id a project gives an asset; class ids and engine ids (`engine:…`) read as names. */
const ASSET_GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What a picker shows for a stored value it finds no name for: "Missing Asset" for an asset that is gone, never its guid. */
export function unresolvedPickerLabel(value: string): string {
  return ASSET_GUID.test(value) ? "Missing Asset" : value;
}

/** The Enum, Structure or Data Definition a type row picked: `asset`, or what its stored `guid` says once that is gone. */
export function typeAssetRowIdentity(
  asset: { name: string; type: string } | undefined,
  guid: string | undefined,
  type: string,
): ReturnType<typeof assetRowIdentity> {
  return assetRowIdentity(asset ?? (guid ? { name: unresolvedPickerLabel(guid), type } : undefined));
}

export function classRowIdentity(
  entry: { id: string; name: string } | undefined,
  fallbackId?: string | null,
): {
  displayLabel?: string;
  displayType?: string;
  displayTooltip?: string;
  visual?: TypeVisualQuery;
} {
  const id = entry?.id ?? fallbackId?.trim();
  if (!id) return {};
  return {
    displayLabel: entry?.name ?? id,
    displayType: "Class",
    ...(entry && entry.name !== id ? { displayTooltip: classTooltip(entry.name, id) } : {}),
    visual: { classId: id, family: "class" },
  };
}

/**
 * What a field shows for the Class `classId` picked from `entries`, as their list shows it: its name, with its folder
 * where another of them has the same one (`classListLabels`). `otherwise` stands for a class the list does not have.
 */
export function pickedClassIdentity(
  entries: readonly Pick<ClassPickerEntry, "id" | "name" | "path">[],
  classId: string | null | undefined,
  otherwise?: { id: string; name: string },
): ReturnType<typeof classRowIdentity> {
  const id = classId?.trim();
  const entry = entries.find((candidate) => candidate.id === id);
  if (!entry) return classRowIdentity(otherwise, id);
  const namesakes = entries.filter((candidate) => candidate.name === entry.name);
  const displayLabel = classListLabels(namesakes)[namesakes.indexOf(entry)]!;
  const displayTooltip = classTooltip(entry.name, entry.id, displayLabel);
  return { ...classRowIdentity(entry), displayLabel, ...(displayTooltip ? { displayTooltip } : {}) };
}

/** Closed picker button contents: identity row, or a plain empty label. */
export function selectedPickerIdentity(
  identity: {
    displayLabel?: string;
    displayType?: string;
    displayTooltip?: string;
    visual?: TypeVisualQuery;
  },
  emptyLabel = "None",
) {
  if (!identity.displayLabel) return <span className="truncate">{emptyLabel}</span>;
  return (
    <PickerIdentity
      label={identity.displayLabel}
      description={identity.displayType}
      tooltip={identity.displayTooltip}
      visual={identity.visual}
    />
  );
}
