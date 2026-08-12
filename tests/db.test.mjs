import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RadarDatabase } from "../src/db.mjs";

function product(overrides) {
  return {
    platformProductKey: "supplier-a:1",
    name: "ChatGPT Plus 独享月卡",
    normalizedName: "chatgpt plus 独享月卡",
    supplierKey: "supplier-a",
    supplierName: "供货商 A",
    categoryName: "ChatGPT",
    costPrice: 55,
    agentPrice1: 58,
    agentPrice2: null,
    agentPrice3: null,
    priceLimit: 60,
    stock: 10,
    status: 1,
    connected: 0,
    goodsKey: "goods-a",
    shopToken: "shop-a",
    agentKey: "supplier-a",
    sourceUrl: "https://pay.ldxp.cn/item/goods-a",
    matchedKeyword: "ChatGPT",
    raw: {},
    ...overrides,
  };
}

test("database selects the cheapest available item for a normalized name", () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(product({ platformProductKey: "supplier-a:1", costPrice: 55 }));
  database.upsertProduct(
    product({
      platformProductKey: "supplier-b:2",
      supplierKey: "supplier-b",
      supplierName: "供货商 B",
      costPrice: 49,
      goodsKey: "goods-b",
      sourceUrl: "https://pay.ldxp.cn/item/goods-b",
    }),
  );

  const result = database.listProducts({ bestOnly: true, sort: "cost_asc" });
  assert.equal(result.total, 1);
  assert.equal(result.rows[0].supplier_name, "供货商 B");
  assert.equal(result.rows[0].comparison_price, 49);

  const stats = database.getStats();
  assert.equal(stats.product_count, 2);
  assert.equal(stats.available_count, 2);
  database.close();
});

test("database upsert refreshes a product without duplicating it", () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(product({ costPrice: 55, stock: 10 }), "2026-01-01T00:00:00.000Z");
  database.upsertProduct(product({ costPrice: 45, stock: 4 }), "2026-01-02T00:00:00.000Z");

  const result = database.listProducts();
  assert.equal(result.total, 1);
  assert.equal(result.rows[0].cost_price, 45);
  assert.equal(result.rows[0].stock, 4);
  assert.equal(result.rows[0].first_seen_at, "2026-01-01T00:00:00.000Z");
  assert.equal(result.rows[0].last_seen_at, "2026-01-02T00:00:00.000Z");
  database.close();
});

test("product history exposes price points, sources and keyword hits", () => {
  const database = new RadarDatabase(":memory:");
  const base = product({ platformProductKey: "supplier-a:1" });
  database.recordCollectedProduct(
    { ...base, costPrice: 55 },
    { sourceType: "merchant_search", sourceKey: "supplier-a", discoveryTerm: "ChatGPT", priceType: "merchant_cost" },
    "2026-01-01T00:00:00.000Z",
  );
  database.recordCollectedProduct(
    { ...base, costPrice: 48 },
    { sourceType: "merchant_search", sourceKey: "supplier-a", discoveryTerm: "ChatGPT", priceType: "merchant_cost" },
    "2026-01-02T00:00:00.000Z",
  );

  const row = database.listProducts().rows[0];
  const history = database.getProductHistory(row.id);
  assert.equal(history.priceHistory.length, 2);
  assert.equal(history.priceHistory[0].price, 55);
  assert.equal(history.priceHistory[1].price, 48);
  assert.ok(history.sources.some((source) => source.discovery_term === "ChatGPT"));
  assert.ok(history.keywords.some((match) => match.keyword === "ChatGPT"));
  assert.equal(database.getProductHistory(999999), null);
  database.close();
});

test("sparkline batch returns ascending price points keyed by product id", () => {
  const database = new RadarDatabase(":memory:");
  const base = product({});
  const source = { sourceType: "merchant_search", sourceKey: "supplier-a", discoveryTerm: "ChatGPT", priceType: "merchant_cost" };
  database.recordCollectedProduct({ ...base, costPrice: 55 }, source, "2026-01-01T00:00:00.000Z");
  database.recordCollectedProduct({ ...base, costPrice: 48 }, source, "2026-01-02T00:00:00.000Z");

  const id = database.listProducts().rows[0].id;
  const map = database.getProductSparklines([id, 999999, "abc"]);
  assert.deepEqual(map[id].map((point) => point.price), [55, 48]);
  assert.equal(map[999999], undefined);
  assert.deepEqual(database.getProductSparklines([]), {});
  assert.deepEqual(database.getProductSparklines(null), {});
  database.close();
});

