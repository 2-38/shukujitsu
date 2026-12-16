import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  diffDays,
  getDayOfWeekInfo,
  getTodayInJst,
  isValidIsoDate,
  isValidYear,
} from '../src/date.js';

describe('date helpers', () => {
  it('validates real ISO calendar dates and rejects invalid ones', () => {
    expect(isValidIsoDate('2026-01-01')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true); // leap year
    expect(isValidIsoDate('2000-02-29')).toBe(true); // century leap year

    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-02-29')).toBe(false); // non-leap year
    expect(isValidIsoDate('1900-02-29')).toBe(false); // non-leap century
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('2026-04-31')).toBe(false);
    expect(isValidIsoDate('2026-1-1')).toBe(false);
    expect(isValidIsoDate('2026/01/01')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });

  it('validates 4-digit year strings', () => {
    expect(isValidYear('2026')).toBe(true);
    expect(isValidYear('1955')).toBe(true);
    expect(isValidYear('26')).toBe(false);
    expect(isValidYear('20260')).toBe(false);
    expect(isValidYear('abcd')).toBe(false);
  });

  it('computes today in Asia/Tokyo (UTC+9) across UTC midnight boundary', () => {
    // 2026-12-31T14:59:59Z === 2026-12-31 23:59:59 JST
    expect(getTodayInJst(new Date('2026-12-31T14:59:59Z'))).toBe('2026-12-31');
    // 2026-12-31T15:00:00Z === 2027-01-01 00:00:00 JST
    expect(getTodayInJst(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
    // 2026-05-03T00:00:00Z === 2026-05-03 09:00:00 JST
    expect(getTodayInJst(new Date('2026-05-03T00:00:00Z'))).toBe('2026-05-03');
  });

  it('computes day of week and weekend flags accurately', () => {
    // 2027-01-01 is Friday
    expect(getDayOfWeekInfo('2027-01-01')).toEqual({
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      isWeekend: false,
    });
    // 2027-01-02 is Saturday
    expect(getDayOfWeekInfo('2027-01-02')).toEqual({
      dayOfWeek: 'Sat',
      dayOfWeekJa: '土',
      isWeekend: true,
    });
    // 2027-01-03 is Sunday
    expect(getDayOfWeekInfo('2027-01-03')).toEqual({
      dayOfWeek: 'Sun',
      dayOfWeekJa: '日',
      isWeekend: true,
    });
  });

  it('computes exact day differences', () => {
    expect(diffDays('2026-12-11', '2026-12-11')).toBe(0);
    expect(diffDays('2026-12-11', '2027-01-01')).toBe(21);
    expect(diffDays('2024-02-28', '2024-03-01')).toBe(2); // leap year
  });

  it('adds and subtracts calendar days across month, year, and leap-year boundaries', () => {
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCalendarDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addCalendarDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addCalendarDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(addCalendarDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addCalendarDays('2026-05-01', 0)).toBe('2026-05-01');
  });
});

it('keeps the sign when counting back to a past holiday across leap day', () => {
  expect(diffDays('2024-03-01', '2024-02-23')).toBe(-7);
  expect(diffDays('2024-02-23', '2024-03-01')).toBe(7);
});
