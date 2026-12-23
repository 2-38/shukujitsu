import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { HolidayStoreUnavailableError, getHolidaysStore } from '../src/sync.js';
import type { Env } from '../src/types.js';
import { createTestEnv } from './helpers.js';

const fixedNow = () => new Date('2026-12-11T05:00:00.000Z');

const REST_PATHS = [
  '/health',
  '/v1/holidays',
  '/v1/holidays/2026',
  '/v1/check?date=2026-01-01',
  '/v1/next?from=2026-01-01',
  '/v1/business-days/add?from=2026-01-01&days=1',
  '/v1/meta',
  '/v1/raw.csv',
];

describe('REST endpoints when holiday data cannot be loaded', () => {
  it.each(REST_PATHS)('%s returns 503 + Retry-After when the cold-start upstream sync fails', async (path) => {
    const { env } = createTestEnv();
    const app = createApp({
      now: fixedNow,
      syncOptions: {
        fetchFn: async () => new Response('Service Unavailable', { status: 503 }),
        now: fixedNow,
      },
    });

    const res = await app.request(path, {}, env);

    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After');
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/temporarily unavailable/i);
    // Upstream details must not leak to REST clients.
    expect(body.error).not.toMatch(/HTTP 503|Service Unavailable/);
  });

  it('keeps returning 500 for unrelated unexpected errors (e.g. KV read failure)', async () => {
    const brokenKv = {
      async get() {
        throw new Error('KV read timeout');
      },
      async put() {},
    } as unknown as KVNamespace;
    const env: Env = { SHUKUJITSU_KV: brokenKv };
    const app = createApp({ now: fixedNow });

    const res = await app.request('/v1/meta', {}, env);

    expect(res.status).toBe(500);
    expect(res.headers.get('Retry-After')).toBeNull();
  });

  it('getHolidaysStore wraps sync failures but preserves the cause message and original error', async () => {
    const { env } = createTestEnv();
    const boom = new Error('upstream network reset');
    const promise = getHolidaysStore(env, {
      fetchFn: async () => {
        throw boom;
      },
      now: fixedNow,
    });

    await expect(promise).rejects.toBeInstanceOf(HolidayStoreUnavailableError);
    await expect(
      getHolidaysStore(env, {
        fetchFn: async () => {
          throw boom;
        },
        now: fixedNow,
      }),
    ).rejects.toThrow(/upstream network reset/);
  });
});
