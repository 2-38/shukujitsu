import type { Context, Hono } from 'hono';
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
import {
  MCP_SKILLS_EXTENSION,
  SKILL_CACHE_SCOPE,
  SKILL_FRONTMATTER,
  SKILL_MD,
  SKILL_MIME_TYPE,
  SKILL_NAME,
  SKILL_TTL_MS,
  SKILL_URI,
  getSkillDescriptor,
} from './skill.js';
import { getHolidaysStore, type SyncOptions } from './sync.js';
import type { Env } from './types.js';

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
] as const;

export const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

export const MCP_SERVER_INFO = {
  name: 'shukujitsu-mcp',
  version: '1.0.0',
} as const;

export const MCP_CAPABILITIES = {
  tools: {},
  resources: {},
  extensions: {
    [MCP_SKILLS_EXTENSION]: {},
  },
} as const;

export const MCP_INSTRUCTIONS =
  `Japanese public holiday & business-day MCP server (Asia/Tokyo); see ${SKILL_URI} (list_holidays defaults to current+next JST year).`;

const JSONRPC_PARSE_ERROR = -32700;
const JSONRPC_INVALID_REQUEST = -32600;
const JSONRPC_METHOD_NOT_FOUND = -32601;
const JSONRPC_INVALID_PARAMS = -32602;
const JSONRPC_INTERNAL_ERROR = -32603;
const JSONRPC_RESOURCE_NOT_FOUND = -32002;

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: unknown;
}

interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

interface McpToolAnnotations {
  readOnlyHint: true;
  idempotentHint: true;
  openWorldHint: false;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

const READ_ONLY_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'list_holidays',
    description: 'JP holidays (default: current+next JST yr)',
    inputSchema: {
      type: 'object',
      properties: {
        year: { type: 'integer', description: 'YYYY' },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
        all: { type: 'boolean', description: 'All years' },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'check_date',
    description: 'Check JP holiday, weekend & business day',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD; JST today' },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'next_holiday',
    description: 'Next JP holiday on/after date',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD; JST today' },
      },
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'add_business_days',
    description: 'Add/sub JP business days (-365..365)',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: MIN_BUSINESS_DAYS, maximum: MAX_BUSINESS_DAYS },
        from: { type: 'string', description: 'YYYY-MM-DD; JST today' },
      },
      required: ['days'],
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_holiday_meta',
    description: 'Dataset metadata & date range',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
];

export interface McpOptions {
  syncOptions?: SyncOptions;
  now?: () => Date;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function negotiateProtocolVersion(requested: unknown): string {
  if (
    typeof requested === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function toolText(text: string) {
  return {
    content: [{ type: 'text' as const, text }],
  };
}

function toolJson(result: Record<string, unknown>) {
  return toolText(JSON.stringify(result));
}

function toolError(message: string) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }],
    isError: true,
  };
}

