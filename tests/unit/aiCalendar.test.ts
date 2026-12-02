// tier: unit
// requires: nothing
import { describe, expect, it } from 'vitest';
import {
  buildCalendarBlock,
  CALENDAR_LOOKAHEAD_DAYS,
  inDays,
  nextWeekdayAfter,
  weekdayInFollowingWeek,
  weekdayOf,
} from '../../src/lib/aiCalendar.js';

// 2026-12-02 is a Wednesday.
const WEDNESDAY = '2026-12-02';

describe('weekdayOf', () => {
  it('names the weekday of a calendar date and refuses a non-date', () => {
    expect(weekdayOf(WEDNESDAY)).toBe('Wednesday');
    expect(weekdayOf('2026-12-06')).toBe('Sunday');
    expect(() => weekdayOf('2026-02-30')).toThrow(RangeError);
  });
});

describe('relative date rules (DEC-329, AC-3, AC-5)', () => {
  it('a bare weekday is the soonest one strictly after today', () => {
    expect(nextWeekdayAfter(WEDNESDAY, 'Friday')).toBe('2026-12-04');
    expect(nextWeekdayAfter(WEDNESDAY, 'Thursday')).toBe('2026-12-03');
    expect(nextWeekdayAfter(WEDNESDAY, 'Monday')).toBe('2026-12-07');
  });

  it('a bare weekday equal to today is a week ahead, never today', () => {
    expect(nextWeekdayAfter(WEDNESDAY, 'Wednesday')).toBe('2026-12-09');
  });

  it('next <weekday> is that weekday in the following Monday-to-Sunday week', () => {
    expect(weekdayInFollowingWeek(WEDNESDAY, 'Monday')).toBe('2026-12-07');
    expect(weekdayInFollowingWeek(WEDNESDAY, 'Friday')).toBe('2026-12-11');
    expect(weekdayInFollowingWeek(WEDNESDAY, 'Sunday')).toBe('2026-12-13');
  });

  it('the following week starts the next day when today is a Sunday and a week ahead when it is a Monday', () => {
    expect(weekdayInFollowingWeek('2026-12-06', 'Monday')).toBe('2026-12-07');
    expect(weekdayInFollowingWeek('2026-11-30', 'Monday')).toBe('2026-12-07');
  });

  it('in N days is today plus N, across a month and year end', () => {
    expect(inDays(WEDNESDAY, 3)).toBe('2026-12-05');
    expect(inDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('buildCalendarBlock (AC-5)', () => {
  it('lists today, its weekday and the next 14 dates with weekday names', () => {
    const lines = buildCalendarBlock(WEDNESDAY).split('\n');
    expect(lines[0]).toBe('Today is 2026-12-02, Wednesday.');
    expect(lines).toHaveLength(2 + CALENDAR_LOOKAHEAD_DAYS);
    expect(lines).toContain('2026-12-04 Friday');
    expect(lines.at(-1)).toBe('2026-12-16 Wednesday');
  });
});
