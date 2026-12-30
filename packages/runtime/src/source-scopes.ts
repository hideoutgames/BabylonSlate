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

/** What a load prepared, and what lets go of it. Nothing holds it yet. */
export interface LoadedSources<Scope extends SourceScope = SourceScope> {
  readonly scope: Scope;
  release(): void;
}

export interface SourceScopesOptions<Scope extends SourceScope> {
  /** `ids` and everything they require. `scope` holds `ids`. */
  closure(ids: readonly string[], scope: Scope): ReadonlySet<string>;
  isFont(guid: string, scope: Scope): boolean;
  isModel(guid: string, scope: Scope): boolean;
  /** Whether the load of `guid` failed since. */
  failed(guid: string): boolean;
  /**
   * The game's Classes, the same objects while they stay, in a list nobody changes later: which Models collide as they
   * look follows them. The same list for as long as they do not change costs nothing to compare.
   */
  classes(): readonly unknown[];
}

type Held<Scope> = { scope: Scope; classes: readonly unknown[]; users: number; release: () => void };

const holdsAll = ({ holds }: SourceScope, ids: Iterable<string>): boolean => {
  for (const id of ids) if (!holds.has(id)) return false;
  return true;
};
const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a === b || (a.length === b.length && a.every((entry, index) => entry === b[index]));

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
   * The smallest scope that loaded and prepared everything a load of `ids` would, the oldest of equal ones, so that a load
   * keeps no more than it must of what others brought. Not for a load that asks for forms of a Font or
   * names a Font itself, since the scope may hold other forms of it; nor for a Model once the Classes changed; nor for an
   * asset whose load failed since.
   */
  const covering = (ids: readonly string[], fontModes?: ReadonlyMap<string, unknown>): Held<Scope> | null => {
    if (fontModes?.size) return null;
    // What the load needs, and the Classes when it needs a Model: built once, whichever scope is looked at. Every scope that
    // is current read the same requirements, so the first one that holds `ids` says what they are.
    let closure: ReadonlySet<string> | undefined;
    let classes: readonly unknown[] | undefined;
    let smallest: Held<Scope> | null = null;
    for (const held of scopes) {
      const { scope } = held;
      if ((smallest && scope.holds.size >= smallest.scope.holds.size) || !holdsAll(scope, ids) || (scope.current && !scope.current())) continue;
      if (!closure) {
        if (ids.some((id) => options.isFont(id, scope))) return null;
        closure = options.closure(ids, scope);
        for (const id of closure) {
          if (options.failed(id)) return null;
          if (!classes && options.isModel(id, scope)) classes = options.classes();
        }
      }
      if (holdsAll(scope, closure) && (!classes || sameList(held.classes, classes))) smallest = held;
    }
    return smallest;
  };
  return {
    /** Holds what a load prepared, which others may share. What comes back is its owner's release: the load's own runs with the last user's. */
    hold({ scope, release }: LoadedSources<Scope>): () => void {
      const held: Held<Scope> = { scope, classes: options.classes(), users: 1, release };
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