async function executeTool(
  name: string,
  args: Record<string, unknown>,
  env: Env,
  options: McpOptions,
): Promise<{ found: true; result: ReturnType<typeof toolText> | ReturnType<typeof toolError> } | { found: false }> {
  const now = options.now ?? (() => new Date());

  switch (name) {
    case 'list_holidays': {
      let yearStr: string | undefined;
      if (args.year !== undefined) {
        if (typeof args.year === 'number') {
          if (!Number.isInteger(args.year)) {
            return {
              found: true,
              result: toolError('Invalid "year" argument. Expected a 4-digit year (e.g. 2026).'),
            };
          }
          yearStr = String(args.year);
        } else if (typeof args.year === 'string') {
          yearStr = args.year;
        } else {
          return {
            found: true,
            result: toolError('Invalid "year" argument. Expected a 4-digit year (e.g. 2026).'),
          };
        }
        if (!isValidYear(yearStr)) {
          return {
            found: true,
            result: toolError('Invalid "year" argument. Expected a 4-digit year (e.g. 2026).'),
          };
        }
      }

      let from: string | undefined;
      if (args.from !== undefined) {
        if (typeof args.from !== 'string' || !isValidIsoDate(args.from)) {
          return {
            found: true,
            result: toolError('Invalid "from" argument. Expected a valid YYYY-MM-DD date.'),
          };
        }
        from = args.from;
      }

      let to: string | undefined;
      if (args.to !== undefined) {
        if (typeof args.to !== 'string' || !isValidIsoDate(args.to)) {
          return {
            found: true,
            result: toolError('Invalid "to" argument. Expected a valid YYYY-MM-DD date.'),
          };
        }
        to = args.to;
      }

      if (from !== undefined && to !== undefined && from > to) {
        return {
          found: true,
          result: toolError('Invalid date range: "from" must be less than or equal to "to".'),
        };
      }

      let includeAll = false;
      if (args.all !== undefined) {
        if (typeof args.all !== 'boolean') {
          return {
            found: true,
            result: toolError('Invalid "all" argument. Expected a boolean.'),
          };
        }
        includeAll = args.all;
      }

      const isDefaultWindow =
        yearStr === undefined && from === undefined && to === undefined && !includeAll;

      const store = await getHolidaysStore(env, options.syncOptions);

      let entries: Array<[string, string]>;
      let header: string;

      if (isDefaultWindow) {
        const currentYear = Number(getTodayInJst(now()).slice(0, 4));
        const nextYear = currentYear + 1;
        const filtered = filterHolidays(store, {
          from: `${currentYear}-01-01`,
          to: `${nextYear}-12-31`,
        });
        entries = Object.entries(filtered);
        header = `日本の祝日 ${currentYear}–${nextYear} (${entries.length}件 / 全収録 ${store.minDate}..${store.maxDate}; 指定: year/from/to/all:true)`;
      } else {
        const filtered = filterHolidays(store, { year: yearStr, from, to });
        entries = Object.entries(filtered);
        const scope =
          yearStr !== undefined
            ? from !== undefined || to !== undefined
              ? `${yearStr} ${from ?? ''}..${to ?? ''}`
              : yearStr
            : from !== undefined || to !== undefined
              ? `${from ?? ''}..${to ?? ''}`
              : `${store.minDate}..${store.maxDate}`;
        header = `日本の祝日 ${scope} (${entries.length}件)`;
      }

      const text =
        entries.length > 0
          ? [header, ...entries.map(([date, holidayName]) => `${date} ${holidayName}`)].join('\n')
          : header;

      return { found: true, result: toolText(text) };
    }

    case 'check_date': {
      let date: string;
      if (args.date === undefined) {
        date = getTodayInJst(now());
      } else if (typeof args.date === 'string' && isValidIsoDate(args.date)) {
        date = args.date;
      } else {
        return {
          found: true,
          result: toolError('Invalid "date" argument. Expected a valid YYYY-MM-DD date.'),
        };
      }

      const store = await getHolidaysStore(env, options.syncOptions);
      const checked = checkDate(store, date);
      return { found: true, result: toolJson({ ...checked }) };
    }

    case 'next_holiday': {
      let from: string;
      if (args.from === undefined) {
        from = getTodayInJst(now());
      } else if (typeof args.from === 'string' && isValidIsoDate(args.from)) {
        from = args.from;
      } else {
        return {
          found: true,
          result: toolError('Invalid "from" argument. Expected a valid YYYY-MM-DD date.'),
        };
      }

      const store = await getHolidaysStore(env, options.syncOptions);
      const next = getNextHoliday(store, from);
      return { found: true, result: toolJson({ ...next }) };
    }

    case 'add_business_days': {
      if (
        typeof args.days !== 'number' ||
        !Number.isInteger(args.days) ||
        args.days < MIN_BUSINESS_DAYS ||
        args.days > MAX_BUSINESS_DAYS
      ) {
        return {
          found: true,
          result: toolError(
            `Invalid "days" argument. Expected an integer between ${MIN_BUSINESS_DAYS} and ${MAX_BUSINESS_DAYS}.`,
          ),
        };
      }

      let from: string;
      if (args.from === undefined) {
        from = getTodayInJst(now());
      } else if (typeof args.from === 'string' && isValidIsoDate(args.from)) {
        from = args.from;
      } else {
        return {
          found: true,
          result: toolError('Invalid "from" argument. Expected a valid YYYY-MM-DD date.'),
        };
      }

      const store = await getHolidaysStore(env, options.syncOptions);
      const computed = addBusinessDays(store, from, args.days);
      if (computed === null) {
        return { found: true, result: toolError('Business day result is outside years 0000–9999.') };
      }
      return { found: true, result: toolJson({ ...computed }) };
    }

    case 'get_holiday_meta': {
      const store = await getHolidaysStore(env, options.syncOptions);
      const meta = getHolidayMeta(store);
      return { found: true, result: toolJson({ ...meta }) };
    }

    default:
      return { found: false };
  }
}

