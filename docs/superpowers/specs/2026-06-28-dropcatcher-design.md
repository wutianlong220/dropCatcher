# dropCatcher Design Spec

**日期**: 2026-06-28
**类型**: 技术设计文档（Design Spec）
**关联文档**: [PRD](../../prd/2026-06-28-dropcatcher-prd.md)

---

## 0. 项目背景

> 完整产品视角见 [PRD](../../prd/2026-06-28-dropcatcher-prd.md)

**问题**：手动在谷歌采集下拉词、相关搜索、PAA，效率低，100 个词要 1-2 小时。

**方案**：Chrome 扩展，模拟用户输入、抓 DOM、导出 CSV。

**核心约束**：
- 零框架，原生 JS + Manifest V3
- 仅桌面 Chrome，不上架 Web Store
- 仅中文 UI
- 失败时简单一致（不掩盖问题）

---

## 1. 整体架构

### 1.1 文件结构

```
dropCatcher/
├── manifest.json              # 扩展清单（Manifest V3）
├── popup/
│   ├── popup.html             # 弹窗页面
│   ├── popup.css              # 弹窗样式
│   └── popup.js               # 弹窗逻辑
├── background/
│   └── service-worker.js      # Service Worker（后台调度）
├── content/
│   ├── google.js              # 注入到 google.com 的脚本
│   └── selectors.js           # DOM 选择器集中管理
├── lib/
│   ├── csv.js                 # CSV 序列化
│   ├── normalize.js           # 关键词归一化
│   ├── validate.js            # 输入校验
│   ├── queue.js               # BFS 队列管理
│   └── storage.js             # Chrome Storage 封装
├── icons/
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
└── docs/
    ├── prd/
    │   └── 2026-06-28-dropcatcher-prd.md
    └── superpowers/
        └── specs/
            └── 2026-06-28-dropcatcher-design.md
```

### 1.2 模块边界

| 文件 | 职责 | 不做什么 |
|------|------|----------|
| `popup.js` | 收集用户输入、发任务、显示进度 | 不直接抓 DOM |
| `service-worker.js` | 接收任务、调度、转发消息、持久化 | 不操作页面 |
| `content/google.js` | 模拟输入、抓 DOM、返回结果 | 不知道任务是什么 |
| `content/selectors.js` | 集中所有 DOM 选择器 | 不知道采集逻辑 |
| `lib/csv.js` | 内存数据转 CSV 字符串 | 不知道数据从哪来 |
| `lib/normalize.js` | 关键词归一化（小写、去空白） | 不知道去重逻辑 |
| `lib/validate.js` | 弹窗输入校验 | 不知道 UI |
| `lib/queue.js` | BFS 队列、去重 visited 集合 | 不知道怎么处理关键词 |
| `lib/storage.js` | 读写 Chrome Storage | 不知道存什么数据 |

### 1.3 通信链

```
┌─────────┐    chrome.runtime.sendMessage    ┌──────────┐
│  Popup  │ ───────────────────────────────► │ Service  │
│         │ ◄─────────────────────────────── │  Worker  │
└─────────┘    进度 / 完成 / 错误事件        └────┬─────┘
                                                   │ chrome.tabs.sendMessage
                                                   ▼
                                            ┌──────────┐
                                            │ Content  │
                                            │  Script  │
                                            └──────────┘
```

**所有跨上下文通信都走 `chrome.runtime.sendMessage` / `chrome.tabs.sendMessage`**，无共享全局变量、无直接函数调用。

---

## 2. 弹窗 UI

### 2.1 弹窗尺寸

- 宽 **380px**，高自适应（最高 500px，超出滚动）
- 纯 HTML + CSS（Flexbox 布局），无 UI 框架

### 2.2 字段布局

#### IDLE 状态

