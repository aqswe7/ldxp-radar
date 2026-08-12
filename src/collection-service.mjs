import { PublicShopCollectorError, resolvePublicShop } from "./public-shop-collector.mjs";
import { validatePublicHttpUrl } from "./network-safety.mjs";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function normalizedShopUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "").toLowerCase();
}

export class CollectionServiceError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "CollectionServiceError";
    this.code = details.code || "COLLECTION_ERROR";
    this.statusCode = details.statusCode || 422;
  }
}

export class CollectionService {
  constructor({
    database,
    collector,
    config,
    logger = console,
    validatePublicUrl = validatePublicHttpUrl,
  }) {
    this.database = database;
    this.collector = collector;
    this.config = config;
    this.logger = logger;
    this.validatePublicUrl = validatePublicUrl;
    this.activePromise = null;
    this.startedAt = null;
    this.activeSourceKey = null;
  }

  getStatus() {
    return {
      running: Boolean(this.activePromise),
      startedAt: this.startedAt,
      sourceKey: this.activeSourceKey,
    };
  }

  waitForIdle() {
    return this.activePromise || Promise.resolve();
  }

  refreshSources() {
    return this.database.refreshCollectionSources(this.config.shopBaseUrl);
  }

  addManualShop(input) {
    const resolved = resolvePublicShop(input, this.config.shopBaseUrl);
    const name = String(input?.name || "").trim();
    const intervalMinutes = Number.parseInt(String(input?.intervalMinutes || "360"), 10);
    const sourceKey = this.database.addManualCollectionShop({
      ...resolved,
      name,
      intervalMinutes: Number.isFinite(intervalMinutes) ? intervalMinutes : 360,
    });
    return this.database.getCollectionSourceView(sourceKey);
  }

  async importKnownShops(input) {
    const rows = Array.isArray(input) ? input : input?.shops;
    if (!Array.isArray(rows)) {
      throw new CollectionServiceError("导入文件必须是店铺数组，或包含 shops 数组的 JSON 对象。", {
        code: "INVALID_IMPORT",
        statusCode: 400,
      });
    }
    if (rows.length > 5000) {
      throw new CollectionServiceError("单次最多导入 5000 个店铺。", {
        code: "IMPORT_LIMIT_EXCEEDED",
        statusCode: 413,
      });
    }

    const knownUrls = new Set(
      this.database.exportCollectionSources().map((source) => normalizedShopUrl(source.shop_url)),
    );
    const errors = [];
    const validatedOrigins = new Set();
    let added = 0;
    let reused = 0;

    for (let index = 0; index < rows.length; index += 1) {
      const entry = rows[index];
      try {
        const row = typeof entry === "string" ? { shop_url: entry } : entry;
        if (!row || typeof row !== "object" || Array.isArray(row)) {
          throw new CollectionServiceError("店铺记录必须是对象或链接字符串。", { code: "INVALID_SHOP_ROW" });
        }
        const url = String(row.shop_url || row.url || "").trim();
        const name = String(row.shop_name || row.name || "").trim();
        const intervalRaw = row.interval_minutes ?? row.intervalMinutes ?? 360;
        const intervalMinutes = Number.parseInt(String(intervalRaw), 10);
        const resolved = resolvePublicShop({ url }, this.config.shopBaseUrl);
        if (!validatedOrigins.has(resolved.baseUrl)) {
          await this.validatePublicUrl(resolved.baseUrl);
          validatedOrigins.add(resolved.baseUrl);
        }
        const urlKey = normalizedShopUrl(resolved.url);
        const existed = knownUrls.has(urlKey);
        const sourceKey = this.database.addManualCollectionShop({
          ...resolved,
          name,
          intervalMinutes: Number.isFinite(intervalMinutes) ? intervalMinutes : 360,
        });
        if (!this.database.getCollectionSourceView(sourceKey)) {
          throw new CollectionServiceError("店铺保存后未能读取。", { code: "SHOP_SAVE_FAILED" });
        }
        knownUrls.add(urlKey);
        if (existed) reused += 1;
        else added += 1;
      } catch (error) {
        errors.push({
          row: index + 1,
          error: errorMessage(error),
        });
      }
    }

    return {
      processed: rows.length,
      added,
      reused,
      failed: errors.length,
      errors: errors.slice(0, 100),
    };
  }

