import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchSuggestions } from '../lib/suggest-api.js';

function mockFetch(text, { ok = true, status = 200 } = {}) {
  global.fetch = vi.fn().mockResolvedValue({
    ok,
    status,
    text: async () => text,
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  delete global.fetch;
});

describe('fetchSuggestions', () => {
  it('解析纯 JSON（client=firefox）并返回建议数组', async () => {
    mockFetch(JSON.stringify(['seo', ['seo', 'seo优化', 'seo是什么意思']]));
    const items = await fetchSuggestions('seo');
    expect(items).toEqual(['seo', 'seo优化', 'seo是什么意思']);
  });

  it('兼容 JSONP 兜底格式（window.google.ac.k(...)）', async () => {
    mockFetch('window.google.ac.k(["seo",["seo a","seo b"]])');
    const items = await fetchSuggestions('seo');
    expect(items).toEqual(['seo a', 'seo b']);
  });

  it('HTTP 非 200 时抛出带状态码的错误', async () => {
    mockFetch('', { ok: false, status: 429 });
    await expect(fetchSuggestions('seo')).rejects.toThrow(/suggestion_api_http_429/);
  });

  it('无建议时返回空数组', async () => {
    mockFetch(JSON.stringify(['seo', []]));
    expect(await fetchSuggestions('seo')).toEqual([]);
  });

  it('空关键词直接返回空数组，不发起请求', async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy;
    expect(await fetchSuggestions('   ')).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('过滤掉非字符串项（富建议对象）', async () => {
    mockFetch(JSON.stringify(['seo', ['seo a', { t: 'x' }, 'seo b']]));
    expect(await fetchSuggestions('seo')).toEqual(['seo a', 'seo b']);
  });
});
