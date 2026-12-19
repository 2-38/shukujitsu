import { describe, expect, it, vi } from 'vitest';
import {
  KV_KEY,
  SOURCE_URL,
  USER_AGENT,
  getHolidaysStore,
  parseShiftJisCsv,
  syncHolidays,
} from '../src/sync.js';
import {
  SAMPLE_STORE,
  buildLargeShiftJisCsvBuffer,
  buildShiftJisCsvBuffer,
  createTestEnv,
} from './helpers.js';

describe('parseShiftJisCsv', () => {
  it('decodes Shift_JIS Japanese names, strips header/CRLF, zero-pads, and sorts chronologically', () => {
    const buf = buildShiftJisCsvBuffer([
      ['2026/11/3', '文化の日'],
      ['1955/1/1', '元日'],
      ['2026/5/5', 'こどもの日'],
      ['1955/1/15', '成人の日'],
    ]);

    const parsed = parseShiftJisCsv(buf, 4);
    expect(parsed.count).toBe(4);
    expect(parsed.minDate).toBe('1955-01-01');
    expect(parsed.maxDate).toBe('2026-11-03');
    expect(Object.keys(parsed.holidays)).toEqual([
      '1955-01-01',
      '1955-01-15',
      '2026-05-05',
      '2026-11-03',
    ]);
    expect(parsed.holidays).toEqual({
      '1955-01-01': '元日',
      '1955-01-15': '成人の日',
      '2026-05-05': 'こどもの日',
      '2026-11-03': '文化の日',
    });
  });

  it('rejects malformed HTML error pages', () => {
    const html = Uint8Array.from(
      new TextEncoder().encode(
        '<!DOCTYPE html><html><body><h1>503 Service Unavailable</h1></body></html>',
      ),
    ).buffer;
    expect(() => parseShiftJisCsv(html)).toThrow();
  });

  it('rejects datasets with fewer than 500 entries by default', () => {
    const smallBuf = buildShiftJisCsvBuffer([
      ['2026/1/1', '元日'],
      ['2026/1/12', '成人の日'],
    ]);
    expect(() => parseShiftJisCsv(smallBuf)).toThrow(/minimum required: 500/);
  });

  it('rejects rows with invalid calendar dates', () => {
    const invalidBuf = buildShiftJisCsvBuffer([['2026/2/30', '元日']]);
    expect(() => parseShiftJisCsv(invalidBuf, 1)).toThrow(/Invalid date/);
  });
});

