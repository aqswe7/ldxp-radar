# 链动货源雷达

链动货源雷达是一个完全自托管的已知店铺管理、公开商品采集、商品分类、价格比较和商品对接工具。每个使用者部署自己的实例，店铺、商品、采集结果和价格历史都保存在自己的 SQLite 数据库中。

> 本项目是独立开发的非官方第三方工具，与链动小铺、PriceAI 及其运营者不存在隶属、合作或授权关系。

详细资料：[使用手册](docs/usage.md) · [系统架构](docs/architecture.md) · [优化记录](docs/optimization.md)

## 当前运行模式

由于链动小铺货源广场已经关闭，系统现在以“已知店铺库”为主要数据来源：

1. 发行版内置 1,236 条历史公开店铺链接，首次启动自动导入。
2. 保存后续手工添加或 JSON 导入的公开店铺链接。
3. 按已知店铺链接逐店读取公开店铺信息和公开商品列表。
4. 将采集到的商品、来源、分类、价格和历史记录永久保存到本地 SQLite。
5. 货源广场及商家关键词接口只保留为兼容探测入口；接口关闭或普通请求失败时，系统会降级运行，不会删除、清空或停用历史店铺和商品。

已知店铺采集使用公开店铺接口，不依赖货源广场列表：

```text
POST /shopApi/Shop/info
POST /shopApi/Shop/goodsList
```

系统不会尝试绕过登录、验证码、访问控制、限流或平台风控。

## 主要功能

- 已知店铺库分页展示、搜索、启停和单店采集
- 手工保存公开店铺链接，并自动合并重复店铺
- JSON/CSV 安全导出已知店铺库
- 从 JSON 文件批量导入公开店铺链接
- 按计划逐店采集公开商品，支持批量采集和“直达店铺”
- 广场兼容同步失败时保留全部历史数据
- 记录商品来源、价格变化、库存、对接状态及运行历史
- 自动识别主分类、标准商品、交付方式、账号形态、周期和质保
- 支持 ChatGPT K12 / 教育版独立分类
- 修正 ChatGPT Free 与 ChatGPT Plus 的分类混淆
- 对相同规格商品进行最低可用价格比较
- 将选中商品对接到自己的链动店铺
- 商品筛选结果导出 CSV

## 数据保存与保护

默认数据库：

```text
.\data\ldxp-radar.sqlite
```

数据库保存：

- 已知店铺及公开店铺链接
- 采集来源、启停状态、优先级和下次运行时间
- 商品、供货店铺、分类、价格、库存和对接状态
- 商品来源证据和价格历史
- 同步、采集和失败记录

重要保护行为：

- 兼容接口失败不会触发删除或清空。
- 刷新采集来源只会新增或更新，不会移除历史来源。
- 历史重复来源在列表、统计、导出和批量采集时按公开店铺链接合并。
- 单店采集仍可精确运行指定的历史来源。
- JSON/CSV 店铺导出不包含 Merchant-Token、内部原始 `shop_token` 字段或其他商家认证信息。
- 公开店铺 URL 自身包含平台用于访问该公开店铺的路径标识，因此导出文件仍应作为业务数据妥善保存。

## 最快启动

### Windows 单文件版（推荐）

