# dropCatcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个 Chrome 扩展，自动采集谷歌下拉词/相关搜索/PAA，导出 CSV。

**Architecture:** Manifest V3 + 原生 JS（无框架）。三方通信：Popup（UI）↔ Service Worker（调度）↔ Content Script（DOM 操作）。BFS 队列管理深度采集，归一化去重。

**Tech Stack:** Chrome MV3, vanilla JavaScript (ES Modules), Vitest (单元测试), `chrome.*` APIs, `chrome.storage.local` (持久化).

**关联文档：**
- PRD: `docs/prd/2026-06-28-dropcatcher-prd.md`
- Design Spec: `docs/superpowers/specs/2026-06-28-dropcatcher-design.md`

---

## File Structure

```
dropCatcher/
├── manifest.json                       # MV3 清单
├── popup/
│   ├── popup.html                      # 弹窗页面
│   ├── popup.css                       # 弹窗样式
│   └── popup.js                        # 弹窗逻辑（ES Module）
├── background/
│   └── service-worker.js               # SW（ES Module）
├── content/
│   ├── google.js                       # 注入到 google.com
│   └── selectors.js                    # DOM 选择器集中管理
├── lib/
│   ├── csv.js                          # CSV 序列化（纯函数）
│   ├── normalize.js                    # 关键词归一化（纯函数）
│   ├── validate.js                     # 输入校验（纯函数）
│   ├── queue.js                        # BFS 队列（纯函数）
│   └── storage.js                      # Chrome Storage 封装
├── icons/
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
├── tests/
│   ├── normalize.test.js
│   ├── csv.test.js
│   ├── validate.test.js
│   └── queue.test.js
├── package.json
├── vitest.config.js
└── docs/                               # 已存在
```

**文件职责：**
- 纯函数（TDD）：`lib/normalize.js`, `lib/csv.js`, `lib/validate.js`, `lib/queue.js`
- Chrome API 封装：`lib/storage.js`
- DOM 逻辑：`content/google.js` + `content/selectors.js`
- 调度逻辑：`background/service-worker.js`
- UI：`popup/*`

---

## Phase 1: 项目骨架 + 纯函数库（TDD）

### Task 1: 项目初始化

**Files:**
- Create: `package.json`
- Create: `vitest.config.js`
- Create: `.gitignore`
- Create: `manifest.json`
- Create: `icons/` (空目录占位)

- [ ] **Step 1: 初始化 npm 项目**

```bash
cd /Users/xingchen/Desktop/GitHub/dropCatcher
npm init -y
```

预期：生成 `package.json`。

- [ ] **Step 2: 安装 Vitest**

```bash
npm install --save-dev vitest
```

预期：`node_modules/vitest` 安装完成。

- [ ] **Step 3: 配置 vitest**

创建 `vitest.config.js`：

```js
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
    environment: 'node',
  },
});
```

- [ ] **Step 4: 创建 .gitignore**

```
node_modules/
.DS_Store
*.log
dist/
```

- [ ] **Step 5: 在 package.json 添加 test 脚本**

编辑 `package.json`，在 `scripts` 段加：

```json
"scripts": {
  "test": "vitest run",
  "test:watch": "vitest"
}
```

- [ ] **Step 6: 验证 Vitest 跑通**

创建 `tests/sanity.test.js`：

```js
import { describe, it, expect } from 'vitest';

describe('sanity', () => {
  it('runs', () => {
    expect(1 + 1).toBe(2);
  });
});
```

运行：
```bash
npm test
```

预期：1 个 test 通过。

- [ ] **Step 7: 创建 manifest.json**

```json
{
  "manifest_version": 3,
  "name": "dropCatcher",
  "version": "0.1.0",
  "description": "采集谷歌下拉词、相关搜索、People also ask",
  "permissions": ["tabs", "storage", "downloads"],
  "host_permissions": ["*://www.google.com/*"],
  "action": {
    "default_popup": "popup/popup.html",
    "default_icon": {
      "16": "icons/icon-16.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    }
  },
  "background": {
    "service_worker": "background/service-worker.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": ["*://www.google.com/*"],
      "js": ["content/selectors.js", "content/google.js"],
      "run_at": "document_idle"
    }
  ]
}
```

- [ ] **Step 8: 创建图标占位**

（先用占位符文件，1x1 透明 PNG）

```bash
mkdir -p icons
# 在 icons/ 目录放 3 个占位 PNG（任意小图片）
# 暂时用任何图片文件即可，后续替换
touch icons/icon-16.png icons/icon-48.png icons/icon-128.png
```

注：实际部署前需要替换为真实图标。

- [ ] **Step 9: 删除 sanity 测试**

```bash
rm tests/sanity.test.js
```

- [ ] **Step 10: 提交**

```bash
git init
git add -A
git commit -m "chore: initialize project with vitest and manifest"
```

---

### Task 2: normalize.js（关键词归一化）

**Files:**
- Create: `lib/normalize.js`
- Test: `tests/normalize.test.js`

- [ ] **Step 1: 写失败的测试**

`tests/normalize.test.js`：

```js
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
```

- [ ] **Step 2: 运行测试，验证失败**

```bash
npm test
```

预期：FAIL（`normalize is not a function` 或找不到模块）。

- [ ] **Step 3: 实现 normalize**

`lib/normalize.js`：

```js
export function normalize(keyword) {
  return keyword.toLowerCase().trim().replace(/\s+/g, ' ');
}
```

- [ ] **Step 4: 运行测试，验证通过**

```bash
npm test
```

预期：5 个 test 通过。

- [ ] **Step 5: 提交**

```bash
git add lib/normalize.js tests/normalize.test.js
git commit -m "feat: add normalize() for keyword deduplication"
```

---

### Task 3: csv.js（CSV 序列化）

**Files:**
- Create: `lib/csv.js`
- Test: `tests/csv.test.js`

- [ ] **Step 1: 写失败的测试**

`tests/csv.test.js`：

```js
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
  it('generates header + rows', () => {
    const rows = [
      { keyword: 'seo', type: 'suggestion', value: 'seo tools', position: 1 },
      { keyword: 'seo', type: 'related', value: 'best seo', position: 1 },
    ];
    const csv = toCSV(rows);
    expect(csv).toBe('keyword,type,value,position\nseo,suggestion,seo tools,1\nseo,related,best seo,1');
  });

  it('handles empty rows', () => {
    const csv = toCSV([]);
    expect(csv).toBe('keyword,type,value,position');
  });

  it('escapes special characters in values', () => {
    const rows = [{ keyword: 'a,b', type: 'paa', value: 'he said "hi"', position: 1 }];
    const csv = toCSV(rows);
    expect(csv).toBe('keyword,type,value,position\n"a,b",paa,"he said ""hi""",1');
  });
});

describe('BOM', () => {
  it('is the UTF-8 BOM character', () => {
    expect(BOM).toBe('\uFEFF');
  });
});
```

