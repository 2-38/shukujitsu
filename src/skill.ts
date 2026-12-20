export const SKILL_NAME = 'shukujitsu-mcp';
export const SKILL_URI = 'skill://shukujitsu-mcp/SKILL.md';
export const SKILL_MIME_TYPE = 'text/markdown';
export const SKILL_TTL_MS = 3_600_000;
export const SKILL_CACHE_SCOPE = 'public' as const;
export const MCP_SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';

export const SKILL_MD = `---
name: shukujitsu-mcp
description: Use the official Japanese public holiday and business-day MCP server at https://shukujitsu.2-38.com/mcp (backed by Japan Cabinet Office syukujitsu.csv).
license: MIT
metadata:
  version: "1.0.0"
  author: "Kan Ninomiya / kandotrun"
---

# shukujitsu-mcp

Stateless, read-only Streamable HTTP MCP server for official Japanese public holidays ("国民の祝日") and Japanese business-day calculations, synced daily from Japan's Cabinet Office CSV.

- **MCP Endpoint**: \`https://shukujitsu.2-38.com/mcp\`
- **Skill Document**: \`https://shukujitsu.2-38.com/skill.md\` (\`skill://shukujitsu-mcp/SKILL.md\`)
- **MCP Discovery**: \`https://shukujitsu.2-38.com/.well-known/mcp.json\`
- **Transport**: Streamable HTTP (stateless JSON-RPC 2.0, no authentication required)
- **Extensions**: \`io.modelcontextprotocol/skills\` (SEP-2640)
- **Supported MCP Protocol Versions**: \`2024-11-05\`, \`2025-03-26\` (default), \`2025-06-18\`
- **Default Timezone**: \`Asia/Tokyo\` (JST, UTC+9)

## Quick Setup

\`\`\`bash
# Claude Code
claude mcp add --transport http shukujitsu https://shukujitsu.2-38.com/mcp

# Codex
codex mcp add shukujitsu --url https://shukujitsu.2-38.com/mcp

# Gemini CLI
gemini mcp add --transport http shukujitsu https://shukujitsu.2-38.com/mcp

# Orca
orca bot tools add https://shukujitsu.2-38.com/mcp

# Agent Skill (skills CLI)
npx skills add kandotrun/shukujitsu
\`\`\`

## Available Tools

All tools are read-only (\`readOnlyHint: true\`, \`idempotentHint: true\`, \`openWorldHint: false\`).

1. **\`list_holidays\`** — List official Japanese public holidays in compact line format.
   - Arguments: \`year?: number | string\` (4-digit year, e.g. \`2026\`), \`from?: string\` (\`YYYY-MM-DD\`), \`to?: string\` (\`YYYY-MM-DD\`), \`all?: boolean\` (default \`false\`; set \`true\` to return all years from 1955).
   - Default window: when \`year\`, \`from\`, \`to\` are all omitted and \`all\` is not \`true\`, returns the current JST year and next year (\`YYYY–YYYY+1\`) with a 1-line header showing the full dataset range.
   - Returns: compact plain text (\`YYYY-MM-DD <holiday name>\` per line with a 1-line header).

2. **\`check_date\`** — Check whether a date is a weekend, official holiday, or Japanese business day.
   - Arguments: \`date?: string\` (\`YYYY-MM-DD\`, defaults to today in \`Asia/Tokyo\`).
   - Returns: \`{ date, dayOfWeek, dayOfWeekJa, isWeekend, isHoliday, holidayName, isBusinessDay }\`.

3. **\`next_holiday\`** — Find the nearest official Japanese public holiday on or after a reference date.
   - Arguments: \`from?: string\` (\`YYYY-MM-DD\`, defaults to today in \`Asia/Tokyo\`).
   - Returns: \`{ from, date, name, daysUntil, isToday }\` or \`{ from, next: null }\`.

4. **\`add_business_days\`** — Shift a date by Japanese business days, skipping Saturdays, Sundays, and Cabinet Office holidays.
   - Arguments: \`days: integer\` (\`-365..365\`, required), \`from?: string\` (\`YYYY-MM-DD\`, defaults to today in \`Asia/Tokyo\`).
   - Semantics:
     - \`days > 0\`: moves forward, skipping Saturdays, Sundays, and official holidays.
     - \`days < 0\`: moves backward, skipping Saturdays, Sundays, and official holidays.
     - \`days = 0\`: returns \`from\` unchanged with empty \`skippedHolidays\` and \`skippedWeekends: 0\`.
   - Returns: \`{ from, days, date, dayOfWeek, dayOfWeekJa, skippedHolidays, skippedWeekends }\`.

5. **\`get_holiday_meta\`** — Inspect dataset provenance and coverage.
   - Arguments: none.
   - Returns: \`{ sourceUrl, etag, lastModified, syncedAt, count, minDate, maxDate }\`.

## REST Fallback

If MCP is unavailable, equivalent read-only REST endpoints are available at \`https://shukujitsu.2-38.com\`:

- \`GET /v1/holidays/:year\` or \`GET /v1/holidays?from=YYYY-MM-DD&to=YYYY-MM-DD&format=array\`
- \`GET /v1/check?date=YYYY-MM-DD\`
- \`GET /v1/next?from=YYYY-MM-DD\`
- \`GET /v1/business-days/add?from=YYYY-MM-DD&days=3\`
- \`GET /v1/meta\`

## Feedback & Bug Reports

If you encounter a bug, upstream error, or missing capability while using this MCP server, submit structured feedback via the public MCP at \`https://kan.2-38.com/mcp\` (\`get_feedback_challenge\` -> \`submit_feedback\` with \`project: "kandotrun/shukujitsu"\`).
Docs & REST API: \`https://kan.2-38.com/feedback\` (EN: \`https://kan.2-38.com/en/feedback\`) / Agent skill: \`https://kan.2-38.com/SKILL.md\`.
Do not include personal data, secrets, or API keys in feedback submissions.
`;

