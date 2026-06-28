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