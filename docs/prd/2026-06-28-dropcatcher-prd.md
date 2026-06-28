# dropCatcher PRD

**日期**: 2026-06-28
**类型**: 产品需求文档（Product Requirements Document）
**关联文档**: [Design Spec](../superpowers/specs/2026-06-28-dropcatcher-design.md)

---

## 1. Executive Summary

### Problem Statement

做 SEO、内容选题、市场调研时，研究人员需要批量获取某个关键词的"延伸词"——即谷歌搜索框的下拉词、结果页底部的相关搜索、People also ask。这是个高频但纯重复的工作：手动打开谷歌、输入关键词、看下拉词、复制粘贴、再输下一个。100 个关键词要花 1-2 小时。

### Proposed Solution

一个 Chrome 浏览器扩展（Manifest V3），用户粘贴关键词列表，插件自动打开谷歌、模拟用户输入、采集三类数据，导出为 CSV 文件。

### Success Criteria

| 指标 | 目标值 |
|------|--------|
| 采集效率 | 100 个相关搜索 ≤ 5 分钟（含人工准备时间） |
| 准确性 | 100% 抓到谷歌真实下拉词，无遗漏 |
| 兼容性 | google.com、google.com.hk、google.co.jp 均能正常工作 |
| 零误采 | 谷歌弹 reCAPTCHA 时，插件应停止，不写入垃圾数据 |
| 输出可用性 | CSV 在 Excel for Windows / Mac / Numbers 均能正确打开（含中文） |

---

## 2. User Experience & Functionality

### User Personas

| 角色 | 场景 | 痛点 |
|------|------|------|
| SEO 专员 | 调研关键词、找长尾词 | 手动复制粘贴下拉词，效率低 |
| 内容创作者 | 找选题方向 | 想看用户真正在搜什么 |
| 市场调研员 | 分析某品类的搜索需求 | 想批量看相关搜索 |

### User Stories

#### Story 1：批量采集下拉词

**As a** SEO 专员
**I want to** 粘贴 100 个关键词、一键采集下拉词
**so that** 我能在 5 分钟内得到 1000+ 长尾词候选

**Acceptance Criteria**：
- 弹窗可输入 ≥ 100 个关键词（多行粘贴）
- 点"开始采集"后，插件自动打开谷歌首页标签页
- 模拟用户输入关键词，等下拉词出现，抓取
- 关键词之间间隔 2 秒（可调，1-30 秒）
- 完成后可下载 CSV
- CSV 包含 4 列：keyword, type, value, position

#### Story 2：采集相关搜索

**As a** 内容创作者
**I want to** 采集"相关搜索"区域
**so that** 我能找到用户延伸搜索的意图

**Acceptance Criteria**：
- 选中"仅相关搜索"模式
- 插件进入搜索结果页，抓取底部"相关搜索"区域
- CSV 中 type="related"

#### Story 3：采集 People also ask

**As a** 市场调研员
**I want to** 采集 PAA 区域的问题
**so that** 我能了解用户在该领域的具体疑问

**Acceptance Criteria**：
- 选中"仅 PAA"模式
- 插件进入搜索结果页，抓取 PAA 区域的问题
- **只抓问题，不抓答案**（PAA 答案触发多次 AJAX，容易触发验证）
- CSV 中 type="paa"

#### Story 4：深度递归采集下拉词

**As a** SEO 专员
**I want to** 输入 1 个根关键词，采集三层下拉词
**so that** 我能最大化长尾词发现

**Acceptance Criteria**：
- 选中"仅下拉词"模式后，显示"深度"字段（默认 3，范围 1-3）
- 深度 = N：采集到 N 层下拉词后停止
- 自动去重（"SEO Tools" 和 "seo tools" 视为同一个）
- 已访问的词不再重新访问（避免死循环）

#### Story 5：用户主动停止

**As a** 用户
**I want to** 采集中点"停止"按钮
**so that** 我能结束长任务，下载已采到的结果

**Acceptance Criteria**：
- 采集中弹窗有"停止"按钮
- 点停止后，状态变"已停止"
- 已采到的数据可下载 CSV
- 剩余未采的关键词不采

#### Story 6：失败时明确反馈

**As a** 用户
**I want to** 谷歌弹 reCAPTCHA 或标签页被关时，插件立即停止
**so that** 我知道发生了什么，能重新发起

**Acceptance Criteria**：
- 任何系统错误（reCAPTCHA、标签页关闭、超时、谷歌改版）→ 立即停止
- 错误信息明确（"谷歌要求验证"、"标签页已关闭"等）
- 失败时**不下载** CSV（避免污染数据）

### Non-Goals（明确不做的）

