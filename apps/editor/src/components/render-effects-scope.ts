import type { RenderEffectsOverrides, RenderEffectsSettings } from "@haptic/core";

/** One effects field: a top-level key, or a group key and its leaf. */
export type EffectsPath = readonly [key: keyof RenderEffectsSettings, leaf?: string];
export type EffectsChange = readonly [path: EffectsPath, value: unknown];

/** The project's effects as the Post-Processing rows edit them. */
export interface EffectsScope {
  value: RenderEffectsSettings;
  /** What each row's Reset restores. */
  defaults: RenderEffectsSettings;
  /** Applies the changes as one edit. */
  set(...changes: EffectsChange[]): void;
}

export function readEffect(settings: RenderEffectsSettings | RenderEffectsOverrides, [key, leaf]: EffectsPath): unknown {
  const value = (settings as Record<string, unknown>)[key];
  if (leaf === undefined) return value;
  return value && typeof value === "object" ? (value as Record<string, unknown>)[leaf] : undefined;
}

export function withEffect<T extends object>(settings: T, [key, leaf]: EffectsPath, value: unknown): T {
  const source = settings as Record<string, unknown>;
  if (leaf === undefined) return { ...source, [key]: value } as T;
  return { ...source, [key]: { ...(source[key] as Record<string, unknown> | undefined), [leaf]: value } } as T;
}

export function withoutEffect(overrides: RenderEffectsOverrides, [key, leaf]: EffectsPath): RenderEffectsOverrides {
  const next = { ...overrides } as Record<string, unknown>;
  if (leaf === undefined) {
    delete next[key];
    return next as RenderEffectsOverrides;
  }
  const group = { ...(next[key] as Record<string, unknown> | undefined) };
  delete group[leaf];
  if (Object.keys(group).length > 0) next[key] = group;
  else delete next[key];
  return next as RenderEffectsOverrides;
}

export function projectEffectsScope(
  project: RenderEffectsSettings,
  onChange: (value: RenderEffectsSettings) => void,
  defaults: RenderEffectsSettings,
): EffectsScope {
  return {
    value: project,
    defaults,
    set: (...changes) => onChange(changes.reduce((next, [path, value]) => withEffect(next, path, value), project)),
  };
}