```
┌────────────────────────────────────────────┐
│  dropCatcher                               │
├────────────────────────────────────────────┤
│                                            │
│  关键词（每行一个）                        │
│  ┌──────────────────────────────────────┐  │
│  │ seo tools                            │  │
│  │ best running shoes                   │  │
│  │ how to learn piano                   │  │
│  │                                      │  │
│  └──────────────────────────────────────┘  │
│  3 个关键词                       [清空]    │
│                                            │
│  采集模式                                  │
│   ○ 仅下拉词     深度 [ 3 ]  间隔 [ 2 ] 秒│
│   ● 仅相关搜索            间隔 [ 3 ] 秒   │
│   ○ 仅 PAA                间隔 [ 5 ] 秒   │
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │           开始采集                    │  │
│  └──────────────────────────────────────┘  │
│                                            │
└────────────────────────────────────────────┘
```

**字段说明**：
- 关键词输入：多行 textarea
- 关键词清空：点"清空"按钮
- 采集模式：3 个单选 radio（**不组合**）
- 深度字段：**仅"仅下拉词"模式显示**，范围 1-3，默认 3
- 间隔字段：每个模式独立，默认 2/3/5 秒，范围 1-30
- 开始采集：主按钮

#### RUNNING 状态

```
┌────────────────────────────────────────────┐
│  dropCatcher                         [✕]   │
├────────────────────────────────────────────┤
│                                            │
│  正在采集                                  │
│  深度模式：已访问 23 / 队列 47 · 深度 2/3  │
│  普通模式：正在 2/3 · 当前 seo tools       │
│                                            │
│  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░  67%              │
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │             停止采集                  │  │
│  └──────────────────────────────────────┘  │
│                                            │
└────────────────────────────────────────────┘
```

#### DONE 状态

```
┌────────────────────────────────────────────┐
│  dropCatcher                               │
├────────────────────────────────────────────┤
│                                            │
│  ✓ 采集完成                                │
│                                            │
│  3 个关键词，共 47 条下拉词                │
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │           下载 CSV                    │  │
│  └──────────────────────────────────────┘  │
│                                            │
│  [查看结果]  [重新采集]                    │
│                                            │
└────────────────────────────────────────────┘
```

#### STOPPED 状态（用户主动停止，**保留数据**）

```
┌────────────────────────────────────────────┐
│  dropCatcher                               │
├────────────────────────────────────────────┤
│                                            │
│  ⏹ 已停止                                  │
│                                            │
│  3 个关键词，共 23 条下拉词                │
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │           下载 CSV                    │  │
│  └──────────────────────────────────────┘  │
│                                            │
│  [重新采集]                                │
│                                            │
└────────────────────────────────────────────┘
```

#### ERROR 状态（系统错误，**丢弃数据**）

```
┌────────────────────────────────────────────┐
│  dropCatcher                               │
├────────────────────────────────────────────┤
│                                            │
│  ✕ 采集中断                                │
│                                            │
│  谷歌要求验证（reCAPTCHA）                 │
│  本次未保留任何结果                        │
│                                            │
│           [重新采集]                       │
│                                            │
└────────────────────────────────────────────┘
```

### 2.3 状态机

```
   IDLE ──(点开始)──► RUNNING ──(完成)──► DONE
    ▲                    │                    │
    │                    ▼                    │
    └──────(点停止)──── STOPPED ◄──────(异常)─┘
                          │
                          ▼
                       ERROR（系统错误，丢弃数据）
```

- **IDLE**：默认状态，显示输入表单
- **RUNNING**：锁定表单、显示进度
- **DONE**：显示结果统计 + 下载按钮
- **STOPPED**：用户主动停止，**保留数据** + 下载按钮
- **ERROR**：系统错误，**丢弃数据** + 重新采集按钮

### 2.4 字段默认值

| 字段 | 默认值 | 范围 |
|------|--------|------|
| 搜索建议词间隔 | 2 秒 | 1-30 |
| 相关搜索间隔 | 3 秒 | 1-30 |
| PAA 间隔 | 5 秒 | 1-30 |
| 深度 | 3 | 1-3 |
| 默认勾选模式 | "仅相关搜索" | — |

---

## 3. 数据流

### 3.1 消息协议

