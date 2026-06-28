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
  const tab = await chrome.tabs.create({ url: 'https://www.google.com/' });
  taskState.tabId = tab.id;

  await persistState();
  startProcessingLoop();  // 启动主循环
  notifyPopup({ type: 'PROGRESS', payload: makeProgressPayload() });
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