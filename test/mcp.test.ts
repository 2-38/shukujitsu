import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import {
  DEFAULT_PROTOCOL_VERSION,
  MCP_CAPABILITIES,
  MCP_INSTRUCTIONS,
  MCP_SERVER_INFO,
  SUPPORTED_PROTOCOL_VERSIONS,
} from '../src/mcp.js';
import {
  MCP_SKILLS_EXTENSION,
  SKILL_CACHE_SCOPE,
  SKILL_FRONTMATTER,
  SKILL_MD,
  SKILL_MIME_TYPE,
  SKILL_NAME,
  SKILL_TTL_MS,
  SKILL_URI,
} from '../src/skill.js';
import type { HolidayStore } from '../src/types.js';
import { SAMPLE_STORE, buildLargeShiftJisCsvBuffer, createTestEnv } from './helpers.js';

interface JsonRpcResponseBody {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface ToolCallResultBody {
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

describe('Streamable HTTP MCP endpoint (/mcp)', () => {
  const fixedNow = () => new Date('2026-12-11T05:00:00.000Z'); // 2026-12-11 14:00:00 JST (Fri)

  const storeWithGwSubstitute: HolidayStore = {
    ...SAMPLE_STORE,
    holidays: {
      ...SAMPLE_STORE.holidays,
      '2026-05-06': '休日',
    },
    count: SAMPLE_STORE.count + 1,
  };

  async function postMcp(
    app: ReturnType<typeof createApp>,
    env: ReturnType<typeof createTestEnv>['env'],
    payload: unknown,
  ) {
    return app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(payload),
      },
      env,
    );
  }

  it('handles initialize with supported protocol versions and defaults unsupported/missing to 2025-03-26', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    for (const version of SUPPORTED_PROTOCOL_VERSIONS) {
      const res = await postMcp(app, env, {
        jsonrpc: '2.0',
        id: `init-${version}`,
        method: 'initialize',
        params: {
          protocolVersion: version,
          capabilities: {},
          clientInfo: { name: 'test-client', version: '0.1.0' },
        },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('mcp-protocol-version')).toBe(version);
      const body = (await res.json()) as JsonRpcResponseBody;
      expect(body.jsonrpc).toBe('2.0');
      expect(body.id).toBe(`init-${version}`);
      expect(body.result).toMatchObject({
        protocolVersion: version,
        capabilities: {
          tools: {},
          resources: {},
          extensions: {
            [MCP_SKILLS_EXTENSION]: {},
          },
        },
        serverInfo: MCP_SERVER_INFO,
        instructions: MCP_INSTRUCTIONS,
      });
      expect(typeof body.result?.instructions).toBe('string');
      expect(body.result?.instructions as string).not.toContain('\n');
      expect(body.result?.instructions as string).toContain(SKILL_URI);
      expect(body.result?.instructions as string).toContain('list_holidays');
    }

    // Unsupported version falls back to DEFAULT_PROTOCOL_VERSION (2025-03-26)
    const fallbackRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 99,
      method: 'initialize',
      params: { protocolVersion: '2099-01-01' },
    });
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.headers.get('mcp-protocol-version')).toBe(DEFAULT_PROTOCOL_VERSION);
    const fallbackBody = (await fallbackRes.json()) as JsonRpcResponseBody;
    expect(fallbackBody.result?.protocolVersion).toBe(DEFAULT_PROTOCOL_VERSION);

