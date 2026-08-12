import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, publicConfig } from "./src/config.mjs";
import { CollectionService, CollectionServiceError } from "./src/collection-service.mjs";
import { ConnectService, ConnectServiceError } from "./src/connect-service.mjs";
import { CredentialPairingError, CredentialPairingService } from "./src/credential-pairing.mjs";
import { RadarDatabase } from "./src/db.mjs";
import { LdxpClient, LdxpClientError } from "./src/ldxp-client.mjs";
import { PublicShopCollector, PublicShopCollectorError } from "./src/public-shop-collector.mjs";
import { assertLocalRequest, assertManagementAccess, assertSameOrigin, isLocalRequest, SecurityError } from "./src/security.mjs";
import { SyncService } from "./src/sync-service.mjs";

const bundledAssets = globalThis.__LDXP_RADAR_ASSETS__ instanceof Map
  ? globalThis.__LDXP_RADAR_ASSETS__
  : null;
const rootDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = bundledAssets ? null : path.join(rootDirectory, "public");
const filesystemKnownShopSeedPath = path.join(rootDirectory, "resources", "known-shops-seed.json");
const knownShopSeed = typeof globalThis.__LDXP_RADAR_KNOWN_SHOP_SEED__ === "string"
  ? globalThis.__LDXP_RADAR_KNOWN_SHOP_SEED__
  : existsSync(filesystemKnownShopSeedPath)
    ? readFileSync(filesystemKnownShopSeedPath, "utf8")
    : null;
const database = new RadarDatabase(config.databasePath, { ...config, knownShopSeed });
const client = new LdxpClient(config);
const syncService = new SyncService({ database, client, config });
const publicShopCollector = new PublicShopCollector(config);
const collectionService = new CollectionService({ database, collector: publicShopCollector, config });
const connectService = new ConnectService({ database, client });
const credentialPairings = new CredentialPairingService();
const credentialImportPath = "/api/session/credential/import";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function securityHeaders() {
  return {
    "content-security-policy":
      "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  };
}

function extensionCorsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "600",
  };
}

