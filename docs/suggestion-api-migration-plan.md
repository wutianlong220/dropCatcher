# Suggestion 模式迁移到 Google 建议 API 的实施方案

> **实施状态：✅ 已完成（2026-07-11）**
>
> 根因（经真机诊断确认）：2026 年谷歌搜索框下拉已由 Chrome 本地 AI 生成，真实建议、个人历史搜索、实体卡片**混排进同一无标记的 `role="option"` 容器**，且不再发 `complete/search` 请求。任何"靠 DOM 标记/输入模拟区分历史"的方案都已失效——这是当初计划里"修复路径不可行"的实证。
>
> **实际落地与本文档原计划的差异：**
> - **端点**：用 `https://www.google.com/complete/search`（而非 `suggestqueries.google.com`）。原因：前者已被 `manifest.json` 现有 `host_permissions`（`*://www.google.com/*`）覆盖，**无需改 manifest**；curl + VPN 验证两者都可达，选前者零 manifest 改动。
> - **错误码**：用 `api_fetch_failed`（popup 已加对应中文文案："下拉词接口请求失败。请确认 VPN 已开启…"），而非原计划的 `network_error`。
> - **新增文件**：`lib/suggest-api.js`（fetch + 解析，含 JSON/JSONP 双格式兼容），测试为 `tests/suggest-api.test.js`（6 用例全过）。
> - **改动面**：`background/service-worker.js`（import + `startTask` 仅 non-suggestion 开标签 + `processNextKeyword` 增加 suggestion→API 分支并守卫标签页检查）、`popup/*`（suggestion 模式加"需 VPN"提示 + 错误文案）。`content/google.js` 的 `crawlSuggestions` 保留但 suggestion 模式不再调用；related/PAA 完全不变。
> - **网络前置**：中国直连被墙，**必须保持 VPN 开启**（扩展请求走 Chrome 网络栈=走系统/VPN 代理）。原风险表"被墙=高"在用户有 VPN 的前提下已降级为"低"。

## 背景与问题

### 当前实现
`suggestion` 模式通过 content script 在 google.com 搜索框中模拟输入关键词，然后读取下拉框 DOM 抓取建议词。

### 暴露的问题
1. **数据污染**：从第二个关键词开始，下拉框返回的不是目标关键词的建议，而是用户的历史搜索词 + 上一个关键词残留建议的拼接。
2. **根因**：content script 用 `box.value = x` + 一次合成 `input` 事件无法触发谷歌搜索框的 React 状态更新和建议请求逻辑。手动键盘输入是逐字符的 `keydown → input → keyup` 序列，扩展无法完美模拟。
3. **修复路径不可行**：尝试过 native setter、blur 重聚焦、两阶段等待下拉框刷新，均未解决问题。继续在 DOM 上模拟输入是和谷歌的 React 组件 + 反自动化机制做对抗，不可持续。

### 核心目标
- 采集 `seo` 和 `ak` 两个关键词的深度 3 下拉词
- 导出干净的 CSV，不含历史搜索污染
- 不再依赖 google.com 页面 DOM 结构

## 方案概述

将 `suggestion` 模式从「content script 操作 DOM」改为「service worker 直接调用 Google 公开建议 API」。

### API 端点

```
https://suggestqueries.google.com/complete/search?client=firefox&q={keyword}
```

- **公开端点**：火狐浏览器全球几亿用户每次输入都请求它
- **无需认证**：无 API key、无身份验证
- **返回格式**：JSON 数组 `["keyword", ["suggestion1", "suggestion2", ...]]`
- **不会污染**：返回的就是纯建议词，不带任何用户历史

### 影响范围
- ✅ 修改：`manifest.json`、`background/service-worker.js`
- ✅ 新增：`tests/api.test.js`
- ❌ 不动：`content/google.js`、`content/selectors.js`、`popup/*`、`lib/*`
- ❌ 不删除：`content/google.js` 中的 `crawlSuggestions`（保留作为 related/paa 模式的基础，且可作为 API 失效时的回退）

## 详细步骤

### 第 0 步：验证 API 可达性（前置条件）

不动代码，先用 curl 验证本地能否访问 API：

```bash
curl 'https://suggestqueries.google.com/complete/search?client=firefox&q=ak'
```

**预期响应**：
```json
["ak",["akron university","akita","akon","akshay kumar","akinator","akihabara","akshare","akira","奥克兰","university of auckland"]]
```

**决策点**：
- 通 → 继续后续步骤
- 不通（被墙/超时）→ 方案不可行，停止；回到方案 1（逐字符输入）

### 第 1 步：修改 `manifest.json`

在 `host_permissions` 加一行：

```json
"host_permissions": [
  "*://www.google.com/*",
  "*://suggestqueries.google.com/*"
]
```

**原因**：MV3 强制要求跨域 fetch 必须声明 host_permissions，否则被 CORS 拦截。

### 第 2 步：在 `service-worker.js` 新增 fetch 函数

```js
async function fetchSuggestionsFromAPI(keyword) {
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(keyword)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('network_error');
  const data = await res.json();
  // API 返回格式：["keyword", ["suggestion1", "suggestion2", ...]]
  return Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
}
```

