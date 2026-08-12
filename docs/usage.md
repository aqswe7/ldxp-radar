# 使用文档

链动货源雷达当前以“已知店铺库”为主要采集来源。链动小铺货源广场关闭或兼容接口不可用时，历史店铺、商品和采集记录不会被删除。

## 环境要求

- Windows 单文件 EXE：Windows x64，无需安装 Node.js 或 Git
- 源码运行：Node.js 24 或更高版本
- Git（克隆源码时需要）
- 项目没有第三方运行时 npm 依赖，直接运行源码时无需执行 `npm install`
- Windows 可使用项目自带启动脚本；macOS/Linux 可直接运行 `npm start`

## 获取并启动

### Windows 单文件版

从 [GitHub Releases](https://github.com/aqswe7/ldxp-radar/releases) 下载 `LDXP-Radar-Windows-x64.exe`，核对 `SHA256SUMS.txt` 后双击运行。服务默认打开：

```text
http://127.0.0.1:3210
```

控制台窗口必须保持打开。关闭窗口或按 `Ctrl+C` 会停止服务；再次双击 EXE 会打开已经运行的页面。

当前程序没有代码签名。Windows SmartScreen 首次提示时，请先确认文件来自本项目的 GitHub Release、SHA-256 一致，再选择“更多信息 → 仍要运行”。

EXE 的数据、运行时缓存和可选配置都保存在：

```text
%LOCALAPPDATA%\LDXP Radar
```

其中数据库为 `data\ldxp-radar.sqlite`，可选配置为 `.env.local`。升级或移动 EXE 不会删除该目录。EXE 内置 1,236 条精简的历史公开店铺链接，但不包含预采集商品、价格历史、生产 SQLite、数据库备份、Merchant-Token、Cookie 或管理口令。

### 源码版

```powershell
git clone https://github.com/aqswe7/ldxp-radar.git
Set-Location .\ldxp-radar
npm start
```

Windows 用户也可以进入项目目录，双击：

```text
启动货源雷达.cmd
```

或运行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\start-local.ps1
```

默认页面和健康检查：

```text
http://127.0.0.1:3210
http://127.0.0.1:3210/api/health
```

## 首次使用

首次启动会自动把 1,236 条历史公开店铺链接导入本机数据库。升级已有数据库时只补充缺失店铺，多次重启不会重复导入，也不会覆盖用户修改过的店铺名称、启停状态、采集间隔或运行状态。

内置资源只是精简店铺链接种子，不是生产数据库。首次启动时商品数仍为 0；要获得商品数据，必须在“已知店铺采集中心”运行店铺采集。

你还可以通过以下方式扩充自己的店铺库：

1. 粘贴自己有权访问的公开店铺链接并保存。
2. 导入自己保存的已知店铺 JSON 文件。
3. 从另一个实例导出 JSON，再导入当前实例。

支持的 JSON 格式：

```json
[
  {
    "shop_url": "https://pay.ldxp.cn/shop/公开店铺标识",
    "shop_name": "示例店铺",
    "interval_minutes": 360
  }
]
```

也支持包含 `shops` 数组的对象。导入文件最大 5 MB，单次最多 5,000 条。CSV 当前用于查看和审计，批量迁移应使用 JSON。

## 日常流程

1. 在“已知店铺采集中心”维护店铺链接。
2. 点击“采集已知店铺”处理一批到期店铺，或点击单家店铺的“立即采集”。
3. 使用“直达店铺”打开对应公开店铺页面。
4. 在商品列表中搜索、分类、比价和查看价格历史。
5. 定期导出已知店铺 JSON，并备份 SQLite 数据库。

店铺列表采用分页展示。停用店铺只会停止后续采集，不会删除已经保存的商品和历史记录。

## 商家授权与兼容同步

当前首页不显示“等待商家授权”“配置授权”和“同步货源”入口。以下模块仍保留在源码中：

- Merchant-Token 临时授权后端
- 浏览器授权助手
- 商家关键词兼容同步
- 货源广场兼容探测
- 商品对接服务

开发者需要这些模块时，可通过自己的 `.env.local` 注入有权使用的 Merchant-Token，并自行恢复对应前端入口。不要提交真实 Token、Cookie、管理口令或生产数据库。

浏览器授权助手位于 `extensions/ldxp-auth-bridge`。当前首页入口隐藏，因此普通用户不需要安装。

## 配置

需要自定义配置时：

```powershell
Copy-Item .env.example .env.local
notepad .env.local
```

常用变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `3210` | 监听地址与端口 |
| `DATABASE_PATH` | `./data/ldxp-radar.sqlite` | SQLite 数据库路径 |
| `LDXP_SHOP_BASE_URL` | `https://pay.ldxp.cn` | 公开店铺基础地址 |
| `COLLECTION_INTERVAL_MINUTES` | `30` | 已知店铺定时采集间隔，0 关闭 |
| `COLLECTION_MAX_SHOPS_PER_RUN` | `20` | 每轮最多采集店铺数 |
| `COLLECTION_MAX_PAGES_PER_SHOP` | `20` | 单店最大分页数 |
| `LDXP_REQUEST_DELAY_MS` | `1000` | 串行请求间隔 |
| `LDXP_REQUEST_TIMEOUT_MS` | `20000` | 单请求超时 |
| `LDXP_RADAR_ADMIN_TOKEN` | 空 | 非本机写操作需要的管理口令 |
| `LDXP_MERCHANT_TOKEN` | 空 | 仅兼容同步或商品对接模块需要 |
| `SYNC_INTERVAL_MINUTES` | `360` | 兼容同步间隔，0 关闭 |

默认只监听 `127.0.0.1`。如需手机或其他电脑访问，应自行配置访问控制、防火墙、反向代理和 HTTPS，并设置足够长的 `LDXP_RADAR_ADMIN_TOKEN`。

## 数据与备份

源码版数据库默认位于：

```text
data/ldxp-radar.sqlite
```

Windows EXE 数据默认位于：

```text
%LOCALAPPDATA%\LDXP Radar\data\ldxp-radar.sqlite
```

`data/` 已整体加入 `.gitignore` 和 `.dockerignore`，不会随源码提交。备份完整数据库时，应先停止服务，再复制 SQLite 文件及同目录可能存在的 `-wal`、`-shm` 文件；最稳妥的方式是停止服务后复制整个 `data` 目录。

EXE 用户应先关闭 EXE 窗口，再备份整个 `%LOCALAPPDATA%\LDXP Radar`。更新 EXE 时无需删除此目录。

页面中的 JSON 导出只包含安全的公开店铺视图，不包含 Merchant-Token 或内部原始 Token 字段。但店铺链接仍属于业务数据，应妥善保管。

## Docker

```powershell
docker compose up -d --build
docker compose logs -f radar
docker compose down
```

Docker 数据保存在命名卷 `ldxp-radar-data` 中。`docker compose down` 不会删除该卷。

## 常用开发命令

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动服务 |
| `npm run dev` | 文件变动时自动重启 |
| `npm run check` | 检查全部 JavaScript 语法 |
| `npm test` | 运行自动化测试 |
| `npm ci` | 安装构建 EXE 所需的开发依赖 |
| `npm run build:windows` | 在 Windows x64 + Node.js 24.14.0 上生成单文件 EXE |

测试使用内存数据库或本地模拟服务，不需要 Merchant-Token，也不会访问链动平台。

EXE 构建输出位于 `dist/`，嵌入源码 bundle、`public/` 静态资源和经过字段白名单清理的店铺种子；构建器不会读取或打包用户的 `.env.local`、`data/`、SQLite 文件或备份文件。

## 常见问题

**页面有店铺但没有商品**：这是首次启动的正常状态。内置资源只有店铺链接，没有商品快照；运行“采集已知店铺”后商品才会写入本机数据库。

**页面没有店铺**：确认版本不低于 v0.3.1，并完全关闭旧版 EXE 后再运行新版。若仍为 0，请查看启动窗口报错和 `%LOCALAPPDATA%\LDXP Radar\data` 是否可写。

**采集返回 401、403、429、验证码或非 JSON 页面**：停止请求并按平台规则处理。项目不会绕过访问控制或限流。

**页面没有显示授权或同步按钮**：这是当前版本的预期行为；相关代码模块保留，但首页入口暂时隐藏。

**改代码后页面没有变化**：重启服务，并在浏览器按 `Ctrl+F5` 强制刷新。

**端口被占用**：在 `.env.local` 中修改 `PORT` 后重启。

**启动时报语法或模块错误**：运行 `node --version`，确认版本不低于 24。

## 数据合规

只应采集和使用自己有权访问的数据。请遵守平台协议、访问政策、频率限制、隐私要求和适用法律。不要高频抓取、绕过访问控制、集中转售或公开披露第三方店铺数据。