#### 弹窗 → Service Worker

```js
// 开始任务
{
  type: "START_TASK",
  payload: {
    keywords: ["seo tools"],
    mode: "suggestion",      // "suggestion" | "related" | "paa"
    intervalSec: 2,
    maxDepth: 3              // 仅 suggestion 模式有意义
  }
}

// 用户主动停止
{ type: "STOP_TASK" }

// 下载 CSV
{ type: "DOWNLOAD_CSV" }

// 重新采集（清空状态）
{ type: "RESET" }
```

#### Service Worker → 弹窗

```js
// 进度更新
{
  type: "PROGRESS",
  payload: {
    current: "depth" | "flat",  // 进度模式
    flat: { index: 2, total: 3, currentKeyword: "seo tools", lastCount: 8 },
    depth: { visited: 23, queueSize: 47, currentDepth: 2, maxDepth: 3, currentKeyword: "A1.2" }
  }
}

// 完成
{ type: "DONE", payload: { mode, results } }

// 用户主动停止
{ type: "STOPPED", payload: { mode, results } }

// 系统错误
{ type: "ERROR", payload: { reason: "recaptcha" | "tab_closed" | "timeout" | "selector_missing" | "network_error" | "sw_sleep" } }
```

#### Service Worker → content script

```js
{ type: "CRAWL", payload: { keyword, mode } }
{ type: "STOP" }
```

#### content script → Service Worker

```js
{ type: "READY" }
{ type: "RESULT", payload: { keyword, mode, items: [...] } }
{ type: "ERROR", payload: { reason } }
```

### 3.2 任务状态对象

```js
{
  status: "RUNNING",          // IDLE | RUNNING | DONE | STOPPED | ERROR
  tabId: 123,
  mode: "suggestion",         // "suggestion" | "related" | "paa"
  intervalSec: 2,
  maxDepth: 3,                // 仅 suggestion 模式生效

  // 队列：每项带深度
  queue: [
    { keyword: "seo tools", depth: 0 },
    { keyword: "seo tools free", depth: 1 },
    ...
  ],

  // 已访问集合（去重）
  visited: Set(["seo tools", "seo tools free", ...]),

  // 已完成结果
  results: [
    { keyword: "seo tools", mode: "suggestion", items: ["seo tools free", ...] },
    ...
  ],

  // 终止原因
  stopReason: null            // "user" | "error" | null
}
```

### 3.3 BFS 主循环

```
START_TASK 到达
  ↓
初始化：
  queue = [{ keyword: input, depth: 0 } for input in keywords]
  visited = Set(keywords 归一化)
  results = []
  status = "RUNNING"
  startKeepAlive()  // 20 秒一次自发自收消息
  ↓
打开 google.com 标签页
  ↓
等 content script READY
  ↓
┌─ 循环 ──────────────────────────────────────────────┐
│ while queue not empty:                              │
│   if stopReason != null: break                      │
│   if not isTabAlive(tabId): break                   │
│                                                     │
│   item = queue.shift()                              │
│   if item.depth > maxDepth: continue                │
│                                                     │
│   发送 CRAWL(item.keyword, mode) 给 content script │
│   等 RESULT 或 ERROR 或 timeout (10s)               │
│                                                     │
│   if RESULT:                                        │
│     results.push({ keyword: item.keyword,           │
│                     mode, items: result.items })   │
│     if mode == "suggestion" and item.depth < maxDepth:│
│       for child in result.items:                    │
│         norm = normalize(child)                     │
│         if norm not in visited:                     │
│           visited.add(norm)                         │
│           queue.push({ keyword: child, depth: item.depth + 1 })
│     转发 PROGRESS（节流 1 秒）                      │
│     等 intervalSec 秒（期间检测标签页）             │
│                                                     │
│   if ERROR / timeout / tab_closed:                  │
│     stopReason = "error"                            │
│     break                                           │
└─────────────────────────────────────────────────────┘
  ↓
stopKeepAlive()
  ↓
if stopReason == "user":
  status = "STOPPED"
  发 STOPPED (with results)
elif stopReason == "error":
  status = "ERROR"
  results = []  // 丢弃
  发 ERROR (with reason)
else:
  status = "DONE"
  发 DONE (with results)
```