test("manual classification survives re-sync upserts and can be reset", () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(product({}));
  const id = database.listProducts().rows[0].id;

  const set = database.setProductClassification(id, {
    platform: "claude",
    canonicalProduct: "claude-pro",
    deliveryType: "recharge",
    accountMode: "exclusive",
  });
  assert.equal(set.ok, true);
  assert.equal(set.product.classification_status, "manual");
  assert.equal(set.product.manual_override, 1);
  assert.equal(set.product.canonical_label, "Claude Pro");

  // Re-syncing the same product (classifier would say chatgpt) must NOT
  // overwrite the manual choice.
  database.upsertProduct(product({ costPrice: 45 }));
  const afterSync = database.getProductById(id);
  assert.equal(afterSync.platform, "claude");
  assert.equal(afterSync.canonical_product, "claude-pro");
  assert.equal(afterSync.manual_override, 1);
  assert.equal(afterSync.cost_price, 45);

  // Invalid values are rejected without changing anything.
  const invalid = database.setProductClassification(id, {
    platform: "not-a-platform",
    canonicalProduct: "claude-pro",
    deliveryType: "recharge",
    accountMode: "exclusive",
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, "INVALID_CLASSIFICATION");
  assert.equal(database.getProductById(id).platform, "claude");

  // Reset returns to rule-based classification.
  const reset = database.setProductClassification(id, { reset: true });
  assert.equal(reset.ok, true);
  assert.equal(reset.product.platform, "chatgpt");
  assert.equal(reset.product.manual_override, 0);
  assert.notEqual(reset.product.classification_status, "manual");

  assert.equal(database.setProductClassification(999999, { reset: true }).code, "PRODUCT_NOT_FOUND");
  database.close();
});

test("database selects a requested public shop source without an ambiguous join", () => {
  const database = new RadarDatabase(":memory:");
  const sourceKey = database.addManualCollectionShop({
    baseUrl: "https://pay.ldxp.cn",
    url: "https://pay.ldxp.cn/shop/test-token",
    shopToken: "test-token",
    name: "Test Shop",
    intervalMinutes: 360,
  });

  const rows = database.listDueCollectionSources(1, sourceKey);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source_key, sourceKey);
  assert.equal(rows[0].shop_token, "test-token");
  database.close();
});


test("collection source pages include direct shop links without exposing raw tokens", () => {
  const database = new RadarDatabase(":memory:");
  for (let index = 1; index <= 23; index += 1) {
    database.addManualCollectionShop({
      baseUrl: "https://pay.ldxp.cn",
      url: `https://pay.ldxp.cn/shop/page-token-${index}`,
      shopToken: `page-token-${index}`,
      name: `Page Shop ${index}`,
      intervalMinutes: 360,
    });
  }
  database.upsertCollectionSource({
    sourceType: "public_shop",
    sourceKey: "fallback-shop",
    name: "Fallback Shop",
    baseUrl: "https://pay.ldxp.cn/catalog",
    shopToken: "fallback-token",
    intervalMinutes: 360,
  });

  const firstPage = database.listCollectionSourcesPage({ page: 1, pageSize: 10 });
  assert.equal(firstPage.total, 24);
  assert.equal(firstPage.page, 1);
  assert.equal(firstPage.pageCount, 3);
  assert.equal(firstPage.rows.length, 10);
  assert.equal(firstPage.hasPrevious, false);
  assert.equal(firstPage.hasNext, true);
  assert.ok(firstPage.rows.every((row) => row.shop_url?.startsWith("https://pay.ldxp.cn/shop/")));
  assert.ok(firstPage.rows.every((row) => !("shop_token" in row) && !("_shop_token" in row)));

  const lastPage = database.listCollectionSourcesPage({ page: 99, pageSize: 10 });
  assert.equal(lastPage.page, 3);
  assert.equal(lastPage.rows.length, 4);
  assert.equal(lastPage.hasPrevious, true);
  assert.equal(lastPage.hasNext, false);
  assert.equal(lastPage.rows.find((row) => row.source_key === "fallback-shop")?.shop_url,
    "https://pay.ldxp.cn/shop/fallback-token");
  database.close();
});