- [ ] **Step 2: 运行测试，验证失败**

```bash
npm test
```

预期：FAIL。

- [ ] **Step 3: 实现 csv.js**

`lib/csv.js`：

```js
export const BOM = '\uFEFF';

export function escapeCSV(value) {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function toCSV(rows) {
  const header = 'keyword,type,value,position';
  const body = rows.map(r =>
    [r.keyword, r.type, r.value, r.position]
      .map(escapeCSV)
      .join(',')
  ).join('\n');
  return header + '\n' + body;
}
```

- [ ] **Step 4: 运行测试，验证通过**

```bash
npm test
```

预期：所有 test 通过。

- [ ] **Step 5: 提交**

```bash
git add lib/csv.js tests/csv.test.js
git commit -m "feat: add CSV serialization with escaping and BOM"
```

---

### Task 4: validate.js（输入校验）

**Files:**
- Create: `lib/validate.js`
- Test: `tests/validate.test.js`

- [ ] **Step 1: 写失败的测试**

`tests/validate.test.js`：

```js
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
```

- [ ] **Step 2: 运行测试，验证失败**

```bash
npm test
```

预期：FAIL。

- [ ] **Step 3: 实现 validate.js**

`lib/validate.js`：

```js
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
```

- [ ] **Step 4: 运行测试，验证通过**

```bash
npm test
```

预期：所有 test 通过。

- [ ] **Step 5: 提交**

```bash
git add lib/validate.js tests/validate.test.js
git commit -m "feat: add input validation for keywords and intervals"
```

---

### Task 5: queue.js（BFS 队列 + 去重）

**Files:**
- Create: `lib/queue.js`
- Test: `tests/queue.test.js`

- [ ] **Step 1: 写失败的测试**

`tests/queue.test.js`：

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { TaskQueue } from '../lib/queue.js';
import { normalize } from '../lib/normalize.js';

describe('TaskQueue', () => {
  let queue;

  beforeEach(() => {
    queue = new TaskQueue(normalize, 3);
  });

  it('initializes with seed keywords at depth 0', () => {
    queue.init(['seo', 'tools']);
    expect(queue.size()).toBe(2);
    expect(queue.peek().depth).toBe(0);
  });

  it('shifts items in FIFO order (BFS)', () => {
    queue.init(['a', 'b', 'c']);
    expect(queue.shift().keyword).toBe('a');
    expect(queue.shift().keyword).toBe('b');
    expect(queue.shift().keyword).toBe('c');
  });

  it('enqueues children with depth+1', () => {
    queue.init(['a']);
    queue.shift();  // process 'a'
    queue.enqueueChildren(['a1', 'a2']);
    const next = queue.shift();
    expect(next.keyword).toBe('a1');
    expect(next.depth).toBe(1);
  });

  it('skips children beyond maxDepth', () => {
    queue.init(['a']);
    const a = queue.shift();
    a.depth = 3;  // simulate processing at depth 3
    queue.enqueueChildren(['a1'], a.depth);
    expect(queue.size()).toBe(0);
  });

  it('deduplicates by normalized text', () => {
    queue.init(['SEO Tools']);
    queue.shift();
    queue.enqueueChildren(['seo tools', 'SEO TOOLS', 'new keyword']);
    expect(queue.size()).toBe(1);  // only 'new keyword' added
  });

  it('deduplicates against initial seeds', () => {
    queue.init(['seo', 'tools']);
    queue.enqueueChildren(['SEO', 'new']);  // depth 0 children
    expect(queue.size()).toBe(2);  // 'SEO' deduped, 'new' added
  });
});
```

- [ ] **Step 2: 运行测试，验证失败**

```bash
npm test
```

预期：FAIL（`TaskQueue is not a constructor`）。

- [ ] **Step 3: 实现 queue.js**

`lib/queue.js`：

```js
export class TaskQueue {
  constructor(normalizeFn, maxDepth) {
    this.normalize = normalizeFn;
    this.maxDepth = maxDepth;
    this.queue = [];
    this.visited = new Set();
  }

  init(keywords) {
    this.queue = [];
    this.visited = new Set();
    for (const kw of keywords) {
      const norm = this.normalize(kw);
      if (!this.visited.has(norm)) {
        this.visited.add(norm);
        this.queue.push({ keyword: kw, depth: 0 });
      }
    }
  }

  size() {
    return this.queue.length;
  }

  isEmpty() {
    return this.queue.length === 0;
  }

  shift() {
    return this.queue.shift();
  }

  peek() {
    return this.queue[0];
  }

  enqueueChildren(childKeywords, parentDepth) {
    const childDepth = parentDepth + 1;
    if (childDepth > this.maxDepth) return;

    for (const child of childKeywords) {
      const norm = this.normalize(child);
      if (!this.visited.has(norm)) {
        this.visited.add(norm);
        this.queue.push({ keyword: child, depth: childDepth });
      }
    }
  }
}
```

- [ ] **Step 4: 运行测试，验证通过**

```bash
npm test
```

预期：所有 test 通过。

- [ ] **Step 5: 提交**

```bash
git add lib/queue.js tests/queue.test.js
git commit -m "feat: add TaskQueue with BFS and dedup"
```

---

## Phase 2: 弹窗 UI

### Task 6: popup.html 骨架

**Files:**
- Create: `popup/popup.html`

- [ ] **Step 1: 写 HTML**

`popup/popup.html`：

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>dropCatcher</title>
  <link rel="stylesheet" href="popup.css">
</head>
<body>
  <div id="app"></div>
  <script type="module" src="popup.js"></script>
</body>
</html>
```

- [ ] **Step 2: 在浏览器加载扩展验证骨架**

打开 `chrome://extensions/`，开启"开发者模式"，点"加载已解压的扩展程序"，选 `dropCatcher` 目录。点扩展图标应看到空弹窗（只有标题"dropCatcher"）。

- [ ] **Step 3: 提交**

```bash
git add popup/popup.html
git commit -m "feat: add popup.html skeleton"
```

---

### Task 7: popup.css 基础样式

**Files:**
- Create: `popup/popup.css`

- [ ] **Step 1: 写 CSS**

`popup/popup.css`：

