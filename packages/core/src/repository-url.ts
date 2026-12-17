/**
 * Sign-in details typed into a repository address. A token belongs in the
 * device's credential store, never in `project.json`, Git history, an export
 * or a message, so every place that stores or shows a repository URL removes
 * them first.
 *
 * The rule, for an address with a `scheme://` authority:
 * - `http` and `https` (any case): the whole user part goes (`user:token@`
 *   and `token@`), since Git hosts take a token as either the user or the
 *   password.
 * - Any other scheme (`ssh://git@host/…`): only a `:password` goes; the user
 *   name stays, as SSH needs it and it is not a secret.
 * - An scp-like remote (`git@host:owner/repo.git`), a local path, `file://`,
 *   an address with no host after the `@`, or anything that is not an
 *   address is returned unchanged (trimmed).
 * The removed part is never returned.
 */
export interface CleanRepositoryUrl {
  /** The trimmed address without its sign-in details. */
  url: string;
  /** Whether sign-in details were removed. */
  removed: boolean;
}

// The scheme and the authority (up to the path, query or fragment; a backslash ends it as WHATWG URLs do for http).
const ADDRESS = /([a-z][a-z0-9+.-]*:\/\/)([^\s/?#\\]*)/gi;

function cleanAuthority(scheme: string, authority: string, needsHost: boolean): string {
  const at = authority.lastIndexOf("@");
  if (at < 0 || (needsHost && at === authority.length - 1)) return authority;
  const host = authority.slice(at + 1);
  if (/^https?:\/\/$/i.test(scheme)) return host;
  const colon = authority.indexOf(":");
  return colon >= 0 && colon < at ? `${authority.slice(0, colon)}@${host}` : authority;
}

/** `raw` without the sign-in details its authority carries (the rule above). */
export function stripRepositoryUrlCredentials(raw: string): CleanRepositoryUrl {
  const trimmed = raw.trim();
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#\\]*)/i.exec(trimmed);
  if (!match) return { url: trimmed, removed: false };
  const [whole, scheme, authority] = match as unknown as [string, string, string];
  const clean = cleanAuthority(scheme, authority, true);
  if (clean === authority) return { url: trimmed, removed: false };
  return { url: `${scheme}${clean}${trimmed.slice(whole.length)}`, removed: true };
}

/**
 * `text` (an error or log message) with every address in it cleaned as {@link stripRepositoryUrlCredentials} does,
 * including one with no host after the `@`: a message is never parsed back, so nothing there needs keeping.
 */
export function redactUrlCredentials(text: string): string {
  return text.replace(ADDRESS, (_whole, scheme: string, authority: string) => `${scheme}${cleanAuthority(scheme, authority, false)}`);
}