**关键 BFS 逻辑**：
- 队列用 `shift()`（BFS 风格）
- 每处理一个节点，把她的下拉词加入队列尾部
- visited 在**入队时**检查/添加（提前去重）
- 节点 depth > maxDepth 时不入队

### 3.4 Service Worker Keep-Alive

```js
let keepAliveTimer = null;

function startKeepAlive() {
  keepAliveTimer = setInterval(() => {
    chrome.runtime.sendMessage({ type: 'KEEP_ALIVE' });
  }, 20000);  // 20 秒一次
}

function stopKeepAlive() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}
```

**为什么 20 秒**：
- Chrome 杀 SW 阈值约 30 秒空闲
- 20 秒 < 30 秒，**绝对安全**
- 用户间隔最大 30 秒，keep-alive 期间内必触发

### 3.5 关键设计决策

| 决策 | 做法 | 理由 |
|------|------|------|
| 队列实现 | JS 数组 + `shift()` | 任务量可控，性能足够 |
| 深度遍历 | BFS | 用户能快速看到第一层结果 |
| visited 时机 | 入队时检查/添加 | 提前去重，节省处理 |
| 间隔控制 | Service Worker 侧 | content script 简单 |
| 任务状态 | Chrome Storage 持久化 | SW 极端休眠时降级处理 |
| 标签页 | 不复用、每次新建 | 简单、避免状态污染 |
| 标签页完成 | **不自动关** | 避免误关用户标签 |
| 错误超时 | 10 秒 | 平衡耐心等和及时止损 |
| 进度节流 | 1 秒一次 | 避免 UI 卡顿 |
| SW 休眠降级 | 标记 ERROR, reason="sw_sleep" | 不会发生（keep-alive 保证） |

---

## 4. 采集引擎

### 4.1 content script 总体结构

#### 注入目标

匹配 URL：`*://www.google.com/*`

#### 状态机

```
LOADED → READY → CRAWLING → RESULT_READY → READY → ...
              ↑                              ↓
              └──── STOP / ERROR ────────────┘
```

#### 消息处理

```js
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    case "CRAWL": handleCrawl(msg.payload); break;
    case "STOP":  handleStop(); break;
  }
  return true;
});
```

### 4.2 三种模式的实现

#### 模式 1：仅下拉词（suggestion）

```js
async function crawlSuggestions(keyword) {
  const box = await waitForSearchBox();
  if (!box) throw new SelectorMissingError('search_box');

  clearSearchBox(box);
  setSearchBoxValue(box, keyword);

  const items = await waitForSuggestions(box);
  return items;  // 字符串数组，无下拉词时返回 []
}
```

#### 模式 2：仅相关搜索（related）

```js
async function crawlRelated(keyword) {
  const box = await waitForSearchBox();
  if (!box) throw new SelectorMissingError('search_box');

  setSearchBoxValue(box, keyword);
  await submitSearch(box);  // 按回车

  await waitForSearchResults();
  window.scrollTo(0, document.body.scrollHeight);

  const container = findRelatedSearchesContainer();
  if (!container) throw new SelectorMissingError('related_container');

  return extractRelatedItems(container);
}
```

#### 模式 3：仅 PAA

```js
async function crawlPAA(keyword) {
  const box = await waitForSearchBox();
  if (!box) throw new SelectorMissingError('search_box');

  setSearchBoxValue(box, keyword);
  await submitSearch(box);

  await waitForSearchResults();

  const container = findPAAContainer();
  if (!container) throw new SelectorMissingError('paa_container');

  // 只抓问题，不抓答案
  return extractPAAQuestions(container);
}
```

### 4.3 鲁棒性保障

#### 超时机制