test("public snapshots do not overwrite merchant authority for the same product", () => {
  const database = new RadarDatabase(":memory:");
  const merchant = product({
    platformProductKey: "supplier-a:shared",
    costPrice: 42,
    connected: 1,
    raw: { id: 9001, child: { id: 1 } },
  });
  database.recordCollectedProduct(merchant, {
    sourceType: "merchant_search",
    sourceKey: "supplier-a",
    priceType: "merchant_cost",
  }, "2026-07-27T00:00:00.000Z");

  database.recordCollectedProduct(product({
    platformProductKey: "supplier-a:shared",
    costPrice: 88,
    connected: null,
    raw: { collectionMode: "public_shop", publicPrice: true, source: { id: 9001 } },
  }), {
    sourceType: "public_shop",
    sourceKey: "supplier-a",
    priceType: "public_sale",
  }, "2026-07-27T01:00:00.000Z");

  const row = database.listProducts().rows[0];
  assert.equal(row.cost_price, 42);
  assert.equal(row.connected, 1);
  assert.equal(row.primary_source_type, "merchant_search");
  assert.equal(row.connectable, 1);
  assert.equal(JSON.parse(row.raw_json).id, 9001);

  const history = database.getProductHistory(row.id);
  assert.equal(history.offers.length, 2);
  assert.equal(history.offers.find((offer) => offer.source_type === "public_shop").price, 88);
  database.close();
});

test("product history keeps the newest observations when the limit is reached", () => {
  const database = new RadarDatabase(":memory:");
  for (let index = 1; index <= 505; index += 1) {
    database.recordCollectedProduct(product({
      costPrice: index,
      raw: { id: 9002, child: null },
    }), {
      sourceType: "merchant_search",
      sourceKey: "supplier-a",
      priceType: "merchant_cost",
    }, new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString());
  }
  const row = database.listProducts().rows[0];
  const history = database.getProductHistory(row.id, 500);
  assert.equal(history.priceHistory.length, 500);
  assert.equal(history.priceHistory[0].price, 6);
  assert.equal(history.priceHistory.at(-1).price, 505);
  database.close();
});


test("collection queue interleaves priority bands instead of starving low priority sources", () => {
  const database = new RadarDatabase(":memory:");
  const dueAt = "2026-01-01T00:00:00.000Z";
  for (const [prefix, priority, count] of [["high", 30, 6], ["medium", 15, 4], ["low", 2, 3]]) {
    for (let index = 1; index <= count; index += 1) {
      database.upsertCollectionSource({
        sourceType: "public_shop",
        sourceKey: `${prefix}-${index}`,
        name: `${prefix} ${index}`,
        baseUrl: "https://pay.ldxp.cn",
        shopToken: `token-${prefix}-${index}`,
        priority,
        score: priority,
        intervalMinutes: 360,
        nextRunAt: dueAt,
      }, dueAt);
    }
  }
  const rows = database.listDueCollectionSources(6);
  const bands = rows.map((row) => row.priority >= 20 ? "high" : row.priority >= 10 ? "medium" : "low");
  assert.deepEqual(bands.sort(), ["high", "high", "high", "low", "medium", "medium"].sort());
  database.close();
});

test("permanently missing collection sources are disabled after three failures", () => {
  const database = new RadarDatabase(":memory:");
  database.upsertCollectionSource({
    sourceType: "public_shop",
    sourceKey: "missing-shop",
    name: "Missing Shop",
    baseUrl: "https://pay.ldxp.cn",
    shopToken: "missing-token",
    priority: 30,
    intervalMinutes: 360,
    nextRunAt: "2026-01-01T00:00:00.000Z",
  });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    database.markCollectionSourceResult("missing-shop", {
      status: "failed",
      code: "SHOP_HTTP_ERROR",
      upstreamStatus: 404,
      error: "HTTP 404",
      requestCount: 1,
      intervalMinutes: 360,
    });
  }
  const source = database.getCollectionSource("missing-shop");
  assert.equal(source.enabled, 0);
  assert.equal(source.consecutive_failures, 3);
  assert.equal(source.last_error_code, "SHOP_HTTP_ERROR");
  assert.match(source.disabled_reason, /HTTP 404/);
  database.close();
});