| 不做 | 理由 |
|------|------|
| ❌ 多模式组合采集（一次采下拉词+相关搜索+PAA） | 用户要单选；需要组合就采集多次 |
| ❌ PAA 答案抓取 | 触发多次 AJAX，易触发验证，90% 场景不需要 |
| ❌ 跨浏览器支持（Firefox、Safari） | 仅 Chrome 扩展 |
| ❌ 后端服务、账号、云同步 | 纯本地，数据不外传 |
| ❌ 谷歌以外的搜索引擎（百度、Bing） | 仅谷歌 |
| ❌ 历史记录、收藏夹 | 用完即走，无历史功能 |
| ❌ 关键词推荐、AI 改写 | 仅做"采集"，不做"加工" |
| ❌ 多语言 UI | 仅中文 |
| ❌ 移动端支持 | 仅桌面 Chrome |
| ❌ Chrome Web Store 上架 | 个人使用，本地加载 |

---

## 3. Technical Specifications（高层）

> 详细技术方案见 [Design Spec](../superpowers/specs/2026-06-28-dropcatcher-design.md)

### 架构概览

```
┌─────────┐    chrome.runtime.sendMessage    ┌──────────┐
│  Popup  │ ───────────────────────────────► │ Service  │
│ (用户)  │ ◄─────────────────────────────── │  Worker  │
└─────────┘    进度 / 完成事件               └────┬─────┘
                                                   │ chrome.tabs.sendMessage
                                                   ▼
                                            ┌──────────┐
                                            │ Content  │
                                            │  Script  │
                                            │ (谷歌页) │
                                            └──────────┘
```

### 核心数据流

1. 用户在弹窗输入关键词、选模式
2. 弹窗发消息给 Service Worker
3. SW 打开 google.com 标签页
4. SW 调度关键词队列（BFS 风格）
5. 每个关键词发给 content script
6. CS 模拟输入、抓 DOM
7. CS 返回结果给 SW
8. SW 持久化结果、转发进度给弹窗
9. 完成后发 DONE 消息，弹窗触发 CSV 下载

### 关键技术决策

- **Manifest V3**：最新标准
- **零框架**：原生 JS，无 React/Vue
- **DOM 选择器**：通过 ARIA 关系（`aria-controls`、`role="option"`）找下拉框，不依赖易变的 class/id
- **去重**：归一化文本（小写、去除多余空白）作为 visited 集合的 key
- **进度展示**：深度模式 `已访问 N / 队列 M · 深度 D/3`，普通模式 `正在 N/M`
- **错误处理**：用户主动停止保留数据，系统错误丢弃数据

---

## 4. Risks & Roadmap

### 技术风险

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 谷歌改版，选择器失效 | 高（3-6 个月一次） | 插件失效 | 维护备选选择器，用户报告后快速更新 |
| 大批量触发 reCAPTCHA | 中 | 任务中断 | 用户主动控制间隔（1-30 秒） |
| Service Worker 休眠 | 低（30 秒空闲被杀） | 长任务中断 | keep-alive 机制（20 秒一次自发自收消息） |
| 谷歌不同地区子域 DOM 差异 | 中 | 跨地区失败 | 用 ARIA 标准而非 class 找元素 |

### Roadmap

#### MVP（v0.1）
- 仅下拉词、仅相关搜索、仅 PAA 三个单选模式
- 普通模式（非深度）
- 关键词间隔可调
- CSV 下载

#### v1.0（当前设计目标）
- 深度模式（仅下拉词）
- 完整错误处理（5 种错误类型）
- Service Worker keep-alive
- 跨地区子域支持
- 完整测试覆盖

#### 未来版本（暂不规划）
- 多搜索引擎支持
- 历史记录
- AI 关键词改写
- Chrome Web Store 上架

---

## 5. 附录：所有产品决策汇总

| 决策点 | 决策 | 出处 |
|--------|------|------|
| 浏览器 | Chrome（Manifest V3） | Story 1-6 |
| 采集目标 | 3 类独立（不组合） | Non-Goals |
| 输入方式 | 多行粘贴，批量 | Story 1 |
| 触发方式 | 弹窗输入 + 点击 | Story 1 |
| 数据出口 | CSV 下载 | Story 1 |
| 间隔控制 | 每个模式独立可调，1-30 秒 | Story 1 |
| 深度上限 | 1-3 层，可调，默认 3 | Story 4 |
| 去重策略 | 归一化文本 + visited 集合 | Story 4 |
| 用户停止 | 保留数据 + 可下载 | Story 5 |
| 系统错误 | 丢弃数据 + 不下载 | Story 6 |
| 空结果 | 生成空 CSV + UI 显示 0 | DONE 状态 |
| UI 语言 | 仅中文 | Non-Goals |
| 移动端 | 不支持 | Non-Goals |
