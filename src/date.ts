const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const YEAR_RE = /^\d{4}$/;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const DAYS_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;

export type DayOfWeekEn = (typeof DAYS_EN)[number];
export type DayOfWeekJa = (typeof DAYS_JA)[number];

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  // Date.UTC treats years 0–99 as 1900–1999.
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
  );
}

export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return isValidCalendarDate(year, month, day);
}

export function isValidYear(value: string): boolean {
  return YEAR_RE.test(value);
}

export function parseIsoDateUtcMs(isoDate: string): number {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    throw new Error(`Invalid calendar date: ${isoDate}`);
  }
  return new Date(0).setUTCFullYear(year, month - 1, day);
}

export function getTodayInJst(now: Date = new Date()): string {
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  const year = String(jst.getUTCFullYear()).padStart(4, '0');
  const month = pad2(jst.getUTCMonth() + 1);
  const day = pad2(jst.getUTCDate());
  return `${year}-${month}-${day}`;
}

export function getDayOfWeekInfo(isoDate: string): {
  dayOfWeek: DayOfWeekEn;
  dayOfWeekJa: DayOfWeekJa;
  isWeekend: boolean;
} {
  const utcMs = parseIsoDateUtcMs(isoDate);
  const dow = new Date(utcMs).getUTCDay();
  const dayOfWeek = DAYS_EN[dow]!;
  const dayOfWeekJa = DAYS_JA[dow]!;
  return {
    dayOfWeek,
    dayOfWeekJa,
    isWeekend: dow === 0 || dow === 6,
  };
}

export function diffDays(fromIso: string, toIso: string): number {
  const fromMs = parseIsoDateUtcMs(fromIso);
  const toMs = parseIsoDateUtcMs(toIso);
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

export function formatUtcDateIso(utcMs: number): string {
  const d = new Date(utcMs);
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function addCalendarDays(isoDate: string, deltaDays: number): string {
  const utcMs = parseIsoDateUtcMs(isoDate);
  return formatUtcDateIso(utcMs + deltaDays * MS_PER_DAY);
}