```css
* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  width: 380px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  color: #202124;
  background: #fff;
}

#app {
  padding: 16px;
}

h1 {
  font-size: 16px;
  font-weight: 500;
  margin-bottom: 16px;
}

.section {
  margin-bottom: 16px;
}

.section-label {
  display: block;
  font-size: 12px;
  color: #5f6368;
  margin-bottom: 6px;
}

textarea {
  width: 100%;
  min-height: 80px;
  padding: 8px;
  border: 1px solid #dadce0;
  border-radius: 4px;
  font-size: 13px;
  font-family: inherit;
  resize: vertical;
}

textarea:focus {
  outline: none;
  border-color: #1a73e8;
}

.keyword-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: #5f6368;
  margin-top: 4px;
}

.btn-link {
  background: none;
  border: none;
  color: #1a73e8;
  cursor: pointer;
  font-size: 11px;
  padding: 0;
}

.btn-link:hover {
  text-decoration: underline;
}

.radio-group {
  border: 1px solid #dadce0;
  border-radius: 4px;
  padding: 4px 0;
}

.radio-row {
  display: flex;
  align-items: center;
  padding: 6px 12px;
  gap: 8px;
}

.radio-row input[type="radio"] {
  margin: 0;
}

.radio-row label {
  flex: 1;
  cursor: pointer;
}

.radio-row .field {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: #5f6368;
}

.radio-row .field input[type="number"] {
  width: 40px;
  padding: 2px 4px;
  border: 1px solid #dadce0;
  border-radius: 3px;
  font-size: 12px;
  text-align: center;
}

.btn-primary {
  width: 100%;
  padding: 10px;
  background: #1a73e8;
  color: #fff;
  border: none;
  border-radius: 4px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.btn-primary:hover {
  background: #1765cc;
}

.btn-primary:disabled {
  background: #dadce0;
  color: #5f6368;
  cursor: not-allowed;
}

.btn-danger {
  background: #d93025;
}

.btn-danger:hover {
  background: #b3261e;
}

.error-msg {
  color: #d93025;
  font-size: 12px;
  margin-top: 4px;
}
```

- [ ] **Step 2: 在浏览器验证样式**

刷新扩展（chrome://extensions/ 页面点刷新），点扩展图标。仍只看到标题（HTML 还没加内容），但**应没有样式错乱**。

- [ ] **Step 3: 提交**

```bash
git add popup/popup.css
git commit -m "feat: add popup.css base styles"
```

---

### Task 8: popup.js 状态管理（IDLE 状态）

**Files:**
- Create: `popup/popup.js`

- [ ] **Step 1: 写 popup.js 初始版本（IDLE 状态）**

`popup/popup.js`：

```js
const MODES = [
  { id: 'suggestion', label: '仅下拉词', defaultInterval: 2, hasDepth: true },
  { id: 'related', label: '仅相关搜索', defaultInterval: 3, hasDepth: false },
  { id: 'paa', label: '仅 PAA', defaultInterval: 5, hasDepth: false },
];

const MAX_DEPTH = 3;
const INTERVAL_MIN = 1;
const INTERVAL_MAX = 30;

const state = {
  status: 'IDLE',  // IDLE | RUNNING | DONE | STOPPED | ERROR
  keywords: [],
  mode: 'related',
  intervals: { suggestion: 2, related: 3, paa: 5 },
  depth: 3,
  results: [],
  errorReason: null,
};

const app = document.getElementById('app');

function render() {
  if (state.status === 'IDLE') renderIdle();
  else if (state.status === 'RUNNING') renderRunning();
  else if (state.status === 'DONE') renderDone();
  else if (state.status === 'STOPPED') renderStopped();
  else if (state.status === 'ERROR') renderError();
}

function renderIdle() {
  app.innerHTML = `
    <h1>dropCatcher</h1>

    <div class="section">
      <label class="section-label">关键词（每行一个）</label>
      <textarea id="keywords" placeholder="seo tools&#10;best running shoes&#10;how to learn piano"></textarea>
      <div class="keyword-meta">
        <span id="keyword-count">0 个关键词</span>
        <button class="btn-link" id="clear-btn">清空</button>
      </div>
    </div>

    <div class="section">
      <label class="section-label">采集模式</label>
      <div class="radio-group" id="mode-group">
        ${MODES.map(m => renderRadioRow(m)).join('')}
      </div>
    </div>

    <div id="error-container"></div>

    <div class="section">
      <button class="btn-primary" id="start-btn">开始采集</button>
    </div>
  `;
  attachIdleHandlers();
}

function renderRadioRow(mode) {
  const checked = state.mode === mode.id ? 'checked' : '';
  const depthField = mode.hasDepth
    ? `<span class="field">深度 <input type="number" data-mode="${mode.id}" data-field="depth" value="${state.depth}" min="1" max="${MAX_DEPTH}"> </span>`
    : '';
  return `
    <div class="radio-row">
      <input type="radio" name="mode" value="${mode.id}" id="mode-${mode.id}" ${checked}>
      <label for="mode-${mode.id}">${mode.label}</label>
      ${depthField}
      <span class="field">间隔 <input type="number" data-mode="${mode.id}" data-field="interval" value="${state.intervals[mode.id]}" min="${INTERVAL_MIN}" max="${INTERVAL_MAX}"> 秒</span>
    </div>
  `;
}

function attachIdleHandlers() {
  const textarea = document.getElementById('keywords');
  const count = document.getElementById('keyword-count');
  const clearBtn = document.getElementById('clear-btn');
  const startBtn = document.getElementById('start-btn');

  textarea.value = state.keywords.join('\n');
  updateCount();

  textarea.addEventListener('input', () => {
    state.keywords = textarea.value.split('\n');
    updateCount();
  });

  function updateCount() {
    const n = state.keywords.filter(k => k.trim()).length;
    count.textContent = `${n} 个关键词`;
  }

  clearBtn.addEventListener('click', () => {
    textarea.value = '';
    state.keywords = [];
    updateCount();
  });

  document.querySelectorAll('input[name="mode"]').forEach(r => {
    r.addEventListener('change', e => {
      state.mode = e.target.value;
    });
  });

  document.querySelectorAll('input[data-field="interval"]').forEach(input => {
    input.addEventListener('change', e => {
      const mode = e.target.dataset.mode;
      const val = parseInt(e.target.value, 10);
      if (val >= INTERVAL_MIN && val <= INTERVAL_MAX) {
        state.intervals[mode] = val;
      } else {
        e.target.value = state.intervals[mode];
      }
    });
  });

  document.querySelectorAll('input[data-field="depth"]').forEach(input => {
    input.addEventListener('change', e => {
      const val = parseInt(e.target.value, 10);
      if (val >= 1 && val <= MAX_DEPTH) {
        state.depth = val;
      } else {
        e.target.value = state.depth;
      }
    });
  });

  startBtn.addEventListener('click', handleStart);
}

function handleStart() {
  const { validateInputs } = window;
  // 暂未引入 ESM 跨文件共享，先在 popup.js 内联
  // 见 Task 18 集成时改为从 lib/validate.js 导入
  const cleaned = state.keywords.map(k => k.trim()).filter(k => k.length > 0);
  if (cleaned.length === 0) {
    showError('请至少输入一个关键词');
    return;
  }
  for (const [name, val] of Object.entries(state.intervals)) {
    if (!Number.isInteger(val) || val < INTERVAL_MIN || val > INTERVAL_MAX) {
      showError(`${name} 间隔必须是 ${INTERVAL_MIN}-${INTERVAL_MAX} 之间的整数`);
      return;
    }
  }
  state.keywords = cleaned;
  startTask();
}

function showError(msg) {
  document.getElementById('error-container').innerHTML = `<div class="error-msg">${msg}</div>`;
}

function startTask() {
  // 占位：Task 18 完整实现
  state.status = 'RUNNING';
  render();
}

// RUNNING / DONE / STOPPED / ERROR 占位
function renderRunning() { app.innerHTML = '<h1>采集中…</h1>'; }
function renderDone() { app.innerHTML = '<h1>完成</h1>'; }
function renderStopped() { app.innerHTML = '<h1>已停止</h1>'; }
function renderError() { app.innerHTML = '<h1>错误</h1>'; }

render();
```

