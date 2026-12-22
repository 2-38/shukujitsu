import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import type { Env } from '../src/types.js';
import { createTestEnv } from './helpers.js';

interface RpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: {
    content?: Array<{ type: string; text: string }>;
    isError?: boolean;
    tools?: unknown[];
  };
  error?: { code: number; message: string };
}

describe('MCP tool error isolation and JSON-RPC ID preservation', () => {
  const fixedNow = () => new Date('2026-12-11T05:00:00.000Z');

  it('returns correlated isError: true tool results when cold-start upstream sync fails', async () => {
    const { env } = createTestEnv();
    const app = createApp({
      now: fixedNow,
      syncOptions: {
        fetchFn: async () => new Response('Service Unavailable', { status: 503 }),
        now: fixedNow,
      },
    });

    for (const [id, name, args] of [
      ['req-check', 'check_date', { date: '2026-01-01' }],
      [0, 'list_holidays', { year: 2026 }],
      ['req-next', 'next_holiday', { from: '2026-01-01' }],
      ['req-add', 'add_business_days', { from: '2026-01-01', days: 1 }],
      ['req-meta', 'get_holiday_meta', {}],
    ] as const) {
      const res = await app.request(
        '/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        },
        env,
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as RpcResponse;
      expect(body.jsonrpc).toBe('2.0');
      expect(body.id).toBe(id);
      expect(body.error).toBeUndefined();
      expect(body.result?.isError).toBe(true);
      const parsedText = JSON.parse(body.result?.content?.[0]?.text ?? '{}') as { error?: string };
      expect(parsedText.error).toContain('HTTP 503');
    }
  });

  it('isolates failing tools/call items inside a JSON-RPC batch without aborting sibling requests', async () => {
    const { env } = createTestEnv();
    const app = createApp({
      now: fixedNow,
      syncOptions: {
        fetchFn: async () => {
          throw new Error('upstream network reset');
        },
        now: fixedNow,
      },
    });

    const res = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify([
          { jsonrpc: '2.0', id: 'p1', method: 'ping' },
          {
            jsonrpc: '2.0',
            id: 't1',
            method: 'tools/call',
            params: { name: 'check_date', arguments: { date: '2026-01-01' } },
          },
          { jsonrpc: '2.0', id: 'l1', method: 'tools/list' },
        ]),
      },
      env,
    );

    expect(res.status).toBe(200);
    const batch = (await res.json()) as RpcResponse[];
    expect(Array.isArray(batch)).toBe(true);
    expect(batch).toHaveLength(3);
    expect(batch[0]).toEqual({ jsonrpc: '2.0', id: 'p1', result: {} });
    expect(batch[1]?.id).toBe('t1');
    expect(batch[1]?.error).toBeUndefined();
    expect(batch[1]?.result?.isError).toBe(true);
    expect(JSON.parse(batch[1]?.result?.content?.[0]?.text ?? '{}').error).toContain(
      'upstream network reset',
    );
    expect(batch[2]?.id).toBe('l1');
    expect(batch[2]?.result?.tools).toHaveLength(5);
  });

  it('handles KV storage errors inside tools/call without losing request id', async () => {
    const brokenKv = {
      async get() {
        throw new Error('KV read timeout');
      },
      async put() {},
    } as unknown as KVNamespace;
    const env: Env = { SHUKUJITSU_KV: brokenKv };
    const app = createApp({ now: fixedNow });

    const res = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 42,
          method: 'tools/call',
          params: { name: 'get_holiday_meta', arguments: {} },
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as RpcResponse;
    expect(body.id).toBe(42);
    expect(body.result?.isError).toBe(true);
    expect(JSON.parse(body.result?.content?.[0]?.text ?? '{}').error).toContain('KV read timeout');
  });
});
