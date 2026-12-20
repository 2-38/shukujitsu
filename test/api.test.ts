import { describe, expect, it, vi } from 'vitest';
import { AGENT_INSTALL_PROMPT } from '../src/html.js';
import worker, { CACHE_LONG, CACHE_SHORT, CACHE_SKILL, createApp } from '../src/index.js';
import { MCP_SKILLS_EXTENSION, SKILL_FRONTMATTER, SKILL_MD, SKILL_URI } from '../src/skill.js';
import {
  SAMPLE_STORE,
  buildLargeShiftJisCsvBuffer,
  createTestEnv,
} from './helpers.js';

describe('API endpoints', () => {
  const fixedNow = () => new Date('2026-12-11T05:00:00.000Z'); // 2026-12-11 14:00:00 JST

  it('GET / returns Japanese HTML docs by default and JSON directory with Accept: application/json', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const htmlRes = await app.request('/', {}, env);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(htmlRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(htmlRes.headers.get('cache-control')).toBe(CACHE_LONG);
    const html = await htmlRes.text();
    expect(html).toContain('shukujitsu.2-38.com');
    expect(html).toContain('https://shukujitsu.2-38.com/v1/holidays/2026');
    expect(html).toContain('https://shukujitsu.2-38.com/mcp');
    expect(html).toContain('/v1/business-days/add');
    expect(html).toContain('claude mcp add --transport http shukujitsu https://shukujitsu.2-38.com/mcp');
    expect(html).toContain('codex mcp add shukujitsu --url https://shukujitsu.2-38.com/mcp');
    expect(html).toContain('gemini mcp add --transport http shukujitsu https://shukujitsu.2-38.com/mcp');
    expect(html).toContain('orca bot tools add https://shukujitsu.2-38.com/mcp');
    expect(html).toContain('SEP-2640');
    expect(html).toContain('/skill.md');
    expect(html).toContain('/.well-known/mcp.json');
    expect(html).toContain('npx skills add kandotrun/shukujitsu');
    expect(html).toContain(AGENT_INSTALL_PROMPT);
    expect(html).toContain('内閣府');

    const jsonRes = await app.request(
      '/',
      { headers: { Accept: 'application/json' } },
      env,
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    const dir = (await jsonRes.json()) as {
      baseUrl: string;
      mcpUrl: string;
      skillUrl: string;
      wellKnownMcpUrl: string;
      endpoints: Array<{ path: string }>;
    };
    expect(dir.baseUrl).toBe('https://shukujitsu.2-38.com');
    expect(dir.mcpUrl).toBe('https://shukujitsu.2-38.com/mcp');
    expect(dir.skillUrl).toBe('https://shukujitsu.2-38.com/skill.md');
    expect(dir.wellKnownMcpUrl).toBe('https://shukujitsu.2-38.com/.well-known/mcp.json');
    expect(dir.endpoints.length).toBeGreaterThanOrEqual(11);
    expect(dir.endpoints.some((e) => e.path === '/v1/business-days/add')).toBe(true);
    expect(dir.endpoints.some((e) => e.path === '/mcp')).toBe(true);
    expect(dir.endpoints.some((e) => e.path === '/skill.md')).toBe(true);
    expect(dir.endpoints.some((e) => e.path === '/.well-known/mcp.json')).toBe(true);
  });

  it('GET /skill.md, GET /SKILL.md, and GET /.well-known/mcp.json serve exact skill bytes and discovery metadata', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    for (const skillPath of ['/skill.md', '/SKILL.md']) {
      const res = await app.request(skillPath, {}, env);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe(CACHE_SKILL);
      expect(res.headers.get('cache-control')).toBe('public, max-age=3600, s-maxage=86400');
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.text()).toBe(SKILL_MD);
    }

    const wellKnownRes = await app.request('/.well-known/mcp.json', {}, env);
    expect(wellKnownRes.status).toBe(200);
    expect(wellKnownRes.headers.get('content-type')).toContain('application/json');
    expect(wellKnownRes.headers.get('cache-control')).toBe('public, max-age=3600, s-maxage=86400');
    expect(wellKnownRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(await wellKnownRes.json()).toEqual({
      name: 'shukujitsu-mcp',
      description: SKILL_FRONTMATTER.description,
      endpoint: 'https://shukujitsu.2-38.com/mcp',
      transport: 'streamable-http',
      auth: 'none',
      readOnly: true,
      extensions: [MCP_SKILLS_EXTENSION],
      skills: [
        {
          name: 'shukujitsu-mcp',
          uri: SKILL_URI,
          url: 'https://shukujitsu.2-38.com/skill.md',
        },
      ],
      repository: 'https://github.com/kandotrun/shukujitsu',
      feedback: {
        url: 'https://kan.2-38.com/feedback',
        skillUrl: 'https://kan.2-38.com/SKILL.md',
        mcpEndpoint: 'https://kan.2-38.com/mcp',
        project: 'kandotrun/shukujitsu',
      },
      tools: [
        'list_holidays',
        'check_date',
        'next_holiday',
        'add_business_days',
        'get_holiday_meta',
      ],
    });
  });

  it('GET /v1/holidays and /v1/holidays.json support range filtering, array format, and validation', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const res = await app.request('/v1/holidays', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(CACHE_LONG);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toEqual(SAMPLE_STORE.holidays);

    const aliasRes = await app.request('/v1/holidays.json', {}, env);
    expect(aliasRes.status).toBe(200);
    expect(await aliasRes.json()).toEqual(SAMPLE_STORE.holidays);

    const rangeRes = await app.request(
      '/v1/holidays?from=2026-04-01&to=2026-05-31&format=array',
      {},
      env,
    );
    expect(rangeRes.status).toBe(200);
    expect(await rangeRes.json()).toEqual([
      { date: '2026-04-29', name: '昭和の日' },
      { date: '2026-05-03', name: '憲法記念日' },
      { date: '2026-05-04', name: 'みどりの日' },
      { date: '2026-05-05', name: 'こどもの日' },
    ]);

    // Invalid params -> 400
    expect((await app.request('/v1/holidays?from=2026-02-30', {}, env)).status).toBe(400);
    expect((await app.request('/v1/holidays?to=invalid', {}, env)).status).toBe(400);
    expect(
      (await app.request('/v1/holidays?from=2026-06-01&to=2026-05-01', {}, env)).status,
    ).toBe(400);
    expect((await app.request('/v1/holidays?format=xml', {}, env)).status).toBe(400);
  });

  it('GET /v1/holidays/:year accepts 2026 and 2026.json, supports format=array, and rejects invalid years', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const res = await app.request('/v1/holidays/2027', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(CACHE_LONG);
    expect(await res.json()).toEqual({
      '2027-01-01': '元日',
      '2027-01-11': '成人の日',
    });

    const jsonExtRes = await app.request('/v1/holidays/2027.json?format=array', {}, env);
    expect(jsonExtRes.status).toBe(200);
    expect(await jsonExtRes.json()).toEqual([
      { date: '2027-01-01', name: '元日' },
      { date: '2027-01-11', name: '成人の日' },
    ]);

    expect((await app.request('/v1/holidays/26', {}, env)).status).toBe(400);
    expect((await app.request('/v1/holidays/abc', {}, env)).status).toBe(400);
    expect((await app.request('/v1/holidays/2026.xml', {}, env)).status).toBe(400);
  });

  it('GET /v1/check handles holidays, weekends, weekdays, default JST date, and invalid dates', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // Weekday holiday: 2027-01-01 (Fri, 元日)
    const holidayRes = await app.request('/v1/check?date=2027-01-01', {}, env);
    expect(holidayRes.status).toBe(200);
    expect(holidayRes.headers.get('cache-control')).toBe(CACHE_LONG);
    expect(await holidayRes.json()).toEqual({
      date: '2027-01-01',
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      isWeekend: false,
      isHoliday: true,
      holidayName: '元日',
      isBusinessDay: false,
    });

    // Weekend non-holiday: 2027-01-02 (Sat)
    const weekendRes = await app.request('/v1/check?date=2027-01-02', {}, env);
    expect(await weekendRes.json()).toEqual({
      date: '2027-01-02',
      dayOfWeek: 'Sat',
      dayOfWeekJa: '土',
      isWeekend: true,
      isHoliday: false,
      holidayName: null,
      isBusinessDay: false,
    });

    // Weekend holiday: 2026-05-03 (Sun, 憲法記念日)
    const weekendHolidayRes = await app.request('/v1/check?date=2026-05-03', {}, env);
    expect(await weekendHolidayRes.json()).toEqual({
      date: '2026-05-03',
      dayOfWeek: 'Sun',
      dayOfWeekJa: '日',
      isWeekend: true,
      isHoliday: true,
      holidayName: '憲法記念日',
      isBusinessDay: false,
    });

    // Regular business day: 2027-01-04 (Mon)
    const bizRes = await app.request('/v1/check?date=2027-01-04', {}, env);
    expect(await bizRes.json()).toEqual({
      date: '2027-01-04',
      dayOfWeek: 'Mon',
      dayOfWeekJa: '月',
      isWeekend: false,
      isHoliday: false,
      holidayName: null,
      isBusinessDay: true,
    });

    // Default date (JST today = 2026-12-11, Fri) uses short Cache-Control
    const defaultRes = await app.request('/v1/check', {}, env);
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get('cache-control')).toBe(CACHE_SHORT);
    expect(await defaultRes.json()).toEqual({
      date: '2026-12-11',
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      isWeekend: false,
      isHoliday: false,
      holidayName: null,
      isBusinessDay: true,
    });

    // Invalid real calendar dates -> 400
    expect((await app.request('/v1/check?date=2026-02-30', {}, env)).status).toBe(400);
    expect((await app.request('/v1/check?date=2026-02-29', {}, env)).status).toBe(400);
    expect((await app.request('/v1/check?date=2026-13-01', {}, env)).status).toBe(400);
    // Valid leap day -> 200
    expect((await app.request('/v1/check?date=2024-02-29', {}, env)).status).toBe(200);
  });

  it('GET /v1/next finds next holiday, handles isToday, empty tail, default JST today, and invalid from', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    // Default from = 2026-12-11 -> next is 2027-01-01 (21 days)
    const defaultRes = await app.request('/v1/next', {}, env);
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get('cache-control')).toBe(CACHE_SHORT);
    expect(await defaultRes.json()).toEqual({
      from: '2026-12-11',
      date: '2027-01-01',
      name: '元日',
      daysUntil: 21,
      isToday: false,
    });

    // On a holiday itself -> daysUntil: 0, isToday: true
    const todayHolidayRes = await app.request('/v1/next?from=2027-01-01', {}, env);
    expect(await todayHolidayRes.json()).toEqual({
      from: '2027-01-01',
      date: '2027-01-01',
      name: '元日',
      daysUntil: 0,
      isToday: true,
    });

    // Past maxDate -> { from, next: null }
    const noneRes = await app.request('/v1/next?from=2030-01-01', {}, env);
    expect(await noneRes.json()).toEqual({
      from: '2030-01-01',
      next: null,
    });

    // Invalid from -> 400
    expect((await app.request('/v1/next?from=2026-02-30', {}, env)).status).toBe(400);
  });

  it('GET /v1/business-days/add calculates forward, backward, zero, Golden Week, New Year, default JST, and validation', async () => {
    const storeWithGwSubstitute = {
      ...SAMPLE_STORE,
      holidays: {
        ...SAMPLE_STORE.holidays,
        '2026-05-06': '休日',
      },
      count: SAMPLE_STORE.count + 1,
    };
    const { env } = createTestEnv(storeWithGwSubstitute);
    const app = createApp({ now: fixedNow });

    // Crossing Golden Week 2026:
    // 2026-04-28 (Tue) + 3 business days:
    //   skip 2026-04-29 (昭和の日)
    //   day 1: 2026-04-30 (Thu)
    //   day 2: 2026-05-01 (Fri)
    //   skip 2026-05-02 (Sat), 2026-05-03 (Sun, 憲法記念日), 2026-05-04 (みどりの日), 2026-05-05 (こどもの日), 2026-05-06 (休日)
    //   day 3: 2026-05-07 (Thu)
    const gwRes = await app.request('/v1/business-days/add?from=2026-04-28&days=3', {}, env);
    expect(gwRes.status).toBe(200);
    expect(gwRes.headers.get('cache-control')).toBe(CACHE_LONG);
    expect(await gwRes.json()).toEqual({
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
    });

    // Backward across Golden Week: 2026-05-07 - 3 business days -> 2026-04-28
    const gwBackRes = await app.request('/v1/business-days/add?from=2026-05-07&days=-3', {}, env);
    expect(gwBackRes.status).toBe(200);
    expect(await gwBackRes.json()).toEqual({
      from: '2026-05-07',
      days: -3,
      date: '2026-04-28',
      dayOfWeek: 'Tue',
      dayOfWeekJa: '火',
      skippedHolidays: [
        { date: '2026-04-29', name: '昭和の日' },
        { date: '2026-05-03', name: '憲法記念日' },
        { date: '2026-05-04', name: 'みどりの日' },
        { date: '2026-05-05', name: 'こどもの日' },
        { date: '2026-05-06', name: '休日' },
      ],
      skippedWeekends: 2,
    });

    // Crossing New Year: 2026-12-31 (Thu) + 1 -> skip 2027-01-01 (Fri, 元日), Sat 1/2, Sun 1/3 -> 2027-01-04 (Mon)
    const nyRes = await app.request('/v1/business-days/add?from=2026-12-31&days=1', {}, env);
    expect(nyRes.status).toBe(200);
    expect(await nyRes.json()).toEqual({
      from: '2026-12-31',
      days: 1,
      date: '2027-01-04',
      dayOfWeek: 'Mon',
      dayOfWeekJa: '月',
      skippedHolidays: [{ date: '2027-01-01', name: '元日' }],
      skippedWeekends: 2,
    });

    // days=0 returns from unchanged
    const zeroRes = await app.request('/v1/business-days/add?from=2027-01-01&days=0', {}, env);
    expect(zeroRes.status).toBe(200);
    expect(await zeroRes.json()).toEqual({
      from: '2027-01-01',
      days: 0,
      date: '2027-01-01',
      dayOfWeek: 'Fri',
      dayOfWeekJa: '金',
      skippedHolidays: [],
      skippedWeekends: 0,
    });

    // Default from = JST today (2026-12-11, Fri) + 1 -> skip Sat 12/12, Sun 12/13 -> 2026-12-14 (Mon)
    const defaultFromRes = await app.request('/v1/business-days/add?days=1', {}, env);
    expect(defaultFromRes.status).toBe(200);
    expect(defaultFromRes.headers.get('cache-control')).toBe(CACHE_SHORT);
    expect(await defaultFromRes.json()).toEqual({
      from: '2026-12-11',
      days: 1,
      date: '2026-12-14',
      dayOfWeek: 'Mon',
      dayOfWeekJa: '月',
      skippedHolidays: [],
      skippedWeekends: 2,
    });

    // Boundaries 365 / -365 succeed
    expect((await app.request('/v1/business-days/add?from=2026-01-05&days=365', {}, env)).status).toBe(200);
    expect((await app.request('/v1/business-days/add?from=2027-01-05&days=-365', {}, env)).status).toBe(200);

    // Invalid params -> 400
    expect((await app.request('/v1/business-days/add', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?days=366', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?from=0000-01-01&days=-1', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?from=9999-12-31&days=1', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?from=0000-01-10&days=-1', {}, env)).status).toBe(200);
    expect((await app.request('/v1/business-days/add?days=-366', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?days=1.5', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?days=abc', {}, env)).status).toBe(400);
    expect((await app.request('/v1/business-days/add?from=2026-02-30&days=1', {}, env)).status).toBe(400);
  });

  it('GET /v1/meta, /v1/raw.csv, /health, CORS OPTIONS, and 404 behave as specified', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const app = createApp({ now: fixedNow });

    const metaRes = await app.request('/v1/meta', {}, env);
    expect(metaRes.status).toBe(200);
    expect(metaRes.headers.get('cache-control')).toBe(CACHE_LONG);
    expect(await metaRes.json()).toEqual({
      sourceUrl: SAMPLE_STORE.sourceUrl,
      etag: SAMPLE_STORE.etag,
      lastModified: SAMPLE_STORE.lastModified,
      syncedAt: SAMPLE_STORE.syncedAt,
      count: SAMPLE_STORE.count,
      minDate: SAMPLE_STORE.minDate,
      maxDate: SAMPLE_STORE.maxDate,
    });

    const csvRes = await app.request('/v1/raw.csv', {}, env);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csvRes.headers.get('cache-control')).toBe(CACHE_LONG);
    expect(csvRes.headers.get('access-control-allow-origin')).toBe('*');
    const csv = await csvRes.text();
    const csvLines = csv.trim().split('\n');
    expect(csvLines[0]).toBe('date,name');
    expect(csvLines[1]).toBe('2025-11-23,勤労感謝の日');
    expect(csvLines[csvLines.length - 1]).toBe('2027-01-11,成人の日');

    const healthRes = await app.request('/health', {}, env);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({
      ok: true,
      count: SAMPLE_STORE.count,
      syncedAt: SAMPLE_STORE.syncedAt,
    });

    const optionsRes = await app.request(
      '/v1/holidays',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://example.com',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
        },
      },
      env,
    );
    expect(optionsRes.status).toBe(204);
    expect(optionsRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(optionsRes.headers.get('access-control-allow-methods')).toContain('POST');
    expect(optionsRes.headers.get('access-control-allow-methods')).toContain('DELETE');
    expect(optionsRes.headers.get('access-control-allow-headers')).toContain('Mcp-Session-Id');
    expect(optionsRes.headers.get('access-control-allow-headers')).toContain('MCP-Protocol-Version');
    expect(optionsRes.headers.get('access-control-allow-headers')).toContain('Content-Type');

    const notFoundRes = await app.request('/v1/unknown', {}, env);
    expect(notFoundRes.status).toBe(404);
  });

  it('auto-syncs from upstream on HTTP cold start when KV is empty', async () => {
    const { env } = createTestEnv();
    const csvBuffer = buildLargeShiftJisCsvBuffer();
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(csvBuffer, { status: 200 }));

    const app = createApp({
      now: fixedNow,
      syncOptions: { fetchFn, now: fixedNow },
    });

    const res = await app.request('/health', {}, env);
    expect(res.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({
      ok: true,
      count: 730,
      syncedAt: '2026-12-11T05:00:00.000Z',
    });
  });

  it('scheduled handler triggers sync via ctx.waitUntil', async () => {
    const { env } = createTestEnv(SAMPLE_STORE);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 304 }));

    try {
      const promises: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => promises.push(p),
        passThroughOnException: () => {},
        props: {},
      } as unknown as ExecutionContext;

      await worker.scheduled({} as ScheduledController, env, ctx);
      await Promise.all(promises);

      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
