import { isValidCalendarDate, pad2 } from './date.js';
import type { Env, HolidayStore } from './types.js';

export const SOURCE_URL = 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv';
export const KV_KEY = 'holidays:v1';
export const USER_AGENT = 'shukujitsu.2-38.com/1.0';
export const MIN_HOLIDAY_COUNT = 500;

const CSV_ROW_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s*,\s*(.+)$/;

export interface SyncOptions {
  fetchFn?: typeof fetch;
  now?: () => Date;
  minCount?: number;
}

/**
 * Decode Shift_JIS CSV buffer from Japan's Cabinet Office into sorted ISO date -> name map.
 */
export function parseShiftJisCsv(
  buffer: ArrayBuffer,
  minCount: number = MIN_HOLIDAY_COUNT,
): { holidays: Record<string, string>; count: number; minDate: string; maxDate: string } {
  const text = new TextDecoder('shift_jis').decode(buffer);
  const lines = text.split(/\r?\n/);

  const entries: Array<[string, string]> = [];
  let sawFirstNonEmpty = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!sawFirstNonEmpty) {
      sawFirstNonEmpty = true;
      // Strip header row (e.g. 国民の祝日・休日月日,国民の祝日・休日名称)
      if (!CSV_ROW_RE.test(line)) {
        if (!line.includes(',')) {
          throw new Error(`Malformed CSV header: ${line.slice(0, 80)}`);
        }
        continue;
      }
    }

    const match = CSV_ROW_RE.exec(line);
    if (!match) {
      throw new Error(`Malformed CSV row: ${line.slice(0, 80)}`);
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    let name = match[4]!.trim();

    // Strip optional surrounding double quotes
    if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) {
      name = name.slice(1, -1).replace(/""/g, '"').trim();
    }

    if (!isValidCalendarDate(year, month, day)) {
      throw new Error(`Invalid date in CSV row: ${match[1]}/${match[2]}/${match[3]}`);
    }
    if (!name) {
      throw new Error(`Empty holiday name for date: ${match[1]}/${match[2]}/${match[3]}`);
    }

    const isoDate = `${match[1]}-${pad2(month)}-${pad2(day)}`;
    entries.push([isoDate, name]);
  }

  entries.sort((a, b) => a[0].localeCompare(b[0]));

  const holidays: Record<string, string> = {};
  for (const [date, name] of entries) {
    if (holidays[date] !== undefined && holidays[date] !== name) {
      throw new Error(`Conflicting holiday names for ${date}`);
    }
    holidays[date] = name;
  }

  const dates = Object.keys(holidays);
  const count = dates.length;
  if (count < minCount) {
    throw new Error(`Upstream CSV returned only ${count} holidays (minimum required: ${minCount})`);
  }

  return {
    holidays,
    count,
    minDate: dates[0]!,
    maxDate: dates[count - 1]!,
  };
}

export async function readStoreFromKv(kv: KVNamespace): Promise<HolidayStore | null> {
  const raw = await kv.get(KV_KEY);
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !('holidays' in parsed) ||
    !parsed.holidays ||
    typeof parsed.holidays !== 'object' ||
    Array.isArray(parsed.holidays)
  ) {
    return null;
  }
  return parsed as HolidayStore;
}

export async function syncHolidays(
  env: Env,
  options: SyncOptions = {},
): Promise<HolidayStore> {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => new Date());
  const minCount = options.minCount ?? MIN_HOLIDAY_COUNT;

  const existing = await readStoreFromKv(env.SHUKUJITSU_KV);

  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
  };
  if (existing?.etag) {
    headers['If-None-Match'] = existing.etag;
  }
  if (existing?.lastModified) {
    headers['If-Modified-Since'] = existing.lastModified;
  }

  const response = await fetchFn(SOURCE_URL, { headers });
  const syncedAt = now().toISOString();

  if (response.status === 304) {
    if (!existing) {
      throw new Error('Received 304 Not Modified without cached KV data');
    }
    const updated: HolidayStore = {
      ...existing,
      etag: response.headers.get('etag') ?? existing.etag,
      lastModified: response.headers.get('last-modified') ?? existing.lastModified,
      syncedAt,
    };
    await env.SHUKUJITSU_KV.put(KV_KEY, JSON.stringify(updated));
    return updated;
  }

  if (response.status !== 200) {
    throw new Error(`Upstream CSV fetch failed with HTTP ${response.status}`);
  }

  const buffer = await response.arrayBuffer();
  const parsed = parseShiftJisCsv(buffer, minCount);

  const store: HolidayStore = {
    holidays: parsed.holidays,
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
    syncedAt,
    sourceUrl: SOURCE_URL,
    count: parsed.count,
    minDate: parsed.minDate,
    maxDate: parsed.maxDate,
  };

  await env.SHUKUJITSU_KV.put(KV_KEY, JSON.stringify(store));
  return store;
}

let inFlightColdStart: Promise<HolidayStore> | null = null;

/**
 * Retrieve cached holidays from KV, automatically syncing from upstream on cold start.
 */
export async function getHolidaysStore(
  env: Env,
  options: SyncOptions = {},
): Promise<HolidayStore> {
  const existing = await readStoreFromKv(env.SHUKUJITSU_KV);
  if (existing) {
    return existing;
  }

  if (!inFlightColdStart) {
    inFlightColdStart = syncHolidays(env, options).finally(() => {
      inFlightColdStart = null;
    });
  }
  return inFlightColdStart;
}