**容错点**：
- `res.ok` 为 false → 抛 `network_error`
- 返回的 JSON 格式异常 → 返回空数组
- 空数组 → 由上层 `handleResult` 正常处理（写入空结果）

### 第 3 步：修改 `processNextKeyword` 主循环

新增 `suggestion` 分支走 API，其他模式保留原 content script 路径：

```js
async function processNextKeyword() {
  // ... 原有的队列空检查、stopReason 检查 ...

  // suggestion 模式走 API，无需 content script
  if (taskState.mode === 'suggestion') {
    // 不需要 tab 存活检查（API 不依赖页面）
    const item = taskState.queue.shift();
    taskState.lastProcessedDepth = item.depth;
    try {
      const items = await fetchSuggestionsFromAPI(item.keyword);
      handleResult({ keyword: item.keyword, mode: 'suggestion', items });
    } catch (e) {
      console.error('[dropCatcher] fetchSuggestionsFromAPI failed:', e.message);
      handleCSError('network_error');
    }
    return;
  }

  // 以下是 related / paa 模式的原 content script 路径
  // ... 原有的 tab 存活检查、tabs.sendMessage ...
}
```

**关键变化**：
- suggestion 模式跳过 `chrome.tabs.get` 存活检查
- suggestion 模式跳过 `chrome.tabs.sendMessage`
- 错误统一走 `handleCSError`，错误码 `network_error`（popup 已有对应文案）

### 第 4 步：suggestion 模式不再开 google 标签页

修改 `startTask`：

```js
async function startTask(payload) {
  taskState = { ... };  // 原样
  taskState.queue.init(payload.keywords);
  startKeepAlive();

  // 只有 related/paa 需要 content script 注入到 google 标签页
  // suggestion 走 API，不需要标签页
  if (taskState.mode !== 'suggestion') {
    const tab = await findOrCreateGoogleTab();
    taskState.tabId = tab.id;
    await waitForTabReady(tab.id);
  }

  await persistState();
  startProcessingLoop();
  notifyPopup({ type: 'PROGRESS', payload: makeProgressPayload() });
}
```

**好处**：
- 不再开 google 标签页
- 彻底消除「标签页被关闭」误判
- 节省资源、不会被谷歌检测为自动化页面操作

### 第 5 步：新增单元测试 `tests/api.test.js`

测试覆盖：
1. **正常响应解析**：mock fetch 返回 `["ak", ["akron", "akita"]]`，验证函数返回 `["akron", "akita"]`
2. **空关键词**：验证 URL 编码正确
3. **网络错误**：mock fetch 抛错，验证抛 `network_error`
4. **HTTP 非 200**：mock fetch 返回 500，验证抛 `network_error`
5. **格式异常**：mock fetch 返回 `{}`，验证返回空数组不抛错

测试用 vitest mock `global.fetch`。

### 第 6 步：实测验证

**单元测试**：
```bash
npx vitest run
```
要求全部通过（原 27 个 + 新增约 5 个）。

**集成测试（你来做）**：
1. `chrome://extensions` → dropCatcher 🔄 刷新
2. 关键词 `seo,ak`、深度 1
3. 下载 CSV

**预期结果**：
- `seo` 下拉：seo tools / seo meaning / seo优化 / ...（全球版建议）
- `ak` 下拉：akron university / akita / akon / akinator / ...（不再有历史词）
- 不再有 `谷歌插件商店 / klimaanlage action / GitHub / reddit` 等污染词

通过后上深度 3 跑完整目标。

## 风险与回滚

| 风险 | 概率 | 应对 |
|---|---|---|
| 本地访问 API 被墙 | 低（用户已配 VPN；直连被墙，扩展走 Chrome 网络栈=走 VPN 代理） | 用 `HTTPS_PROXY=http://127.0.0.1:7890 curl 'https://www.google.com/complete/search?client=firefox&q=seo&hl=zh-CN'` 验证；不通则检查 VPN 是否开启 |
| API 返回词与手动测试不一致（区域差异） | 中 | 默认全球版；如需本地化，加 `&gl=cn&hl=zh-CN` 参数 |
| API 偶尔返回空数组 | 低 | `fetchSuggestionsFromAPI` 返回 `[]`，由 `handleResult` 正常处理 |
| host_permissions 修改触发 Chrome 权限警告 | 低 | 用户重新启用扩展时确认权限即可 |

### 回滚策略

所有改动集中在：
- `manifest.json`（1 行）
- `background/service-worker.js`（新增 1 个函数 + 2 处分支判断）
- `tests/api.test.js`（新增文件）

content script、popup、lib 完全不动。

如 API 不可用：
```bash
git diff background/service-worker.js manifest.json
git checkout background/service-worker.js manifest.json
rm tests/api.test.js
```
即可回到当前状态，无任何残留。

## 执行顺序总览

1. ⏱ 第 0 步：curl 验证（5 秒）
2. ⏱ 第 1 步：改 manifest.json（10 秒）
3. ⏱ 第 2 步：新增 fetchSuggestionsFromAPI（30 秒）
4. ⏱ 第 3 步：改 processNextKeyword（1 分钟）
5. ⏱ 第 4 步：改 startTask（30 秒）
6. ⏱ 第 5 步：写单测（3 分钟）
7. ⏱ 第 6 步：跑测试 + 交付用户实测
