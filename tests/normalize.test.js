import { describe, it, expect } from 'vitest';
import { normalize } from '../lib/normalize.js';

describe('normalize', () => {
  it('lowercases text', () => {
    expect(normalize('SEO Tools')).toBe('seo tools');
  });

  it('trims leading and trailing whitespace', () => {
    expect(normalize('  seo tools  ')).toBe('seo tools');
  });

  it('collapses multiple internal spaces', () => {
    expect(normalize('seo   tools')).toBe('seo tools');
    expect(normalize('seo\ttools')).toBe('seo tools');
    expect(normalize('seo\ntools')).toBe('seo tools');
  });

  it('handles empty string', () => {
    expect(normalize('')).toBe('');
  });

  it('handles combined transformations', () => {
    expect(normalize('  SEO  Tools  ')).toBe('seo tools');
  });
});