import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { getTodayInJst, isValidIsoDate, isValidYear } from './date.js';
import {
  MAX_BUSINESS_DAYS,
  MIN_BUSINESS_DAYS,
  addBusinessDays,
  checkDate,
  filterHolidays,
  getHolidayMeta,
  getNextHoliday,
} from './holidays.js';
import { buildApiDirectory, buildWellKnownMcp, renderDocsHtml } from './html.js';
import { mountMcpRoutes } from './mcp.js';
import { SKILL_MD } from './skill.js';
import {
  HolidayStoreUnavailableError,
  getHolidaysStore,
  syncHolidays,
  type SyncOptions,
} from './sync.js';
import type { Env, HolidayEntry } from './types.js';

export const CACHE_LONG =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
export const CACHE_SKILL = 'public, max-age=3600, s-maxage=86400';
export const CACHE_SHORT = 'public, max-age=300, s-maxage=300';

const STRICT_INT_RE = /^-?\d+$/;

export interface AppOptions {
  syncOptions?: SyncOptions;
  now?: () => Date;
}

function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatHolidaysResponse(
  holidays: Record<string, string>,
  format: string | undefined,
): { ok: true; body: Record<string, string> | HolidayEntry[] } | { ok: false; error: string } {
  if (format === undefined || format === 'object') {
    return { ok: true, body: holidays };
  }
  if (format === 'array') {
    const arr: HolidayEntry[] = Object.entries(holidays).map(([date, name]) => ({
      date,
      name,
    }));
    return { ok: true, body: arr };
  }
  return { ok: false, error: 'Invalid format parameter. Expected "array" or "object".' };
}

