# 系统架构

一句话总览：**把用户自己有权使用的公开店铺链接导入本地店铺库，逐店采集公开商品，经过归一化、规则分类和价格追踪后，在本地网页中完成检索与比价。**

当前主流程不依赖货源广场：店铺链接由用户手工添加或从自己的 JSON 备份导入，采集服务再调用公开店铺接口读取店铺信息和公开商品列表。货源广场同步、商家授权和商品对接模块仍作为兼容能力保留，但首页授权与同步入口当前隐藏。

整个系统没有中央服务器：数据只在 `你的浏览器 → 你的 ldxp-radar 实例 → 用户配置的公开店铺接口` 之间流动。是否启用商家授权与商品对接，由部署者自行决定。

## 数据流总览

> GitHub 与 VS Code（装有 Mermaid 插件）可直接渲染下图。

```mermaid
flowchart TB
  subgraph INPUT["用户维护的店铺来源"]
    MANUAL["手工添加公开店铺链接"]
    IMPORT["导入自己的 JSON 店铺备份"]
  end

  subgraph FE["浏览器前端（纯静态 · 严格 CSP）"]
    LIST["商品检索 · 分类筛选 · 同规格最低价"]
    HISTORY["价格与库存历史"]
    CENTER["已知店铺采集中心<br/>分页 · 搜索 · 启停 · 直达店铺"]
    CONNECT["商品对接弹窗（兼容模块）"]
  end

  subgraph SRV["本地服务 server.mjs（默认 127.0.0.1:3210）"]
    HTTP["HTTP API（同源校验）"]
    COLL["CollectionService<br/>手动或定时逐店采集"]
    PIPE["归一化 + 规则分类<br/>比价键 · 风险 · 置信度"]
    SYNC["SyncService<br/>货源广场兼容模块"]
    CONNS["ConnectService<br/>商品对接兼容模块"]
  end

  subgraph EXT["外部接口"]
    INFO["POST /shopApi/Shop/info"]
    GOODS["POST /shopApi/Shop/goodsList"]
    MAPI["商家接口<br/>兼容同步与商品对接"]
  end

  subgraph STORE["本地 SQLite（WAL）"]
    SHOPS[("shops")]
    SOURCES[("collection_sources")]
    PRODUCTS[("products")]
    TRACE[("product_sources<br/>keyword_matches")]
    PH[("price_history")]
    RUNS[("sync_runs<br/>collection_runs")]
  end

  MANUAL & IMPORT --> HTTP
  LIST & HISTORY & CENTER & CONNECT --> HTTP
  HTTP --> SHOPS & SOURCES
  HTTP -- "触发采集" --> COLL
  SOURCES -. "读取启用且到期的店铺" .-> COLL
  COLL -- "公开店铺链接" --> INFO & GOODS
  INFO & GOODS --> PIPE
  PIPE --> PRODUCTS & TRACE & PH
  COLL --> RUNS
  HTTP -. "二次开发时可恢复入口" .-> SYNC & CONNS
  SYNC & CONNS -. "需要部署者自己的 Merchant-Token" .-> MAPI

  classDef compat fill:#f7edcf,stroke:#7b5510,color:#18201e
  classDef db fill:#dceee9,stroke:#0d6b58,color:#18201e
  class SYNC,CONNS,MAPI compat
  class SHOPS,SOURCES,PRODUCTS,TRACE,PH,RUNS db
```

## 主要采集链路

**已知店铺采集（CollectionService）** 是当前主链路。用户先把自己有权使用的公开店铺链接手工添加到店铺库，或导入自己的 JSON 店铺备份；系统把它们写入 `shops` 和 `collection_sources`，再按启停状态、优先级和下次执行时间生成采集队列。

采集器针对每家店铺请求公开店铺接口 `/shopApi/Shop/info` 和 `/shopApi/Shop/goodsList`，并按店铺声明的商品类型遍历商品。请求为串行限速；遇到 429 会停止本轮并延后该店铺的下次采集，遇到 401、403、非 JSON、验证码或超时只记录失败原因，不尝试绕过访问控制。

