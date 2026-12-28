/**
 * What `entries` say of component properties, by class and then by property. Maps, because every write a script makes to
 * a component's variable asks, and a name looked up in a plain object of its own properties costs more.
 */
export function componentPropertyTable<T>(
  entries: Iterable<readonly [classId: string, properties: Readonly<Record<string, T>>]>,
): ReadonlyMap<string, ReadonlyMap<string, T>> {
  return new Map([...entries].map(([classId, properties]) => [classId, new Map(Object.entries(properties))]));
}
