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
  user_stop: '已停止采集。',
  unknown_mode: '未知采集模式。请报告此问题。',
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

// 打开时从 SW 拉取当前状态（popup 可能因新标签页抢焦点而自动关闭后重开）
chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (response) => {
  if (chrome.runtime.lastError) return;
  if (response && response.status && response.status !== 'IDLE') {
    state.status = response.status;
    state.results = response.results || [];
    render();
  }
});

render();