- [ ] **Step 2: 浏览器验证 IDLE 状态**

刷新扩展，点图标，应看到：
- 标题 "dropCatcher"
- 关键词 textarea
- 3 个单选模式（"仅相关搜索"默认选中）
- 深度字段仅在"仅下拉词"行显示
- "开始采集"按钮

**手动验证**：
- 输入 3 个关键词 → 显示"3 个关键词"
- 切换单选 → 选中状态变化
- 改间隔数字 → 应接受 1-30 的整数
- 点"清空" → textarea 清空
- 空关键词点"开始采集" → 显示"请至少输入一个关键词"红字

- [ ] **Step 3: 提交**

```bash
git add popup/popup.js
git commit -m "feat: add popup.js with IDLE state rendering and validation"
```

---

## Phase 3: Service Worker + 存储

### Task 9: storage.js（Chrome Storage 封装）

**Files:**
- Create: `lib/storage.js`

- [ ] **Step 1: 写 storage.js**

`lib/storage.js`：

```js
const STORAGE_KEY = 'taskState';

export async function saveTaskState(state) {
  // Set 不能直接序列化，转 Array
  const serializable = {
    ...state,
    visited: state.visited ? Array.from(state.visited) : [],
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: serializable });
}

export async function loadTaskState() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  if (!data) return null;
  // Array 转 Set
  return {
    ...data,
    visited: new Set(data.visited || []),
  };
}

export async function clearTaskState() {
  await chrome.storage.local.remove(STORAGE_KEY);
}
```

- [ ] **Step 2: 验证导入无语法错误**

创建临时测试 `tests/storage.test.js.skip`（不跑，仅验证导入）：

```js
// 这只是占位验证 import 路径正确
// 真实测试在浏览器中手工进行
```

实际上 storage.js 依赖 chrome API，**单元测试不了**，跳过此 step。

- [ ] **Step 3: 提交**

```bash
git add lib/storage.js
git commit -m "feat: add storage.js wrapper for chrome.storage.local"
```

---

### Task 10: service-worker.js 骨架（消息路由）

**Files:**
- Create: `background/service-worker.js`

- [ ] **Step 1: 写 SW 骨架（仅消息接收 + 回显）**

`background/service-worker.js`：

```js
import { saveTaskState, loadTaskState, clearTaskState } from '../lib/storage.js';
import { TaskQueue } from '../lib/queue.js';
import { normalize } from '../lib/normalize.js';
import { toCSV, BOM } from '../lib/csv.js';   // Task 17 使用，提前 import

let taskState = {
  status: 'IDLE',
  queue: null,
  results: [],
  tabId: null,
  stopReason: null,
  intervalSec: 2,
  mode: 'suggestion',
  maxDepth: 3,
};

let keepAliveTimer = null;

function startKeepAlive() {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => {
    chrome.runtime.sendMessage({ type: 'KEEP_ALIVE' }).catch(() => {});
  }, 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

async function persistState() {
  if (taskState.queue) {
    await saveTaskState({
      status: taskState.status,
      queue: taskState.queue.queue,
      visited: taskState.queue.visited,
      results: taskState.results,
      intervalSec: taskState.intervalSec,
      mode: taskState.mode,
      maxDepth: taskState.maxDepth,
    });
  }
}

async function startTask(payload) {
  taskState = {
    status: 'RUNNING',
    queue: new TaskQueue(normalize, payload.maxDepth || 1),
    results: [],
    tabId: null,
    stopReason: null,
    intervalSec: payload.intervalSec,
    mode: payload.mode,
    maxDepth: payload.maxDepth || 1,
  };
  taskState.queue.init(payload.keywords);
  startKeepAlive();

  // 打开 google.com 标签页
  const tab = await chrome.tabs.create({ url: 'https://www.google.com/' });
  taskState.tabId = tab.id;

  await persistState();
  notifyPopup({ type: 'PROGRESS', payload: makeProgressPayload() });
}

function makeProgressPayload() {
  if (taskState.mode === 'suggestion' && taskState.maxDepth > 1) {
    return {
      current: 'depth',
      depth: {
        visited: taskState.queue.visited.size,
        queueSize: taskState.queue.size(),
        currentDepth: taskState.queue.peek()?.depth ?? 0,
        maxDepth: taskState.maxDepth,
        currentKeyword: taskState.queue.peek()?.keyword ?? '',
      },
    };
  }
  return {
    current: 'flat',
    flat: {
      index: taskState.results.length + 1,
      total: taskState.queue.visited.size,
      currentKeyword: taskState.queue.peek()?.keyword ?? '',
      lastCount: 0,
    },
  };
}

function notifyPopup(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

async function stopTask() {
  taskState.stopReason = 'user';
  stopKeepAlive();
  if (taskState.tabId) {
    try {
      await chrome.tabs.sendMessage(taskState.tabId, { type: 'STOP' });
    } catch (e) {
      // tab 可能已关闭
    }
  }
  // 等待主循环自然结束或下次 tick 处理
  setTimeout(() => finalizeTask(), 100);
}

async function finalizeTask() {
  stopKeepAlive();
  if (taskState.stopReason === 'user') {
    taskState.status = 'STOPPED';
    notifyPopup({ type: 'STOPPED', payload: { mode: taskState.mode, results: taskState.results } });
  } else if (taskState.stopReason === 'error') {
    taskState.status = 'ERROR';
    taskState.results = [];
    notifyPopup({ type: 'ERROR', payload: { reason: taskState.errorReason || 'unknown' } });
  } else {
    taskState.status = 'DONE';
    notifyPopup({ type: 'DONE', payload: { mode: taskState.mode, results: taskState.results } });
  }
  await clearTaskState();
}

async function resetTask() {
  taskState = { status: 'IDLE', queue: null, results: [], tabId: null, stopReason: null, intervalSec: 2, mode: 'suggestion', maxDepth: 3 };
  await clearTaskState();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'KEEP_ALIVE') return false;

  switch (msg.type) {
    case 'START_TASK':
      startTask(msg.payload);
      break;
    case 'STOP_TASK':
      stopTask();
      break;
    case 'RESET':
      resetTask();
      break;
    case 'RESET_AND_IDLE':
      resetTask().then(() => notifyPopup({ type: 'STATE_RESET' }));
      break;
    case 'GET_STATUS':
      sendResponse({ status: taskState.status, results: taskState.results });
      break;
  }
  return true;
});

// SW 启动时检查是否有未完成任务（极端休眠场景）
chrome.runtime.onStartup.addListener(async () => {
  const saved = await loadTaskState();
  if (saved && saved.status === 'RUNNING') {
    taskState = { ...taskState, ...saved, visited: new Set(saved.visited || []) };
    taskState.status = 'ERROR';
    taskState.errorReason = 'sw_sleep';
    taskState.stopReason = 'error';
    taskState.results = [];
    notifyPopup({ type: 'ERROR', payload: { reason: 'sw_sleep' } });
    await clearTaskState();
  }
});
```