test("only completed scans advance missing offers from stale to unavailable", () => {
  const database = new RadarDatabase(":memory:");
  const source = {
    sourceType: "merchant_search",
    sourceKey: "supplier-a",
    priceType: "merchant_cost",
    scanId: "scan-seen",
  };
  database.recordCollectedProduct(product({
    platformProductKey: "supplier-a:stale",
    raw: { id: 9101, child: null },
  }), source, "2026-07-27T00:00:00.000Z");

  const skipped = database.finalizeProductOfferScan({
    sourceType: "merchant_search",
    scanId: "scan-incomplete",
    completed: false,
    seenAt: "2026-07-27T01:00:00.000Z",
  });
  assert.deepEqual(skipped, { marked: 0, products: 0 });
  let row = database.listProducts().rows[0];
  assert.equal(row.availability_status, "active");
  assert.equal(row.connectable, 1);

  const first = database.finalizeProductOfferScan({
    sourceType: "merchant_search",
    scanId: "scan-missing-1",
    completed: true,
    seenAt: "2026-07-27T02:00:00.000Z",
  });
  assert.equal(first.marked, 1);
  row = database.listProducts().rows[0];
  assert.equal(row.availability_status, "stale");
  assert.equal(row.connectable, 0);
  assert.equal(database.getProductHistory(row.id).offers[0].missing_count, 1);

  database.finalizeProductOfferScan({
    sourceType: "merchant_search",
    scanId: "scan-missing-2",
    completed: true,
    seenAt: "2026-07-27T03:00:00.000Z",
  });
  row = database.listProducts().rows[0];
  assert.equal(row.availability_status, "unavailable");
  assert.equal(database.getProductHistory(row.id).offers[0].available, 0);
  assert.equal(database.getProductHistory(row.id).offers[0].missing_count, 2);
  database.close();
});

test("seeing an offer again resets its stale state", () => {
  const database = new RadarDatabase(":memory:");
  const base = product({
    platformProductKey: "supplier-a:returns",
    raw: { id: 9102, child: null },
  });
  database.recordCollectedProduct(base, {
    sourceType: "merchant_search", sourceKey: "supplier-a", priceType: "merchant_cost", scanId: "scan-1",
  }, "2026-07-27T00:00:00.000Z");
  database.finalizeProductOfferScan({
    sourceType: "merchant_search", scanId: "scan-2", completed: true, seenAt: "2026-07-27T01:00:00.000Z",
  });
  database.recordCollectedProduct(base, {
    sourceType: "merchant_search", sourceKey: "supplier-a", priceType: "merchant_cost", scanId: "scan-3",
  }, "2026-07-27T02:00:00.000Z");
  const row = database.listProducts().rows[0];
  const offer = database.getProductHistory(row.id).offers[0];
  assert.equal(row.availability_status, "active");
  assert.equal(row.connectable, 1);
  assert.equal(offer.missing_count, 0);
  assert.equal(offer.stale_since, null);
  database.close();
});