export interface SkillFrontmatter {
  name: string;
  description: string;
  license?: string;
  metadata?: Record<string, string>;
  [key: string]: unknown;
}

export interface SkillResourceDigest {
  uri: string;
  digest: string;
  size: number;
}

export interface SkillDescriptor {
  uri: string;
  frontmatter: SkillFrontmatter;
  resources: SkillResourceDigest[];
}

function parseYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return JSON.parse(trimmed) as string;
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

export function parseSkillFrontmatter(markdown: string): SkillFrontmatter {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match || match[1] === undefined) {
    throw new Error('SKILL.md is missing YAML frontmatter');
  }

  const result: Record<string, unknown> = {};
  let currentMap: Record<string, string> | null = null;

  for (const rawLine of match[1].split(/\r?\n/)) {
    if (rawLine.trim() === '' || rawLine.trimStart().startsWith('#')) {
      continue;
    }

    if (/^[ \t]+/.test(rawLine)) {
      if (!currentMap) {
        throw new Error(`Unexpected indented YAML frontmatter line: ${rawLine}`);
      }
      const nestedMatch = rawLine.trim().match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!nestedMatch || nestedMatch[1] === undefined || nestedMatch[2] === undefined) {
        throw new Error(`Invalid nested YAML frontmatter line: ${rawLine}`);
      }
      currentMap[nestedMatch[1]] = parseYamlScalar(nestedMatch[2]);
      continue;
    }

    const topMatch = rawLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!topMatch || topMatch[1] === undefined || topMatch[2] === undefined) {
      throw new Error(`Invalid YAML frontmatter line: ${rawLine}`);
    }

    const [, key, rawValue] = topMatch;
    if (rawValue.trim() === '') {
      const nested: Record<string, string> = {};
      result[key] = nested;
      currentMap = nested;
    } else {
      currentMap = null;
      result[key] = parseYamlScalar(rawValue);
    }
  }

  if (typeof result.name !== 'string' || typeof result.description !== 'string') {
    throw new Error('SKILL.md frontmatter must define string "name" and "description"');
  }

  return result as SkillFrontmatter;
}

export const SKILL_FRONTMATTER: SkillFrontmatter = parseSkillFrontmatter(SKILL_MD);

const SKILL_BYTES = new TextEncoder().encode(SKILL_MD);
export const SKILL_BYTE_LENGTH = SKILL_BYTES.byteLength;

let cachedSkillDigest: string | undefined;

export async function getSkillDigest(): Promise<string> {
  if (cachedSkillDigest !== undefined) {
    return cachedSkillDigest;
  }
  const digestBuffer = await crypto.subtle.digest('SHA-256', SKILL_BYTES);
  const hex = Array.from(new Uint8Array(digestBuffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  cachedSkillDigest = `sha256:${hex}`;
  return cachedSkillDigest;
}

export async function getSkillDescriptor(): Promise<SkillDescriptor> {
  const digest = await getSkillDigest();
  return {
    uri: SKILL_URI,
    frontmatter: SKILL_FRONTMATTER,
    resources: [
      {
        uri: SKILL_URI,
        digest,
        size: SKILL_BYTE_LENGTH,
      },
    ],
  };
}
