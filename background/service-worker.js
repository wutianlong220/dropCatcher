import { saveTaskState, loadTaskState, clearTaskState } from '../lib/storage.js';
import { TaskQueue } from '../lib/queue.js';
import { normalize } from '../lib/normalize.js';
import { fetchSuggestions } from '../lib/suggest-api.js';  // suggestion 模式走官方 API（治本）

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

  // suggestion 模式走官方 API（Service Worker 直接 fetch），不需要 google 标签页；
  // related / paa 模式仍依赖注入在 google.com 上的 content script，需要打开标签页。
  if (taskState.mode !== 'suggestion') {
    // 打开 google.com 标签页
    const tab = await findOrCreateGoogleTab();
    taskState.tabId = tab.id;

    // 关键：等标签页加载完成，content script（document_idle）才注入完成，
    // 否则 sendMessage 立刻失败，catch 块误判为 tab_closed。
    await waitForTabReady(tab.id);
  }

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

  // suggestion 模式走官方 API，无标签页，跳过存活检查。
  // 其它模式依赖注入在 google.com 的 content script，需校验标签页存在。
  if (taskState.mode !== 'suggestion') {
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
  }

  const item = taskState.queue.shift();
  taskState.lastProcessedDepth = item.depth;  // 记录刚处理的 item 的 depth

  // suggestion 模式：直接调官方 API 取建议，绕过被 AI 混排的下拉框 DOM（治本）。
  if (taskState.mode === 'suggestion') {
    try {
      const items = await fetchSuggestions(item.keyword);
      // 复用既有结果收集 / 深度入队 / 间隔 / 续跑逻辑
      await handleResult({ keyword: item.keyword, mode: 'suggestion', items, root: item.root });
    } catch (e) {
      console.error('[dropCatcher] suggestion API fetch failed for', item.keyword, ':', e.message);
      taskState.stopReason = 'error';
      taskState.errorReason = 'api_fetch_failed';
      await finalizeTask();
    }
    return;
  }

  // 其它模式（related / paa）：发 CRAWL 给 content script，结果由 RESULT 监听器回传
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
  // 修复 Bug1（治本）：DONE / STOPPED 后保留 results 到 storage，
  // 直到用户主动「下载」或「重新采集」才清。仅 ERROR 按语义丢弃（系统错误不保留数据）。
  if (taskState.status === 'ERROR') {
    await clearTaskState();
  } else {
    await persistState();
  }
}

async function resetTask() {
  taskState = { status: 'IDLE', queue: null, results: [], tabId: null, stopReason: null, intervalSec: 2, mode: 'suggestion', maxDepth: 3 };
  await clearTaskState();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'KEEP_ALIVE') return false;

  (async () => {
    // 修复 Bug2（治本）：SW 被 Chrome 回收重启后内存归零（status 回到 IDLE 默认值），
    // 但 storage 里可能仍有「已完成 / 已停止」的 taskState。此时懒恢复，
    // 使 GET_STATUS 返回正确状态与 results，popup 重开后下载按钮仍在、数据不丢。
    // 注意：仅恢复终态（DONE/STOPPED）；RUNNING 任务由 onStartup 标记为 ERROR，不恢复。
    if (taskState.status === 'IDLE') {
      try {
        const saved = await loadTaskState();
        if (saved && (saved.status === 'DONE' || saved.status === 'STOPPED')) {
          taskState = { ...taskState, ...saved, visited: new Set(saved.visited || []) };
        }
      } catch (e) {
        console.warn('[dropCatcher] lazy restore failed:', e.message);
      }
    }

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
  })();

  // 保持消息通道开启，使上面的异步 IIFE 内 sendResponse(GET_STATUS) 能正确回调。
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

async function handleResult({ keyword, mode, items, root }) {
  if (taskState.status !== 'RUNNING') return;

  // 找到刚处理的 item 的 depth（由 processNextKeyword 在 shift 后记录）
  const lastItemDepth = taskState.lastProcessedDepth ?? 0;
  // root = 该词溯源到的原始种子词；related/paa 不传 root 时退化为自身 keyword
  const seed = root ?? keyword;

  taskState.results.push({ keyword, mode, root: seed, items });

  // 深度模式的子节点入队，并把 root 向下传递（保证深层词也能归到最初种子词）
  if (taskState.mode === 'suggestion' && taskState.maxDepth > 1) {
    taskState.queue.enqueueChildren(items, lastItemDepth, seed);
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

// === CSV 下载 ===
// 注意：下载改由 popup 侧完成（popup 是普通扩展页，支持 Blob URL，
// 可稳定承载大文件；MV3 Service Worker 不支持 Blob URL，旧 data: URL 方案
// 在大文件下会静默失败）。SW 仅负责持久化 results，popup 通过 GET_STATUS
// 取回后自行生成并下载 CSV。