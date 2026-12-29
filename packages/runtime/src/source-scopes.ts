/**
 * The prepared assets a page holds for its running game, for Play in the editor and the player alike: the Scenes,
 * preloads, voices and command loads that each own some, and which of them a further load may use instead of its own.
 */

/** What one owner holds: everything its assets require, prepared for the renderer and told to the game. */
export interface SourceScope {
  readonly holds: ReadonlySet<string>;
  /** Whether a load now would still read the same; false once one of them was saved again. */
  readonly current?: () => boolean;
}

export interface SourceScopesOptions<Scope extends SourceScope> {
  /** `ids` and everything they require. `scope` holds `ids`. */
  closure(ids: readonly string[], scope: Scope): ReadonlySet<string>;
  isFont(guid: string): boolean;
  isModel(guid: string): boolean;
  /** Whether the load of `guid` failed since. */
  failed(guid: string): boolean;
  /** The game's Classes, the same objects while they stay: which Models collide as they look follows them. */
  classes(): readonly unknown[];
}

type Held<Scope> = { scope: Scope; classes: readonly unknown[]; users: number; release: () => void };

const once = (run: () => void): (() => void) => {
  let done = false;
  return () => { if (!done) { done = true; run(); } };
};

export function createSourceScopes<Scope extends SourceScope>(options: SourceScopesOptions<Scope>) {
  const scopes = new Set<Held<Scope>>();
  const leave = (held: Held<Scope>) => {
    if (--held.users > 0) return;
    scopes.delete(held);
    held.release();
  };
  /**
   * A scope that loaded and prepared everything a load of `ids` would. Not for a load that asks for forms of a Font or
   * names a Font itself, since the scope may hold other forms of it; nor for a Model once the Classes changed; nor for an
   * asset whose load failed since.
   */
  const covering = (ids: readonly string[], fontModes?: ReadonlyMap<string, unknown>): Held<Scope> | null => {
    if (fontModes?.size || ids.some(options.isFont)) return null;
    let classes: readonly unknown[] | undefined;
    for (const held of scopes) {
      if (!ids.every((id) => held.scope.holds.has(id))) continue;
      const closure = [...options.closure(ids, held.scope)];
      if (closure.some((id) => !held.scope.holds.has(id) || options.failed(id))) continue;
      if (closure.some(options.isModel)) {
        const now = classes ??= options.classes();
        if (held.classes.length !== now.length || held.classes.some((entry, index) => entry !== now[index])) continue;
      }
      if (held.scope.current && !held.scope.current()) continue;
      return held;
    }
    return null;
  };
  return {
    /** Holds a prepared scope, which others may share. What comes back is its owner's release: `release` runs with the last user's. */
    hold(scope: Scope, release: () => void): () => void {
      const held: Held<Scope> = { scope, classes: [...options.classes()], users: 1, release };
      scopes.add(held);
      return once(() => leave(held));
    },
    /** Uses a held scope for a load of `ids`, whose release comes back; null when none covers it. */
    share(ids: readonly string[], fontModes?: ReadonlyMap<string, unknown>): (() => void) | null {
      const held = covering(ids, fontModes);
      if (!held) return null;
      held.users += 1;
      return once(() => leave(held));
    },
    /** Whether a held scope covers a load of `ids`. */
    covers: (ids: readonly string[]): boolean => covering(ids) !== null,
    /** Whether a held scope holds `guid`. */
    holds(guid: string): boolean {
      for (const held of scopes) if (held.scope.holds.has(guid)) return true;
      return false;
    },
  };
}
