import { LdxpClientError } from "./ldxp-client.mjs";
import { normalizeProduct, normalizeShop } from "./normalize.mjs";

function errorMessage(error) {
  if (error instanceof LdxpClientError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function isCredentialError(error) {
  return error?.code === "TOKEN_EXPIRED" || error?.code === "TOKEN_MISSING";
}

export class SyncService {
  constructor({ database, client, config, logger = console }) {
    this.database = database;
    this.client = client;
    this.config = config;
    this.logger = logger;
    this.activePromise = null;
    this.startedAt = null;
  }

  getStatus() {
    return {
      running: Boolean(this.activePromise),
      startedAt: this.startedAt,
    };
  }

  waitForIdle() {
    return this.activePromise || Promise.resolve();
  }

  start(trigger = "manual") {
    if (this.activePromise) return false;
    this.startedAt = new Date().toISOString();
    this.activePromise = this.run(trigger)
      .catch((error) => this.logger.error(`[sync] ${errorMessage(error)}`))
      .finally(() => {
        this.activePromise = null;
        this.startedAt = null;
      });
    return true;
  }

  async run(trigger) {
    this.client.assertConfigured();
    const runId = this.database.startSyncRun(trigger);
    const seenAt = new Date().toISOString();
    const shopKeys = new Set();
    const productKeys = new Set();
    const warnings = [];
    const scanId = `merchant:${runId}:${seenAt}`;
    let keywordsCompleted = 0;
    let productScanComplete = true;
    let sourceSquareCompleted = false;

    try {
      try {
        this.logger.log("[sync] 正在兼容探测货源广场接口");
        const sourceSquare = await this.client.fetchSourceSquare();
        sourceSquareCompleted = true;
        if (!sourceSquare.completed) {
          warnings.push("货源广场店铺分页达到上限，返回的店铺列表可能不完整");
        }
        this.database.transaction(() => {
          for (const row of sourceSquare.rows) {
            const shop = normalizeShop(row, this.config);
            this.database.upsertShop(shop, seenAt);
            shopKeys.add(shop.sourceKey);
          }
        });
      } catch (error) {
        if (isCredentialError(error)) throw error;
        warnings.push(`货源广场不可用，已保留现有已知店铺库，不会删除任何店铺：${errorMessage(error)}`);
      }

      for (const keyword of this.config.keywords) {
        try {
          this.logger.log(`[sync] 正在兼容搜索 ${keyword}`);
          const result = await this.client.searchGoods(keyword);
          if (!result.completed) {
            productScanComplete = false;
            warnings.push(`${keyword}: 商品分页达到上限，本轮不会处理消失商品`);
          }
          this.database.transaction(() => {
            for (const row of result.rows) {
              const product = normalizeProduct(row, { ...this.config, keyword });
              if (!product) continue;
              this.database.recordCollectedProduct(product, {
                sourceType: "merchant_search",
                sourceKey: product.supplierKey,
                discoveryTerm: keyword,
                priceType: "merchant_cost",
                scanId,
              }, seenAt);
              productKeys.add(product.platformProductKey);

              if (product.agentKey || product.shopToken) {
                const shop = normalizeShop(row, this.config);
                if (shop.sourceKey && !shopKeys.has(shop.sourceKey)) {
                  this.database.upsertShop(shop, seenAt);
                  shopKeys.add(shop.sourceKey);
                }
              }
            }
          });
          keywordsCompleted += 1;
        } catch (error) {
          productScanComplete = false;
          if (isCredentialError(error)) throw error;
          warnings.push(`${keyword}: ${errorMessage(error)}`);
        }
        await this.client.delay();
      }

      if (productScanComplete && keywordsCompleted === this.config.keywords.length) {
        this.database.transaction(() => {
          this.database.finalizeProductOfferScan({
            sourceType: "merchant_search",
            scanId,
            completed: true,
            seenAt,
          });
        });
      }

      // 这里只会把新发现的店铺加入已知店铺库，不会删除或停用历史来源。
      this.database.refreshCollectionSources(this.config.shopBaseUrl);

      const anyCompatibilitySourceSucceeded = sourceSquareCompleted || keywordsCompleted > 0;
      const status = anyCompatibilitySourceSucceeded
        ? (warnings.length ? "partial" : "success")
        : "failed";
      const result = {
        status,
        shopsSeen: shopKeys.size,
        productsSeen: productKeys.size,
        keywordsCompleted,
        warningCount: warnings.length,
        message: warnings.length
          ? warnings.join("；")
          : "兼容同步完成；后续商品采集以已知店铺库为主",
      };
      this.database.finishSyncRun(runId, result);
      this.logger.log(
        `[sync] 完成，店铺 ${result.shopsSeen}，商品 ${result.productsSeen}，关键词 ${keywordsCompleted}`,
      );
      return result;
    } catch (error) {
      // 即使兼容接口失败，也只记录运行结果；现有店铺、商品和采集源保持不变。
      this.database.refreshCollectionSources(this.config.shopBaseUrl);
      this.database.finishSyncRun(runId, {
        status: "failed",
        shopsSeen: shopKeys.size,
        productsSeen: productKeys.size,
        keywordsCompleted,
        warningCount: warnings.length,
        message: errorMessage(error),
      });
      throw error;
    }
  }
}