function sendJson(response, statusCode, body, extraHeaders = {}) {
  response.writeHead(statusCode, {
    ...securityHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  response.end(JSON.stringify(body));
}

function browserConfig(request) {
  const local = isLocalRequest(request);
  return {
    ...publicConfig(client.credentialStatus(), local),
    startupMaintenance: database.getStartupMaintenance(),
    managementAuthRequired: !local,
    managementTokenConfigured: Boolean(config.adminToken),
  };
}

async function readJson(request, maxBytes = 300000) {
  if (!String(request.headers["content-type"] || "").toLowerCase().includes("application/json")) {
    throw new ConnectServiceError("请求必须使用 JSON 格式。", {
      code: "JSON_REQUIRED",
      statusCode: 415,
    });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new ConnectServiceError("请求内容过大。", {
        code: "BODY_TOO_LARGE",
        statusCode: 413,
      });
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new ConnectServiceError("无法解析 JSON 请求。", { code: "INVALID_JSON" });
  }
}

function readFilters(url, exportMode = false) {
  return {
    query: url.searchParams.get("q") || "",
    availability: url.searchParams.get("availability") || "all",
    connected: url.searchParams.get("connected") || "all",
    platform: url.searchParams.get("platform") || "",
    canonicalProduct: url.searchParams.get("product") || "",
    deliveryType: url.searchParams.get("delivery") || "",
    accountMode: url.searchParams.get("mode") || "",
    reviewOnly: url.searchParams.get("review") === "1",
    sort: url.searchParams.get("sort") || "cost_asc",
    bestOnly: url.searchParams.get("best") === "1",
    page: url.searchParams.get("page") || 1,
    pageSize: exportMode ? 10000 : url.searchParams.get("pageSize") || 50,
    export: exportMode,
  };
}

function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

const productCsvColumns = [
  ["商品", "name"],
  ["供货商", "supplier_name"],
  ["分类", "category_name"],
  ["主分类", "platform"],
  ["标准商品", "canonical_label"],
  ["交付方式", "delivery_type"],
  ["账号形态", "account_mode"],
  ["周期（天）", "duration_days"],
  ["质保（天）", "warranty_days"],
  ["地区", "region"],
  ["分类置信度", "classification_confidence"],
  ["分类状态", "classification_status"],
  ["分类依据", "classification_reason"],
  ["成本价", "cost_price"],
  ["一级代理价", "agent_price1"],
  ["二级代理价", "agent_price2"],
  ["三级代理价", "agent_price3"],
  ["最低限价", "price_limit"],
  ["库存", "stock"],
  ["状态", "status"],
  ["已对接", "connected"],
  ["商品链接", "source_url"],
  ["更新时间", "last_seen_at"],
];

function productsCsvHeader() {
  return productCsvColumns.map(([label]) => csvCell(label)).join(",");
}

function productsCsvRows(rows) {
  return rows
    .map((row) => productCsvColumns.map(([, key]) => csvCell(row[key])).join(","))
    .join("\r\n");
}

const knownShopCsvColumns = [
  ["店铺链接", "shop_url"],
  ["店铺名称", "shop_name"],
  ["是否启用", "enabled"],
  ["人工添加", "is_manual"],
  ["优先级", "priority"],
  ["评分", "score"],
  ["采集间隔（分钟）", "interval_minutes"],
  ["上次采集时间", "last_run_at"],
  ["下次采集时间", "next_run_at"],
  ["上次状态", "last_status"],
  ["创建时间", "created_at"],
  ["更新时间", "updated_at"],
];

function knownShopsCsv(shops) {
  const header = knownShopCsvColumns.map(([label]) => csvCell(label)).join(",");
  const rows = shops.map((shop) => knownShopCsvColumns.map(([, key]) => {
    if (["enabled", "is_manual"].includes(key)) return csvCell(shop[key] ? "是" : "否");
    return csvCell(shop[key]);
  }).join(","));
  return [header, ...rows].join("\r\n");
}

async function writeResponseChunk(response, chunk) {
  if (response.destroyed || response.writableEnded) return false;
  if (response.write(chunk)) return true;
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      response.off("drain", onDrain);
      response.off("close", onClose);
      response.off("error", onError);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); resolve(); };
    const onError = (error) => { cleanup(); reject(error); };
    response.once("drain", onDrain);
    response.once("close", onClose);
    response.once("error", onError);
  });
  return !response.destroyed && !response.writableEnded;
}

