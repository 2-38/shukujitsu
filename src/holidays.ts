import {
  addCalendarDays,
  diffDays,
  getDayOfWeekInfo,
  isValidIsoDate,
} from './date.js';
import type {
  AddBusinessDaysResult,
  CheckResult,
  HolidayEntry,
  HolidayMeta,
  HolidayStore,
  NextHolidayResult,
} from './types.js';

export const MIN_BUSINESS_DAYS = -365;
export const MAX_BUSINESS_DAYS = 365;

export interface HolidayFilter {
  year?: string;
  from?: string;
  to?: string;
}

export function filterHolidays(
  store: HolidayStore,
  filter: HolidayFilter = {},
): Record<string, string> {
  const { year, from, to } = filter;
  const yearPrefix = year !== undefined ? `${year}-` : undefined;
  const filtered: Record<string, string> = {};

  for (const [date, name] of Object.entries(store.holidays)) {
    if (yearPrefix && !date.startsWith(yearPrefix)) continue;
    if (from && date < from) continue;
    if (to && date > to) continue;
    filtered[date] = name;
  }

  return filtered;
}

export function checkDate(store: HolidayStore, date: string): CheckResult {
  const { dayOfWeek, dayOfWeekJa, isWeekend } = getDayOfWeekInfo(date);
  const holidayName = store.holidays[date] ?? null;
  const isHoliday = holidayName !== null;
  return {
    date,
    dayOfWeek,
    dayOfWeekJa,
    isWeekend,
    isHoliday,
    holidayName,
    isBusinessDay: !isWeekend && !isHoliday,
  };
}

export function getNextHoliday(store: HolidayStore, from: string): NextHolidayResult {
  let found: [string, string] | null = null;
  for (const [date, name] of Object.entries(store.holidays)) {
    // The key order of the stored JSON object need not be chronological.
    if (date >= from && (!found || date < found[0])) {
      found = [date, name];
      if (date === from) break;
    }
  }

  if (!found) {
    return { from, next: null };
  }

  const [date, name] = found;
  return {
    from,
    date,
    name,
    daysUntil: diffDays(from, date),
    isToday: date === from,
  };
}

/**
 * Add (positive) or subtract (negative) Japanese business days from `from`,
 * skipping Saturdays, Sundays, and official Cabinet Office holidays.
 *
 * When `days === 0`, returns `from` unchanged with empty skipped counts.
 */
export function addBusinessDays(
  store: HolidayStore,
  from: string,
  days: number,
): AddBusinessDaysResult | null {
  if (!isValidIsoDate(from)) {
    throw new Error(`Invalid ISO date: ${from}`);
  }
  if (!Number.isInteger(days) || days < MIN_BUSINESS_DAYS || days > MAX_BUSINESS_DAYS) {
    throw new Error(
      `Invalid business days: ${days}. Expected an integer between ${MIN_BUSINESS_DAYS} and ${MAX_BUSINESS_DAYS}.`,
    );
  }

  if (days === 0) {
    const { dayOfWeek, dayOfWeekJa } = getDayOfWeekInfo(from);
    return {
      from,
      days: 0,
      date: from,
      dayOfWeek,
      dayOfWeekJa,
      skippedHolidays: [],
      skippedWeekends: 0,
    };
  }

  const step = days > 0 ? 1 : -1;
  let remaining = Math.abs(days);
  let current = from;
  const skippedHolidays: HolidayEntry[] = [];
  let skippedWeekends = 0;

  while (remaining > 0) {
    // A weekend can take even a one-day adjustment past a year boundary.
    if ((step < 0 && current === '0000-01-01') || (step > 0 && current === '9999-12-31')) {
      return null;
    }
    current = addCalendarDays(current, step);
    const { isWeekend } = getDayOfWeekInfo(current);
    const holidayName = store.holidays[current];
    const isHoliday = holidayName !== undefined;

    if (isWeekend) {
      skippedWeekends++;
    }
    if (isHoliday) {
      skippedHolidays.push({ date: current, name: holidayName });
    }

    if (!isWeekend && !isHoliday) {
      remaining--;
    }
  }

  if (step < 0) {
    skippedHolidays.reverse();
  }

  const { dayOfWeek, dayOfWeekJa } = getDayOfWeekInfo(current);
  return {
    from,
    days,
    date: current,
    dayOfWeek,
    dayOfWeekJa,
    skippedHolidays,
    skippedWeekends,
  };
}

export function getHolidayMeta(store: HolidayStore): HolidayMeta {
  return {
    sourceUrl: store.sourceUrl,
    etag: store.etag,
    lastModified: store.lastModified,
    syncedAt: store.syncedAt,
    count: store.count,
    minDate: store.minDate,
    maxDate: store.maxDate,
  };
}
