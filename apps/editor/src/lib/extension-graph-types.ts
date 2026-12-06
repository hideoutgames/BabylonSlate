import type { ExtensionDescriptor, ExtensionGraphTypeContribution } from "@haptic/assets";

/** A graph type an enabled extension declares, with the extension it belongs to. */
export type ExtensionGraphTypeDescriptor = ExtensionGraphTypeContribution & {
  extensionGuid: string;
  extensionName: string;
  /** The game library whose exports the graph's nodes call. */
  libraryName: string;
};

/** Graph types of the enabled, valid packages of a resolved order, in that order. */
export function extensionGraphTypes(order: readonly ExtensionDescriptor[]): ExtensionGraphTypeDescriptor[] {
  return order.flatMap((entry) => entry.invalid ? [] : (entry.settings.contributes.graphTypes ?? []).map((declared) => ({
    ...declared,
    extensionGuid: entry.extensionGuid,
    extensionName: entry.settings.displayName,
    libraryName: entry.settings.libraryName,
  })));
}
