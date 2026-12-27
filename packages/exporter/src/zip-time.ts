/**
 * fflate encodes DOS dates with local getFullYear/getMonth/…. UTC midnight
 * 1980-01-01 is still 1979 in US timezones and throws "date not in range
 * 1980-2099". Local noon stays in range everywhere.
 */
export const SAFE_ZIP_MTIME = new Date(1980, 0, 1, 12, 0, 0);

/**
 * The time a game's ZIP stamps its files with: when it was packaged. Unzipping keeps it, and a web host tells browsers
 * by it whether a file changed: with one fixed date they would keep playing the version they have after an update.
 */
export function packagedZipMtime(now = new Date()): Date {
  const year = now.getFullYear();
  return year >= 1980 && year <= 2099 ? now : SAFE_ZIP_MTIME;
}
