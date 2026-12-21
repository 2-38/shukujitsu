import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index.js';
import { KV_KEY, getHolidaysStore, readStoreFromKv } from '../src/sync.js';
import { SAMPLE_STORE, buildLargeShiftJisCsvBuffer, createTestEnv } from './helpers.js';

describe('KV holiday store validation and cold-start isolation', () => {
  it('rejects empty, malformed, or schema-corrupted KV entries so endpoints recover instead of failing', async () => {
    const corruptPayloads = [
      // Empty holidays & missing metadata
      { holidays: {} },
      // Invalid date key that would throw inside diffDays() on /v1/next
      {
        ...SAMPLE_STORE,
        holidays: { 'not-a-date': '元日' },
        count: 1,
        minDate: 'not-a-date',
        maxDate: 'not-a-date',
      },
      // Non-string holiday name that would crash escapeCsvField() on /v1/raw.csv
      {
        ...SAMPLE_STORE,
        holidays: { '2026-01-01': 12345 },
        count: 1,
        minDate: '2026-01-01',
        maxDate: '2026-01-01',
      },
      // Empty holiday name
      {
        ...SAMPLE_STORE,
        holidays: { '2026-01-01': '   ' },
        count: 1,
        minDate: '2026-01-01',
        maxDate: '2026-01-01',
      },
      // Metadata count mismatch
      {
        ...SAMPLE_STORE,
        count: 999,
      },
      // Missing syncedAt / minDate
      {
        holidays: SAMPLE_STORE.holidays,
        count: SAMPLE_STORE.count,
      },
    ];

    const csvBuffer = buildLargeShiftJisCsvBuffer();

    for (const payload of corruptPayloads) {
      const { kv, env } = createTestEnv();
      await kv.put(KV_KEY, JSON.stringify(payload));

      expect(await readStoreFromKv(env.SHUKUJITSU_KV)).toBeNull();

      const fetchFn = vi.fn<typeof fetch>(async () => new Response(csvBuffer, { status: 200 }));
      const app = createApp({
        now: () => new Date('2026-12-11T05:00:00.000Z'),
        syncOptions: { fetchFn, now: () => new Date('2026-12-11T05:00:00.000Z') },
      });

      const nextRes = await app.request('/v1/next?from=2026-12-11', {}, env);
      expect(nextRes.status).toBe(200);
      expect(await nextRes.json()).toMatchObject({ date: '2027-01-01', name: '元日' });

      const csvRes = await app.request('/v1/raw.csv', {}, env);
      expect(csvRes.status).toBe(200);
      expect(await csvRes.text()).toContain('2026-01-01,元日');

      expect(fetchFn).toHaveBeenCalledTimes(1);
    }
  });

  it('coalesces concurrent cold starts per KV namespace without cross-KV interference', async () => {
    const csvBuffer = buildLargeShiftJisCsvBuffer();
    const { kv: kvA, env: envA } = createTestEnv();
    const { kv: kvB, env: envB } = createTestEnv();

    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const fetchA = vi.fn<typeof fetch>(async () => {
      await gate;
      return new Response(csvBuffer, { status: 200 });
    });
    const fetchB = vi.fn<typeof fetch>(async () => {
      await gate;
      return new Response(csvBuffer, { status: 200 });
    });

    const pendingA1 = getHolidaysStore(envA, { fetchFn: fetchA });
    const pendingA2 = getHolidaysStore(envA, { fetchFn: fetchA });
    const pendingB1 = getHolidaysStore(envB, { fetchFn: fetchB });

    releaseFetch();
    const [resA1, resA2, resB1] = await Promise.all([pendingA1, pendingA2, pendingB1]);

    // Same KV coalesced to 1 upstream fetch; distinct KV triggered its own fetch and populated kvB.
    expect(fetchA).toHaveBeenCalledTimes(1);
    expect(fetchB).toHaveBeenCalledTimes(1);
    expect(resA1.count).toBe(730);
    expect(resA2.count).toBe(730);
    expect(resB1.count).toBe(730);
    expect(await kvA.get(KV_KEY)).not.toBeNull();
    expect(await kvB.get(KV_KEY)).not.toBeNull();
  });
});
