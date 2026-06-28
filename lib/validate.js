export function validateInputs(keywords, intervals) {
  const cleaned = keywords
    .map(k => k.trim())
    .filter(k => k.length > 0);

  if (cleaned.length === 0) {
    return { ok: false, message: '请至少输入一个关键词' };
  }

  for (const [name, val] of Object.entries(intervals)) {
    if (!Number.isInteger(val) || val < 1 || val > 30) {
      return { ok: false, message: `${name} 间隔必须是 1-30 之间的整数` };
    }
  }

  return { ok: true, keywords: cleaned };
}