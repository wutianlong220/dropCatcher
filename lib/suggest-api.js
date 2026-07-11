// Suggestion API 数据源（治本方案）
//
// 直接调用谷歌官方 autocomplete 接口，绕过「被 Chrome 本地 AI 混排、历史与建议无标记」
// 的搜索框下拉 DOM。该接口返回的是纯 autocomplete 建议列表，不含个人搜索历史、
// 不含知识图谱实体卡混排——这才是 suggestion 采集应有的干净数据源。
//
// 网络说明：本模块运行在扩展 Service Worker 内，请求走 Chrome 的网络栈（即系统 / VPN
// 代理）。故使用 suggestion 模式时需保持 VPN 开启（curl 验证：HTTPS_PROXY 指向本地代理）。

const ENDPOINT = 'https://www.google.com/complete/search';

// 默认英文（美式）市场：面向最广泛的英文世界、购买力强。
// 做其它市场时改这里即可，例如 hl=zh-CN&gl=cn（中文）、hl=en-GB&gl=gb（英国）。
const DEFAULT_HL = 'en-US';
const DEFAULT_GL = 'us';
// client=firefox 返回纯 JSON（非 JSONP），最易解析；其它 client 可能返回 JSONP。
const DEFAULT_CLIENT = 'firefox';

// 把接口响应文本解析成建议字符串数组。
// 兼容两种格式：
//   纯 JSON：  ["query", ["sug1", "sug2", ...], ...]
//   JSONP：    window.google.ac.k(["query", ["sug1", ...]])
function parseSuggestResponse(text) {
  const trimmed = (text || '').trim();
  let arr;
  try {
    arr = JSON.parse(trimmed);
  } catch (_) {
    // JSONP 兜底：提取最外层数组
    const start = trimmed.indexOf('[');
    const end = trimmed.lastIndexOf(']');
    if (start === -1 || end === -1 || end < start) return [];
    try {
      arr = JSON.parse(trimmed.slice(start, end + 1));
    } catch (_) {
      return [];
    }
  }
  // 标准格式中建议数组在索引 1
  const suggestions = Array.isArray(arr) && Array.isArray(arr[1]) ? arr[1] : [];
  // 过滤掉非字符串项（个别 client 会返回富建议对象）
  return suggestions.filter((s) => typeof s === 'string');
}

// 拉取单个关键词的下拉建议。返回 string[]（可能为空）。
// 任何网络 / HTTP 错误都会向上抛出，由调用方决定如何处理（停止任务 or 重试）。
export async function fetchSuggestions(keyword, opts = {}) {
  const hl = opts.hl || DEFAULT_HL;
  const gl = opts.gl || DEFAULT_GL;
  const client = opts.client || DEFAULT_CLIENT;
  const q = (keyword || '').trim();
  if (!q) return [];

  const url =
    `${ENDPOINT}?client=${encodeURIComponent(client)}` +
    `&q=${encodeURIComponent(q)}` +
    `&hl=${encodeURIComponent(hl)}` +
    `&gl=${encodeURIComponent(gl)}`;

  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  });
  if (!res.ok) {
    throw new Error(`suggestion_api_http_${res.status}`);
  }
  const text = await res.text();
  return parseSuggestResponse(text);
}
