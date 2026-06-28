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
  lastProcessedDepth: 0,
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
  const tab = await findOrCreateGoogleTab();
  taskState.tabId = tab.id;

  // 关键：等标签页加载完成，content script（document_idle）才注入完成，
  // 否则 sendMessage 立刻失败，catch 块误判为 tab_closed。
  await waitForTabReady(tab.id);

  await persistState();
  startProcessingLoop();  // 启动主循环
  notifyPopup({ type: 'PROGRESS', payload: makeProgressPayload() });
}

// 复用已打开的 google.com 标签页，没有就在后台新建。
// 关键：active:false 让新标签页不抢焦点，popup 保持打开。
async function findOrCreateGoogleTab() {
  try {
    // 必须只匹配 www.google.com：content_scripts 只在这个域名注入，
    // 复用 maps.google.com 等其他子域会让 sendMessage 失败。
    const tabs = await chrome.tabs.query({ url: '*://www.google.com/*' });
    console.log('[dropCatcher] findOrCreateGoogleTab: existing google tabs =', tabs.length);
    if (tabs.length > 0) {
      const reuseTab = tabs[0];
      console.log('[dropCatcher] reusing tab', reuseTab.id, reuseTab.url);
      // 关键：扩展安装/更新前已打开的标签页没有 content script。
      // 强制 reload 一次，确保 content_scripts 注入完成。
      try {
        await chrome.tabs.reload(reuseTab.id);
        await waitForTabReady(reuseTab.id);
      } catch (e) {
        console.warn('[dropCatcher] reload reused tab failed:', e.message);
      }
      return reuseTab;  // 不激活，popup 保持焦点
    }
  } catch (e) {
    console.warn('[dropCatcher] tabs.query failed:', e.message);
  }
  const tab = await chrome.tabs.create({ url: 'https://www.google.com/', active: false });
  console.log('[dropCatcher] created new tab', tab.id, tab.url);
  return tab;
}

function waitForTabReady(tabId) {
  return new Promise((resolve) => {
    let done = false;
    function finish() {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    }
    function onUpdated(id, change) {
      if (id === tabId && change.status === 'complete') finish();
    }

    // 先检查当前状态（标签页可能已加载完，比如 SW 重启场景）
    chrome.tabs.get(tabId).then(tab => {
      if (tab.status === 'complete') { finish(); return; }
      chrome.tabs.onUpdated.addListener(onUpdated);
    }).catch(finish);  // 标签页已关闭等异常 → 直接放行（后续会再次校验）

    // 兜底：10 秒超时强制继续，避免页面卡死在加载中
    setTimeout(() => {
      console.warn('[dropCatcher] waitForTabReady timeout, forcing start');
      finish();
    }, 10000);
  });
}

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

  // 标签页存活检查：只校验 tab 存在，不再严格检查 URL。
// （新标签页在 commit 前 tab.url 可能是 'about:blank'，
//  Memory Saver 卸载过的标签页 URL 还在但 status='unloaded'，
//  这些情况下放宽检查，由后续 CRAWL 实际探测目标页面是否可用）
  try {
    const tab = await chrome.tabs.get(taskState.tabId);
    if (!tab || !tab.id) {
      taskState.stopReason = 'error';
      taskState.errorReason = 'tab_closed';
      await finalizeTask();
      return;
    }
    console.log('[dropCatcher] processNextKeyword: tab', tab.id, 'url=', tab.url, 'status=', tab.status);
  } catch (e) {
    console.warn('[dropCatcher] processNextKeyword tab check threw:', e.message);
    taskState.stopReason = 'error';
    taskState.errorReason = 'tab_closed';
    await finalizeTask();
    return;
  }

  const item = taskState.queue.shift();
  taskState.lastProcessedDepth = item.depth;  // 记录刚处理的 item 的 depth

  try {
    const response = await chrome.tabs.sendMessage(taskState.tabId, {
      type: 'CRAWL',
      payload: { keyword: item.keyword, mode: taskState.mode },
    });

    // tabs.sendMessage 实际由 content script 的 onMessage 通过 sendResponse 返回
    // 但当前实现是 content script 用 chrome.runtime.sendMessage 上报
    // 这里不等 response，等下方的 message listener 收集 RESULT
  } catch (e) {
    // 关键诊断日志：sendMessage 失败的原因有很多（content script 未注入、
    // 标签页被关、tab 进入 discarded 状态等），不打印 e 会导致"标签页被关闭"误判。
    console.error('[dropCatcher] sendMessage CRAWL failed:', e.message);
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
  // 幂等：finalizeTask 可能被 stopTask 和 handleCSError 多次调用
  if (taskState.status !== 'RUNNING') return;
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
    case 'DOWNLOAD_CSV':
      downloadResultsCSV();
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

  // 找到刚处理的 item 的 depth（由 processNextKeyword 在 shift 后记录）
  const lastItemDepth = taskState.lastProcessedDepth ?? 0;

  taskState.results.push({ keyword, mode, items });

  // 深度模式的子节点入队
  if (taskState.mode === 'suggestion' && taskState.maxDepth > 1) {
    taskState.queue.enqueueChildren(items, lastItemDepth);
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

async function handleCSError(reason) {
  if (taskState.status !== 'RUNNING') return;
  // 防止用户主动停止被 content script 的延迟错误覆盖
  if (taskState.stopReason === 'user') return;
  taskState.stopReason = 'error';
  taskState.errorReason = reason;
  await finalizeTask();
}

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

  // taskState.results 结构是 { keyword, mode, items[] }，
  // toCSV 期望扁平行 { keyword, type, value, position }，
  // 这里把每个 item 展开成一行（position 从 1 开始）。
  const rows = [];
  for (const r of taskState.results) {
    r.items.forEach((item, idx) => {
      rows.push({
        keyword: r.keyword,
        type: r.mode,
        value: item,
        position: idx + 1,
      });
    });
  }

  const csvContent = BOM + toCSV(rows);
  const filename = generateFilename(taskState.mode);
  // 关键：MV3 Service Worker 不支持 URL.createObjectURL 和 Blob URL，
  // 改用 data: URL，由 chrome.downloads 直接下载。
  const dataUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csvContent);

  await chrome.downloads.download({ url: dataUrl, filename, saveAs: true });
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