# dropCatcher

一个 Chrome 浏览器扩展（Manifest V3），用于批量采集谷歌的三类搜索数据并导出 CSV：

| 模式 | 采集内容 | 数据来源 |
|------|----------|----------|
| 仅下拉词（suggestion） | 搜索框联想词 | **谷歌官方建议 API** `complete/search`（治本方案，干净无历史污染） |
| 仅相关搜索（related） | 结果页底部"相关搜索" | google.com 页面 DOM |
| 仅 PAA（People also ask） | 结果页"大家还在问"问题 | google.com 页面 DOM |

## 为什么 suggestion 模式走 API 而不是抓下拉框

2026 年的谷歌搜索框下拉已由 Chrome 本地 AI 生成，真实建议、个人历史搜索、实体卡片**混排进同一个无标记的容器**，且不再向服务端发 `complete/search` 请求。任何"靠 DOM 标记 / 输入模拟区分历史"的方案都已失效（经真机诊断确认）。

因此 suggestion 模式直接调用谷歌官方 autocomplete 接口——它返回的是**纯建议列表，物理上不含个人历史、不含 AI 混排**，是该类数据的权威源。related / PAA 不受影响（在结果页上，不在搜索框），仍用 DOM 采集。

## ⚠️ 使用 suggestion 模式必须保持 VPN 开启

中国网络直连谷歌 API 被墙。扩展运行在 Chrome 内，请求走 Chrome 的网络栈（即系统 / VPN 代理），**使用下拉词模式时请确认 VPN 已连接**。related / PAA 模式因需打开 google.com 页面，同样依赖 VPN。

> 验证 API 可达（开 VPN 后）：
> ```bash
> HTTPS_PROXY=http://127.0.0.1:7890 curl 'https://www.google.com/complete/search?client=firefox&q=seo&hl=en-US&gl=us'
> ```
> 正常应返回 `["seo",["seo","seo meaning","seo tools",...]]` 这样的纯 JSON（默认英文美国市场；改 hl/gl 可调其它市场，如 hl=zh-CN&gl=cn 测中文）。

## 工作流程

1. 点扩展图标，粘贴关键词（每行一个，支持大量关键词）。
2. 选采集模式，设间隔（1–30 秒）、设深度（suggestion 模式 1–3 层，BFS 自动发现长尾词）。
3. 开始采集；suggestion 模式由 Service Worker 直接请求 API，related/PAA 由注入 google.com 的 content script 抓取。
4. 完成后下载 CSV（`seed,keyword,type,value,position` 五列，带 UTF-8 BOM，Excel 中文正常）。`seed` 是最左列，表示该词**溯源到的原始种子词**——深度递归时无论衍生多少层都归到最初输入的种子（如源自 `seo` 或 `word`），便于在 Excel 里按初始种子筛选整条分支。

## 开发

```bash
npm test        # 运行 vitest 单元测试（含 suggest-api 解析/容错用例）
```

加载扩展：`chrome://extensions` → 开发者模式 → 加载已解压的 `dropCatcher` 目录。

## 文档

- `docs/suggestion-api-migration-plan.md`：suggestion 模式迁移到 API 的方案与实施记录（含根因诊断）。
- `docs/prd/2026-06-28-dropcatcher-prd.md`：产品需求文档。
