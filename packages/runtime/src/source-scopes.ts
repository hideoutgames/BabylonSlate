/**
 * The prepared assets a page holds for its running game, for Play in the editor and the player alike: the Scenes,
 * preloads, voices and command loads that each own some, and which of them a further load may use instead of its own.
 *
 * A scope has owners, who loaded it, and sharers, the commands that use it instead of a load of their own. Once its last
 * owner leaves, its sharers go on to scopes that hold what they use and no more (`handOver`), so that one of them never
 * keeps a whole Scene loaded.
 */

/**
 * How long the sharers of a scope whose last owner left stay on it before they are handed over. An actor's Class load is
 * dropped before the actor itself goes, in messages of their own, so most sharers go right after the owner: only one that
 * is still there after this wait gets a load. The storage keeps what is released about as long.
 */
const HAND_OVER_DELAY_MS = 1000;
/** How often loads for the sharers of one scope are started, as far as they fail. */
const HAND_OVER_TRIES = 3;

/** What one load holds: everything its assets require, prepared for the renderer and told to the game. */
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
  /**
   * Loads and prepares `ids` for the sharers of a scope that no owner holds any more. It lets go of everything itself when
   * it fails, as when `signal` ends it because the last of those sharers went.
   */
  load(ids: readonly string[], signal: AbortSignal): Promise<LoadedSources<Scope>>;
  /** Such a load failed. Its sharers keep the scope they have, whole, so nothing they use is gone. Called for each of its tries. */
  loadFailed(ids: readonly string[], error: unknown, kept: Scope): void;
}

interface Held<Scope extends SourceScope> extends LoadedSources<Scope> {
  readonly classes: readonly unknown[];
  readonly users: Set<User<Scope>>;
  /** The loads under way for its sharers since its last owner left. While there is one, no further load may share it. */
  readonly replacements: Set<Replacement<Scope>>;
  /** Runs while its sharers wait for their hand-over. */
  timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * How often loads for its sharers were started. One that failed leaves them here, and is tried again when a sharer
   * leaves or another scope is handed over. From the first on, nothing new comes to it: that would keep it whole for longer.
   */
  tries: number;
}
interface User<Scope extends SourceScope> {
  /** The scope it uses now. */
  held: Held<Scope>;
  /** What a sharer uses of the scope; null for an owner. */
  ids: readonly string[] | null;
  replacement: Replacement<Scope> | null;
}
/** One load for the sharers of a scope that use the same assets. */
interface Replacement<Scope extends SourceScope> {
  readonly ids: readonly string[];
  readonly users: Set<User<Scope>>;
  readonly controller: AbortController;
}