```js
const CRAWL_TIMEOUT_MS = 10000;

async function handleCrawl(payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), CRAWL_TIMEOUT_MS);
    doCrawl(payload).then(
      result => { clearTimeout(timer); resolve(result); },
      error  => { clearTimeout(timer); reject(error); }
    );
  });
}
```

#### reCAPTCHA 检测

```js
function isCaptchaPresent() {
  return !!document.querySelector('iframe[src*="recaptcha"]')
      || !!document.querySelector('#captcha-form')
      || document.title.includes('Before you continue')
      || !!document.querySelector('[data-captcha]');
}
```

**检测时机**：每个 await 后检查一次。

#### 用户主动停止

```js
let stopRequested = false;

function handleStop() {
  stopRequested = true;
}

async function doCrawl(payload) {
  if (stopRequested) throw new Error("user_stop");
  // 每个 await 之后检查
  // ...
}
```

### 4.4 谷歌改版应对

- 用户报告"插件坏了" → 维护者打开开发者工具
- 查新选择器 → 更新 `content/selectors.js`
- 发新版本
- **不做**：自动适配、DOM 反向工程

### 4.5 关键 DOM 操作细节

#### 4.5.1 搜索框识别

```js
const SEARCH_BOX_SELECTORS = [
  'textarea[name="q"]',     // 2023+ 主版本
  'input[name="q"]',        // 旧版兜底
];

function findSearchBox() {
  for (const sel of SEARCH_BOX_SELECTORS) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}
```

**真实标签（2024+ 中文谷歌）**：
```html
<textarea jsname="yZiJbe" class="gLFyf" aria-controls="Alh6id"
          aria-owns="Alh6id" name="q" role="combobox" ...></textarea>
```

**不能用的属性**：
- `id="APjFqb"`：每次访问变
- `class="gLFyf"`：改版就变
- `jsname="yZiJbe"`：会变
- `aria-label="搜索"`：被本地化
- `title="Google 搜索"`：被本地化
- `data-ved`：每次唯一

#### 4.5.2 等待搜索框出现

```js
async function waitForSearchBox(timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const box = findSearchBox();
    if (box) return box;
    await new Promise(r => setTimeout(r, 100));
  }
  return null;
}
```

5 秒内等不到 → 报 `selector_missing` 错误。

#### 4.5.3 触发下拉词

```js
function setSearchBoxValue(box, value) {
  box.focus();
  box.value = value;
  box.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertText',
    data: value
  }));
}
```

**为什么用 InputEvent**：
- 谷歌用 `event.inputType` 判断是程序设置还是用户输入
- `InputEvent` 模拟更接近真实输入

#### 4.5.4 清空输入框

```js
function clearSearchBox(box) {
  box.value = '';
  box.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    cancelable: true,
    inputType: 'deleteContent'
  }));
}
```

#### 4.5.5 通过 aria-controls 找下拉框容器

```js
function getSuggestionContainer(box) {
  const listId = box.getAttribute('aria-controls')
              || box.getAttribute('aria-owns');
  return listId ? document.getElementById(listId) : null;
}
```

**为什么鲁棒**：
- `aria-controls` 是 WAI-ARIA 标准
- ID 本身会变（"Alh6id" → 下次可能是别的）
- 但 **aria 关联关系不变**

#### 4.5.6 抓取下拉词

```js
function extractSuggestionItems(container) {
  return Array.from(container.querySelectorAll('[role="option"]'))
    .map(el => el.textContent.trim())
    .filter(Boolean);
}
```

**`role="option"`**：WAI-ARIA 标准，谷歌必须遵守。

#### 4.5.7 等待下拉词出现

```js
async function waitForSuggestions(box, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const container = getSuggestionContainer(box);
    if (container) {
      const items = container.querySelectorAll('[role="option"]');
      if (items.length > 0) return Array.from(items);
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return [];  // 超时返回空数组（不算错）
}
```

3 秒等不到 → 返回 `[]`（"无下拉词"是合理结果，不报错）。

#### 4.5.8 稳定性分析总结

