# 优化记录

记录日期：2026-07-27。本文档记录一轮完整代码审查后实施的三批优化与一个功能补全，以及经评估后未采纳的事项。系统整体架构见 [architecture.md](architecture.md)。

## 进度总览

| # | 事项 | 状态 | 批次 |
| --- | --- | --- | --- |
| 1 | 同步/采集热路径缺少事务，逐条自动提交 | ✅ 已完成 | 第一批 |
| 2 | `product_sources` / `price_history` 缺少查询索引 | ✅ 已完成 | 第一批 |
| 3 | 前端 60 秒轮询反复触发全表聚合 | ✅ 已完成 | 第一批 |
| 4 | `listProducts` 非比价模式也计算窗口函数、CTE 跑两遍 | ✅ 已完成 | 第二批 |
| 5 | CSV 导出超 1 万条被静默截断 | ✅ 已完成 | 第二批 |
| 6 | 商家搜索硬编码只查 `card` 类型 | ✅ 已完成（做成可配置） | 第二批 |
| 7 | `price_history` 等三张溯源表只写不读、无任何界面入口 | ✅ 已完成（做成完整功能） | 第三批 |
| 8 | 分类器正则提为模块常量 | ❌ 不采纳 | — |
| 9 | 500 响应回传内部错误 detail | ⏸ 待定（低优先级） | — |
| 10 | 采集/对接接口增加本机来源校验 | ⏸ 待定（设计取舍） | — |
| 11 | 分类器误分类（跨品牌 / 套餐层级 / 接码误判 / 品牌漏识别） | ✅ 已完成 | 第四批 |
| 12 | 手动改分类功能（规则纠错的人工兜底） | ✅ 已完成 | 第五批 |

测试从 26 个增长到 35 个，全部通过。分类规则版本随第四批升级至 `2026.07.27-v1.6`（服务重启时自动重分类历史商品），无数据库破坏性变更。

## 第一批：数据库与轮询基础

**热路径事务**（`src/db.mjs`、`src/sync-service.mjs`、`src/collection-service.mjs`）
`recordCollectedProduct` 每个商品要做 4 次独立写入（products upsert、product_sources、keyword_matches、price_history），此前每条语句都是自动提交，WAL 模式下即每条一次落盘。新增 `database.transaction(fn)` 助手（`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`），并将三处写入循环包进事务：货源广场店铺入库、每个关键词的商品批量入库、每家公开店铺的商品批量入库。网络请求保持在事务外，只批量化本地写入。同步上千商品时的写入耗时预期下降一个数量级，同时获得批级原子性。

**索引**（`src/db.mjs` migrate）
新增 `idx_product_sources_source ON product_sources(source_key)`：修复 `listCollectionSources` 中按采集源统计商品数的关联子查询对 `product_sources` 的逐行全表扫描（该表主键最左列是 `product_key`，无法覆盖此查询）。新增 `idx_price_history_product ON price_history(product_key, observed_at DESC)`：为第三批的历史读取链路铺路。验证：`EXPLAIN QUERY PLAN` 从全表扫描变为 `SEARCH ... USING COVERING INDEX idx_product_sources_source`。

**前端轮询**（`public/app.js`）
原 60 秒轮询在同步空闲时会全量刷新，包括 `/api/classifications`（对 products 表做 4 次 GROUP BY 聚合），长开标签页等于每分钟持续跑全表聚合。改为：空闲时只轻量刷新 `/api/stats`；检测到后台同步从运行转为结束时，才做一次含分类聚合的全量刷新。

## 第二批：查询路径与采集覆盖

**`listProducts` 双路径**（`src/db.mjs`）
原实现对所有查询都构建带 `ROW_NUMBER() OVER (PARTITION BY ...)` 的 CTE，且 count 与取行两次查询各构建一次；而窗口结果只在"同规格只看最低价"时才被使用。拆为两条路径：bestOnly 保留窗口 CTE（比价去重必需）；默认路径完全跳过窗口函数，count 退化为普通索引聚合，取行少一次全量排序。已单独验证两种模式结果与原实现一致（含去重正确性）。

**CSV 导出取全**（`server.mjs`）
原导出固定 `pageSize=10000` 单页返回，超出部分静默丢弃。改为按 5000 条一批循环翻页取全所有匹配结果后再生成 CSV。

**可配置商家搜索类型**（`src/config.mjs`、`src/ldxp-client.mjs`、`.env.example`）
`searchGoods` 原硬编码 `goods_type: "card"`，与公开店铺采集器遍历 `article/card/resource/equity` 的覆盖面不一致。新增 `LDXP_SEARCH_GOODS_TYPES` 配置，默认 `card`（与原行为完全一致），可按需扩展；多类型串行请求、复用限速间隔，跨类型重复商品由 `platformProductKey` 在下游自动去重。注意：每多一个类型，每个关键词的认证请求数成倍增加，故默认不开。

## 第三批：价格历史功能补全

`price_history`、`product_sources`、`keyword_matches` 三张表此前只写不读。本批为其建立完整读取链路与界面：