    // Missing params also defaults to 2025-03-26
    const noParamsRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 100,
      method: 'initialize',
    });
    expect(noParamsRes.status).toBe(200);
    const noParamsBody = (await noParamsRes.json()) as JsonRpcResponseBody;
    expect(noParamsBody.result?.protocolVersion).toBe(DEFAULT_PROTOCOL_VERSION);
  });

  it('handles notifications/initialized with 202 Accepted and empty body, and ping with {}', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const notifRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notifRes.status).toBe(202);
    expect(await notifRes.text()).toBe('');

    const pingRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 1,
      method: 'ping',
    });
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {},
    });
  });

  it('tools/list exposes all 5 read-only tools with required annotations and compact schema <= 1500 chars', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const res = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as JsonRpcResponseBody;
    const tools = body.result?.tools as Array<{
      name: string;
      inputSchema: { type: string; properties?: Record<string, unknown> };
      annotations: Record<string, boolean>;
    }>;

    expect(tools.map((t) => t.name)).toEqual([
      'list_holidays',
      'check_date',
      'next_holiday',
      'add_business_days',
      'get_holiday_meta',
    ]);

    expect(JSON.stringify(tools).length).toBeLessThanOrEqual(1500);
    expect(tools[0]!.inputSchema.properties).toHaveProperty('all');

    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool.inputSchema.type).toBe('object');
    }
  });

  it('tools/call list_holidays defaults to current+next JST year, supports all/year/from/to in compact lines without structuredContent', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // No args -> defaults to current JST year (2026) and next year (2027), excluding 2025-11-23
    const defaultRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'list_holidays', arguments: {} },
    });
    const defaultResult = ((await defaultRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(defaultResult.isError).toBeUndefined();
    expect(defaultResult.structuredContent).toBeUndefined();
    const defaultLines = defaultResult.content[0]!.text.split('\n');
    expect(defaultLines[0]).toBe(
      '日本の祝日 2026–2027 (13件 / 全収録 2025-11-23..2027-01-11; 指定: year/from/to/all:true)',
    );
    expect(defaultLines).toHaveLength(14);
    expect(defaultLines[1]).toBe('2026-01-01 元日');
    expect(defaultLines[defaultLines.length - 1]).toBe('2027-01-11 成人の日');
    expect(defaultResult.content[0]!.text).not.toContain('2025-11-23 勤労感謝の日');

    // Explicit all: false -> same default 2-year window
    const allFalseRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 91,
      method: 'tools/call',
      params: { name: 'list_holidays', arguments: { all: false } },
    });
    const allFalseResult = ((await allFalseRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(allFalseResult.structuredContent).toBeUndefined();
    expect(allFalseResult.content[0]!.text).toBe(defaultResult.content[0]!.text);

    // Explicit all: true -> returns full dataset including 2025-11-23
    const allTrueRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 92,
      method: 'tools/call',
      params: { name: 'list_holidays', arguments: { all: true } },
    });
    const allTrueResult = ((await allTrueRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(allTrueResult.isError).toBeUndefined();
    expect(allTrueResult.structuredContent).toBeUndefined();
    const allTrueLines = allTrueResult.content[0]!.text.split('\n');
    expect(allTrueLines[0]).toBe('日本の祝日 2025-11-23..2027-01-11 (14件)');
    expect(allTrueLines).toHaveLength(15);
    expect(allTrueLines[1]).toBe('2025-11-23 勤労感謝の日');
    expect(allTrueLines[allTrueLines.length - 1]).toBe('2027-01-11 成人の日');

    // Guard against full-history token bomb on a 1955..2027 dataset
    const { env: largeEnv } = createTestEnv();
    const largeCsv = buildLargeShiftJisCsvBuffer();
    const largeApp = createApp({
      now: fixedNow,
      syncOptions: {
        fetchFn: async () => new Response(largeCsv, { status: 200 }),
        now: fixedNow,
      },
    });
    const largeNoArgsRes = await postMcp(largeApp, largeEnv, {
      jsonrpc: '2.0',
      id: 93,
      method: 'tools/call',
      params: { name: 'list_holidays' },
    });
    const largeNoArgsResult = ((await largeNoArgsRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(largeNoArgsResult.structuredContent).toBeUndefined();
    const largeText = largeNoArgsResult.content[0]!.text;
    expect(largeText.split('\n')[0]).toBe(
      '日本の祝日 2026–2027 (20件 / 全収録 1955-01-01..2027-11-23; 指定: year/from/to/all:true)',
    );
    expect(largeText.length).toBeLessThan(700);
    expect(largeText).not.toContain('1955-01-01 元日');

    // By numeric year
    const numYearRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'list_holidays', arguments: { year: 2027 } },
    });
    const numYearBody = (await numYearRes.json()) as JsonRpcResponseBody;
    const numYearResult = numYearBody.result as unknown as ToolCallResultBody;
    expect(numYearResult.isError).toBeUndefined();
    expect(numYearResult.structuredContent).toBeUndefined();
    expect(numYearResult.content[0]!.text).toBe(
      ['日本の祝日 2027 (2件)', '2027-01-01 元日', '2027-01-11 成人の日'].join('\n'),
    );

    // By string year + range
    const rangeRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'list_holidays',
        arguments: { year: '2026', from: '2026-04-01', to: '2026-05-31' },
      },
    });
    const rangeBody = (await rangeRes.json()) as JsonRpcResponseBody;
    const rangeResult = rangeBody.result as unknown as ToolCallResultBody;
    expect(rangeResult.structuredContent).toBeUndefined();
    expect(rangeResult.content[0]!.text).toBe(
      [
        '日本の祝日 2026 2026-04-01..2026-05-31 (4件)',
        '2026-04-29 昭和の日',
        '2026-05-03 憲法記念日',
        '2026-05-04 みどりの日',
        '2026-05-05 こどもの日',
      ].join('\n'),
    );

    // Empty result -> header only
    const emptyRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 111,
      method: 'tools/call',
      params: { name: 'list_holidays', arguments: { year: 2099 } },
    });
    const emptyResult = ((await emptyRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(emptyResult.structuredContent).toBeUndefined();
    expect(emptyResult.content[0]!.text).toBe('日本の祝日 2099 (0件)');

    // Invalid inputs -> isError: true
    for (const badArgs of [
      { year: 26 },
      { year: 2026.5 },
      { year: 'abcd' },
      { from: '2026-02-30' },
      { to: 'not-a-date' },
      { from: '2026-06-01', to: '2026-05-01' },
      { all: 'true' },
      { all: 1 },
    ]) {
      const errRes = await postMcp(app, env, {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'list_holidays', arguments: badArgs },
      });
      expect(errRes.status).toBe(200);
      const errBody = (await errRes.json()) as JsonRpcResponseBody;
      const errResult = errBody.result as unknown as ToolCallResultBody;
      expect(errResult.isError).toBe(true);
      expect(errResult.structuredContent).toBeUndefined();
      expect(JSON.parse(errResult.content[0]!.text)).toHaveProperty('error');
    }
  });

  it('tools/call check_date checks explicit dates, defaults to JST today, omits structuredContent, and rejects invalid dates', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // Default JST today (2026-12-11, Fri)
    const todayRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: { name: 'check_date', arguments: {} },
    });
    const todayBody = (await todayRes.json()) as JsonRpcResponseBody;
    const todayResult = todayBody.result as unknown as ToolCallResultBody;
    const expectedToday = {
      date: '2026-12-11',
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      isWeekend: false,
      isHoliday: false,
      holidayName: null,
      isBusinessDay: true,
    };
    expect(todayResult.structuredContent).toBeUndefined();
    expect(todayResult.content[0]!.text).toBe(JSON.stringify(expectedToday));

    // Holiday date
    const holRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'check_date', arguments: { date: '2027-01-01' } },
    });
    const holResult = ((await holRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(holResult.structuredContent).toBeUndefined();
    expect(JSON.parse(holResult.content[0]!.text)).toEqual({
      date: '2027-01-01',
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      isWeekend: false,
      isHoliday: true,
      holidayName: '元日',
      isBusinessDay: false,
    });

    // Invalid date -> isError: true
    const badRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: { name: 'check_date', arguments: { date: '2026-02-29' } },
    });
    const badResult = ((await badRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(badResult.isError).toBe(true);
    expect(badResult.structuredContent).toBeUndefined();
  });

  it('tools/call next_holiday finds upcoming holiday, isToday, past-range null, omits structuredContent, and rejects invalid from', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // Default JST today -> 2027-01-01 (21 days)
    const defaultRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/call',
      params: { name: 'next_holiday', arguments: {} },
    });
    const defaultResult = ((await defaultRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(defaultResult.structuredContent).toBeUndefined();
    expect(defaultResult.content[0]!.text).toBe(
      JSON.stringify({
        from: '2026-12-11',
        date: '2027-01-01',
        name: '元日',
        daysUntil: 21,
        isToday: false,
      }),
    );

    // On holiday -> isToday: true
    const onHolidayRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: { name: 'next_holiday', arguments: { from: '2027-01-01' } },
    });
    const onHolidayResult = ((await onHolidayRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(onHolidayResult.structuredContent).toBeUndefined();
    expect(JSON.parse(onHolidayResult.content[0]!.text)).toEqual({
      from: '2027-01-01',
      date: '2027-01-01',
      name: '元日',
      daysUntil: 0,
      isToday: true,
    });

    // Beyond dataset -> next: null
    const noneRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 32,
      method: 'tools/call',
      params: { name: 'next_holiday', arguments: { from: '2035-01-01' } },
    });
    const noneResult = ((await noneRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(noneResult.structuredContent).toBeUndefined();
    expect(JSON.parse(noneResult.content[0]!.text)).toEqual({
      from: '2035-01-01',
      next: null,
    });

    // Invalid from -> isError: true
    const badRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 33,
      method: 'tools/call',
      params: { name: 'next_holiday', arguments: { from: '2026-13-01' } },
    });
    const badResult = ((await badRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(badResult.isError).toBe(true);
    expect(badResult.structuredContent).toBeUndefined();
  });

  it('tools/call add_business_days handles weekends, Golden Week, New Year, negative days, zero, bounds, and omits structuredContent', async () => {
    const { env } = createTestEnv(storeWithGwSubstitute);
    const app = createApp({ now: fixedNow });

    // Golden Week forward
    const gwRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 40,
      method: 'tools/call',
      params: {
        name: 'add_business_days',
        arguments: { from: '2026-04-28', days: 3 },
      },
    });
    const gwResult = ((await gwRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    const expectedGw = {
      from: '2026-04-28',
      days: 3,
      date: '2026-05-07',
      dayOfWeek: 'Thu',
      dayOfWeekJa: '木',
      skippedHolidays: [
        { date: '2026-04-29', name: '昭和の日' },
        { date: '2026-05-03', name: '憲法記念日' },
        { date: '2026-05-04', name: 'みどりの日' },
        { date: '2026-05-05', name: 'こどもの日' },
        { date: '2026-05-06', name: '休日' },
      ],
      skippedWeekends: 2,
    };
    expect(gwResult.structuredContent).toBeUndefined();
    expect(gwResult.content[0]!.text).toBe(JSON.stringify(expectedGw));

    // Negative days across New Year (2027-01-04 Mon - 1 -> skips Sun 1/3, Sat 1/2, Fri 1/1 元日 -> 2026-12-31 Thu)
    const nyBackRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: {
        name: 'add_business_days',
        arguments: { from: '2027-01-04', days: -1 },
      },
    });
    const nyBackResult = ((await nyBackRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(nyBackResult.structuredContent).toBeUndefined();
    expect(JSON.parse(nyBackResult.content[0]!.text)).toEqual({
      from: '2027-01-04',
      days: -1,
      date: '2026-12-31',
      dayOfWeek: 'Thu',
      dayOfWeekJa: '木',
      skippedHolidays: [{ date: '2027-01-01', name: '元日' }],
      skippedWeekends: 2,
    });

    // Starting on a weekend: 2026-05-02 (Sat) + 1 -> skips Sun 5/3, 5/4, 5/5, 5/6 -> 2026-05-07 (Thu)
    const fromWeekendRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: {
        name: 'add_business_days',
        arguments: { from: '2026-05-02', days: 1 },
      },
    });
    const fromWeekendResult = ((await fromWeekendRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(fromWeekendResult.structuredContent).toBeUndefined();
    expect(JSON.parse(fromWeekendResult.content[0]!.text)).toEqual({
      from: '2026-05-02',
      days: 1,
      date: '2026-05-07',
      dayOfWeek: 'Thu',
      dayOfWeekJa: '木',
      skippedHolidays: [
        { date: '2026-05-03', name: '憲法記念日' },
        { date: '2026-05-04', name: 'みどりの日' },
        { date: '2026-05-05', name: 'こどもの日' },
        { date: '2026-05-06', name: '休日' },
      ],
      skippedWeekends: 1,
    });

    // days = 0 returns from unchanged (defaulting to JST today when omitted)
    const zeroRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 43,
      method: 'tools/call',
      params: {
        name: 'add_business_days',
        arguments: { days: 0 },
      },
    });
    const zeroResult = ((await zeroRes.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    expect(zeroResult.structuredContent).toBeUndefined();
    expect(JSON.parse(zeroResult.content[0]!.text)).toEqual({
      from: '2026-12-11',
      days: 0,
      date: '2026-12-11',
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      skippedHolidays: [],
      skippedWeekends: 0,
    });

    // Invalid arguments -> isError: true
    for (const badArgs of [
      {},
      { days: 366 },
      { from: '0000-01-01', days: -1 },
      { from: '9999-12-31', days: 1 },
      { days: -366 },
      { days: 1.5 },
      { days: '3' },
      { from: '2026-02-30', days: 1 },
    ]) {
      const badRes = await postMcp(app, env, {
        jsonrpc: '2.0',
        id: 44,
        method: 'tools/call',
        params: { name: 'add_business_days', arguments: badArgs },
      });
      expect(badRes.status).toBe(200);
      const badResult = ((await badRes.json()) as JsonRpcResponseBody)
        .result as unknown as ToolCallResultBody;
      expect(badResult.isError).toBe(true);
      expect(badResult.structuredContent).toBeUndefined();
      expect(JSON.parse(badResult.content[0]!.text)).toHaveProperty('error');
    }
  });

  it('tools/call get_holiday_meta returns compact minified JSON dataset metadata without structuredContent', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const res = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 50,
      method: 'tools/call',
      params: { name: 'get_holiday_meta', arguments: {} },
    });
    expect(res.status).toBe(200);
    const result = ((await res.json()) as JsonRpcResponseBody)
      .result as unknown as ToolCallResultBody;
    const expectedMeta = {
      sourceUrl: SAMPLE_STORE.sourceUrl,
      etag: SAMPLE_STORE.etag,
      lastModified: SAMPLE_STORE.lastModified,
      syncedAt: SAMPLE_STORE.syncedAt,
      count: SAMPLE_STORE.count,
      minDate: SAMPLE_STORE.minDate,
      maxDate: SAMPLE_STORE.maxDate,
    };
    expect(result.structuredContent).toBeUndefined();
    expect(result.content[0]!.text).toBe(JSON.stringify(expectedMeta));
  });

  it('returns proper JSON-RPC errors, supports batches, and handles GET / DELETE / OPTIONS on /mcp', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // Invalid JSON -> 400 with -32700
    const parseErrRes = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid json',
      },
      env,
    );
    expect(parseErrRes.status).toBe(400);
    const parseErrBody = (await parseErrRes.json()) as JsonRpcResponseBody;
    expect(parseErrBody.error?.code).toBe(-32700);

    // Invalid JSON-RPC request -> 400 with -32600
    const invalidReqRes = await postMcp(app, env, { jsonrpc: '1.0', id: 1, method: 'ping' });
    expect(invalidReqRes.status).toBe(400);
    expect(((await invalidReqRes.json()) as JsonRpcResponseBody).error?.code).toBe(-32600);

    // Unknown method -> -32601
    const unknownMethodRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 60,
      method: 'prompts/list',
    });
    expect(unknownMethodRes.status).toBe(200);
    expect(((await unknownMethodRes.json()) as JsonRpcResponseBody).error?.code).toBe(-32601);

    // Unknown tool -> -32602
    const unknownToolRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 61,
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} },
    });
    expect(unknownToolRes.status).toBe(200);
    expect(((await unknownToolRes.json()) as JsonRpcResponseBody).error?.code).toBe(-32602);

    // Batch with notification + request
    const batchRes = await postMcp(app, env, [
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 70, method: 'ping' },
    ]);
    expect(batchRes.status).toBe(200);
    expect(await batchRes.json()).toEqual([{ jsonrpc: '2.0', id: 70, result: {} }]);

    // Notification-only batch -> 202
    const notifBatchRes = await postMcp(app, env, [
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ]);
    expect(notifBatchRes.status).toBe(202);

    // Empty batch -> 400
    const emptyBatchRes = await postMcp(app, env, []);
    expect(emptyBatchRes.status).toBe(400);

    // GET /mcp -> 405 Method Not Allowed
    const getRes = await app.request('/mcp', { method: 'GET' }, env);
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('allow')).toContain('POST');
    expect(getRes.headers.get('access-control-allow-origin')).toBe('*');

    // DELETE /mcp -> 204 No Content
    const delRes = await app.request('/mcp', { method: 'DELETE' }, env);
    expect(delRes.status).toBe(204);
    expect(delRes.headers.get('access-control-allow-origin')).toBe('*');

    // OPTIONS /mcp -> 204 with MCP CORS headers
    const optRes = await app.request(
      '/mcp',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://inspector.modelcontextprotocol.io',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
        },
      },
      env,
    );
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(optRes.headers.get('access-control-allow-methods')).toContain('POST');
    expect(optRes.headers.get('access-control-allow-methods')).toContain('DELETE');
    expect(optRes.headers.get('access-control-allow-headers')).toContain('Mcp-Session-Id');
    expect(optRes.headers.get('access-control-allow-headers')).toContain('MCP-Protocol-Version');
    expect(optRes.headers.get('access-control-allow-headers')).toContain('Content-Type');
  });

  it('keeps src/skill.ts SKILL_MD byte-for-byte synced with skills/shukujitsu-mcp/SKILL.md', () => {
    const filePath = path.resolve(process.cwd(), 'skills/shukujitsu-mcp/SKILL.md');
    const diskContent = fs.readFileSync(filePath, 'utf8');
    expect(SKILL_MD).toBe(diskContent);
    expect(SKILL_FRONTMATTER).toEqual({
      name: 'shukujitsu-mcp',
      description:
        'Use the official Japanese public holiday and business-day MCP server at https://shukujitsu.2-38.com/mcp (backed by Japan Cabinet Office syukujitsu.csv).',
      license: 'MIT',
      metadata: {
        version: '1.0.0',
        author: 'Kan Ninomiya / kandotrun',
      },
    });
  });

  it('supports SEP-2640 Skills over MCP (server/discover, skills/list, skills/get, resources/list, resources/read) with verified SHA-256 digest & byte size', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // server/discover
    const discoverRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 200,
      method: 'server/discover',
    });
    expect(discoverRes.status).toBe(200);
    expect(((await discoverRes.json()) as JsonRpcResponseBody).result).toEqual({
      supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
      capabilities: MCP_CAPABILITIES,
      instructions: MCP_INSTRUCTIONS,
      ttlMs: SKILL_TTL_MS,
      cacheScope: SKILL_CACHE_SCOPE,
    });

    // skills/list
    const skillsListRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 201,
      method: 'skills/list',
    });
    expect(skillsListRes.status).toBe(200);
    const skillsListBody = (await skillsListRes.json()) as JsonRpcResponseBody;
    const skillsListResult = skillsListBody.result as {
      resultType: string;
      skills: Array<{
        uri: string;
        frontmatter: Record<string, unknown>;
        resources: Array<{ uri: string; digest: string; size: number }>;
      }>;
      ttlMs: number;
      cacheScope: string;
    };
    expect(skillsListResult.resultType).toBe('complete');
    expect(skillsListResult.ttlMs).toBe(3_600_000);
    expect(skillsListResult.cacheScope).toBe('public');
    expect(skillsListResult.skills).toHaveLength(1);

    const listedSkill = skillsListResult.skills[0]!;
    expect(listedSkill.uri).toBe(SKILL_URI);
    expect(listedSkill.frontmatter).toEqual(SKILL_FRONTMATTER);
    expect(listedSkill.resources).toHaveLength(1);
    expect(listedSkill.resources[0]!.uri).toBe(SKILL_URI);
    expect(listedSkill.resources[0]!.digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // skills/get hit
    const skillsGetHitRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 202,
      method: 'skills/get',
      params: { uri: SKILL_URI },
    });
    expect(skillsGetHitRes.status).toBe(200);
    expect(((await skillsGetHitRes.json()) as JsonRpcResponseBody).result).toEqual({
      resultType: 'complete',
      skill: listedSkill,
      ttlMs: 3_600_000,
      cacheScope: 'public',
    });

    // skills/get miss -> -32002 with data: { uri }
    const missingSkillUri = 'skill://shukujitsu-mcp/NONEXISTENT.md';
    const skillsGetMissRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 203,
      method: 'skills/get',
      params: { uri: missingSkillUri },
    });
    expect(skillsGetMissRes.status).toBe(200);
    const skillsGetMissBody = (await skillsGetMissRes.json()) as JsonRpcResponseBody;
    expect(skillsGetMissBody.error?.code).toBe(-32002);
    expect(skillsGetMissBody.error?.data).toEqual({ uri: missingSkillUri });

    // skills/get invalid params -> -32602
    const skillsGetBadRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 204,
      method: 'skills/get',
      params: {},
    });
    expect(skillsGetBadRes.status).toBe(200);
    expect(((await skillsGetBadRes.json()) as JsonRpcResponseBody).error?.code).toBe(-32602);

    // resources/list
    const resourcesListRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 205,
      method: 'resources/list',
    });
    expect(resourcesListRes.status).toBe(200);
    expect(((await resourcesListRes.json()) as JsonRpcResponseBody).result).toEqual({
      resources: [
        {
          uri: SKILL_URI,
          name: SKILL_NAME,
          description: SKILL_FRONTMATTER.description,
          mimeType: SKILL_MIME_TYPE,
        },
      ],
      ttlMs: 3_600_000,
      cacheScope: 'public',
    });

    // resources/read hit
    const resourcesReadHitRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 206,
      method: 'resources/read',
      params: { uri: SKILL_URI },
    });
    expect(resourcesReadHitRes.status).toBe(200);
    const resourcesReadResult = ((await resourcesReadHitRes.json()) as JsonRpcResponseBody)
      .result as {
      contents: Array<{ uri: string; mimeType: string; text: string }>;
      ttlMs: number;
      cacheScope: string;
    };
    expect(resourcesReadResult).toEqual({
      contents: [
        {
          uri: SKILL_URI,
          mimeType: SKILL_MIME_TYPE,
          text: SKILL_MD,
        },
      ],
      ttlMs: 3_600_000,
      cacheScope: 'public',
    });

    // Verify SHA-256 digest and byte size match actual resources/read UTF-8 bytes
    const readBytes = new TextEncoder().encode(resourcesReadResult.contents[0]!.text);
    const digestBuf = await crypto.subtle.digest('SHA-256', readBytes);
    const expectedDigest = `sha256:${Array.from(new Uint8Array(digestBuf), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')}`;
    expect(listedSkill.resources[0]!.size).toBe(readBytes.byteLength);
    expect(listedSkill.resources[0]!.digest).toBe(expectedDigest);

    // resources/read miss -> -32002 with data: { uri }
    const missingResourceUri = 'skill://unknown/SKILL.md';
    const resourcesReadMissRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 207,
      method: 'resources/read',
      params: { uri: missingResourceUri },
    });
    expect(resourcesReadMissRes.status).toBe(200);
    const resourcesReadMissBody = (await resourcesReadMissRes.json()) as JsonRpcResponseBody;
    expect(resourcesReadMissBody.error?.code).toBe(-32002);
    expect(resourcesReadMissBody.error?.data).toEqual({ uri: missingResourceUri });

    // resources/read invalid params -> -32602
    const resourcesReadBadRes = await postMcp(app, env, {
      jsonrpc: '2.0',
      id: 208,
      method: 'resources/read',
      params: {},
    });
    expect(resourcesReadBadRes.status).toBe(200);
    expect(((await resourcesReadBadRes.json()) as JsonRpcResponseBody).error?.code).toBe(-32602);
  });
});
