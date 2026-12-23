import { isValidCalendarDate, isValidIsoDate, pad2 } from './date.js';
import type { Env, HolidayStore } from './types.js';

export const SOURCE_URL = 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv';
export const KV_KEY = 'holidays:v1';
export const USER_AGENT = 'shukujitsu.2-38.com/1.0';
export const MIN_HOLIDAY_COUNT = 500;

const CSV_DATE_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;

function parseCsvFields(line: string): string[] | null {
  const fields: string[] = [];
  let i = 0;

  while (true) {
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;

    if (i < line.length && line[i] === '"') {
      i++;
      let value = '';
      let closed = false;
      while (i < line.length) {
        const ch = line[i]!;
        if (ch === '"') {
          if (line[i + 1] === '"') {
            value += '"';
            i += 2;
          } else {
            closed = true;
            i++;
            break;
          }
        } else {
          value += ch;
          i++;
        }
      }
      if (!closed) return null;
      while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
      if (i < line.length && line[i] !== ',') return null;
      fields.push(value.trim());
    } else {
      const start = i;
      while (i < line.length && line[i] !== ',') {
        if (line[i] === '"') return null;
        i++;
      }
      fields.push(line.slice(start, i).trim());
    }

    if (i === line.length) {
      return fields;
    }
    i++;
  }
}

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

    const fields = parseCsvFields(line);

    if (!sawFirstNonEmpty) {
      sawFirstNonEmpty = true;
      // Strip header row (e.g. 国民の祝日・休日月日,国民の祝日・休日名称)
      if (!fields || fields.length !== 2) {
        throw new Error(`Malformed CSV header: ${line.slice(0, 80)}`);
      }
      if (!CSV_DATE_RE.test(fields[0]!)) {
        if (!fields[0] || !fields[1]) {
          throw new Error(`Malformed CSV header: ${line.slice(0, 80)}`);
        }
        continue;
      }
    }

    if (!fields || fields.length !== 2) {
      throw new Error(`Malformed CSV row: ${line.slice(0, 80)}`);
    }

    const match = CSV_DATE_RE.exec(fields[0]!);
    if (!match) {
      throw new Error(`Malformed CSV row: ${line.slice(0, 80)}`);
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const name = fields[1]!;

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

function isValidHolidayStore(value: unknown): value is HolidayStore {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const { holidays, etag, lastModified, syncedAt, sourceUrl, count, minDate, maxDate } = record;

  if (!holidays || typeof holidays !== 'object' || Array.isArray(holidays)) {
    return false;
  }
  const entries = Object.entries(holidays as Record<string, unknown>);
  if (entries.length === 0) {
    return false;
  }
  if (typeof count !== 'number' || !Number.isInteger(count) || count !== entries.length) {
    return false;
  }
  if (typeof minDate !== 'string' || !isValidIsoDate(minDate)) {
    return false;
  }
  if (typeof maxDate !== 'string' || !isValidIsoDate(maxDate) || minDate > maxDate) {
    return false;
  }
  if (typeof syncedAt !== 'string' || syncedAt.trim().length === 0) {
    return false;
  }
  if (typeof sourceUrl !== 'string' || sourceUrl.trim().length === 0) {
    return false;
  }
  if (etag !== null && typeof etag !== 'string') {
    return false;
  }
  if (lastModified !== null && typeof lastModified !== 'string') {
    return false;
  }

  let hasMin = false;
  let hasMax = false;
  for (const [date, name] of entries) {
    if (!isValidIsoDate(date)) return false;
    if (typeof name !== 'string' || name.trim().length === 0) return false;
    if (date < minDate || date > maxDate) return false;
    if (date === minDate) hasMin = true;
    if (date === maxDate) hasMax = true;
  }

  return hasMin && hasMax;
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
  if (!isValidHolidayStore(parsed)) {
    return null;
  }
  return parsed;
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

/**
 * Thrown when no usable holiday data is cached in KV and the cold-start sync from
 * the Cabinet Office failed. This is a transient upstream condition (HTTP 503),
 * not a bug in the Worker. The message keeps the underlying cause for MCP tool
 * results and logs; REST responses intentionally do not echo it.
 */
export class HolidayStoreUnavailableError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error && cause.message.trim() ? cause.message : String(cause);
    super(`Holiday data is temporarily unavailable: ${detail}`, { cause });
    this.name = 'HolidayStoreUnavailableError';
  }
}

const inFlightColdStarts = new WeakMap<KVNamespace, Promise<HolidayStore>>();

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

  let pending = inFlightColdStarts.get(env.SHUKUJITSU_KV);
  if (!pending) {
    pending = syncHolidays(env, options)
      .catch((err: unknown): never => {
        throw new HolidayStoreUnavailableError(err);
      })
      .finally(() => {
        inFlightColdStarts.delete(env.SHUKUJITSU_KV);
      });
    inFlightColdStarts.set(env.SHUKUJITSU_KV, pending);
  }
  return pending;
}
