import { addDays, isCalendarDate } from './calendarDate.js';

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** How many dates follow today in the calendar block given to the agent (DEC-329). */
export const CALENDAR_LOOKAHEAD_DAYS = 14;
const DAYS_PER_WEEK = 7;

/** The weekday of a calendar date, by UTC arithmetic so it never shifts with a time zone. */
export function weekdayOf(date: string): Weekday {
  if (!isCalendarDate(date)) throw new RangeError(`Not a calendar date: ${date}`);
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] as Weekday;
}

function indexOfWeekday(weekday: Weekday): number {
  return WEEKDAYS.indexOf(weekday);
}

/** A bare weekday means the soonest such day strictly after today (DEC-329). */
export function nextWeekdayAfter(today: string, weekday: Weekday): string {
  const ahead = (indexOfWeekday(weekday) - indexOfWeekday(weekdayOf(today)) + DAYS_PER_WEEK) % 7;
  return addDays(today, ahead === 0 ? DAYS_PER_WEEK : ahead);
}

/** "next <weekday>" means that weekday in the following Monday-to-Sunday week (DEC-329). */
export function weekdayInFollowingWeek(today: string, weekday: Weekday): string {
  const sinceMonday = (indexOfWeekday(weekdayOf(today)) + 6) % DAYS_PER_WEEK;
  const nextMonday = addDays(today, DAYS_PER_WEEK - sinceMonday);
  const fromMonday = (indexOfWeekday(weekday) + 6) % DAYS_PER_WEEK;
  return addDays(nextMonday, fromMonday);
}

/** "in N days" is today plus N (DEC-329). */
export function inDays(today: string, days: number): string {
  return addDays(today, days);
}

/**
 * The calendar block for the system prompt: today, its weekday and the next 14 dates with weekday names, so
 * the model reads dates off a table instead of doing calendar arithmetic (DEC-329).
 */
export function buildCalendarBlock(today: string): string {
  const lines = [`Today is ${today}, ${weekdayOf(today)}.`, 'The next days:'];
  for (let offset = 1; offset <= CALENDAR_LOOKAHEAD_DAYS; offset += 1) {
    const date = addDays(today, offset);
    lines.push(`${date} ${weekdayOf(date)}`);
  }
  return lines.join('\n');
}