const holdsAll = ({ holds }: Pick<SourceScope, "holds">, ids: Iterable<string>): boolean => {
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
  let disposed = false;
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
      if (held.replacements.size || held.tries) continue;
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
  const add = ({ scope, release }: LoadedSources<Scope>): Held<Scope> => {
    const held: Held<Scope> = { scope, release, classes: options.classes(), users: new Set(), replacements: new Set(), timer: undefined, tries: 0 };
    scopes.add(held);
    return held;
  };
  const join = (held: Held<Scope>, ids: readonly string[] | null): (() => void) => {
    const user: User<Scope> = { held, ids, replacement: null };
    held.users.add(user);
    return once(() => leave(user));
  };
  /** The users of `replacement` go over to `to`, all at once. Nothing is released here. */
  const move = (replacement: Replacement<Scope>, from: Held<Scope>, to: Held<Scope>, as: "owners" | "sharers") => {
    from.replacements.delete(replacement);
    for (const user of replacement.users) {
      user.held = to;
      user.replacement = null;
      if (as === "owners") user.ids = null;
      to.users.add(user);
      from.users.delete(user);
    }
  };
  const leave = (user: User<Scope>) => {
    const { held, replacement } = user;
    held.users.delete(user);
    if (replacement) {
      replacement.users.delete(user);
      if (!replacement.users.size) {
        held.replacements.delete(replacement);
        replacement.controller.abort(new Error("Nothing uses these assets any more."));
      }
    }
    settle(held);
  };
  /**
   * What a scope comes to once a user left it: released after the last one, handed over once only sharers are left and
   * `HAND_OVER_DELAY_MS` has passed, by what it is then. Until then it may be shared as any other, but for one whose
   * sharers' load has failed, which nothing new shares. The page's own calls in here may let further users go before they
   * return, so each looks at the scope as it is by then.
   */
  const settle = (held: Held<Scope>) => {
    if (!held.users.size) {
      clearTimeout(held.timer);
      if (scopes.delete(held)) held.release();
      return;
    }
    if (!mayHandOver(held)) return;
    held.timer = setTimeout(() => {
      held.timer = undefined;
      handOver(held);
      for (const other of [...scopes]) if (other !== held && other.tries && mayHandOver(other)) handOver(other);
    }, HAND_OVER_DELAY_MS);
  };
  /** The session goes on, only sharers are left, nothing for them waits or is under way, and it did not fail too often. */
  const mayHandOver = (held: Held<Scope>): boolean => {
    if (disposed || !held.users.size || held.timer !== undefined || held.replacements.size || held.tries >= HAND_OVER_TRIES) return false;
    for (const { ids } of held.users) if (!ids) return false;
    return true;
  };
  /**
   * Takes the sharers of a scope without an owner to scopes of what they use: one that is held already, else a load of
   * their own, one for each distinct list of assets, so that no sharer keeps what only another one uses. They stay where
   * they are until that load is complete. A scope whose sharers use all of it stays as it is.
   */
  const handOver = (held: Held<Scope>) => {
    const byAssets = new Map<string, Replacement<Scope>>();
    const used = new Set<string>();
    for (const user of held.users) {
      const ids = user.ids!, key = [...ids].sort().join("\0");
      let replacement = byAssets.get(key);
      if (!replacement) {
        byAssets.set(key, replacement = { ids, users: new Set(), controller: new AbortController() });
        for (const id of options.closure(ids, held.scope)) used.add(id);
      }
      replacement.users.add(user);
    }
    if (holdsAll({ holds: used }, held.scope.holds)) return;
    for (const replacement of byAssets.values()) {
      held.replacements.add(replacement);
      for (const user of replacement.users) user.replacement = replacement;
    }
    for (const replacement of byAssets.values()) {
      const other = covering(replacement.ids);
      if (other) move(replacement, held, other, "sharers");
    }
    if (!held.users.size) { settle(held); return; }
    held.tries += 1;
    for (const replacement of held.replacements) replace(held, replacement);
  };
  const replace = (held: Held<Scope>, replacement: Replacement<Scope>) => {
    const { ids, users, controller } = replacement;
    void options.load(ids, controller.signal).then((loaded) => {
      // Its last user went meanwhile: the load ended all the same, and nothing wants it.
      if (!users.size) { loaded.release(); return; }
      move(replacement, held, add(loaded), "owners");
      settle(held);
    }, (error: unknown) => {
      if (!users.size) return;
      held.replacements.delete(replacement);
      for (const user of users) user.replacement = null;
      options.loadFailed(ids, error, held.scope);
    });
  };
  return {
    /** The session ends: no load starts any more, and what is held goes with its last user. */
    dispose(): void {
      disposed = true;
      for (const held of scopes) { clearTimeout(held.timer); held.timer = undefined; }
    },
    /** Holds what a load prepared, which others may share. What comes back is its owner's release: the load's own runs with the last user's. */
    hold: (loaded: LoadedSources<Scope>): (() => void) => join(add(loaded), null),
    /** Uses a held scope for a load of `ids`, whose release comes back; null when none covers it. */
    share(ids: readonly string[], fontModes?: ReadonlyMap<string, unknown>): (() => void) | null {
      const held = covering(ids, fontModes);
      return held && join(held, ids);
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
