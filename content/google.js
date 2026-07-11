// 注：Chrome MV3 content_scripts 不支持 ES module 静态 import，
// 从 globalThis.DC_SELECTORS 取共享常量（selectors.js 先于本文件加载）。
const {
  SEARCH_BOX_SELECTORS,
  SUGGESTION_OPTION_SELECTOR,
  RELATED_SELECTORS,
  PAA_SELECTORS,
  CAPTCHA_SELECTORS,
  SEARCH_RESULTS_INDICATOR,
} = globalThis.DC_SELECTORS;

let stopRequested = false;

const TIMEOUT_MS = 10000;

function isCaptchaPresent() {
  return CAPTCHA_SELECTORS.some(sel => document.querySelector(sel))
      || document.title.includes('Before you continue');
}

async function waitForSearchBox(timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const sel of SEARCH_BOX_SELECTORS) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return null;
}

// 关键：谷歌搜索框是 React 控制的（controlled input），
// 直接 box.value = x 会被 React 拦截，input 事件不触发 React onChange，
// 导致下拉建议不刷新（保持空状态 → 谷歌回退到"历史搜索 Top 10"）。
// React 官方推荐用 native value setter 绕过它。
function setNativeValue(box, value) {
  const proto = box.tagName === 'TEXTAREA'
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(box, value);
}

function setSearchBoxValue(box, value) {
  box.focus();
  setNativeValue(box, value);
  box.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertText',
    data: value,
  }));
}

function clearSearchBox(box) {
  box.focus();
  setNativeValue(box, '');
  box.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    cancelable: true,
    inputType: 'deleteContent',
  }));
}

function getSuggestionContainer(box) {
  const listId = box.getAttribute('aria-controls') || box.getAttribute('aria-owns');
  return listId ? document.getElementById(listId) : null;
}

function isHistoricalOption(optionEl) {
  // 历史搜索 option 内部含"从搜索记录中删除"按钮（aria-label 含"删除"/"remove"），
  // 真实建议 option 没有此按钮。用 aria-label 锚点最稳：
  // 它是无障碍语义文案，谷歌不会随便改；中英文界面都覆盖。
  const btns = optionEl.querySelectorAll('[aria-label]');
  for (const btn of btns) {
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    if (label.includes('删除') || label.includes('remove')) return true;
  }
  return false;
}

function getRealSuggestionItems(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(SUGGESTION_OPTION_SELECTOR))
    .filter(el => !isHistoricalOption(el));
}

async function waitForSuggestions(box, timeoutMs = 5000) {
  const start = Date.now();

  // 阶段 1：等"真实建议"option 消失（最多 500ms），确认上一次关键词的残留已清除。
  // 关键：只看真实建议（无删除按钮），忽略历史搜索 option。
  // 否则 focus 触发的"历史搜索兜底显示"会让阶段 1 误判为"还有残留"而卡住。
  while (Date.now() - start < 500) {
    if (stopRequested) return [];
    if (isCaptchaPresent()) throw new Error('recaptcha');
    const container = getSuggestionContainer(box);
    if (getRealSuggestionItems(container).length === 0) break;
    await new Promise(r => setTimeout(r, 50));
  }

  // 阶段 2：等"真实建议"option 出现。
  // 关键修复：原逻辑看到任意 option 就返回，会误读 focus 触发的"历史搜索兜底"。
  // 现在只看真实建议 option（过滤掉带删除按钮的历史搜索）。
  while (Date.now() - start < timeoutMs) {
    if (stopRequested) return [];
    if (isCaptchaPresent()) throw new Error('recaptcha');
    const container = getSuggestionContainer(box);
    const realItems = getRealSuggestionItems(container);
    if (realItems.length > 0) {
      return realItems.map(el => el.textContent.trim()).filter(Boolean);
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return [];
}

function extractPAAQuestions() {
  for (const sel of PAA_SELECTORS) {
    const elements = document.querySelectorAll(sel);
    if (elements.length > 0) {
      return Array.from(elements)
        .map(el => el.textContent.trim().split('\n')[0])
        .filter(Boolean);
    }
  }
  return [];
}

function extractRelatedItems() {
  // 通过标题定位"相关搜索"容器
  const headings = document.querySelectorAll('div[role="heading"], h2, h3');
  for (const h of headings) {
    const text = h.textContent.trim();
    if (text.includes('相关搜索') || text.toLowerCase().includes('people also search')) {
      const container = h.parentElement;
      if (container) {
        const items = [];
        container.querySelectorAll('a').forEach(a => {
          const t = a.textContent.trim();
          if (t && !items.includes(t)) items.push(t);
        });
        if (items.length > 0) return items;
      }
    }
  }
  return [];
}

async function submitSearch(box) {
  box.focus();
  // 触发回车
  box.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Enter',
    code: 'Enter',
  }));
  // 也提交表单（更可靠）
  const form = box.closest('form');
  if (form) form.submit();
}