- **后端**：`db.getProductHistory(id)`（一次取回价格观测、采集来源、关键词命中）、`GET /api/products/:id/history`；`db.getProductSparklines(ids)` 批量查询（窗口函数每商品取最近 20 个点）、`GET /api/products/sparklines?ids=...`。
- **历史弹窗**：价格折线与库存阶梯**上下双面板、共享时间轴**（依据可视化规范，双 y 轴为反模式，故不做双轴叠加）；观测表新增"变化"列，仅在同一价格类型内环比（商家成本不与公开售价互比），成本下降绿色、上升红色；采集来源表与关键词标签展示溯源证据；数据点不足 2 个时降级为文字提示。
- **列表迷你走势图**：成本列下方内联 SVG 走势，整页一次批量请求异步填充、翻页自动中止，趋势语义着色（降=绿、升=红、平=灰），悬停显示首末价格。
- **图表配色**：因 CSP 为 `script-src 'self'`，全部图表为手绘内联 SVG、零外部依赖。新增 `--chart-alt` 第二系列色（亮色 `#8a4fc8` / 暗色 `#b590ee`），经配色校验器验证与主色的色觉缺陷区分度（ΔE 17.0/13.2）与正常视觉区分度（25.9/20.3）达标；第二系列同时使用虚线与方形数据点做二次编码，不单靠颜色区分；双系列时自动出图例，单系列不出。

## 第四批：分类准确性（基于真实数据审计）

以 2651 个真实商品做全量审计（分布统计 + 矛盾启发式 + 抽样人工检查），确认 6 类误分类模式并修复（`src/classifier.mjs`，规则版本 `2026.07.27-v1.6`）：

1. **供货商大杂烩分类污染品牌**（根因，影响最大）：分类器原来把"标题 + 供货商分类名"拼接后检测品牌，而供货商常用 "GPT | Gemini | Claude | Grok" 这类分类名，导致 Super Grok、Gemini Pro 等被错分到 Claude。改为**标题优先**：标题识别出品牌时供货商分类不参与品牌判定；仅标题无品牌时才用分类名兜底（置信度 −0.1，理由注明"使用货源分类判定"）；标题与分类名品牌冲突时，套餐层级词只从标题取。
2. **Claude Max 层级漏识别**：原规则要求 "max 20x" 带 x。补充 `Max20`、`20max`、独立 `20x/20×`、`$200/200刀` 等变体（5x 同理），并防误伤年份（`max 2025` 不命中）。
3. **ChatGPT Pro 倍率变体**：补充 `20×pro`（乘号）、`PRO x5`（倒序）、`prox20`（连写）等形态；新增裸 "Pro"（无倍率）的标准商品 `chatgpt-pro`，不再错落到免费账号。
4. **额度/中转类商品**：`Max额度｜2000美金`、`中转500刀` 等按美元计价的额度与中转商品归入 API/额度分类，不再算普通账号。
5. **"已接码/未接码"误判为接码服务**：这些词描述账号状态而非服务，用负向断言排除；同时接码服务判定的商品词表补充邮箱类词，修复 30+ 个邮箱/账号商品被归为验证服务。
6. **品牌漏识别**：裸写 "GPT"、连写 "GPTPlus"、带括号 "GPT【plus】"、纯 "codex" 开头的商品原来识别不出品牌；"Persona/Cyber 认证" 补入 KYC 识别。套餐判定顺序调整：显式 Plus 优先于 codex（"PLUS 成品 codex可用" 是 Plus 号）。

验证：34/34 测试通过（新增 6 组回归测试覆盖上述每类）；在真实数据库副本上全量对比新旧分类——2651 个商品中 300 个（11%）分类修正，逐一核查主要迁移方向均为正向修复，**零反向误流**（无 chatgpt→email 回流、无商品新落入"其他"）；"待分类"从 229 降到 214，品牌纠正后 claude 311→284（剔除假 Claude）、grok 173→185、api_credit 294→315。开发中曾引入"连写 gptplus 漏识别"回归，被真实数据对比发现并修复——这也是每次改规则都应跑全量对比的原因。

## 第五批：手动改分类功能

规则分类永远追不完商品命名的长尾，人工纠错是兜底。数据库层的 `manual_override` 保护机制此前已就绪（重新同步与规则升级都不会覆盖人工值），本批补齐缺失的入口链路：

- **分类器**：新增 `manualClassification()` — 校验四项取值（主分类 / 标准商品 / 交付方式 / 账号形态）合法后，基于商品既有周期 / 质保 / 地区重建比价键与计价单位，置信度 1、状态 `manual`。
- **数据库**：`setProductClassification(id, input)` 支持人工指定与 `{reset: true}` 恢复自动（恢复时按当前规则版本重新分类）；`getClassificationOptions` 增加返回完整分类目录（不再局限于库内已出现的取值）。
- **接口**：`PATCH /api/products/:id/classification`（同源校验）。
- **前端**：分类单元格新增"改分类"入口，弹窗预填当前四项取值；人工分类的商品显示"人工分类"徽标（置信度 100%）；已人工分类的商品弹窗中出现"恢复自动分类"按钮。