从 [GitHub Releases](https://github.com/aqswe7/ldxp-radar/releases) 下载：

```text
LDXP-Radar-Windows-x64.exe
```

双击 EXE 即会启动服务并打开浏览器，不需要安装 Node.js，也不需要下载源码。请保持控制台窗口打开；关闭窗口或按 `Ctrl+C` 即可停止服务。重复双击时会直接打开已经运行的页面，不会启动第二个服务。

当前 EXE 尚未购买代码签名证书。Windows SmartScreen 首次提示时，请核对下载来源和 Release 中的 SHA-256；确认无误后可选择“更多信息 → 仍要运行”。

EXE 的本机数据保存在：

```text
%LOCALAPPDATA%\LDXP Radar
```

数据库位于 `%LOCALAPPDATA%\LDXP Radar\data\ldxp-radar.sqlite`。可选配置文件位于 `%LOCALAPPDATA%\LDXP Radar\.env.local`。更换新版 EXE 不会删除这个目录中的数据。

发布的 EXE 内置 1,236 条精简的历史公开店铺链接。首次启动会自动导入；旧版本数据库升级时只补充缺失店铺，不覆盖用户修改过的名称、启停状态、采集间隔或运行状态。EXE 不包含预采集商品、价格历史、生产 SQLite、数据库备份、Merchant-Token、Cookie 或管理口令。

首次启动后店铺数应为 1,236，商品数仍为 0。进入“已知店铺采集中心”运行店铺采集后，商品才会写入本机数据库。

### 源码运行

源码运行要求 Node.js 24 或更高版本。

Windows 用户可在资源管理器中双击：

```text
启动货源雷达.cmd
```

启动窗口必须保持打开。关闭窗口或按 `Ctrl+C` 即可停止服务。

也可以使用 PowerShell：

```powershell
# 先进入你克隆后的 ldxp-radar 项目目录
Set-ExecutionPolicy -Scope Process Bypass
.\start-local.ps1
```

也可以直接运行：

```powershell
# 先进入你克隆后的 ldxp-radar 项目目录
npm start
```

默认访问地址：

```text
http://127.0.0.1:3210
```

健康检查：

```text
http://127.0.0.1:3210/api/health
```

## 已知店铺库的使用流程

1. 启动系统并打开首页。
2. 进入“已知店铺采集中心”。
3. 查看当前保存的店铺；列表采用分页展示。
4. 点击“采集已知店铺”运行一批到期店铺。
5. 点击某家店铺的“立即采集”只运行该店铺。
6. 点击“直达店铺”打开对应的链动公开店铺页面。
7. 新发现店铺时，粘贴公开店铺链接并点击“保存到店铺库”。
8. 需要迁移或共享自己有权使用的店铺清单时，使用 JSON 导出和 JSON 导入。

停用的店铺不会进入批量采集队列。重新启用后可继续采集，已有商品和历史记录不会因停用被删除。

## 导出、备份和迁移

### 页面导出

在“已知店铺采集中心”可以：

- 导出 JSON：适合备份和导入到另一个实例。
- 导出 CSV：适合查看、审计或使用表格软件整理。
- 导入 JSON：支持店铺数组，或包含 `shops` 数组的对象；单次最多 5,000 条，文件最大 5 MB。

支持的 JSON 示例：

```json
[
  {
    "shop_url": "https://pay.ldxp.cn/shop/公开店铺标识",
    "shop_name": "示例店铺",
    "interval_minutes": 360
  }
]
```

也支持：

```json
{
  "shops": [
    "https://pay.ldxp.cn/shop/公开店铺标识"
  ]
}
```

导入时只信任公开 URL 中的店铺标识；导入对象里的 `shop_token` 和 `source_key` 不会覆盖系统数据。本机地址、回环地址和私网地址会被拒绝。

### 完整数据库迁移

如果需要连同商品、价格历史、分类和运行记录一起迁移：

1. 先停止旧实例，避免复制过程中数据库仍在写入。
2. 复制整个 `data/ldxp-radar.sqlite` 到新实例对应的 `data` 目录。
3. 再启动新实例并检查店铺和商品数量。

不要在服务运行中直接覆盖数据库文件。

### 建议备份策略

- 每次大版本升级前复制 SQLite 数据库。
- 定期从页面导出已知店铺 JSON，作为独立于数据库的店铺链接备份。
- 将备份保存在另一个磁盘或受控的备份位置。
- 不要把 `.env.local`、Merchant-Token 或管理口令放入公开仓库或发送给他人。

## Merchant-Token 与兼容同步

已知公开店铺采集不需要依赖已经关闭的货源广场列表。Merchant-Token 主要用于仍然可用的商家后台兼容接口和商品对接操作。

兼容同步模块（当前首页入口隐藏）会：

1. 尝试探测原货源广场接口。
2. 如果失败，记录“已保留现有已知店铺库”的警告。
3. 继续尝试配置的商家关键词兼容搜索。
4. 将新发现的店铺加入店铺库，但绝不因某次结果为空或接口失败删除旧店铺。

旧货源广场接口仅作为兼容探测，不再作为系统建立店铺库的前提：

```text
POST /merchantApi/GoodsPool/list
```

关键词搜索和商品对接等商家接口可能仍要求自己的有效 Merchant-Token。接口路径、参数和可用性可能由平台随时调整。

## 商家授权与兼容模块

当前版本的主要工作流是已知店铺公开采集，首页不再显示“等待商家授权”“配置授权”和“同步货源”按钮。相关前端弹窗、浏览器授权助手、后端授权接口、兼容同步服务和商品对接代码仍然保留，方便二次开发或以后恢复。

如果开发者需要启用商家接口，可使用自己有权使用的 Merchant-Token，并通过未纳入版本控制的 `.env.local` 注入：

```dotenv
LDXP_MERCHANT_TOKEN=仅填写自己的有效令牌
```

浏览器授权助手源码位于 `extensions/ldxp-auth-bridge`。它不会读取账号密码；临时 Merchant-Token 只保存在当前 Node.js 进程内存中。当前首页入口隐藏，恢复前端入口后才能从页面启动配对流程。详细安全说明见 [授权助手文档](extensions/ldxp-auth-bridge/README.md)。

严禁将令牌提交到 Git、Issue、截图、群聊或公开日志。

## 配置

复制示例配置：

```powershell
# 先进入你克隆后的 ldxp-radar 项目目录
Copy-Item .env.example .env.local
```

常用配置：

```dotenv
HOST=127.0.0.1
PORT=3210
DATABASE_PATH=./data/ldxp-radar.sqlite

LDXP_MERCHANT_BASE_URL=https://www.ldxp.cn
LDXP_SHOP_BASE_URL=https://pay.ldxp.cn
LDXP_MERCHANT_TOKEN=
LDXP_RADAR_ADMIN_TOKEN=

LDXP_KEYWORDS=ChatGPT,Claude,Gemini,Cursor,Grok,Midjourney,Suno,API,邮箱
LDXP_SEARCH_GOODS_TYPES=card
SYNC_INTERVAL_MINUTES=360

COLLECTION_INTERVAL_MINUTES=30
COLLECTION_MAX_SHOPS_PER_RUN=20
COLLECTION_MAX_PAGES_PER_SHOP=20
LDXP_REQUEST_DELAY_MS=1000
LDXP_REQUEST_TIMEOUT_MS=20000
LDXP_MAX_PAGES=200
```

说明：

- `HOST=127.0.0.1` 是最安全的本机默认值。
- 手机或其他电脑访问时需要自行配置局域网监听、防火墙和访问保护，并为写操作设置足够长的 `LDXP_RADAR_ADMIN_TOKEN`。
- `SYNC_INTERVAL_MINUTES=0` 可关闭商家兼容同步。
- `COLLECTION_INTERVAL_MINUTES=0` 可关闭已知店铺定时采集，手工采集仍可使用。
- 采集按店铺串行限速；遇到 429、401、403、超时或非 JSON 页面时会记录失败，不尝试绕过。

## 商品分类与比价

分类器保留链动原始分类，并生成系统内部标准分类。当前覆盖 ChatGPT、ChatGPT K12、Claude、Gemini、Grok、AI 编程、AI 图片/视频、AI 音频、AI 搜索/办公、API/CDK/额度、邮箱账号、验证服务和其他商品。

最低价按以下可比属性分组：

`标准商品 + 交付方式 + 账号形态 + 使用周期 + 地区 + 计价单位`

置信度不足的结果会标记为“待复核”。人工修正的分类不会被后续同步自动覆盖。

## 商品对接

未对接商品会显示“对接”按钮。打开后可以选择继承货源分类或自己的店铺分类，并配置百分比加价、固定金额加价或跟随货源零售价。

只有点击“确认对接”才会调用链动商家商品对接接口，并在自己的链动店铺中创建真实商品。提交前应检查商品名、描述、分类和售价。

## 数据与合规边界

运行链路为：

`你的浏览器 → 你的 ldxp-radar 实例 → 公开店铺接口或你有权使用的商家接口`

项目不提供中央代理服务器，不收集用户令牌，也不实现自动登录、验证码处理、代理池、账号轮换、签名破解或风控绕过。发行版只附带精简的历史公开店铺链接种子，不附带第三方生产数据库、商品快照或价格历史。

请只采集、缓存和使用自己有权访问的数据，并遵守平台协议、robots/访问政策、频率限制、隐私要求和适用法律。不要在未经授权的情况下高频抓取、绕过访问控制、集中转售或公开披露第三方店铺数据。代码许可证不等于第三方数据授权。

## 开源许可证

项目代码使用 [GNU AGPL v3](LICENSE) 许可证。AGPL 允许个人、内部和商业使用代码；通过网络向用户提供修改版服务时，需要按许可证向这些用户提供对应源代码。

本仓库不包含 PriceAI 的代码、数据库、价格历史或分类数据。内置店铺种子的来源标记为 `historical_public_shop_links`，不声称来自 PriceAI。详见 [NOTICE.md](NOTICE.md) 和 [SECURITY.md](SECURITY.md)。

## 开发与检查

```powershell
# 先进入你克隆后的 ldxp-radar 项目目录
npm run check
npm test
npm run dev
npm ci
npm run build:windows
```

`npm run build:windows` 需要 Windows x64 和 Node.js 24.14.0，输出位于 `dist/`。构建过程嵌入源码 bundle、`public/` 静态资源和经过字段白名单清理的店铺种子；不会读取或打包用户的 `.env.local`、`data/`、SQLite 文件或备份文件。
