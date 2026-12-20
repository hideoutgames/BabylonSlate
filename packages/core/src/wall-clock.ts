/**
 * Wall-clock values for the Time nodes. Field names are the engine Time and Date
 * Structures' (`engine:Time`, `engine:Date` in scripting), so a script reads them
 * with Break Structure. The UTC pair agree with each other, as do the local pair.
 */

/** Time of day (Get Time Now, Get Local Time Now): whole numbers, kept as Floats by the Time Structure. */
export type TimeOfDay = { Hour: number; Minute: number; Second: number; Millisecond: number };

/** Calendar date (Get Date Now, Get Local Date Now): Month and Day count from 1, Day of Week from Sunday (0). */
export type CalendarDate = { Year: number; Month: number; Day: number; DayOfWeek: number; DayOfYear: number };

const MS_PER_DAY = 86_400_000;

/** The UTC time of day at `unixMs`, milliseconds since 1970-01-01T00:00:00Z. */
export function utcTimeOfDay(unixMs: number): TimeOfDay {
  const date = new Date(unixMs);
  return {
    Hour: date.getUTCHours(),
    Minute: date.getUTCMinutes(),
    Second: date.getUTCSeconds(),
    Millisecond: date.getUTCMilliseconds(),
  };
}

/** The time of day at `unixMs` in the device's time zone. */
export function localTimeOfDay(unixMs: number): TimeOfDay {
  const date = new Date(unixMs);
  return {
    Hour: date.getHours(),
    Minute: date.getMinutes(),
    Second: date.getSeconds(),
    Millisecond: date.getMilliseconds(),
  };
}

/** The UTC calendar date at `unixMs`. */
export function utcCalendarDate(unixMs: number): CalendarDate {
  const date = new Date(unixMs);
  const year = date.getUTCFullYear();
  const startOfYear = new Date(0);
  startOfYear.setUTCFullYear(year, 0, 1);
  const startOfDay = new Date(0);
  startOfDay.setUTCFullYear(year, date.getUTCMonth(), date.getUTCDate());
  return {
    Year: year,
    Month: date.getUTCMonth() + 1,
    Day: date.getUTCDate(),
    DayOfWeek: date.getUTCDay(),
    DayOfYear: Math.round((startOfDay.getTime() - startOfYear.getTime()) / MS_PER_DAY) + 1,
  };
}

/** The calendar date at `unixMs` in the device's time zone. A daylight saving change shifts days by an hour, which the rounding absorbs. */
export function localCalendarDate(unixMs: number): CalendarDate {
  const date = new Date(unixMs);
  const year = date.getFullYear();
  const startOfYear = new Date(unixMs);
  startOfYear.setFullYear(year, 0, 1);
  startOfYear.setHours(0, 0, 0, 0);
  const startOfDay = new Date(unixMs);
  startOfDay.setHours(0, 0, 0, 0);
  return {
    Year: year,
    Month: date.getMonth() + 1,
    Day: date.getDate(),
    DayOfWeek: date.getDay(),
    DayOfYear: Math.round((startOfDay.getTime() - startOfYear.getTime()) / MS_PER_DAY) + 1,
  };
}

/** A Date Structure's day as milliseconds since 1970-01-01 UTC: Year, Month and Day only, whole numbers, overflow carried. */
function calendarDayMs(date: Partial<CalendarDate> | null | undefined): number {
  const field = (value: unknown, fallback: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  };
  const day = new Date(0);
  // setUTCFullYear, not Date.UTC: it reads years 0 to 99 as they are.
  day.setUTCFullYear(field(date?.Year, 1970), field(date?.Month, 1) - 1, field(date?.Day, 1));
  return day.getTime();
}

/**
 * Add Days to Date: the calendar date `days` (whole days, may be negative) after `date`. Only Year, Month and Day are
 * read, overflow carries like a calendar (Month 13 is January of the next year, Day 0 the last day of the month
 * before), a field that is not a number reads as 1970-01-01's, and Day of Week and Day of Year are worked out again.
 */
export function addDaysToDate(date: Partial<CalendarDate> | null | undefined, days: number): CalendarDate {
  const whole = Number.isFinite(days) ? Math.trunc(days) : 0;
  return utcCalendarDate(calendarDayMs(date) + whole * MS_PER_DAY);
}

/** Days Between Dates: whole calendar days from `from` to `to`, negative when `to` is earlier; fields read as by Add Days to Date. */
export function daysBetweenDates(from: Partial<CalendarDate> | null | undefined, to: Partial<CalendarDate> | null | undefined): number {
  return Math.round((calendarDayMs(to) - calendarDayMs(from)) / MS_PER_DAY);
}

/**
 * Format Time: a duration in seconds as clock text, whole seconds rounded down: `M:SS` under an hour (`0:05`, `12:30`),
 * `H:MM:SS` from one hour (`1:02:03`, `25:00:00`), a leading `-` for a negative duration, `0:00` for one that is not a
 * finite number.
 */
export function formatTimeSeconds(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const total = Math.floor(Math.abs(seconds));
  const sign = seconds < 0 && total > 0 ? "-" : "";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${sign}${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${sign}${minutes}:${secs}`;
}