async function handleJsonRpcMessage(
  raw: unknown,
  env: Env,
  options: McpOptions,
): Promise<{ response: JsonRpcResponse | null; negotiatedVersion?: string }> {
  if (!isPlainObject(raw)) {
    return {
      response: jsonRpcError(null, JSONRPC_INVALID_REQUEST, 'Invalid Request: expected JSON object.'),
    };
  }

  if (raw?.id != null && typeof raw.id !== 'string' && typeof raw.id !== 'number') {
    return { response: jsonRpcError(null, JSONRPC_INVALID_REQUEST, 'Invalid Request: invalid id') };
  }
  const hasId = Object.prototype.hasOwnProperty.call(raw, 'id') && raw.id !== undefined;
  const id: JsonRpcId =
    typeof raw.id === 'string' || typeof raw.id === 'number' || raw.id === null
      ? raw.id
      : null;

  if (raw.jsonrpc !== '2.0' || typeof raw.method !== 'string' || raw.method.length === 0) {
    return {
      response: jsonRpcError(
        id,
        JSONRPC_INVALID_REQUEST,
        'Invalid Request: "jsonrpc" must be "2.0" and "method" must be a non-empty string.',
      ),
    };
  }

  if (raw.params !== undefined && !isPlainObject(raw.params)) {
    if (!hasId) return { response: null };
    return {
      response: jsonRpcError(id, JSONRPC_INVALID_PARAMS, 'Invalid params: expected an object.'),
    };
  }

  const req: JsonRpcRequest = {
    jsonrpc: '2.0',
    id: hasId ? id : undefined,
    method: raw.method,
    params: raw.params as Record<string, unknown> | undefined,
  };

  // Notifications (no id) require 202 Accepted with empty body
  if (req.method === 'notifications/initialized' || (!hasId && req.method.startsWith('notifications/'))) {
    return { response: null };
  }

  if (!hasId) {
    // Unknown notification: ignore per JSON-RPC 2.0 spec
    return { response: null };
  }

  switch (req.method) {
    case 'initialize': {
      const protocolVersion = negotiateProtocolVersion(req.params?.protocolVersion);
      return {
        negotiatedVersion: protocolVersion,
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: MCP_CAPABILITIES,
            serverInfo: MCP_SERVER_INFO,
            instructions: MCP_INSTRUCTIONS,
          },
        },
      };
    }

    case 'server/discover': {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
            capabilities: MCP_CAPABILITIES,
            instructions: MCP_INSTRUCTIONS,
            ttlMs: SKILL_TTL_MS,
            cacheScope: SKILL_CACHE_SCOPE,
          },
        },
      };
    }

    case 'ping': {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {},
        },
      };
    }

    case 'skills/list': {
      const skill = await getSkillDescriptor();
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            resultType: 'complete',
            skills: [skill],
            ttlMs: SKILL_TTL_MS,
            cacheScope: SKILL_CACHE_SCOPE,
          },
        },
      };
    }

    case 'skills/get': {
      const params = req.params;
      if (!params || typeof params.uri !== 'string' || params.uri.length === 0) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_INVALID_PARAMS,
            'Invalid params: "uri" must be a non-empty string.',
          ),
        };
      }

      if (params.uri !== SKILL_URI) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_RESOURCE_NOT_FOUND,
            `Skill not found: ${params.uri}`,
            { uri: params.uri },
          ),
        };
      }

      const skill = await getSkillDescriptor();
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            resultType: 'complete',
            skill,
            ttlMs: SKILL_TTL_MS,
            cacheScope: SKILL_CACHE_SCOPE,
          },
        },
      };
    }

    case 'resources/list': {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: SKILL_URI,
                name: SKILL_NAME,
                description: SKILL_FRONTMATTER.description,
                mimeType: SKILL_MIME_TYPE,
              },
            ],
            ttlMs: SKILL_TTL_MS,
            cacheScope: SKILL_CACHE_SCOPE,
          },
        },
      };
    }

    case 'resources/read': {
      const params = req.params;
      if (!params || typeof params.uri !== 'string' || params.uri.length === 0) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_INVALID_PARAMS,
            'Invalid params: "uri" must be a non-empty string.',
          ),
        };
      }

      if (params.uri !== SKILL_URI) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_RESOURCE_NOT_FOUND,
            `Resource not found: ${params.uri}`,
            { uri: params.uri },
          ),
        };
      }

      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri: SKILL_URI,
                mimeType: SKILL_MIME_TYPE,
                text: SKILL_MD,
              },
            ],
            ttlMs: SKILL_TTL_MS,
            cacheScope: SKILL_CACHE_SCOPE,
          },
        },
      };
    }

    case 'tools/list': {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS,
          },
        },
      };
    }

    case 'tools/call': {
      const params = req.params;
      if (!params || typeof params.name !== 'string' || params.name.length === 0) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_INVALID_PARAMS,
            'Invalid params: "name" must be a non-empty string.',
          ),
        };
      }

      const rawArgs = params.arguments;
      if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_INVALID_PARAMS,
            'Invalid params: "arguments" must be an object when provided.',
          ),
        };
      }

      let execution: Awaited<ReturnType<typeof executeTool>>;
      try {
        execution = await executeTool(params.name, rawArgs ?? {}, env, options);
      } catch (err) {
        console.error(`MCP tool execution error (${params.name}):`, err);
        const detail = err instanceof Error && err.message.trim().length > 0 ? err.message : '';
        const message = detail
          ? `Failed to execute tool "${params.name}": ${detail}`
          : `Failed to execute tool "${params.name}".`;
        return {
          response: {
            jsonrpc: '2.0',
            id,
            result: toolError(message),
          },
        };
      }
      if (!execution.found) {
        return {
          response: jsonRpcError(
            id,
            JSONRPC_INVALID_PARAMS,
            `Unknown tool: ${params.name}`,
          ),
        };
      }

      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: execution.result,
        },
      };
    }

    default: {
      return {
        response: jsonRpcError(
          id,
          JSONRPC_METHOD_NOT_FOUND,
          `Method not found: ${req.method}`,
        ),
      };
    }
  }
}