function prefersJson(acceptHeader: string | undefined): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  return lower.includes('application/json') && !lower.includes('text/html');
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<{ Bindings: Env }>();
  const now = options.now ?? (() => new Date());

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Accept', 'Mcp-Session-Id', 'MCP-Protocol-Version'],
      exposeHeaders: ['Mcp-Session-Id', 'MCP-Protocol-Version', 'Retry-After'],
    }),
  );

  app.get('/', (c) => {
    c.header('Cache-Control', CACHE_LONG);
    if (prefersJson(c.req.header('Accept'))) {
      return c.json(buildApiDirectory());
    }
    return c.html(renderDocsHtml());
  });

  const handleSkillMd = (c: Context<{ Bindings: Env }>) => {
    return c.body(SKILL_MD, 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': CACHE_SKILL,
    });
  };

  app.get('/skill.md', handleSkillMd);
  app.get('/SKILL.md', handleSkillMd);

  app.get('/.well-known/mcp.json', (c) => {
    c.header('Cache-Control', CACHE_SKILL);
    return c.json(buildWellKnownMcp());
  });

  const handleHolidaysList = async (c: Context<{ Bindings: Env }>) => {
    const from = c.req.query('from');
    const to = c.req.query('to');
    const format = c.req.query('format');

    if (from !== undefined && !isValidIsoDate(from)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid "from" parameter. Expected a valid YYYY-MM-DD date.' },
        400,
      );
    }
    if (to !== undefined && !isValidIsoDate(to)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid "to" parameter. Expected a valid YYYY-MM-DD date.' },
        400,
      );
    }
    if (from !== undefined && to !== undefined && from > to) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid date range: "from" must be less than or equal to "to".' },
        400,
      );
    }

    const store = await getHolidaysStore(c.env, options.syncOptions);
    const filtered = filterHolidays(store, { from, to });

    const formatted = formatHolidaysResponse(filtered, format);
    if (!formatted.ok) {
      c.header('Cache-Control', 'no-store');
      return c.json({ error: formatted.error }, 400);
    }

    c.header('Cache-Control', CACHE_LONG);
    return c.json(formatted.body);
  };

  app.get('/v1/holidays', handleHolidaysList);
  app.get('/v1/holidays.json', handleHolidaysList);

  app.get('/v1/holidays/:year', async (c) => {
    const rawYear = c.req.param('year');
    const year = rawYear.endsWith('.json') ? rawYear.slice(0, -5) : rawYear;
    const format = c.req.query('format');

    if (!isValidYear(year)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid year parameter. Expected a 4-digit year (e.g. 2026).' },
        400,
      );
    }

    const store = await getHolidaysStore(c.env, options.syncOptions);
    const filtered = filterHolidays(store, { year });

    const formatted = formatHolidaysResponse(filtered, format);
    if (!formatted.ok) {
      c.header('Cache-Control', 'no-store');
      return c.json({ error: formatted.error }, 400);
    }

    c.header('Cache-Control', CACHE_LONG);
    return c.json(formatted.body);
  });

  app.get('/v1/check', async (c) => {
    const dateParam = c.req.query('date');
    const isExplicitDate = dateParam !== undefined;
    const date = isExplicitDate ? dateParam : getTodayInJst(now());

    if (!isValidIsoDate(date)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid "date" parameter. Expected a valid YYYY-MM-DD date.' },
        400,
      );
    }

    const store = await getHolidaysStore(c.env, options.syncOptions);
    const result = checkDate(store, date);

    c.header('Cache-Control', isExplicitDate ? CACHE_LONG : CACHE_SHORT);
    return c.json(result);
  });

  app.get('/v1/next', async (c) => {
    const fromParam = c.req.query('from');
    const from = fromParam !== undefined ? fromParam : getTodayInJst(now());

    if (!isValidIsoDate(from)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid "from" parameter. Expected a valid YYYY-MM-DD date.' },
        400,
      );
    }

    const store = await getHolidaysStore(c.env, options.syncOptions);
    const result = getNextHoliday(store, from);

    c.header('Cache-Control', CACHE_SHORT);
    return c.json(result);
  });

  app.get('/v1/business-days/add', async (c) => {
    const fromParam = c.req.query('from');
    const daysParam = c.req.query('days');
    const isExplicitFrom = fromParam !== undefined;
    const from = isExplicitFrom ? fromParam : getTodayInJst(now());

    if (!isValidIsoDate(from)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        { error: 'Invalid "from" parameter. Expected a valid YYYY-MM-DD date.' },
        400,
      );
    }

    if (daysParam === undefined || !STRICT_INT_RE.test(daysParam)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: `Invalid "days" parameter. Expected an integer between ${MIN_BUSINESS_DAYS} and ${MAX_BUSINESS_DAYS}.`,
        },
        400,
      );
    }

    const days = Number(daysParam);
    if (!Number.isInteger(days) || days < MIN_BUSINESS_DAYS || days > MAX_BUSINESS_DAYS) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: `Invalid "days" parameter. Expected an integer between ${MIN_BUSINESS_DAYS} and ${MAX_BUSINESS_DAYS}.`,
        },
        400,
      );
    }

    const store = await getHolidaysStore(c.env, options.syncOptions);
    const result = addBusinessDays(store, from, days);
    if (result === null) {
      c.header('Cache-Control', 'no-store');
      return c.json({ error: 'Business day result is outside years 0000–9999.' }, 400);
    }

    c.header('Cache-Control', isExplicitFrom ? CACHE_LONG : CACHE_SHORT);
    return c.json(result);
  });

  app.get('/v1/meta', async (c) => {
    const store = await getHolidaysStore(c.env, options.syncOptions);
    const meta = getHolidayMeta(store);
    c.header('Cache-Control', CACHE_LONG);
    return c.json(meta);
  });

  app.get('/v1/raw.csv', async (c) => {
    const store = await getHolidaysStore(c.env, options.syncOptions);
    const lines = ['date,name'];
    for (const [date, name] of Object.entries(store.holidays)) {
      lines.push(`${date},${escapeCsvField(name)}`);
    }
    const csv = `${lines.join('\n')}\n`;
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': CACHE_LONG,
    });
  });

  app.get('/health', async (c) => {
    const store = await getHolidaysStore(c.env, options.syncOptions);
    c.header('Cache-Control', 'no-store');
    return c.json({
      ok: true,
      count: store.count,
      syncedAt: store.syncedAt,
    });
  });

  mountMcpRoutes(app, {
    syncOptions: options.syncOptions,
    now,
  });

  app.notFound((c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'Not Found' }, 404);
  });

  app.onError((err, c) => {
    console.error('Unhandled error:', err);
    c.header('Cache-Control', 'no-store');
    if (err instanceof HolidayStoreUnavailableError) {
      c.header('Retry-After', '60');
      return c.json(
        { error: 'Holiday data is temporarily unavailable. Please retry shortly.' },
        503,
      );
    }
    return c.json({ error: 'Internal Server Error' }, 500);
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(syncHolidays(env));
  },
};