| 锚点 | 稳定性 | 用法 |
|------|--------|------|
| `name="q"` | ⭐⭐⭐⭐⭐ | 搜索框主选择器 |
| `aria-controls` | ⭐⭐⭐⭐⭐ | 关联下拉框容器 |
| `role="option"` | ⭐⭐⭐⭐⭐ | 下拉词元素选择器 |
| `class` / `id` / `jsname` / `data-ved` | ⭐ | 绝不用 |
| `aria-label` / `title` | ⭐⭐ | 绝不用（本地化） |

---

## 5. CSV 导出

### 5.1 字段定义

```csv
keyword,type,value,position
"seo tools","suggestion","seo tools free",1
"seo tools","suggestion","seo tools 2026",2
"seo tools","related","best seo tools",1
"seo tools","paa","what is seo",1
```

| 字段 | 类型 | 含义 |
|------|------|------|
| `keyword` | string | 触发本次采样的来源关键词 |
| `type` | enum | `suggestion` / `related` / `paa` |
| `value` | string | 抓到的词或问题 |
| `position` | number | 在该类型中的排名（从 1 开始） |

### 5.2 序列化规则

```js
function escapeCSV(value) {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function toCSV(rows) {
  const header = 'keyword,type,value,position';
  const body = rows.map(r =>
    [r.keyword, r.type, r.value, r.position]
      .map(escapeCSV)
      .join(',')
  ).join('\n');
  return header + '\n' + body;
}
```

### 5.3 文件名规则

```
dropcatcher_{mode}_{YYYYMMDD}_{HHmmss}.csv
```

示例：
- `dropcatcher_suggestion_20260628_143000.csv`
- `dropcatcher_related_20260628_143000.csv`
- `dropcatcher_paa_20260628_143000.csv`

### 5.4 编码

**强制 UTF-8 with BOM**：

```js
const BOM = '\uFEFF';
const csvContent = BOM + toCSV(rows);
```

**为什么加 BOM**：Excel for Windows 默认 GBK 打开 UTF-8 CSV 会乱码，BOM 告诉 Excel "这是 UTF-8"。

### 5.5 下载机制

```js
function downloadCSV(csvContent, filename) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  chrome.downloads.download({
    url: url,
    filename: filename,
    saveAs: true
  });
}
```

**关键点**：
- `saveAs: true`：让用户选保存位置
- 用 `Blob` 而非 `data:` URL（更稳）
- 用完 `URL.revokeObjectURL(url)` 释放内存

### 5.6 空结果

如果某次采集完全没抓到：
- **仍然生成 CSV**（只有表头）
- DONE 状态显示"0 条结果"

---

## 6. 错误处理

### 6.1 错误类型

| 错误 | 触发场景 | reason 字段 |
|------|----------|-------------|
| `user_stop` | 用户点"停止" | — |
| `recaptcha` | 谷歌弹 reCAPTCHA | `recaptcha` |
| `tab_closed` | 谷歌标签页被关 | `tab_closed` |
| `timeout` | content script 10s 无响应 | `timeout` |
| `selector_missing` | 找不到搜索框/下拉框 | `selector_missing` |
| `network_error` | AJAX 失败 | `network_error` |
| `sw_sleep` | Service Worker 极端休眠 | `sw_sleep` |
| `empty_keyword` | 用户提交空关键词列表 | — |
| `invalid_interval` | 间隔不在 1-30 | — |

### 6.2 行为汇总

| 触发 | 状态 | 已采数据 | UI 显示 |
|------|------|----------|---------|
| 用户主动停止 | STOPPED | 保留 | "⏹ 已停止 · X 条" + 下载按钮 |
| reCAPTCHA | ERROR | 丢弃 | "✕ 谷歌要求验证" + 重新采集 |
| 标签页关闭 | ERROR | 丢弃 | "✕ 标签页已关闭" + 重新采集 |
| 超时 | ERROR | 丢弃 | "✕ 谷歌响应超时" + 重新采集 |
| 选择器失败 | ERROR | 丢弃 | "✕ 谷歌页面结构变化" + 重新采集 |
| 网络错误 | ERROR | 丢弃 | "✕ 网络异常" + 重新采集 |
| SW 极端休眠 | ERROR | 丢弃 | "✕ 浏览器优化导致中断" + 重新采集 |
| 空关键词 | 不启动 | — | 红字提示 |
| 间隔非法 | 不启动 | — | 红字提示 |