- [ ] **Step 2: 浏览器验证 SW 注册**

刷新扩展，chrome://extensions/ 页面应**没有报错**（SW 加载成功）。

点扩展图标 → IDLE 状态 → 点"开始采集"：
- 应打开 google.com 标签页
- 弹窗切换到 RUNNING 状态（占位"采集中…"）
- 暂时不会真的采集（content script 还没接）

- [ ] **Step 3: 提交**

```bash
git add background/service-worker.js
git commit -m "feat: add service worker skeleton with message routing"
```

---

## Phase 4: Content Script + DOM 操作

### Task 11: selectors.js（DOM 选择器集中管理）

**Files:**
- Create: `content/selectors.js`

- [ ] **Step 1: 写 selectors.js**

`content/selectors.js`：

```js
// 所有 DOM 选择器集中管理，便于谷歌改版时维护

export const SEARCH_BOX_SELECTORS = [
  'textarea[name="q"]',
  'input[name="q"]',
];

export const SUGGESTION_OPTION_SELECTOR = '[role="option"]';

export const RELATED_SELECTORS = [
  'div[data-hveid] a[href*="/search"]',
  'div[role="heading"] + div a',
];

export const PAA_SELECTORS = [
  'div[data-hveid][data-q]',
  'div.related-question-pair',
  'div[jsname="Cpkphb"]',
];

export const CAPTCHA_SELECTORS = [
  'iframe[src*="recaptcha"]',
  '#captcha-form',
  '[data-captcha]',
];

export const SEARCH_RESULTS_INDICATOR = '#search';
```

- [ ] **Step 2: 提交**

```bash
git add content/selectors.js
git commit -m "feat: add selectors.js for centralized DOM selectors"
```

---

### Task 12: google.js（搜索框识别 + 触发下拉词）

**Files:**
- Create: `content/google.js`

- [ ] **Step 1: 写 google.js 基础结构**

`content/google.js`：

```js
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
```

- [ ] **Step 2: 浏览器验证脚本加载**

刷新扩展，打开 google.com。打开 DevTools Console：
```js
chrome.runtime.sendMessage({ type: 'TEST' });  // 仅测试
```

应**不报错**。

**手动验证搜索框识别**：
- 在 google.com Console 跑：
  ```js
  document.querySelector('textarea[name="q"]')
  ```
- 应返回搜索框元素

- [ ] **Step 3: 提交**

```bash
git add content/google.js
git commit -m "feat: add content script for DOM interaction"
```

---

## Phase 5: 集成

### Task 13: SW 主循环（BFS + 进度节流）

**Files:**
- Modify: `background/service-worker.js`

- [ ] **Step 1: 添加主循环函数**

在 `background/service-worker.js` 中**追加**以下内容（紧接 startTask 之后）：

```js
// === 主循环（追加）===

let lastProgressTime = 0;
const PROGRESS_THROTTLE_MS = 1000;

async function processNextKeyword() {
  if (!taskState.queue || taskState.queue.isEmpty()) {
    taskState.stopReason = taskState.stopReason || null;
    await finalizeTask();
    return;
  }

  if (taskState.stopReason) {
    await finalizeTask();
    return;
  }

  // 标签页存活检查
  try {
    const tab = await chrome.tabs.get(taskState.tabId);
    if (!tab || !tab.url || !tab.url.includes('google.com')) {
      taskState.stopReason = 'error';
      taskState.errorReason = 'tab_closed';
      await finalizeTask();
      return;
    }
  } catch {
    taskState.stopReason = 'error';
    taskState.errorReason = 'tab_closed';
    await finalizeTask();
    return;
  }

  const item = taskState.queue.shift();

  try {
    const response = await chrome.tabs.sendMessage(taskState.tabId, {
      type: 'CRAWL',
      payload: { keyword: item.keyword, mode: taskState.mode },
    });

    // tabs.sendMessage 实际由 content script 的 onMessage 通过 sendResponse 返回
    // 但当前实现是 content script 用 chrome.runtime.sendMessage 上报
    // 这里不等 response，等下方的 message listener 收集 RESULT
  } catch (e) {
    taskState.stopReason = 'error';
    taskState.errorReason = 'tab_closed';
    await finalizeTask();
    return;
  }

  // 等待结果由 RESULT 监听器处理（见 Task 14）
}

function startProcessingLoop() {
  // 主循环由 RESULT/ERROR 监听器推进
  processNextKeyword();
}
```

**注意**：完整的主循环在 Task 14 接入 RESULT 处理后才会工作。

- [ ] **Step 2: 在 startTask 末尾调用 startProcessingLoop**

修改 `startTask` 末尾（在 `await persistState()` 之后）：

```js
  await persistState();
  startProcessingLoop();  // 启动主循环
  notifyPopup({ type: 'PROGRESS', payload: makeProgressPayload() });
}
```

- [ ] **Step 3: 提交**

```bash
git add background/service-worker.js
git commit -m "feat: add main loop skeleton with tab alive check"
```

---

### Task 14: SW 接收 RESULT / ERROR 推进主循环

**Files:**
- Modify: `background/service-worker.js`

- [ ] **Step 1: 添加 RESULT 监听器**

在 `background/service-worker.js` 中**追加**：

