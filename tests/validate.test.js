import { describe, it, expect } from 'vitest';
import { validateInputs } from '../lib/validate.js';

describe('validateInputs', () => {
  it('rejects empty keywords', () => {
    const result = validateInputs([], { suggestion: 2, related: 3, paa: 5 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('关键词');
  });

  it('rejects interval below 1', () => {
    const result = validateInputs(['seo'], { suggestion: 0, related: 3, paa: 5 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('间隔');
  });

  it('rejects interval above 30', () => {
    const result = validateInputs(['seo'], { suggestion: 31, related: 3, paa: 5 });
    expect(result.ok).toBe(false);
  });

  it('rejects non-integer interval', () => {
    const result = validateInputs(['seo'], { suggestion: 2.5, related: 3, paa: 5 });
    expect(result.ok).toBe(false);
  });

  it('accepts valid input', () => {
    const result = validateInputs(['seo', 'tools'], { suggestion: 2, related: 3, paa: 5 });
    expect(result.ok).toBe(true);
  });

  it('accepts boundary values (1 and 30)', () => {
    const r1 = validateInputs(['a'], { suggestion: 1, related: 1, paa: 1 });
    expect(r1.ok).toBe(true);
    const r2 = validateInputs(['a'], { suggestion: 30, related: 30, paa: 30 });
    expect(r2.ok).toBe(true);
  });

  it('filters out empty lines from keywords', () => {
    const result = validateInputs(['seo', '', '  ', 'tools'], { suggestion: 2, related: 3, paa: 5 });
    expect(result.ok).toBe(true);
  });
});