### 6.3 错误检测实现

#### reCAPTCHA 检测

```js
function isCaptchaPresent() {
  return !!document.querySelector('iframe[src*="recaptcha"]')
      || !!document.querySelector('#captcha-form')
      || document.title.includes('Before you continue')
      || !!document.querySelector('[data-captcha]');
}
```

#### 标签页存活检测

```js
async function isTabAlive(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab && tab.url && tab.url.includes('google.com');
  } catch {
    return false;
  }
}
```

#### SW 极端休眠兜底

```js
chrome.runtime.onStartup.addListener(async () => {
  const { taskState } = await chrome.storage.local.get('taskState');
  if (taskState?.status === 'RUNNING') {
    await chrome.storage.local.set({
      taskState: {
        ...taskState,
        status: 'ERROR',
        reason: 'sw_sleep'
      }
    });
  }
});
```

### 6.4 错误日志

**策略**：错误时打 `console.error`，不存 Chrome Storage。

```js
function logError(reason, context) {
  console.error('[dropCatcher]', reason, context);
}
```

### 6.5 弹窗输入校验

```js
function validateInputs(keywords, intervals) {
  if (keywords.length === 0) {
    return { ok: false, message: '请至少输入一个关键词' };
  }
  for (const [name, val] of Object.entries(intervals)) {
    if (val < 1 || val > 30 || !Number.isInteger(val)) {
      return { ok: false, message: `${name} 间隔必须是 1-30 之间的整数` };
    }
  }
  return { ok: true };
}
```

**校验时机**：点"开始采集"按钮时。

---

## 7. 测试策略

### 7.1 核心原则

- **关键路径 > 覆盖率**：重点测用户真实流程
- **真实环境 > mock**：选择器必须真实谷歌页面上验证
- **手工验收 + 单元测试**：纯函数单测，UI 流程手工

### 7.2 单元测试（Vitest）

**仅测纯函数**：

```js
// lib/normalize.js
normalize("SEO Tools")     === "seo tools"
normalize("seo  tools")    === "seo tools"
normalize("  SEO Tools  ") === "seo tools"
normalize("")              === ""

// lib/csv.js
escapeCSV("a,b")           === '"a,b"'
escapeCSV('he said "hi"')  === '"he said ""hi"""'
escapeCSV("plain")         === "plain"

// lib/validate.js
validateInputs([], {})                       === { ok: false, ... }
validateInputs(["a"], {suggestion: 3})       === { ok: true }
validateInputs(["a"], {suggestion: 0})       === { ok: false, ... }
validateInputs(["a"], {suggestion: 31})      === { ok: false, ... }
```

**不单测**：content script、Service Worker、弹窗（依赖真实环境）。

### 7.3 集成测试（手工清单）

#### 基础功能
- [ ] 加载扩展，开发模式无报错
- [ ] 弹窗打开正常
- [ ] 关键词粘贴、实时计数
- [ ] 清空按钮
- [ ] 间隔校验（0、31、2.5、abc 应红字）
- [ ] 空关键词提示

#### 仅下拉词模式
- [ ] 选中后深度字段出现
- [ ] 打开谷歌首页标签页
- [ ] 下拉词出现并抓取
- [ ] 关键词依次处理
- [ ] CSV 下载、Excel 能打开
- [ ] CSV 4 列格式正确

#### 仅相关搜索模式
- [ ] 深度字段不出现
- [ ] 进结果页、抓相关搜索
- [ ] CSV type="related"

#### 仅 PAA 模式
- [ ] 深度字段不出现
- [ ] 抓 PAA 问题（不抓答案）
- [ ] CSV type="paa"