function serveStatic(requestPath, response) {
  const relativePath = requestPath === "/" ? "index.html" : requestPath.replace(/^\/+/, "");
  const extension = path.extname(relativePath).toLowerCase();
  const contentType = mimeTypes[extension] || "application/octet-stream";

  if (bundledAssets) {
    const asset = bundledAssets.get(relativePath.replace(/\\/g, "/"));
    if (!asset) {
      sendJson(response, 404, { error: "页面不存在" });
      return;
    }
    response.writeHead(200, {
      ...securityHeaders(),
      "content-type": contentType,
      "cache-control": relativePath === "index.html" ? "no-store" : "public, max-age=300",
    });
    response.end(asset);
    return;
  }

  const filePath = path.resolve(publicDirectory, relativePath);
  const allowedPrefix = `${path.resolve(publicDirectory)}${path.sep}`.toLowerCase();
  if (!filePath.toLowerCase().startsWith(allowedPrefix) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    sendJson(response, 404, { error: "页面不存在" });
    return;
  }

  response.writeHead(200, {
    ...securityHeaders(),
    "content-type": contentType,
    "cache-control": "no-store",
  });
  createReadStream(filePath).pipe(response);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  const isCredentialImport = url.pathname === credentialImportPath;

  try {
    if (request.method === "OPTIONS" && isCredentialImport) {
      assertLocalRequest(request);
      sendJson(response, 204, null, extensionCorsHeaders());
      return;
    }
    if (["POST", "PATCH", "DELETE"].includes(request.method || "")) {
      if (!isCredentialImport) assertSameOrigin(request, `${config.host}:${config.port}`);
      assertManagementAccess(request, config.adminToken);
    }
    if (request.method === "GET" && url.pathname === "/api/health") {
      sendJson(response, 200, { ok: true, time: new Date().toISOString() });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/config") {
      sendJson(response, 200, browserConfig(request));
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/session/credential/pairing") {
      assertLocalRequest(request);
      sendJson(response, 201, credentialPairings.create());
      return;
    }
    if (request.method === "DELETE" && url.pathname === "/api/session/credential/pairing") {
      assertLocalRequest(request);
      sendJson(response, 200, credentialPairings.cancel(url.searchParams.get("pairingId")));
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/session/credential/pairing") {
      assertLocalRequest(request);
      const status = credentialPairings.getStatus(url.searchParams.get("pairingId"));
      sendJson(response, 200, {
        ...status,
        ...(status.status === "completed" ? { config: browserConfig(request) } : {}),
      });
      return;
    }
    if (request.method === "POST" && isCredentialImport) {
      assertLocalRequest(request);
      const input = await readJson(request, 16000);
      const status = await credentialPairings.complete({
        pairingId: input?.pairingId,
        pairingCode: input?.pairingCode,
        validate: () => client.validateAndSetSessionToken(input?.token),
      });
      sendJson(response, 200, {
        ...status,
        message: "链动商家授权校验成功。",
      }, extensionCorsHeaders());
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/session/credential") {
      assertLocalRequest(request);
      const input = await readJson(request, 12000);
      await client.validateAndSetSessionToken(input?.token);
      sendJson(response, 200, {
        config: browserConfig(request),
        message: "Merchant-Token 在线校验成功，临时授权已保存在当前服务进程内存中。",
      });
      return;
    }
    if (request.method === "DELETE" && url.pathname === "/api/session/credential") {
      assertLocalRequest(request);
      client.clearSessionToken();
      sendJson(response, 200, {
        config: browserConfig(request),
        message: config.merchantToken
          ? "临时授权已清除，现已恢复使用 .env.local 授权。"
          : "临时授权已清除。",
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/stats") {
      sendJson(response, 200, database.getStats());
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/products") {
      sendJson(response, 200, database.listProducts(readFilters(url)));
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/products/sparklines") {
      const ids = String(url.searchParams.get("ids") || "").split(",");
      sendJson(response, 200, database.getProductSparklines(ids));
      return;
    }
    const connectOptionsMatch = url.pathname.match(/^\/api\/products\/(\d+)\/connect-options$/);
    if (request.method === "GET" && connectOptionsMatch) {
      sendJson(response, 200, await connectService.getOptions(connectOptionsMatch[1]));
      return;
    }
    const connectMatch = url.pathname.match(/^\/api\/products\/(\d+)\/connect$/);
    if (request.method === "POST" && connectMatch) {
      const settings = await readJson(request);
      sendJson(response, 200, await connectService.connect(connectMatch[1], settings));
      return;
    }
    const classificationMatch = url.pathname.match(/^\/api\/products\/(\d+)\/classification$/);
    if (request.method === "PATCH" && classificationMatch) {
      const input = await readJson(request);
      const result = database.setProductClassification(classificationMatch[1], input);
      if (!result.ok) {
        sendJson(response, result.code === "PRODUCT_NOT_FOUND" ? 404 : 400, {
          error: result.code === "PRODUCT_NOT_FOUND" ? "商品不存在" : "分类取值无效",
          code: result.code,
        });
        return;
      }
      sendJson(response, 200, {
        product: result.product,
        message: input?.reset ? "已恢复自动分类" : "人工分类已保存，重新同步不会覆盖",
      });
      return;
    }
    const historyMatch = url.pathname.match(/^\/api\/products\/(\d+)\/history$/);
    if (request.method === "GET" && historyMatch) {
      const history = database.getProductHistory(historyMatch[1]);
      if (!history) {
        sendJson(response, 404, { error: "商品不存在" });
        return;
      }
      sendJson(response, 200, history);
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/classifications") {
      sendJson(response, 200, database.getClassificationOptions());
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/shops") {
      sendJson(response, 200, { rows: database.listShops(url.searchParams.get("limit")) });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/collection") {
      sendJson(response, 200, { ...database.getCollectionStats(), status: collectionService.getStatus() });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/collection/sources") {
      if (!url.searchParams.has("page") && !url.searchParams.has("pageSize")) {
        sendJson(response, 200, { rows: database.listCollectionSources(url.searchParams.get("limit")) });
        return;
      }
      sendJson(response, 200, database.listCollectionSourcesPage({
        page: url.searchParams.get("page"),
        pageSize: url.searchParams.get("pageSize"),
      }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/collection/sources/export") {
      const format = String(url.searchParams.get("format") || "json").toLowerCase();
      const shops = database.exportCollectionSources();
      const date = new Date().toISOString().slice(0, 10);
      if (format === "csv") {
        response.writeHead(200, {
          ...securityHeaders(),
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="ldxp-known-shops-${date}.csv"`,
          "cache-control": "no-store",
        });
        response.end(`\uFEFF${knownShopsCsv(shops)}`);
        return;
      }
      if (format !== "json") {
        sendJson(response, 400, { error: "导出格式仅支持 json 或 csv", code: "INVALID_EXPORT_FORMAT" });
        return;
      }
      sendJson(response, 200, {
        exported_at: new Date().toISOString(),
        count: shops.length,
        shops,
      }, {
        "content-disposition": `attachment; filename="ldxp-known-shops-${date}.json"`,
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/collection/sources/import") {
      const input = await readJson(request, 5000000);
      const result = await collectionService.importKnownShops(input);
      sendJson(response, 200, {
        ...result,
        message: `已处理 ${result.processed} 条：新增 ${result.added}，复用 ${result.reused}，失败 ${result.failed}`,
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/collection/runs") {
      sendJson(response, 200, { rows: database.listCollectionRuns(url.searchParams.get("limit")) });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/collection/probe") {
      const input = await readJson(request);
      sendJson(response, 200, await collectionService.probe(input));
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/collection/sources") {
      const input = await readJson(request);
      const source = collectionService.addManualShop(input);
      sendJson(response, 201, { source, message: "店铺已加入逐店采集队列" });
      return;
    }
    const collectionSourceMatch = url.pathname.match(/^\/api\/collection\/sources\/([^/]+)$/);
    if (request.method === "PATCH" && collectionSourceMatch) {
      const input = await readJson(request);
      const sourceKey = decodeURIComponent(collectionSourceMatch[1]);
      database.setCollectionSourceEnabled(sourceKey, Boolean(input?.enabled));
      sendJson(response, 200, { message: input?.enabled ? "店铺采集已启用" : "店铺采集已停用" });
      return;
    }
    const collectionRunMatch = url.pathname.match(/^\/api\/collection\/sources\/([^/]+)\/run$/);
    if (request.method === "POST" && collectionRunMatch) {
      const sourceKey = decodeURIComponent(collectionRunMatch[1]);
      const started = collectionService.start("manual-shop", sourceKey);
      sendJson(response, started ? 202 : 409, {
        started,
        message: started ? "店铺采集任务已开始" : "已有逐店采集任务正在运行",
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/collection/run") {
      const started = collectionService.start("manual");
      sendJson(response, started ? 202 : 409, {
        started,
        message: started ? "已知店铺采集任务已开始" : "已有逐店采集任务正在运行",
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/sync-runs") {
      sendJson(response, 200, { rows: database.listSyncRuns(url.searchParams.get("limit")) });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/sync/status") {
      sendJson(response, 200, syncService.getStatus());
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/sync") {
      if (!client.hasCredential()) {
        sendJson(response, 409, { error: "请先配置你自己的 LDXP Merchant-Token。" });
        return;
      }
      const started = syncService.start("manual");
      sendJson(response, started ? 202 : 409, {
        started,
        message: started ? "同步任务已开始" : "已有同步任务正在运行",
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/export.csv") {
      const exportFilters = readFilters(url, true);
      const exportPageSize = 5000;
      let exportPage = 1;
      response.writeHead(200, {
        ...securityHeaders(),
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="ldxp-products-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      });
      if (!(await writeResponseChunk(response, `\uFEFF${productsCsvHeader()}`))) return;

      while (true) {
        const result = database.listProducts({
          ...exportFilters,
          page: exportPage,
          pageSize: exportPageSize,
        });
        if (result.rows.length) {
          const chunk = `\r\n${productsCsvRows(result.rows)}`;
          if (!(await writeResponseChunk(response, chunk))) return;
        }
        if (exportPage >= result.pageCount || !result.rows.length) break;
        exportPage += 1;
      }
      response.end();
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { error: "接口不存在" });
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { error: "不支持该请求方法" });
      return;
    }
    serveStatic(decodeURIComponent(url.pathname), response);
  } catch (error) {
    console.error(error);
    if (response.headersSent) {
      response.destroy();
      return;
    }
    const errorHeaders = isCredentialImport ? extensionCorsHeaders() : {};
    if (error instanceof CollectionServiceError || error instanceof PublicShopCollectorError) {
      sendJson(response, error.statusCode || 422, { error: error.message, code: error.code }, errorHeaders);
      return;
    }
    if (error instanceof CredentialPairingError || error instanceof SecurityError || error instanceof ConnectServiceError) {
      sendJson(response, error.statusCode, { error: error.message, code: error.code }, errorHeaders);
      return;
    }
    if (error instanceof LdxpClientError) {
      const statusCode = error.code === "TOKEN_INVALID"
        ? 400
        : ["TOKEN_MISSING", "TOKEN_EXPIRED"].includes(error.code)
          ? 409
          : error.code === "API_ERROR" ? 422 : 502;
      sendJson(response, statusCode, { error: error.message, code: error.code }, errorHeaders);
      return;
    }
    sendJson(response, 500, { error: "服务器处理请求失败" }, errorHeaders);
  }
});

let scheduleTimer = null;
if (config.syncIntervalMinutes > 0) {
  scheduleTimer = setInterval(() => {
    if (client.hasCredential()) syncService.start("schedule");
  }, config.syncIntervalMinutes * 60 * 1000);
  scheduleTimer.unref();
}

let collectionTimer = null;
if (config.collectionIntervalMinutes > 0) {
  collectionTimer = setInterval(() => {
    collectionService.start("schedule");
  }, config.collectionIntervalMinutes * 60 * 1000);
  collectionTimer.unref();
}

server.listen(config.port, config.host, () => {
  console.log(`链动货源雷达已启动: http://${config.host}:${config.port}`);
  console.log(client.hasCredential() ? "Merchant-Token 已配置" : "Merchant-Token 未配置；公开店铺采集仍可使用");
});

let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (scheduleTimer) clearInterval(scheduleTimer);
  if (collectionTimer) clearInterval(collectionTimer);

  const closePromise = new Promise((resolve) => {
    try {
      server.close(() => resolve());
    } catch {
      resolve();
    }
  });
  const idlePromise = Promise.allSettled([
    syncService.waitForIdle(),
    collectionService.waitForIdle(),
  ]);
  let timeoutId;
  const completed = await Promise.race([
    Promise.all([closePromise, idlePromise]).then(() => true),
    new Promise((resolve) => {
      timeoutId = setTimeout(() => resolve(false), config.shutdownGraceMs);
    }),
  ]);
  if (timeoutId) clearTimeout(timeoutId);
  if (!completed) console.warn(`等待后台任务结束超过 ${config.shutdownGraceMs}ms，服务将退出；未完成记录会在下次启动时恢复。`);
  database.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