**兼容同步（SyncService）** 保留原商家授权、货源广场探测和关键词搜索实现，供二次开发或平台接口恢复时使用。它不再是建立店铺库的前提，首页入口当前隐藏；兼容接口失败不会删除、清空或停用历史店铺、商品与采集记录。

## 加工与分类

公开商品返回统一经过归一化，提取名称、供货商、成本价、最低限价、库存与状态，再通过带版本号的规则分类器（`src/classifier.mjs`）识别品牌、标准商品、交付方式、账号形态、周期、质保、地区、绑定状态与风险标记，并生成用于同规格比价的 `comparison_key`。

分类器给出置信度：高置信度结果自动通过，中等置信度标记为待复核，更低结果保留为未分类。规则版本升级后，未被人工覆盖的历史商品会在下次启动时自动重分类。

商品入库时同时记录采集来源（`product_sources`）、关键词命中证据（`keyword_matches`），并只在价格、库存或状态发生变化时追加 `price_history`。批量写入使用 SQLite 事务，避免逐条自动提交。

## 存储

| 表 | 用途 |
| --- | --- |
| `shops` | 已知公开店铺的基础信息；来源可以是手工添加、JSON 导入或历史兼容同步 |
| `collection_sources` | 逐店采集队列：公开链接、启停、优先级、频率、下次执行时间与最近状态 |
| `products` | 商品主表，包含分类字段、价格、库存、状态与比价键 |
| `product_sources` | 商品的店铺来源及采集证据 |
| `keyword_matches` | 规则或兼容搜索产生的关键词命中证据 |
| `price_history` | 价格、库存和状态变化历史，仅发生变化时追加 |
| `sync_runs` / `collection_runs` | 每次兼容同步与逐店采集的运行记录、计数和告警 |

SQLite 使用 WAL 模式；热路径写入使用 `BEGIN IMMEDIATE` 事务。商品名称、供货商、分类与标准商品使用 FTS5 全文索引；启动时按配置执行价格历史和旧运行记录的保留策略。

## 检索、比价与可视化

前端为无外部运行时依赖的静态页面，通过本地 API 完成多维筛选、排序与分页。启用“同规格只看最低价”后，系统按标准商品、交付方式、账号形态、周期、地区和计价单位组成的比价键分组，每组只保留库存可用且成本最低的一条。

商品列表可以批量读取迷你价格走势；历史弹窗展示价格、库存、涨跌和来源证据。CSV 导出采用流式分页写入，不需要把全部结果一次性保存在内存中。

## 商品对接兼容模块

商品对接代码仍保留。部署者恢复前端入口并配置自己的 Merchant-Token 后，`ConnectService` 可按百分比、固定金额或跟随货源零售价计算售价，并强制不低于供货商最低限价，再调用商家接口创建商品。该操作会产生真实外部写入，因此应由部署者明确启用并自行确认平台授权与规则。

## 授权与安全边界

当前首页不显示“等待商家授权”“配置授权”和“同步货源”按钮。相关前端组件、浏览器授权助手、后端配对接口和兼容同步模块仍保留在源码中，便于以后恢复或二次开发。

临时授权只保存在当前 Node.js 进程内存中，重启即清除；持久授权来自部署者自己的 `.env.local` 或环境变量。服务默认只监听 `127.0.0.1`；所有写接口执行同源校验，非本机写操作还需要 `LDXP_RADAR_ADMIN_TOKEN`。手工添加店铺地址会在请求前、DNS 解析后及重定向时阻止内网、回环和保留地址，降低 SSRF 风险。未配置授权时，兼容同步和商品对接不会自行获得商家凭据。

## 定时机制

逐店采集定时器默认每 30 分钟检查一次到期队列（`COLLECTION_INTERVAL_MINUTES`），设置为 0 可关闭。兼容同步定时器默认每 6 小时检查一次（`SYNC_INTERVAL_MINUTES`），也可设置为 0；当前主流程可直接关闭兼容同步。手动触发与定时触发互斥，同类任务同一时间只运行一个实例。

服务收到 SIGINT 或 SIGTERM 后会停止接收新请求，并在配置的宽限期内等待当前任务结束。异常退出遗留的 running 记录会在下次启动时恢复为 failed。完整配置见根目录 `README.md` 与 `.env.example`。