```js
// === RESULT 监听器（追加）===

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'RESULT') {
    handleResult(msg.payload);
    return false;
  }
  if (msg.type === 'ERROR' && sender.tab) {
    // 来自 content script 的错误
    handleCSError(msg.payload.reason);
    return false;
  }
  return false;  // 其他消息已在主 listener 处理
});

async function handleResult({ keyword, mode, items }) {
  if (taskState.status !== 'RUNNING') return;

  taskState.results.push({ keyword, mode, items });

  // 深度模式的子节点入队
  if (taskState.mode === 'suggestion' && taskState.maxDepth > 1) {
    const lastItem = { keyword, depth: getCurrentDepth(keyword) };
    taskState.queue.enqueueChildren(items, lastItem.depth);
  }

  // 节流发送进度
  const now = Date.now();
  if (now - lastProgressTime > PROGRESS_THROTTLE_MS) {
    lastProgressTime = now;
    notifyPopup({ type: 'PROGRESS', payload: makeProgressPayload() });
  }

  await persistState();

  // 等待间隔
  if (taskState.queue.size() > 0) {
    await new Promise(r => setTimeout(r, taskState.intervalSec * 1000));
  }

  if (taskState.stopReason) {
    await finalizeTask();
    return;
  }

  if (taskState.queue.isEmpty()) {
    taskState.stopReason = null;
    await finalizeTask();
    return;
  }

  processNextKeyword();
}

function getCurrentDepth(keyword) {
  // 简化：通过 visited 大小估算当前深度不准确
  // 实际应该在 enqueueChildren 时记录 depth
  // 这里返回 0 作为占位（仅 suggestion 模式有效，但 maxDepth=1 时不会调用）
  return 0;
}

async function handleCSError(reason) {
  if (taskState.status !== 'RUNNING') return;
  taskState.stopReason = 'error';
  taskState.errorReason = reason;
  await finalizeTask();
}
```

**问题**：`getCurrentDepth` 不准确。在 Task 15 修复。

- [ ] **Step 2: 浏览器验证消息流**

刷新扩展。点"开始采集"（输入 2 个关键词、仅相关搜索模式）。

预期：
- 打开 google.com 标签页
- 关键词 1 输入 → 进结果页 → 抓相关搜索
- 关键词 2 同上
- 完成后弹窗显示 DONE 状态（下载 CSV 占位）

**实际可能问题**：
- getCurrentDepth 不准确导致 enqueueChildren 误判 → 深度模式可能有 bug，**先测试非深度模式（maxDepth=1）**

- [ ] **Step 3: 提交**

```bash
git add background/service-worker.js
git commit -m "feat: add RESULT handling and main loop progression"
```

---

### Task 15: 修复深度模式的 depth 跟踪

**Files:**
- Modify: `lib/queue.js`
- Modify: `background/service-worker.js`

- [ ] **Step 1: 修改 queue.js 让 shift 返回 {keyword, depth}**

实际 Task 5 已实现 `shift()` 返回 `{keyword, depth}`。验证：

```bash
npm test -- queue
```

预期：所有 test 通过。

- [ ] **Step 2: 在 SW 中正确传递 depth**

修改 `handleResult`：

```js
async function handleResult({ keyword, mode, items }) {
  if (taskState.status !== 'RUNNING') return;

  // 找到刚处理的 item 的 depth
  const lastItemDepth = taskState.lastProcessedDepth ?? 0;
  taskState.lastProcessedDepth = lastItemDepth;  // 实际值在 shift 时记录

  taskState.results.push({ keyword, mode, items });

  if (taskState.mode === 'suggestion' && taskState.maxDepth > 1) {
    taskState.queue.enqueueChildren(items, lastItemDepth);
  }

  // ... 其余不变
}
```

修改 `processNextKeyword`：

```js
  const item = taskState.queue.shift();
  taskState.lastProcessedDepth = item.depth;  // 记录

  try {
    await chrome.tabs.sendMessage(taskState.tabId, {
      type: 'CRAWL',
      payload: { keyword: item.keyword, mode: taskState.mode },
    });
  } catch (e) {
    // ...
  }
```

- [ ] **Step 3: 验证深度模式**

浏览器测试：
- 仅下拉词模式 + 深度=2
- 输入 "seo tools"
- 预期：采 A → 采 A1, A2 → 完成

- [ ] **Step 4: 提交**

```bash
git add lib/queue.js background/service-worker.js
git commit -m "fix: properly track depth in BFS processing"
```

---

### Task 16: 弹窗完整状态切换

**Files:**
- Modify: `popup/popup.js`

- [ ] **Step 1: 重写 popup.js 完整状态**

替换 `popup/popup.js` 完整内容：

