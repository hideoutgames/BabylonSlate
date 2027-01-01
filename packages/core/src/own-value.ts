/**
 * Sets `record[key]` as a value of the record's own, whatever the key is called. Assigning `__proto__` on a new record
 * would change what the record inherits from and lose the value, so every copy keyed by names people choose (a
 * Structure's fields, Save Data, Blackboard keys) goes through this.
 */
export function setOwnValue(record: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") Object.defineProperty(record, key, { value, enumerable: true, configurable: true, writable: true });
  else record[key] = value;
}
