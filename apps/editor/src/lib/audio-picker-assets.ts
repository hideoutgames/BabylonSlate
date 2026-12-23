/** The registry's assets of `types`, as an asset picker lists them. */
export function audioPickerAssets(
  list: ReadonlyArray<{ header: { guid: string; name: string; type: string }; path: string }>,
  types: readonly string[],
) {
  return list
    .filter((asset) => types.includes(asset.header.type))
    .map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path }));
}