验证：35/35 测试通过（新增用例覆盖：人工值在重新同步 upsert 后幸存、非法取值拒绝、恢复自动后回到规则分类、商品不存在返回 404）；无头浏览器完整走通"改分类 → 保存 → 徽标变化 → 恢复自动"流程，并确认人工值跨服务重启持久。

## 不采纳与待定事项

**分类器正则提常量（不采纳）**：V8 会缓存函数内正则字面量的编译结果，每次调用仅有轻量对象分配，批量重分类数万条的实际开销可忽略；手工搬迁约 40 个正则反而有引入笔误的真实风险。纯改动、近零收益。

**500 响应 detail（待定）**：`server.mjs` 兜底 500 会回传 `error.message`。本机工具影响有限；若未来绑定非回环地址，建议对非本机请求隐藏 detail。

**采集/对接接口本机校验（待定）**：`/api/collection/*` 与商品对接接口目前依赖同源校验 + 严格 CSP + 无 CORS，本机场景可接受。若希望对"对接"这类有真实副作用的操作更保守，可仿照凭证接口加 `assertLocalRequest` 或二次确认。

## 后续建议（backlog）

`price_history` 目前只增不删，长期运行会持续膨胀，建议增加保留策略（如每商品仅保留最近 N 条或按时间清理，可在启动时执行）。其余可选项：README 链接 `docs/` 目录；列表迷你走势图悬停显示完整数据点；`sync_runs`/`collection_runs` 的历史清理。

## 后续实施（2026-07-27）

在上述 backlog 之后继续按风险与收益顺序完成：

1. **多来源报价与可用性**：商家授权数据与公开店铺售价拆分到 `product_offers`，公开采集不再覆盖商家成本、上游 ID 或对接状态；完整扫描连续两次缺失后才从待确认转为失效，不完整扫描不处理消失商品。
2. **采集调度**：队列按优先级带交错配额，避免低优先级店铺长期饥饿；失败采用指数退避和确定性抖动，429 单独延迟，连续 404/410 自动停用来源。
3. **分类与启动回填**：修正 ChatGPT Free/Plus 升级底号、Gemini 版本 Pro 和邮箱品类优先级；启动回填状态通过 `/api/config` 暴露。
4. **管理与网络安全**：非本机写操作增加管理口令；公开店铺采集在 URL、DNS 与每次重定向处校验目标地址；未知 500 不返回内部错误详情。
5. **长期运行性能**：商品检索增加 FTS5 索引；CSV 改为分页流式输出；价格历史按时间和单商品条数双重保留，运行记录按时间清理；采集页不再只截取前 12 个来源（单次最多读取 1000 个），后台同步或扩展采集结束后主页面自动刷新。
6. **异常恢复**：SIGINT/SIGTERM 优雅等待后台任务，超过时限退出；下次启动自动将遗留 running 任务恢复为 failed。

新增数据库、客户端、网络安全与管理鉴权测试，当前全量测试为 **58/58 通过**。配置和部署说明已同步到 `README.md`、`docs/usage.md`、`docs/architecture.md` 与 `.env.example`。

## 验证方式与环境说明

每批改动均执行：`node --check` 全部改动文件、`node --test` 全量测试（当前 58/58 通过）、关键路径专项验证（索引查询计划、listProducts 双路径结果对比、多类型搜索的模拟客户端测试、历史/迷你图接口的 HTTP 冒烟、分类规则改动在真实数据库副本上的全量新旧对比），界面改动另用无头 Chromium 实际渲染并人工检查截图（列表、历史弹窗）。

注意：验证环境为 Node 22（`node:sqlite` 需 `--experimental-sqlite` 旗标）；项目要求的 Node ≥ 24 无需任何旗标，行为一致。本地复验只需在项目目录执行 `npm run check && npm test`。

## 变更文件清单

| 批次 | 文件 |
| --- | --- |
| 第一批 | `src/db.mjs`、`src/sync-service.mjs`、`src/collection-service.mjs`、`public/app.js` |
| 第二批 | `src/db.mjs`、`server.mjs`、`src/config.mjs`、`src/ldxp-client.mjs`、`.env.example` |
| 第三批 | `src/db.mjs`、`server.mjs`、`public/app.js`、`public/index.html`、`public/styles.css`、`tests/db.test.mjs` |
| 第四批 | `src/classifier.mjs`、`tests/classifier.test.mjs` |
| 第五批 | `src/classifier.mjs`、`src/db.mjs`、`server.mjs`、`public/index.html`、`public/app.js`、`tests/db.test.mjs` |
| 文档 | `docs/architecture.md`、`docs/optimization.md`、`docs/usage.md` |

升级说明：所有 schema 变更均为 `CREATE INDEX IF NOT EXISTS` 与新增查询，对既有数据库无损，拉最新代码重启服务即自动生效；前端有样式与脚本变更，浏览器需强制刷新（Ctrl+F5）。