test("database exposes startup backfill status and rule version", () => {
  const database = new RadarDatabase(":memory:");
  const maintenance = database.getStartupMaintenance();
  assert.match(maintenance.startedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.match(maintenance.finishedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(typeof maintenance.connectionStatesUpdated, "number");
  assert.equal(typeof maintenance.productOffersCreated, "number");
  assert.equal(typeof maintenance.classificationsUpdated, "number");
  assert.match(maintenance.classificationRuleVersion, /^2026\.07\.27-v/);
  database.close();
});
test("full-text product search handles multiple prefixes and follows updates", () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(product({
    platformProductKey: "supplier-a:search",
    name: "Nebula Unique Toolkit",
    normalizedName: "nebula unique toolkit",
    categoryName: "工具",
    matchedKeyword: "",
  }));
  assert.equal(database.getStartupMaintenance().searchIndex.enabled, true);
  assert.equal(database.listProducts({ query: "nebula uni" }).rows.length, 1);

  database.upsertProduct(product({
    platformProductKey: "supplier-a:search",
    name: "Orion Utility Toolkit",
    normalizedName: "orion utility toolkit",
    categoryName: "工具",
    matchedKeyword: "",
  }));
  assert.equal(database.listProducts({ query: "nebula" }).rows.length, 0);
  assert.equal(database.listProducts({ query: "orion uti" }).rows.length, 1);
  database.close();
});

test("startup recovers runs left in the running state", () => {
  const directory = mkdtempSync(join(tmpdir(), "ldxp-radar-recovery-"));
  const file = join(directory, "radar.sqlite");
  try {
    const first = new RadarDatabase(file);
    first.startSyncRun("schedule");
    first.startCollectionRun("schedule", "public_shop", null);
    first.close();

    const reopened = new RadarDatabase(file);
    const maintenance = reopened.getStartupMaintenance();
    assert.deepEqual(maintenance.interruptedRunsRecovered, { syncRuns: 1, collectionRuns: 1 });
    assert.equal(reopened.listSyncRuns(1)[0].status, "failed");
    assert.equal(reopened.listCollectionRuns(1)[0].status, "failed");
    assert.match(reopened.listSyncRuns(1)[0].message, /异常中断/);
    reopened.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("retention removes expired and excess history while keeping active runs", () => {
  const database = new RadarDatabase(":memory:");
  const source = {
    sourceType: "merchant_search",
    sourceKey: "supplier-a",
    discoveryTerm: "ChatGPT",
    priceType: "merchant_cost",
  };
  const observations = [
    [1, "2025-01-01T00:00:00.000Z"],
    [2, "2026-07-20T00:00:00.000Z"],
    [3, "2026-07-21T00:00:00.000Z"],
    [4, "2026-07-22T00:00:00.000Z"],
  ];
  for (const [costPrice, observedAt] of observations) {
    database.recordCollectedProduct(product({ costPrice }), source, observedAt);
  }

  const oldSyncId = database.startSyncRun("manual");
  database.finishSyncRun(oldSyncId, { status: "success" });
  const oldCollectionId = database.startCollectionRun("manual", "public_shop", null);
  database.finishCollectionRun(oldCollectionId, { status: "success" });
  database.database.prepare("UPDATE sync_runs SET started_at = ?, finished_at = ? WHERE id = ?")
    .run("2025-01-01T00:00:00.000Z", "2025-01-01T00:01:00.000Z", oldSyncId);
  database.database.prepare("UPDATE collection_runs SET started_at = ?, finished_at = ? WHERE id = ?")
    .run("2025-01-01T00:00:00.000Z", "2025-01-01T00:01:00.000Z", oldCollectionId);
  const activeSyncId = database.startSyncRun("schedule");

  const result = database.runRetentionMaintenance({
    priceHistoryRetentionDays: 365,
    priceHistoryMaxPerProduct: 2,
    runHistoryRetentionDays: 30,
  }, "2026-07-27T00:00:00.000Z");
  const row = database.listProducts().rows[0];
  assert.deepEqual(database.getProductHistory(row.id, 10).priceHistory.map((point) => point.price), [3, 4]);
  assert.equal(result.priceHistoryDeleted, 2);
  assert.equal(result.syncRunsDeleted, 1);
  assert.equal(result.collectionRunsDeleted, 1);
  assert.equal(database.listSyncRuns(10)[0].id, activeSyncId);
  assert.equal(database.listSyncRuns(10)[0].status, "running");
  database.close();
});

test("bundled known shop seed imports into an empty database and is idempotent", () => {
  const seed = {
    version: "seed-v1",
    shops: [
      { shop_url: "https://pay.ldxp.cn/shop/SEED-SHOP-001", shop_name: "种子店铺一" },
      { shop_url: "https://pay.ldxp.cn/shop/SEED-SHOP-002", shop_name: "种子店铺二" },
    ],
  };
  const database = new RadarDatabase(":memory:", { knownShopSeed: seed });

  assert.deepEqual(database.startupMaintenance.knownShopSeed, {
    available: true,
    version: "seed-v1",
    total: 2,
    added: 2,
    reused: 0,
  });
  assert.equal(database.getCollectionStats().known_shop_count, 2);

  assert.deepEqual(database.importKnownShopSeed(seed), {
    available: true,
    version: "seed-v1",
    total: 2,
    added: 0,
    reused: 2,
  });
  assert.equal(database.getCollectionStats().known_shop_count, 2);
  database.close();
});

test("bundled known shop seed survives restarts and adds only new shops on upgrade", () => {
  const directory = mkdtempSync(join(tmpdir(), "ldxp-radar-known-shops-"));
  const databasePath = join(directory, "radar.sqlite");
  const firstSeed = {
    version: "seed-v1",
    shops: [
      { shop_url: "https://pay.ldxp.cn/shop/SEED-RESTART-001", shop_name: "重启店铺一" },
      { shop_url: "https://pay.ldxp.cn/shop/SEED-RESTART-002", shop_name: "重启店铺二" },
    ],
  };

  try {
    const first = new RadarDatabase(databasePath, { knownShopSeed: firstSeed });
    assert.equal(first.startupMaintenance.knownShopSeed.added, 2);
    first.close();

    const second = new RadarDatabase(databasePath, { knownShopSeed: firstSeed });
    assert.equal(second.startupMaintenance.knownShopSeed.added, 0);
    assert.equal(second.startupMaintenance.knownShopSeed.reused, 2);
    assert.equal(second.getCollectionStats().known_shop_count, 2);

    const upgraded = second.importKnownShopSeed({
      version: "seed-v2",
      shops: [
        ...firstSeed.shops,
        { shop_url: "https://pay.ldxp.cn/shop/SEED-RESTART-003", shop_name: "升级新增店铺" },
      ],
    });
    assert.equal(upgraded.added, 1);
    assert.equal(upgraded.reused, 2);
    assert.equal(second.getCollectionStats().known_shop_count, 3);
    second.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("bundled known shop seed never overwrites an existing user's shop data", () => {
  const database = new RadarDatabase(":memory:");
  const shopToken = "SEED-KEEP-USER-DATA";
  const sourceKey = database.addManualCollectionShop({
    baseUrl: "https://pay.ldxp.cn",
    shopToken,
    url: `https://pay.ldxp.cn/shop/${shopToken}`,
    name: "用户原始店铺",
    intervalMinutes: 360,
  });
  database.database.prepare(
    `UPDATE collection_sources SET
      name = ?, enabled = 0, is_manual = 1, priority = 177, score = 188,
      score_reason = ?, interval_minutes = 777, last_status = ?, last_error = ?
    WHERE source_key = ?`,
  ).run("用户自定义来源名称", "用户自定义评分原因", "failed", "用户保留的错误状态", sourceKey);
  database.database.prepare(
    "UPDATE shops SET name = ?, goods_count = ?, tags_json = ?, raw_json = ? WHERE source_key = ?",
  ).run("用户自定义店铺名称", 42, '["用户标签"]', '{"source":"user"}', sourceKey);

  const result = database.importKnownShopSeed({
    version: "seed-v2",
    shops: [{
      shop_url: `https://pay.ldxp.cn/shop/${shopToken}`,
      shop_name: "内置种子不应覆盖此名称",
    }],
  });
  assert.equal(result.added, 0);
  assert.equal(result.reused, 1);

  const source = database.database.prepare(
    "SELECT * FROM collection_sources WHERE source_key = ?",
  ).get(sourceKey);
  assert.equal(source.name, "用户自定义来源名称");
  assert.equal(source.enabled, 0);
  assert.equal(source.is_manual, 1);
  assert.equal(source.priority, 177);
  assert.equal(source.score, 188);
  assert.equal(source.score_reason, "用户自定义评分原因");
  assert.equal(source.interval_minutes, 777);
  assert.equal(source.last_status, "failed");
  assert.equal(source.last_error, "用户保留的错误状态");

  const shop = database.database.prepare("SELECT * FROM shops WHERE source_key = ?").get(sourceKey);
  assert.equal(shop.name, "用户自定义店铺名称");
  assert.equal(shop.goods_count, 42);
  assert.equal(shop.tags_json, '["用户标签"]');
  assert.equal(shop.raw_json, '{"source":"user"}');
  database.close();
});

test("known shop library reuses the same public shop when manually added twice", () => {
  const database = new RadarDatabase(":memory:");
  const input = {
    baseUrl: "https://pay.ldxp.cn",
    shopToken: "KNOWN-SHOP-001",
    url: "https://pay.ldxp.cn/shop/KNOWN-SHOP-001",
    name: "已知店铺",
    intervalMinutes: 360,
  };

  const firstKey = database.addManualCollectionShop(input);
  const secondKey = database.addManualCollectionShop({ ...input, name: "已知店铺新名称" });
  const count = database.database.prepare(
    "SELECT COUNT(*) AS count FROM collection_sources WHERE source_type = 'public_shop'",
  ).get().count;

  assert.equal(secondKey, firstKey);
  assert.equal(count, 1);
  assert.equal(database.getCollectionSourceView(firstKey).name, "已知店铺新名称");
  database.close();
});

test("known shop export and scheduled collection deduplicate legacy rows without exposing tokens", () => {
  const database = new RadarDatabase(":memory:");
  const shopUrl = "https://pay.ldxp.cn/shop/KNOWN-SHOP-002";
  for (const sourceKey of ["legacy-a", "legacy-b"]) {
    database.upsertShop({
      sourceKey,
      agentKey: null,
      shopToken: "KNOWN-SHOP-002",
      name: "店铺 " + sourceKey,
      url: shopUrl,
      goodsCount: null,
      tags: [],
      raw: {},
    });
    database.upsertCollectionSource({
      sourceType: "public_shop",
      sourceKey,
      shopSourceKey: sourceKey,
      name: "店铺 " + sourceKey,
      baseUrl: "https://pay.ldxp.cn",
      shopToken: "KNOWN-SHOP-002",
      enabled: true,
      intervalMinutes: 360,
      nextRunAt: "2020-01-01T00:00:00.000Z",
    });
  }

  const exported = database.exportCollectionSources();
  assert.equal(exported.length, 1);
  assert.equal(exported[0].shop_url, shopUrl);
  assert.equal(Object.hasOwn(exported[0], "shop_token"), false);
  assert.equal(Object.hasOwn(exported[0], "_shop_token"), false);

  const batch = database.listDueCollectionSources(20);
  assert.equal(batch.length, 1);
  const exact = database.listDueCollectionSources(20, "legacy-b");
  assert.equal(exact.length, 1);
  assert.equal(exact[0].source_key, "legacy-b");

  const stats = database.getCollectionStats();
  assert.equal(stats.known_shop_count, 1);
  assert.equal(stats.enabled_shop_count, 1);
  assert.equal(stats.due_count, 1);
  database.close();
});

test("enabling or disabling one legacy source updates all rows for the same public shop", () => {
  const database = new RadarDatabase(":memory:");
  const shopUrl = "https://pay.ldxp.cn/shop/KNOWN-SHOP-003";
  for (const sourceKey of ["url-copy-a", "url-copy-b"]) {
    database.upsertShop({
      sourceKey,
      agentKey: null,
      shopToken: "token-" + sourceKey,
      name: sourceKey,
      url: shopUrl,
      goodsCount: null,
      tags: [],
      raw: {},
    });
    database.upsertCollectionSource({
      sourceType: "public_shop",
      sourceKey,
      shopSourceKey: sourceKey,
      name: sourceKey,
      baseUrl: "https://pay.ldxp.cn",
      shopToken: "token-" + sourceKey,
      enabled: true,
      intervalMinutes: 360,
      nextRunAt: "2020-01-01T00:00:00.000Z",
    });
  }

  assert.equal(database.setCollectionSourceEnabled("url-copy-a", false).changes, 2);
  assert.deepEqual(
    database.database.prepare("SELECT enabled FROM collection_sources ORDER BY source_key").all().map((row) => ({ enabled: row.enabled })),
    [{ enabled: 0 }, { enabled: 0 }],
  );
  assert.equal(database.setCollectionSourceEnabled("url-copy-b", true).changes, 2);

  for (const sourceKey of ["token-copy-a", "token-copy-b"]) {
    database.upsertCollectionSource({
      sourceType: "public_shop",
      sourceKey,
      shopSourceKey: sourceKey,
      name: sourceKey,
      baseUrl: "https://pay.ldxp.cn/",
      shopToken: "SHARED-LEGACY-TOKEN",
      enabled: true,
      intervalMinutes: 360,
      nextRunAt: "2020-01-01T00:00:00.000Z",
    });
  }
  assert.equal(database.setCollectionSourceEnabled("token-copy-a", false).changes, 2);
  assert.deepEqual(
    database.database.prepare(
      "SELECT enabled FROM collection_sources WHERE source_key LIKE 'token-copy-%' ORDER BY source_key",
    ).all().map((row) => ({ enabled: row.enabled })),
    [{ enabled: 0 }, { enabled: 0 }],
  );
  database.close();
});
