import { describe, it, expect } from 'vitest';
import { escapeCSV, toCSV, BOM } from '../lib/csv.js';

describe('escapeCSV', () => {
  it('returns plain text unchanged', () => {
    expect(escapeCSV('hello')).toBe('hello');
  });

  it('wraps values containing comma in quotes', () => {
    expect(escapeCSV('a,b')).toBe('"a,b"');
  });

  it('escapes internal quotes by doubling', () => {
    expect(escapeCSV('he said "hi"')).toBe('"he said ""hi"""');
  });

  it('wraps values containing newline in quotes', () => {
    expect(escapeCSV('line1\nline2')).toBe('"line1\nline2"');
  });

  it('handles numeric values', () => {
    expect(escapeCSV(42)).toBe('42');
  });
});

describe('toCSV', () => {
  it('generates header + rows (seed column first)', () => {
    const rows = [
      { seed: 'seo', keyword: 'seo', type: 'suggestion', value: 'seo tools', position: 1 },
      { seed: 'seo', keyword: 'seo', type: 'related', value: 'best seo', position: 1 },
    ];
    const csv = toCSV(rows);
    expect(csv).toBe('seed,keyword,type,value,position\nseo,seo,suggestion,seo tools,1\nseo,seo,related,best seo,1');
  });

  it('handles empty rows', () => {
    const csv = toCSV([]);
    expect(csv).toBe('seed,keyword,type,value,position');
  });

  it('escapes special characters in values', () => {
    const rows = [{ seed: 'seo', keyword: 'a,b', type: 'paa', value: 'he said "hi"', position: 1 }];
    const csv = toCSV(rows);
    expect(csv).toBe('seed,keyword,type,value,position\nseo,"a,b",paa,"he said ""hi""",1');
  });
});

describe('BOM', () => {
  it('is the UTF-8 BOM character', () => {
    expect(BOM).toBe('\uFEFF');
  });
});
