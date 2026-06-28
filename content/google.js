import {
  SEARCH_BOX_SELECTORS,
  SUGGESTION_OPTION_SELECTOR,
  RELATED_SELECTORS,
  PAA_SELECTORS,
  CAPTCHA_SELECTORS,
  SEARCH_RESULTS_INDICATOR,
} from './selectors.js';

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

function setSearchBoxValue(box, value) {
  box.focus();
  box.value = value;
  box.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertText',
    data: value,
  }));
}

function clearSearchBox(box) {
  box.value = '';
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

async function waitForSuggestions(box, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (stopRequested) return [];
    if (isCaptchaPresent()) throw new Error('recaptcha');
    const container = getSuggestionContainer(box);
    if (container) {
      const items = container.querySelectorAll(SUGGESTION_OPTION_SELECTOR);
      if (items.length > 0) {
        return Array.from(items).map(el => el.textContent.trim()).filter(Boolean);
      }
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

  clearSearchBox(box);
  setSearchBoxValue(box, keyword);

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
        chrome.runtime.sendMessage({
          type: 'ERROR',
          payload: { reason: err.message },
        });
      });
    return true;
  }
});