export function mountMcpRoutes(app: Hono<{ Bindings: Env }>, options: McpOptions = {}) {
  app.post('/mcp', async (c: Context<{ Bindings: Env }>) => {
    c.header('Cache-Control', 'no-store');

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        jsonRpcError(null, JSONRPC_PARSE_ERROR, 'Parse error: Invalid JSON payload.'),
        400,
      );
    }

    try {
      if (Array.isArray(body)) {
        if (body.length === 0) {
          return c.json(
            jsonRpcError(null, JSONRPC_INVALID_REQUEST, 'Invalid Request: empty batch array.'),
            400,
          );
        }

        const responses: JsonRpcResponse[] = [];
        let negotiatedVersion: string | undefined;
        for (const item of body) {
          try {
            const outcome = await handleJsonRpcMessage(item, c.env, options);
            if (outcome.negotiatedVersion) {
              negotiatedVersion = outcome.negotiatedVersion;
            }
            if (outcome.response !== null) {
              responses.push(outcome.response);
            }
          } catch (itemErr) {
            console.error('MCP batch item error:', itemErr);
            const itemId: JsonRpcId =
              isPlainObject(item) &&
              (typeof item.id === 'string' || typeof item.id === 'number' || item.id === null)
                ? item.id
                : null;
            responses.push(
              jsonRpcError(
                itemId,
                JSONRPC_INTERNAL_ERROR,
                'Internal error while processing MCP request.',
              ),
            );
          }
        }

        if (negotiatedVersion) {
          c.header('MCP-Protocol-Version', negotiatedVersion);
        }

        if (responses.length === 0) {
          return c.body(null, 202);
        }
        return c.json(responses, 200);
      }

      const outcome = await handleJsonRpcMessage(body, c.env, options);
      if (outcome.negotiatedVersion) {
        c.header('MCP-Protocol-Version', outcome.negotiatedVersion);
      }
      if (outcome.response === null) {
        return c.body(null, 202);
      }

      const status =
        'error' in outcome.response && outcome.response.error.code === JSONRPC_INVALID_REQUEST
          ? 400
          : 200;
      return c.json(outcome.response, status);
    } catch (err) {
      console.error('MCP handler error:', err);
      const fallbackId: JsonRpcId =
        isPlainObject(body) &&
        (typeof body.id === 'string' || typeof body.id === 'number' || body.id === null)
          ? body.id
          : null;
      return c.json(
        jsonRpcError(fallbackId, JSONRPC_INTERNAL_ERROR, 'Internal error while processing MCP request.'),
        500,
      );
    }
  });

  app.get('/mcp', (c: Context<{ Bindings: Env }>) => {
    c.header('Cache-Control', 'no-store');
    c.header('Allow', 'POST, DELETE, OPTIONS');
    return c.json(
      {
        error:
          'Method Not Allowed. This stateless Streamable HTTP MCP server does not support GET SSE streams; send JSON-RPC 2.0 requests via POST /mcp.',
      },
      405,
    );
  });

  app.delete('/mcp', (c: Context<{ Bindings: Env }>) => {
    c.header('Cache-Control', 'no-store');
    return c.body(null, 204);
  });
}
