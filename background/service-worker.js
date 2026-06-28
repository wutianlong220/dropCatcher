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