describe('syncHolidays', () => {
  it('fetches Shift_JIS CSV, stores normalized payload in KV, and sets User-Agent', async () => {
    const { kv, env } = createTestEnv();
    const csvBuffer = buildLargeShiftJisCsvBuffer();

    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe(SOURCE_URL);
      const headers = new Headers(init?.headers);
      expect(headers.get('User-Agent')).toBe(USER_AGENT);
      expect(headers.get('If-None-Match')).toBeNull();
      expect(headers.get('If-Modified-Since')).toBeNull();

      return new Response(csvBuffer, {
        status: 200,
        headers: {
          etag: '"abc-123"',
          'last-modified': 'Mon, 02 Feb 2026 00:30:17 GMT',
        },
      });
    });

    const result = await syncHolidays(env, {
      fetchFn,
      now: () => new Date('2026-12-11T15:05:00.000Z'),
    });

    expect(result.count).toBe(730);
    expect(result.minDate).toBe('1955-01-01');
    expect(result.maxDate).toBe('2027-11-23');
    expect(result.holidays['1955-01-01']).toBe('元日');
    expect(result.holidays['2027-11-23']).toBe('勤労感謝の日');
    expect(result.etag).toBe('"abc-123"');
    expect(result.lastModified).toBe('Mon, 02 Feb 2026 00:30:17 GMT');
    expect(result.syncedAt).toBe('2026-12-11T15:05:00.000Z');
    expect(result.sourceUrl).toBe(SOURCE_URL);

    const stored = JSON.parse((await kv.get(KV_KEY))!);
    expect(stored).toEqual(result);
  });

  it('sends conditional headers and handles 304 Not Modified by preserving holidays and updating syncedAt', async () => {
    const { kv, env } = createTestEnv(SAMPLE_STORE);

    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('User-Agent')).toBe(USER_AGENT);
      expect(headers.get('If-None-Match')).toBe(SAMPLE_STORE.etag);
      expect(headers.get('If-Modified-Since')).toBe(SAMPLE_STORE.lastModified);

      return new Response(null, { status: 304 });
    });

    const updated = await syncHolidays(env, {
      fetchFn,
      now: () => new Date('2026-12-12T15:05:00.000Z'),
    });

    expect(updated.holidays).toEqual(SAMPLE_STORE.holidays);
    expect(updated.count).toBe(SAMPLE_STORE.count);
    expect(updated.etag).toBe(SAMPLE_STORE.etag);
    expect(updated.lastModified).toBe(SAMPLE_STORE.lastModified);
    expect(updated.syncedAt).toBe('2026-12-12T15:05:00.000Z');

    const stored = JSON.parse((await kv.get(KV_KEY))!);
    expect(stored.syncedAt).toBe('2026-12-12T15:05:00.000Z');
    expect(stored.holidays).toEqual(SAMPLE_STORE.holidays);
  });

  it('throws without clobbering existing KV data when upstream returns malformed HTML', async () => {
    const { kv, env } = createTestEnv(SAMPLE_STORE);

    const fetchFn = vi.fn<typeof fetch>(async () => {
      return new Response('<html><body>Maintenance</body></html>', { status: 200 });
    });

    await expect(syncHolidays(env, { fetchFn })).rejects.toThrow();

    expect(kv.putCount).toBe(0);
    const stored = JSON.parse((await kv.get(KV_KEY))!);
    expect(stored).toEqual(SAMPLE_STORE);
  });

  it('throws without clobbering existing KV data when upstream returns HTTP 500', async () => {
    const { kv, env } = createTestEnv(SAMPLE_STORE);

    const fetchFn = vi.fn<typeof fetch>(async () => {
      return new Response('Internal Server Error', { status: 500 });
    });

    await expect(syncHolidays(env, { fetchFn })).rejects.toThrow(/HTTP 500/);
    expect(kv.putCount).toBe(0);
  });

  it('auto-syncs on cold start when KV is empty', async () => {
    const { env } = createTestEnv();
    const csvBuffer = buildLargeShiftJisCsvBuffer();
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(csvBuffer, { status: 200 }));

    const store = await getHolidaysStore(env, { fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(store.count).toBe(730);

    // Subsequent read hits KV without fetching upstream
    const cached = await getHolidaysStore(env, { fetchFn });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(cached.count).toBe(730);
  });
});

it('rejects conflicting names for one date but allows identical CSV rows', () => {
  const row: [string, string] = ['2026/1/1', '元日'];
  expect(parseShiftJisCsv(buildShiftJisCsvBuffer([row, row]), 1).count).toBe(1);
  const conflicting = buildShiftJisCsvBuffer([row, ['2026/01/01', '成人の日']]);
  expect(() => parseShiftJisCsv(conflicting, 1)).toThrow(/Conflicting.*2026-01-01/);
});

it('recovers automatically by re-syncing when KV contains corrupt JSON or non-object holidays', async () => {
  const { kv, env } = createTestEnv();
  await kv.put(KV_KEY, '{corrupt-json');

  const csvBuffer = buildLargeShiftJisCsvBuffer();
  const fetchFn = vi.fn<typeof fetch>(async () => new Response(csvBuffer, { status: 200 }));

  const recovered = await getHolidaysStore(env, { fetchFn });
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(recovered.count).toBe(730);
  expect(JSON.parse((await kv.get(KV_KEY))!).count).toBe(730);

  // Also reject non-plain-object holidays payload in KV
  await kv.put(KV_KEY, JSON.stringify({ holidays: [] }));
  const reRecovered = await getHolidaysStore(env, { fetchFn });
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(reRecovered.count).toBe(730);
});

it('preserves four-digit years in imported holiday keys and bounds', () => {
  const csv = buildShiftJisCsvBuffer([['0099/1/1', '元日'], ['0100/1/1', '元日']]);
  const result = parseShiftJisCsv(csv, 2);
  expect(Object.keys(result.holidays)).toEqual(['0099-01-01', '0100-01-01']);
  expect(result.minDate).toBe('0099-01-01');
  expect(result.maxDate).toBe('0100-01-01');
});
