import path from "node:path";

function integer(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function list(value, fallback) {
  const items = String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length ? [...new Set(items)] : fallback;
}

const databaseValue = process.env.DATABASE_PATH || "./data/ldxp-radar.sqlite";

export const config = Object.freeze({
  host: process.env.HOST?.trim() || "127.0.0.1",
  port: integer(process.env.PORT, 3210, 1, 65535),
  databasePath:
    databaseValue === ":memory:" ? databaseValue : path.resolve(process.cwd(), databaseValue),
  merchantBaseUrl: (process.env.LDXP_MERCHANT_BASE_URL || "https://www.ldxp.cn").replace(/\/$/, ""),
  shopBaseUrl: (process.env.LDXP_SHOP_BASE_URL || "https://pay.ldxp.cn").replace(/\/$/, ""),
  merchantToken: process.env.LDXP_MERCHANT_TOKEN?.trim() || "",
  adminToken: process.env.LDXP_RADAR_ADMIN_TOKEN?.trim() || "",
  keywords: list(process.env.LDXP_KEYWORDS, [
    "ChatGPT",
    "Claude",
    "Gemini",
    "Cursor",
    "Grok",
    "Midjourney",
    "Suno",
    "API",
    "邮箱",
  ]),
  searchGoodsTypes: list(process.env.LDXP_SEARCH_GOODS_TYPES, ["card"]),
  pageSize: integer(process.env.LDXP_PAGE_SIZE, 50, 10, 100),
  requestDelayMs: integer(process.env.LDXP_REQUEST_DELAY_MS, 1000, 300, 60000),
  requestTimeoutMs: integer(process.env.LDXP_REQUEST_TIMEOUT_MS, 20000, 3000, 120000),
  maxPages: integer(process.env.LDXP_MAX_PAGES, 200, 1, 1000),
  syncIntervalMinutes: integer(process.env.SYNC_INTERVAL_MINUTES, 360, 0, 43200),
  collectionIntervalMinutes: integer(process.env.COLLECTION_INTERVAL_MINUTES, 30, 0, 43200),
  collectionMaxShopsPerRun: integer(process.env.COLLECTION_MAX_SHOPS_PER_RUN, 20, 1, 500),
  collectionMaxPagesPerShop: integer(process.env.COLLECTION_MAX_PAGES_PER_SHOP, 20, 1, 200),
  priceHistoryRetentionDays: integer(process.env.PRICE_HISTORY_RETENTION_DAYS, 365, 1, 36500),
  priceHistoryMaxPerProduct: integer(process.env.PRICE_HISTORY_MAX_PER_PRODUCT, 1000, 1, 100000),
  runHistoryRetentionDays: integer(process.env.RUN_HISTORY_RETENTION_DAYS, 180, 1, 36500),
  shutdownGraceMs: integer(process.env.SHUTDOWN_GRACE_MS, 30000, 1000, 120000),
});

export function publicConfig(credential = null, sessionCredentialAllowed = false) {
  const credentialStatus = credential || {
    configured: Boolean(config.merchantToken),
    mode: config.merchantToken ? "environment" : "none",
  };
  return {
    tokenConfigured: Boolean(credentialStatus.configured),
    credentialMode: credentialStatus.mode,
    sessionCredentialAllowed: Boolean(sessionCredentialAllowed),
    merchantBaseUrl: config.merchantBaseUrl,
    shopBaseUrl: config.shopBaseUrl,
    keywords: config.keywords,
    syncIntervalMinutes: config.syncIntervalMinutes,
    collectionIntervalMinutes: config.collectionIntervalMinutes,
    collectionMaxShopsPerRun: config.collectionMaxShopsPerRun,
    host: config.host,
  };
}