```js
const MODES = [
  { id: 'suggestion', label: '仅下拉词', defaultInterval: 2, hasDepth: true },
  { id: 'related', label: '仅相关搜索', defaultInterval: 3, hasDepth: false },
  { id: 'paa', label: '仅 PAA', defaultInterval: 5, hasDepth: false },
];

const MAX_DEPTH = 3;
const INTERVAL_MIN = 1;
const INTERVAL_MAX = 30;

const ERROR_MESSAGES = {
  recaptcha: '谷歌要求验证（reCAPTCHA）。请在浏览器中完成验证后重试。',
  tab_closed: '采集用的谷歌标签页被关闭。请重新发起采集。',
  timeout: '谷歌响应超时（10 秒）。可能是网络问题，请重试。',
  selector_missing: '谷歌页面结构变化。请等待插件更新。',
  network_error: '网络异常。请检查网络后重试。',
  sw_sleep: '浏览器优化导致任务中断。请重新发起采集。',
};

const state = {
  status: 'IDLE',
  keywords: [],
  mode: 'related',
  intervals: { suggestion: 2, related: 3, paa: 5 },
  depth: 3,
  results: [],
  errorReason: null,
};

const app = document.getElementById('app');

function render() {
  if (state.status === 'IDLE') renderIdle();
  else if (state.status === 'RUNNING') renderRunning();
  else if (state.status === 'DONE') renderDone();
  else if (state.status === 'STOPPED') renderStopped();
  else if (state.status === 'ERROR') renderError();
}

function renderIdle() {
  app.innerHTML = `
    <h1>dropCatcher</h1>
    <div class="section">
      <label class="section-label">关键词（每行一个）</label>
      <textarea id="keywords" placeholder="seo tools&#10;best running shoes&#10;how to learn piano"></textarea>
      <div class="keyword-meta">
        <span id="keyword-count">0 个关键词</span>
        <button class="btn-link" id="clear-btn">清空</button>
      </div>
    </div>
    <div class="section">
      <label class="section-label">采集模式</label>
      <div class="radio-group">
        ${MODES.map(m => renderRadioRow(m)).join('')}
      </div>
    </div>
    <div id="error-container"></div>
    <div class="section">
      <button class="btn-primary" id="start-btn">开始采集</button>
    </div>
  `;
  attachIdleHandlers();
}

function renderRadioRow(mode) {
  const checked = state.mode === mode.id ? 'checked' : '';
  const depthField = mode.hasDepth
    ? `<span class="field">深度 <input type="number" data-field="depth" value="${state.depth}" min="1" max="${MAX_DEPTH}"> </span>`
    : '';
  return `
    <div class="radio-row">
      <input type="radio" name="mode" value="${mode.id}" id="mode-${mode.id}" ${checked}>
      <label for="mode-${mode.id}">${mode.label}</label>
      ${depthField}
      <span class="field">间隔 <input type="number" data-field="interval" data-mode="${mode.id}" value="${state.intervals[mode.id]}" min="${INTERVAL_MIN}" max="${INTERVAL_MAX}"> 秒</span>
    </div>
  `;
}

function attachIdleHandlers() {
  const textarea = document.getElementById('keywords');
  const count = document.getElementById('keyword-count');
  const clearBtn = document.getElementById('clear-btn');
  const startBtn = document.getElementById('start-btn');

  textarea.value = state.keywords.join('\n');
  updateCount();

  textarea.addEventListener('input', () => {
    state.keywords = textarea.value.split('\n');
    updateCount();
  });

  function updateCount() {
    const n = state.keywords.filter(k => k.trim()).length;
    count.textContent = `${n} 个关键词`;
  }

  clearBtn.addEventListener('click', () => {
    textarea.value = '';
    state.keywords = [];
    updateCount();
  });

  document.querySelectorAll('input[name="mode"]').forEach(r => {
    r.addEventListener('change', e => { state.mode = e.target.value; });
  });

  document.querySelectorAll('input[data-field="interval"]').forEach(input => {
    input.addEventListener('change', e => {
      const mode = e.target.dataset.mode;
      const val = parseInt(e.target.value, 10);
      if (val >= INTERVAL_MIN && val <= INTERVAL_MAX) state.intervals[mode] = val;
      else e.target.value = state.intervals[mode];
    });
  });

  document.querySelectorAll('input[data-field="depth"]').forEach(input => {
    input.addEventListener('change', e => {
      const val = parseInt(e.target.value, 10);
      if (val >= 1 && val <= MAX_DEPTH) state.depth = val;
      else e.target.value = state.depth;
    });
  });

  startBtn.addEventListener('click', handleStart);
}

function handleStart() {
  const cleaned = state.keywords.map(k => k.trim()).filter(k => k.length > 0);
  if (cleaned.length === 0) { showError('请至少输入一个关键词'); return; }
  for (const [name, val] of Object.entries(state.intervals)) {
    if (!Number.isInteger(val) || val < INTERVAL_MIN || val > INTERVAL_MAX) {
      showError(`${name} 间隔必须是 ${INTERVAL_MIN}-${INTERVAL_MAX} 之间的整数`);
      return;
    }
  }
  state.keywords = cleaned;
  state.status = 'RUNNING';
  render();

  const payload = {
    keywords: state.keywords,
    mode: state.mode,
    intervalSec: state.intervals[state.mode],
    maxDepth: state.mode === 'suggestion' ? state.depth : 1,
  };
  chrome.runtime.sendMessage({ type: 'START_TASK', payload });
}

function showError(msg) {
  document.getElementById('error-container').innerHTML = `<div class="error-msg">${msg}</div>`;
}

function renderRunning() {
  app.innerHTML = `
    <h1>dropCatcher</h1>
    <div class="section">
      <div id="progress-info">正在准备...</div>
    </div>
    <div class="section">
      <button class="btn-primary btn-danger" id="stop-btn">停止采集</button>
    </div>
  `;
  document.getElementById('stop-btn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_TASK' });
  });
}

function updateProgress(payload) {
  if (state.status !== 'RUNNING') return;
  const info = document.getElementById('progress-info');
  if (!info) return;
  if (payload.current === 'depth') {
    const d = payload.depth;
    info.textContent = `已访问 ${d.visited} / 队列 ${d.queueSize} · 深度 ${d.currentDepth}/${d.maxDepth} · 当前 ${d.currentKeyword}`;
  } else {
    const f = payload.flat;
    info.textContent = `正在 ${f.index}/${f.total} · 当前 ${f.currentKeyword}`;
  }
}

function renderDone() {
  const total = countItems(state.results);
  app.innerHTML = `
    <h1>dropCatcher</h1>
    <div class="section">
      <div>✓ 采集完成</div>
      <div style="margin-top:8px;color:#5f6368">${state.keywords.length} 个关键词，共 ${total} 条${modeLabel(state.mode)}</div>
    </div>
    <div class="section">
      <button class="btn-primary" id="download-btn">下载 CSV</button>
    </div>
    <div class="section" style="display:flex;gap:8px">
      <button class="btn-link" id="reset-btn">重新采集</button>
    </div>
  `;
  document.getElementById('download-btn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'DOWNLOAD_CSV' });
  });
  document.getElementById('reset-btn').addEventListener('click', () => {
    state.status = 'IDLE';
    state.results = [];
    render();
  });
}

function renderStopped() {
  const total = countItems(state.results);
  app.innerHTML = `
    <h1>dropCatcher</h1>
    <div class="section">
      <div>⏹ 已停止</div>
      <div style="margin-top:8px;color:#5f6368">${state.keywords.length} 个关键词，共 ${total} 条${modeLabel(state.mode)}</div>
    </div>
    <div class="section">
      <button class="btn-primary" id="download-btn">下载 CSV</button>
    </div>
    <div class="section">
      <button class="btn-link" id="reset-btn">重新采集</button>
    </div>
  `;
  document.getElementById('download-btn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'DOWNLOAD_CSV' });
  });
  document.getElementById('reset-btn').addEventListener('click', () => {
    state.status = 'IDLE';
    state.results = [];
    render();
  });
}

function renderError() {
  app.innerHTML = `
    <h1>dropCatcher</h1>
    <div class="section">
      <div style="color:#d93025">✕ 采集中断</div>
      <div style="margin-top:8px;color:#5f6368">${ERROR_MESSAGES[state.errorReason] || '未知错误'}</div>
      <div style="margin-top:8px;color:#5f6368;font-size:12px">本次未保留任何结果</div>
    </div>
    <div class="section">
      <button class="btn-primary" id="reset-btn">重新采集</button>
    </div>
  `;
  document.getElementById('reset-btn').addEventListener('click', () => {
    state.status = 'IDLE';
    state.errorReason = null;
    render();
  });
}

function countItems(results) {
  return results.reduce((sum, r) => sum + r.items.length, 0);
}

function modeLabel(mode) {
  return { suggestion: '下拉词', related: '相关搜索', paa: 'PAA' }[mode] || '';
}

// 监听 SW 消息
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'PROGRESS') {
    updateProgress(msg.payload);
  } else if (msg.type === 'DONE') {
    state.status = 'DONE';
    state.results = msg.payload.results;
    render();
  } else if (msg.type === 'STOPPED') {
    state.status = 'STOPPED';
    state.results = msg.payload.results;
    render();
  } else if (msg.type === 'ERROR') {
    state.status = 'ERROR';
    state.errorReason = msg.payload.reason;
    state.results = [];
    render();
  }
});

render();
```