  async probe(input) {
    try {
      return await this.collector.probe(input);
    } catch (error) {
      if (error instanceof PublicShopCollectorError) throw error;
      throw new CollectionServiceError(errorMessage(error), { statusCode: 502 });
    }
  }

  start(trigger = "manual", sourceKey = "") {
    if (this.activePromise) return false;
    this.startedAt = new Date().toISOString();
    this.activeSourceKey = sourceKey || null;
    this.activePromise = this.run(trigger, sourceKey)
      .catch((error) => this.logger.error(`[collection] ${errorMessage(error)}`))
      .finally(() => {
        this.activePromise = null;
        this.startedAt = null;
        this.activeSourceKey = null;
      });
    return true;
  }

  async run(trigger = "manual", sourceKey = "") {
    this.refreshSources();
    const sources = this.database.listDueCollectionSources(
      sourceKey ? 1 : this.config.collectionMaxShopsPerRun,
      sourceKey,
    );
    if (sourceKey && !sources.length) {
      throw new CollectionServiceError("店铺不存在、已停用或当前不可采集。", {
        code: "SOURCE_NOT_AVAILABLE",
        statusCode: 404,
      });
    }
    const runId = this.database.startCollectionRun(trigger, "public_shop", sourceKey || null);
    const productKeys = new Set();
    const warnings = [];
    let shopsSeen = 0;
    let requestCount = 0;
    try {
      for (const source of sources) {
        try {
          this.logger.log(`[collection] 正在读取店铺 ${source.name}`);
          const result = await this.collector.collect({
            sourceKey: source.source_key,
            name: source.name,
            baseUrl: source.base_url,
            url: source.url,
            shopToken: source.shop_token,
            agentKey: source.agent_key,
          });
          requestCount += result.requests;
          const seenAt = new Date().toISOString();
          const scanId = `public:${runId}:${source.source_key}:${seenAt}`;
          this.database.transaction(() => {
            for (const product of result.rows) {
              this.database.recordCollectedProduct(product, {
                sourceType: "public_shop",
                sourceKey: source.source_key,
                priceType: "public_sale",
                scanId,
              }, seenAt);
              productKeys.add(product.platformProductKey);
            }
            this.database.finalizeProductOfferScan({
              sourceType: "public_shop",
              sourceKey: source.source_key,
              scanId,
              completed: result.completed,
              seenAt,
            });
          });
          shopsSeen += 1;
          if (!result.completed) {
            warnings.push(`${source.name}: 分页达到上限或出现重复页，本轮不会处理消失商品`);
          }
          this.database.markCollectionSourceResult(source.source_key, {
            status: result.completed ? "success" : "partial",
            code: result.completed ? null : "TRUNCATED",
            error: result.completed ? null : "分页未完整结束",
            intervalMinutes: source.interval_minutes,
            requestCount: result.requests,
          });
        } catch (error) {
          const failedRequests = Math.max(1, Number(error?.requestCount || 0));
          requestCount += failedRequests;
          const message = `${source.name}: ${errorMessage(error)}`;
          warnings.push(message);
          this.database.markCollectionSourceResult(source.source_key, {
            status: "failed",
            error: errorMessage(error),
            code: error?.code,
            upstreamStatus: error?.upstreamStatus,
            requestCount: failedRequests,
            intervalMinutes: source.interval_minutes,
          });
          if (error?.code === "RATE_LIMITED") break;
        }
        await new Promise((resolve) => setTimeout(resolve, this.config.requestDelayMs));
      }
      const result = {
        status: warnings.length ? (shopsSeen ? "partial" : "failed") : "success",
        shopsSeen,
        productsSeen: productKeys.size,
        requestCount,
        warningCount: warnings.length,
        message: sources.length
          ? warnings.join("；") || `已知店铺采集完成，共处理 ${shopsSeen} 家店铺`
          : "当前没有到期的已知店铺采集任务",
      };
      this.database.finishCollectionRun(runId, result);
      return result;
    } catch (error) {
      this.database.finishCollectionRun(runId, {
        status: "failed",
        shopsSeen,
        productsSeen: productKeys.size,
        requestCount,
        warningCount: warnings.length,
        message: errorMessage(error),
      });
      throw error;
    }
  }
}
