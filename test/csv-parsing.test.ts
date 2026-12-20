import { describe, expect, it } from 'vitest';
import { parseShiftJisCsv } from '../src/sync.js';
import { SJIS_BYTES } from './helpers.js';

function ascii(text: string): number[] {
  return [...text].map((ch) => ch.charCodeAt(0));
}

function makeCsv(lines: number[][]): ArrayBuffer {
  const bytes: number[] = [];
  for (const line of lines) {
    bytes.push(...line, 0x0d, 0x0a);
  }
  return new Uint8Array(bytes).buffer;
}

const HEADER_LINE = SJIS_BYTES['国民の祝日・休日月日,国民の祝日・休日名称']!;
const GANJITSU = SJIS_BYTES['元日']!;
const SEIJIN = SJIS_BYTES['成人の日']!;

describe('parseShiftJisCsv RFC-4180 quoting and column validation', () => {
  it('parses quoted date/name columns, commas inside quoted names, and escaped quotes', () => {
    const buf = makeCsv([
      [...ascii('"'), ...HEADER_LINE.slice(0, 20), ...ascii('","'), ...HEADER_LINE.slice(21), ...ascii('"')],
      [...ascii('"2026/1/1","'), ...GANJITSU, ...ascii('"')],
      [...ascii('2026/1/12 , "'), ...SEIJIN, ...ascii(', ""'), ...GANJITSU, ...ascii('"""')],
    ]);

    const parsed = parseShiftJisCsv(buf, 2);
    expect(parsed.count).toBe(2);
    expect(parsed.holidays).toEqual({
      '2026-01-01': '元日',
      '2026-01-12': '成人の日, "元日"',
    });
  });

  it('rejects rows with extra columns instead of concatenating them into the holiday name', () => {
    const unquotedExtra = makeCsv([
      HEADER_LINE,
      [...ascii('2026/1/1,'), ...GANJITSU, ...ascii(',extra')],
    ]);
    expect(() => parseShiftJisCsv(unquotedExtra, 1)).toThrow(/Malformed CSV row/);

    const quotedExtra = makeCsv([
      HEADER_LINE,
      [...ascii('2026/1/1,"'), ...GANJITSU, ...ascii('","extra"')],
    ]);
    expect(() => parseShiftJisCsv(quotedExtra, 1)).toThrow(/Malformed CSV row/);
  });

  it('rejects unclosed quotes, trailing text after closing quotes, and unescaped quotes', () => {
    const unclosed = makeCsv([
      HEADER_LINE,
      [...ascii('2026/1/1,"'), ...GANJITSU],
    ]);
    expect(() => parseShiftJisCsv(unclosed, 1)).toThrow(/Malformed CSV row/);

    const trailingAfterQuote = makeCsv([
      HEADER_LINE,
      [...ascii('2026/1/1,"'), ...GANJITSU, ...ascii('"extra')],
    ]);
    expect(() => parseShiftJisCsv(trailingAfterQuote, 1)).toThrow(/Malformed CSV row/);

    const unescapedQuote = makeCsv([
      HEADER_LINE,
      [...ascii('2026/1/1,'), ...GANJITSU, ...ascii('"')],
    ]);
    expect(() => parseShiftJisCsv(unescapedQuote, 1)).toThrow(/Malformed CSV row/);
  });
});