async function waitForSearchResults(timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (stopRequested) throw new Error('user_stop');
    if (isCaptchaPresent()) throw new Error('recaptcha');
    if (window.location.href.includes('/search')) return true;
    if (document.querySelector(SEARCH_RESULTS_INDICATOR)) return true;
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

async function crawlSuggestions(keyword) {
  const box = await waitForSearchBox();
  if (!box) throw new Error('selector_missing');
  if (isCaptchaPresent()) throw new Error('recaptcha');

  // 关键修复：先让下拉框消失，避免抓到上一次关键词的残留建议
  // 或"空输入→历史搜索 Top 10"。
  // 模拟"鼠标点别处再点回搜索框"的真实用户操作。
  box.blur();
  await new Promise(r => setTimeout(r, 200));

  // 重新聚焦 + 清空 + 输入新关键词
  box.focus();
  clearSearchBox(box);
  setSearchBoxValue(box, keyword);

  // 验证输入生效（React 拦截兜底）
  if (box.value !== keyword) {
    setSearchBoxValue(box, keyword);
  }

  return await waitForSuggestions(box);
}

async function crawlRelated(keyword) {
  const box = await waitForSearchBox();
  if (!box) throw new Error('selector_missing');
  if (isCaptchaPresent()) throw new Error('recaptcha');

  setSearchBoxValue(box, keyword);
  await submitSearch(box);

  const loaded = await waitForSearchResults();
  if (!loaded) throw new Error('timeout');

  window.scrollTo(0, document.body.scrollHeight);
  await new Promise(r => setTimeout(r, 500));

  const items = extractRelatedItems();
  if (items.length === 0) throw new Error('selector_missing');
  return items;
}

async function crawlPAA(keyword) {
  const box = await waitForSearchBox();
  if (!box) throw new Error('selector_missing');
  if (isCaptchaPresent()) throw new Error('recaptcha');

  setSearchBoxValue(box, keyword);
  await submitSearch(box);

  const loaded = await waitForSearchResults();
  if (!loaded) throw new Error('timeout');

  await new Promise(r => setTimeout(r, 500));

  const items = extractPAAQuestions();
  if (items.length === 0) throw new Error('selector_missing');
  return items;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'STOP') {
    stopRequested = true;
    return false;
  }

  if (msg.type === 'CRAWL') {
    stopRequested = false;
    const { keyword, mode } = msg.payload;

    let p;
    if (mode === 'suggestion') p = crawlSuggestions(keyword);
    else if (mode === 'related') p = crawlRelated(keyword);
    else if (mode === 'paa') p = crawlPAA(keyword);
    else p = Promise.reject(new Error('unknown_mode'));

    withTimeout(p, TIMEOUT_MS)
      .then(items => {
        chrome.runtime.sendMessage({
          type: 'RESULT',
          payload: { keyword, mode, items },
        });
      })
      .catch(err => {
        // user_stop 由 SW 的 stopTask 处理（→ STOPPED），不发 ERROR
        if (err.message === 'user_stop') return;
        chrome.runtime.sendMessage({
          type: 'ERROR',
          payload: { reason: err.message },
        });
      });
    // 关键：RESULT/ERROR 通过单独的 chrome.runtime.sendMessage 上报（fire-and-forget），
    // 不走 sendResponse 通道。返回 false 表示不占用 sendResponse 通道，
    // 否则 Chrome 会等 sendResponse 直到 channel 超时关闭，SW 的 sendMessage 会 reject。
    return false;
  }
});