#### 深度模式
- [ ] 深度=1 仅采 1 层
- [ ] 深度=3 采到第三层并停
- [ ] 去重生效（"SEO tools" 和 "seo tools" 不重复）
- [ ] visited 集合工作正常

#### 用户主动停止
- [ ] 采集中点停止
- [ ] 状态 STOPPED
- [ ] 显示已采条数
- [ ] 下载按钮可用
- [ ] CSV 是已采的，不是全部也不是空

#### 系统错误
- [ ] reCAPTCHA 触发 → ERROR + 正确文案
- [ ] 标签页关闭 → ERROR + 正确文案
- [ ] 超时 → ERROR + 正确文案
- [ ] CSV 不能下载

#### 跨地区
- [ ] google.com 工作
- [ ] google.com.hk 工作
- [ ] google.co.jp 工作（如果能访问）

#### 边界条件
- [ ] 单个关键词
- [ ] 100+ 关键词（验证 keep-alive）
- [ ] 中文关键词
- [ ] 特殊字符关键词
- [ ] 长关键词（100+ 字符）

#### UI 视觉
- [ ] 380px 弹窗宽度无溢出
- [ ] 中文 UI 无错别字
- [ ] 状态切换流畅
- [ ] 进度条动画流畅

### 7.4 DOM 选择器验证

在 Console 验证：

```js
document.querySelector('textarea[name="q"]')  // 应返回元素
document.querySelector('textarea[name="q"]').getAttribute('aria-controls')  // 应返回下拉框 ID
document.getElementById(thatId).querySelectorAll('[role="option"]').length  // 应 > 0
```

**3 个地区子域都要验证**。

### 7.5 发布前验收

- [ ] 单元测试 100% 通过
- [ ] 手工测试全部通过
- [ ] DOM 选择器在 3 个地区都有效
- [ ] CSV 在 Excel for Windows / Mac / Numbers 正确打开
- [ ] 中文 UI 无错别字
- [ ] 380px 弹窗宽度无溢出
- [ ] 用户停止能下载 CSV
- [ ] 系统错误不下载 CSV
- [ ] keep-alive 验证：100 个词任务不中断

### 7.6 长期维护

- 用户报告"插件坏了" → 维护者更新 `content/selectors.js`
- 发新版本
- **不做**：自动适配、DOM 反向工程

---

## 8. 所有决策汇总

| 决策点 | 决策 |
|--------|------|
| 技术栈 | Manifest V3 + 原生 JS（无框架） |
| 架构 | Popup / Service Worker / Content Script 三方 |
| 通信 | chrome.runtime/tabs.sendMessage |
| 弹窗尺寸 | 380px |
| 状态机 | 5 态：IDLE / RUNNING / DONE / STOPPED / ERROR |
| 采集模式 | 3 个单选（不组合） |
| 间隔 | 每个模式独立 1-30 秒 |
| 深度 | 范围 1-3，默认 3 |
| 词数上限 | 不限 |
| 去重 | 归一化文本 + visited 集合 |
| 队列策略 | BFS |
| 用户主动停止 | 保留数据 + 可下载 |
| 系统错误 | 丢弃数据 + 不下载 |
| 进度展示 | 深度模式 vs 普通模式两种 |
| 进度节流 | 1 秒一次 |
| SW keep-alive | 20 秒一次自发自收 |
| DOM 锚点 | name="q"、aria-controls、role="option" |
| CSV 字段 | keyword, type, value, position |
| CSV 编码 | UTF-8 + BOM |
| CSV 文件名 | dropcatcher_{mode}_{YYYYMMDD}_{HHmmss}.csv |
| 空结果 | 仍生成 CSV（只有表头） |
| 错误日志 | console.error（不存存储） |
| 测试框架 | Vitest（仅单测纯函数） |
| 集成测试 | 手工（清单驱动） |
| UI 语言 | 仅中文 |
| 目标浏览器 | 桌面 Chrome |
| 分发方式 | 本地加载，不上 Web Store |