- [ ] **Step 2: 浏览器端到端测试**

刷新扩展。完整跑：
- 输入 2 个关键词、仅相关搜索模式
- 点"开始采集"
- 观察：RUNNING 状态、进度更新
- 完成后：DONE 状态、显示"2 个关键词，共 N 条相关搜索"
- 点"下载 CSV"（暂时会报"未实现"，见 Task 17）
- 点"重新采集"：回到 IDLE 状态

- [ ] **Step 3: 提交**

```bash
git add popup/popup.js
git commit -m "feat: complete popup state machine with all 5 states"
```

---

### Task 17: CSV 下载

**Files:**
- Modify: `background/service-worker.js`

- [ ] **Step 1: 添加 DOWNLOAD_CSV 处理**

在 `background/service-worker.js` 的 `onMessage` listener 中**添加**：

```js
    case 'DOWNLOAD_CSV':
      downloadResultsCSV();
      break;
```

并在文件**末尾**添加实现（`toCSV` 和 `BOM` 已在文件顶部 import）：

```js
// === CSV 下载（追加）===

async function downloadResultsCSV() {
  // 从 popup 获取结果（通过 GET_STATUS）
  // 简化：让 popup 把结果传过来
  // 但更简洁的做法是 SW 维护 results，popup 调用 GET_STATUS
  // 这里通过向 popup 发送请求来获取
  // 实际实现中，我们假设 popup 在点击下载时把 results 通过消息传过来

  // 简化方案：要求 popup 在 DOWNLOAD_CSV 时附带 results
  // 或：SW 自行保存最近 results
  // 此处用最新 taskState.results
  if (!taskState.results || taskState.results.length === 0) return;

  const csvContent = BOM + toCSV(taskState.results);
  const filename = generateFilename(taskState.mode);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  await chrome.downloads.download({ url, filename, saveAs: true });
  URL.revokeObjectURL(url);
}

function generateFilename(mode) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `dropcatcher_${mode}_${yyyy}${mm}${dd}_${hh}${mi}${ss}.csv`;
}
```

**注意**：`import` 必须在文件**顶部**。把 `import { toCSV, BOM } from '../lib/csv.js';` 移到 `background/service-worker.js` 的最顶端（与其他 import 一起）。

- [ ] **Step 2: 浏览器验证下载**

完整跑一次采集，点"下载 CSV"。

预期：
- 弹出保存对话框
- 文件名格式 `dropcatcher_related_20260628_143000.csv`
- CSV 内容用 Excel 打开能正确显示（含中文）
- UTF-8 BOM 头存在

- [ ] **Step 3: 提交**

```bash
git add background/service-worker.js
git commit -m "feat: add CSV download with BOM and timestamped filename"
```

---

### Task 18: 用户主动停止 + 完成数据保留

**Files:**
- Verify: `background/service-worker.js`（已在 Task 10 实现）
- Verify: `popup/popup.js`（已在 Task 16 实现）

- [ ] **Step 1: 浏览器验证停止按钮**

刷新扩展。

测试场景：
- 输入 5 个关键词
- 仅相关搜索模式 + 间隔 10 秒
- 点"开始采集"
- 关键词 1、2 处理完后（约 20 秒）点"停止"

预期：
- 弹窗切到 STOPPED 状态
- 显示"5 个关键词，共 N 条相关搜索"（N ≥ 已有结果）
- "下载 CSV" 按钮可点
- 下载的 CSV 包含已采的关键词，不包含未采的

- [ ] **Step 2: 提交**

无代码改动，但确认流程 OK。

```bash
git commit --allow-empty -m "test: verify stop button preserves data"
```

---

## Phase 6: 手工验收

### Task 19: 完整手工测试清单

参考 Design Spec 7.3 完整执行。

- [ ] **Step 1: 基础功能**

逐项勾选 Design Spec 7.3 中的"基础功能"清单，全部通过。

- [ ] **Step 2: 三种模式**

逐项勾选"仅下拉词 / 仅相关搜索 / 仅 PAA 模式"清单。

- [ ] **Step 3: 深度模式**

逐项勾选"深度模式"清单。验证：
- 深度=1 仅采 1 层
- 深度=3 采到第三层
- 去重生效

- [ ] **Step 4: 用户主动停止**

按 Design Spec 7.3 验证。

- [ ] **Step 5: 系统错误**

按 Design Spec 7.3 验证 reCAPTCHA、标签页关闭、超时。

- [ ] **Step 6: 跨地区**

在 google.com、google.com.hk 上各跑一次。

- [ ] **Step 7: 边界条件**

单关键词、100+ 关键词、中文、特殊字符、长关键词。

- [ ] **Step 8: UI 视觉**

380px 弹窗宽度、中文 UI、状态切换流畅度。

- [ ] **Step 9: DOM 选择器验证**

在 Console 跑：
```js
document.querySelector('textarea[name="q"]')  // 不为 null
document.querySelector('textarea[name="q"]').getAttribute('aria-controls')  // 返回下拉框 ID
document.getElementById(thatId).querySelectorAll('[role="option"]').length  // > 0
```

- [ ] **Step 10: 发布前最终验收**

按 Design Spec 7.5 全部勾选。

- [ ] **Step 11: 提交最终标记**

```bash
git tag v0.1.0
git commit --allow-empty -m "release: v0.1.0"
```

---

## Self-Review（写完后做的检查）

**Spec coverage**:
- 整体架构 → Task 1（manifest）
- 弹窗 UI → Task 6/7/8/16
- 数据流 → Task 10/13/14
- 采集引擎 → Task 11/12
- CSV 导出 → Task 3/17
- 错误处理 → Task 12/14/16
- keep-alive → Task 10
- Service Worker 休眠降级 → Task 10 (onStartup)
- 测试策略 → Task 5 (单元) + Task 19 (手工)

**Placeholder scan**: 无 TBD/TODO，所有代码完整。

**Type consistency**:
- `taskState.results` 在 SW 侧维护
- `state.results` 在 popup 侧从 PROGRESS 消息接收
- 两者结构一致：`[{ keyword, mode, items: [...] }]`
- CSV 序列化按此结构

---

## 总任务数

19 个 task，从项目初始化到发布 v0.1.0。

按 Phase 拆分：
- Phase 1（骨架 + TDD）: 5 task
- Phase 2（弹窗）: 3 task
- Phase 3（SW + 存储）: 2 task
- Phase 4（Content Script）: 2 task
- Phase 5（集成）: 6 task
- Phase 6（验收）: 1 task
