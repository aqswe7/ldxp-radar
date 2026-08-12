import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CLASSIFICATION_RULE_VERSION,
  classificationCatalog,
  classifyProduct,
  manualClassification,
} from "./classifier.mjs";
import { parseKnownShopSeed } from "./known-shop-seed.mjs";

function nowIso() {
  return new Date().toISOString();
}

function json(value) {
  return JSON.stringify(value ?? null);
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function collectionSourceShopUrl(row) {
  const candidates = [String(row.shop_url || "").trim()];
  const baseUrl = String(row.base_url || "").trim();
  const shopToken = String(row._shop_token || "").trim();
  if (baseUrl && shopToken) {
    try {
      candidates.push(new URL(`/shop/${encodeURIComponent(shopToken)}`, baseUrl).href);
    } catch {
      // Ignore malformed legacy source data and omit the direct link.
    }
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (["https:", "http:"].includes(url.protocol)) return url.href;
    } catch {
      // Try the generated fallback URL when the stored URL is malformed.
    }
  }
  return null;
}

function sourcePrice(product) {
  return product.costPrice ?? product.agentPrice1 ?? product.agentPrice2 ??
    product.agentPrice3 ?? product.priceLimit ?? null;
}

function upstreamProductId(product) {
  const parsed = Number.parseInt(String(product?.raw?.id ?? ""), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isPublicSnapshot(raw) {
  return raw?.collectionMode === "public_shop" || raw?.publicPrice === true;
}

function initialSchedule(sourceKey, intervalMinutes, baseTime = nowIso()) {
  const maxJitter = Math.max(1, Math.min(Number(intervalMinutes || 1440), 360));
  const digest = createHash("sha256").update(String(sourceKey || "unknown")).digest();
  const minutes = digest.readUInt32BE(0) % maxJitter;
  return new Date(new Date(baseTime).getTime() + minutes * 60000).toISOString();
}
function ftsSearchQuery(value) {
  const normalized = String(value || "").normalize("NFKC").toLocaleLowerCase("zh-CN");
  const terms = normalized.match(/[\p{L}\p{N}_]+/gu) || [];
  if (!terms.length) return "";
  return terms
    .slice(0, 12)
    .map((term) => '"' + term.replace(/"/g, '""') + '"*')
    .join(" AND ");
}

export class RadarDatabase {
  constructor(databasePath, options = {}) {
    if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.database.exec("PRAGMA foreign_keys = ON");
    this.database.exec("PRAGMA busy_timeout = 5000");
    if (databasePath !== ":memory:") this.database.exec("PRAGMA journal_mode = WAL");
    this.migrate();
    this.prepareStatements();
    const maintenanceStartedAt = nowIso();
    this.startupMaintenance = {
      startedAt: maintenanceStartedAt,
      interruptedRunsRecovered: this.recoverInterruptedRuns(maintenanceStartedAt),
      connectionStatesUpdated: this.backfillConnectionStates(),
      productOffersCreated: this.backfillProductOffers(),
      classificationsUpdated: this.backfillClassifications(),
      classificationRuleVersion: CLASSIFICATION_RULE_VERSION,
      searchIndex: this.setupSearchIndex(),
      retention: this.runRetentionMaintenance(options, maintenanceStartedAt),
      knownShopSeed: this.importKnownShopSeed(options.knownShopSeed, maintenanceStartedAt),
      finishedAt: nowIso(),
    };
  }

  migrate() {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS shops (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_key TEXT NOT NULL UNIQUE,
        agent_key TEXT,
        shop_token TEXT,
        name TEXT NOT NULL,
        url TEXT,
        goods_count INTEGER,
        tags_json TEXT NOT NULL DEFAULT '[]',
        raw_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform_product_key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        normalized_name TEXT NOT NULL,
        supplier_key TEXT NOT NULL,
        supplier_name TEXT NOT NULL,
        category_name TEXT,
        cost_price REAL,
        agent_price1 REAL,
        agent_price2 REAL,
        agent_price3 REAL,
        price_limit REAL,
        stock INTEGER,
        status INTEGER,
        connected INTEGER,
        goods_key TEXT,
        shop_token TEXT,
        agent_key TEXT,
        source_url TEXT,
        matched_keyword TEXT,
        platform TEXT,
        canonical_product TEXT,
        canonical_label TEXT,
        delivery_type TEXT,
        account_mode TEXT,
        duration_days INTEGER,
        warranty_type TEXT,
        warranty_days INTEGER,
        region TEXT,
        binding_state TEXT,
        price_unit TEXT,
        risk_flags_json TEXT NOT NULL DEFAULT '[]',
        comparison_key TEXT,
        classification_confidence REAL,
        classification_status TEXT,
        classification_reason TEXT,
        classification_rule_version TEXT,
        manual_override INTEGER NOT NULL DEFAULT 0,
        raw_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trigger_type TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        shops_seen INTEGER NOT NULL DEFAULT 0,
        products_seen INTEGER NOT NULL DEFAULT 0,
        keywords_completed INTEGER NOT NULL DEFAULT 0,
        warning_count INTEGER NOT NULL DEFAULT 0,
        message TEXT
      );

      CREATE TABLE IF NOT EXISTS collection_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_type TEXT NOT NULL,
        source_key TEXT NOT NULL,
        shop_source_key TEXT,
        name TEXT NOT NULL,
        base_url TEXT,
        shop_token TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        is_manual INTEGER NOT NULL DEFAULT 0,
        priority INTEGER NOT NULL DEFAULT 0,
        score INTEGER NOT NULL DEFAULT 0,
        score_reason TEXT,
        interval_minutes INTEGER NOT NULL DEFAULT 1440,
        last_run_at TEXT,
        next_run_at TEXT,
        last_status TEXT,
        last_error TEXT,
        last_error_code TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        disabled_reason TEXT,
        last_request_count INTEGER NOT NULL DEFAULT 0,
        config_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_type, source_key)
      );

      CREATE TABLE IF NOT EXISTS collection_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trigger_type TEXT NOT NULL,
        mode TEXT NOT NULL,
        source_key TEXT,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        shops_seen INTEGER NOT NULL DEFAULT 0,
        products_seen INTEGER NOT NULL DEFAULT 0,
        request_count INTEGER NOT NULL DEFAULT 0,
        warning_count INTEGER NOT NULL DEFAULT 0,
        message TEXT
      );

      CREATE TABLE IF NOT EXISTS product_sources (
        product_key TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_key TEXT NOT NULL,
        discovery_term TEXT NOT NULL DEFAULT '',
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        raw_hash TEXT,
        PRIMARY KEY(product_key, source_type, source_key, discovery_term)
      );

      CREATE TABLE IF NOT EXISTS keyword_matches (
        product_key TEXT NOT NULL,
        keyword TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY(product_key, keyword)
      );

      CREATE TABLE IF NOT EXISTS price_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_key TEXT NOT NULL,
        price_type TEXT NOT NULL,
        price REAL,
        stock INTEGER,
        status INTEGER,
        observed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS product_offers (
        product_key TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_key TEXT NOT NULL,
        price_type TEXT NOT NULL,
        price REAL,
        cost_price REAL,
        agent_price1 REAL,
        agent_price2 REAL,
        agent_price3 REAL,
        price_limit REAL,
        stock INTEGER,
        status INTEGER,
        connected INTEGER,
        connectable INTEGER NOT NULL DEFAULT 0,
        merchant_product_id INTEGER,
        goods_key TEXT,
        shop_token TEXT,
        agent_key TEXT,
        source_url TEXT,
        raw_json TEXT NOT NULL,
        raw_hash TEXT,
        available INTEGER NOT NULL DEFAULT 1,
        missing_count INTEGER NOT NULL DEFAULT 0,
        stale_since TEXT,
        last_scan_id TEXT,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY(product_key, source_type, source_key)
      );

      CREATE INDEX IF NOT EXISTS idx_products_name ON products(normalized_name);
      CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(supplier_key);
      CREATE INDEX IF NOT EXISTS idx_products_cost ON products(cost_price);
      CREATE INDEX IF NOT EXISTS idx_products_stock ON products(stock, status);
      CREATE INDEX IF NOT EXISTS idx_products_seen ON products(last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_shops_seen ON shops(last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_product_sources_source ON product_sources(source_key);
      CREATE INDEX IF NOT EXISTS idx_price_history_product ON price_history(product_key, observed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_product_offers_source ON product_offers(source_type, source_key, available);
      CREATE INDEX IF NOT EXISTS idx_product_offers_product ON product_offers(product_key, available, last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_collection_sources_due ON collection_sources(enabled, next_run_at, priority, last_run_at);
    `);

    const productColumns = new Map(
      this.database.prepare("PRAGMA table_info(products)").all().map((column) => [column.name, column]),
    );
    const additions = [
      ["platform", "TEXT"],
      ["canonical_product", "TEXT"],
      ["canonical_label", "TEXT"],
      ["delivery_type", "TEXT"],
      ["account_mode", "TEXT"],
      ["duration_days", "INTEGER"],
      ["warranty_type", "TEXT"],
      ["warranty_days", "INTEGER"],
      ["region", "TEXT"],
      ["binding_state", "TEXT"],
      ["price_unit", "TEXT"],
      ["risk_flags_json", "TEXT NOT NULL DEFAULT '[]'"],
      ["comparison_key", "TEXT"],
      ["classification_confidence", "REAL"],
      ["classification_status", "TEXT"],
      ["classification_reason", "TEXT"],
      ["classification_rule_version", "TEXT"],
      ["manual_override", "INTEGER NOT NULL DEFAULT 0"],
      ["primary_source_type", "TEXT NOT NULL DEFAULT 'merchant_search'"],
      ["connectable", "INTEGER NOT NULL DEFAULT 1"],
      ["availability_status", "TEXT NOT NULL DEFAULT 'active'"],
      ["stale_since", "TEXT"],
    ];
    for (const [name, definition] of additions) {
      if (!productColumns.has(name)) this.database.exec(`ALTER TABLE products ADD COLUMN ${name} ${definition}`);
    }
    this.database.exec(`
      CREATE INDEX IF NOT EXISTS idx_products_platform ON products(platform, canonical_product);
      CREATE INDEX IF NOT EXISTS idx_products_delivery ON products(delivery_type, account_mode);
      CREATE INDEX IF NOT EXISTS idx_products_classification_status ON products(classification_status);
      CREATE INDEX IF NOT EXISTS idx_products_comparison_key ON products(comparison_key);
      CREATE INDEX IF NOT EXISTS idx_products_availability ON products(availability_status, status, stock);
    `);

    const offerColumns = new Map(
      this.database.prepare("PRAGMA table_info(product_offers)").all().map((column) => [column.name, column]),
    );
    if (!offerColumns.has("missing_count")) {
      this.database.exec("ALTER TABLE product_offers ADD COLUMN missing_count INTEGER NOT NULL DEFAULT 0");
    }

    const collectionColumns = new Map(
      this.database.prepare("PRAGMA table_info(collection_sources)").all().map((column) => [column.name, column]),
    );
    const collectionAdditions = [
      ["last_error_code", "TEXT"],
      ["consecutive_failures", "INTEGER NOT NULL DEFAULT 0"],
      ["disabled_reason", "TEXT"],
      ["last_request_count", "INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [name, definition] of collectionAdditions) {
      if (!collectionColumns.has(name)) {
        this.database.exec(`ALTER TABLE collection_sources ADD COLUMN ${name} ${definition}`);
      }
    }
    this.database.exec(`
      CREATE INDEX IF NOT EXISTS idx_collection_sources_due
      ON collection_sources(enabled, next_run_at, priority, last_run_at);
    `);
  }

  recoverInterruptedRuns(finishedAt = nowIso()) {
    const message = "服务曾异常中断，已在重启时恢复状态。";
    const syncRuns = this.database.prepare(`
      UPDATE sync_runs SET
        status = 'failed', finished_at = ?,
        message = CASE WHEN message IS NULL OR message = '' THEN ? ELSE message || '；' || ? END
      WHERE status = 'running'
    `).run(finishedAt, message, message).changes;
    const collectionRuns = this.database.prepare(`
      UPDATE collection_runs SET
        status = 'failed', finished_at = ?,
        message = CASE WHEN message IS NULL OR message = '' THEN ? ELSE message || '；' || ? END
      WHERE status = 'running'
    `).run(finishedAt, message, message).changes;
    return { syncRuns, collectionRuns };
  }

  setupSearchIndex() {
    this.ftsEnabled = false;
    try {
      this.database.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
          name, supplier_name, category_name, canonical_label,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE TRIGGER IF NOT EXISTS products_fts_ai AFTER INSERT ON products BEGIN
          INSERT INTO products_fts(rowid, name, supplier_name, category_name, canonical_label)
          VALUES (new.id, new.name, new.supplier_name, new.category_name, new.canonical_label);
        END;
        CREATE TRIGGER IF NOT EXISTS products_fts_ad AFTER DELETE ON products BEGIN
          DELETE FROM products_fts WHERE rowid = old.id;
        END;
        CREATE TRIGGER IF NOT EXISTS products_fts_au AFTER UPDATE OF name, supplier_name, category_name, canonical_label ON products BEGIN
          DELETE FROM products_fts WHERE rowid = old.id;
          INSERT INTO products_fts(rowid, name, supplier_name, category_name, canonical_label)
          VALUES (new.id, new.name, new.supplier_name, new.category_name, new.canonical_label);
        END;
      `);
      const productCount = Number(this.database.prepare("SELECT COUNT(*) AS count FROM products").get().count || 0);
      const indexCount = Number(this.database.prepare("SELECT COUNT(*) AS count FROM products_fts").get().count || 0);
      let reindexed = 0;
      if (productCount !== indexCount) {
        this.database.exec(`
          DELETE FROM products_fts;
          INSERT INTO products_fts(rowid, name, supplier_name, category_name, canonical_label)
          SELECT id, name, supplier_name, category_name, canonical_label FROM products;
        `);
        reindexed = productCount;
      }
      this.ftsEnabled = true;
      return { enabled: true, reindexed };
    } catch {
      this.ftsEnabled = false;
      return { enabled: false, reindexed: 0 };
    }
  }

  runRetentionMaintenance(options = {}, referenceTime = nowIso()) {
    const parsedReference = new Date(referenceTime).getTime();
    const referenceMs = Number.isFinite(parsedReference) ? parsedReference : Date.now();
    const historyDays = clampInteger(options.priceHistoryRetentionDays, 365, 1, 36500);
    const historyLimit = clampInteger(options.priceHistoryMaxPerProduct, 1000, 1, 100000);
    const runDays = clampInteger(options.runHistoryRetentionDays, 180, 1, 36500);
    const historyCutoff = new Date(referenceMs - historyDays * 86400000).toISOString();
    const runCutoff = new Date(referenceMs - runDays * 86400000).toISOString();
    const expiredHistory = this.database
      .prepare("DELETE FROM price_history WHERE observed_at < ?")
      .run(historyCutoff).changes;
    const excessHistory = this.database.prepare(`
      DELETE FROM price_history WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY product_key ORDER BY observed_at DESC, id DESC
          ) AS row_number
          FROM price_history
        ) WHERE row_number > ?
      )
    `).run(historyLimit).changes;
    const syncRuns = this.database.prepare(`
      DELETE FROM sync_runs
      WHERE status <> 'running' AND COALESCE(finished_at, started_at) < ?
    `).run(runCutoff).changes;
    const collectionRuns = this.database.prepare(`
      DELETE FROM collection_runs
      WHERE status <> 'running' AND COALESCE(finished_at, started_at) < ?
    `).run(runCutoff).changes;
    return {
      priceHistoryDeleted: expiredHistory + excessHistory,
      syncRunsDeleted: syncRuns,
      collectionRunsDeleted: collectionRuns,
      priceHistoryRetentionDays: historyDays,
      priceHistoryMaxPerProduct: historyLimit,
      runHistoryRetentionDays: runDays,
    };
  }

  importKnownShopSeed(seedInput, importedAt = nowIso()) {
    if (!seedInput) {
      return { available: false, version: null, total: 0, added: 0, reused: 0 };
    }

    const seed = parseKnownShopSeed(seedInput);
    let added = 0;
    let reused = 0;
    const findExisting = this.database.prepare(`
      SELECT source_key
      FROM collection_sources
      WHERE source_type = 'public_shop'
        AND LOWER(RTRIM(TRIM(COALESCE(base_url, '')), '/')) = LOWER(?)
        AND TRIM(COALESCE(shop_token, '')) = ?
      LIMIT 1
    `);

    this.transaction(() => {
      for (const shop of seed.shops) {
        if (findExisting.get(shop.baseUrl, shop.shopToken)) {
          reused += 1;
          continue;
        }

        this.upsertShop({
          sourceKey: shop.sourceKey,
          agentKey: null,
          shopToken: shop.shopToken,
          name: shop.name,
          url: shop.url,
          goodsCount: null,
          tags: ["内置已知店铺"],
          raw: { source: "bundled_known_shop_seed", seedVersion: seed.version },
        }, importedAt);

        this.upsertCollectionSource({
          sourceType: "public_shop",
          sourceKey: shop.sourceKey,
          shopSourceKey: shop.sourceKey,
          name: shop.name,
          baseUrl: shop.baseUrl,
          shopToken: shop.shopToken,
          enabled: true,
          isManual: false,
          priority: 10,
          score: 10,
          scoreReason: `内置公开店铺种子 ${seed.version}`,
          intervalMinutes: 10080,
        }, importedAt);
        added += 1;
      }
    });

    return { available: true, version: seed.version, total: seed.shops.length, added, reused };
  }

  backfillProductOffers() {
    const rows = this.database.prepare(`
      SELECT p.* FROM products p
      WHERE NOT EXISTS (
        SELECT 1 FROM product_offers po WHERE po.product_key = p.platform_product_key
      )
    `).all();
    if (!rows.length) return 0;
    const insert = this.database.prepare(`
      INSERT INTO product_offers (
        product_key, source_type, source_key, price_type, price, cost_price,
        agent_price1, agent_price2, agent_price3, price_limit, stock, status,
        connected, connectable, merchant_product_id, goods_key, shop_token,
        agent_key, source_url, raw_json, raw_hash, available, stale_since,
        last_scan_id, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?)
    `);
    const updateProduct = this.database.prepare(`
      UPDATE products SET primary_source_type = ?, connectable = ? WHERE id = ?
    `);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        let raw = {};
        try { raw = JSON.parse(row.raw_json || "{}"); } catch { raw = {}; }
        const publicSnapshot = isPublicSnapshot(raw);
        const sourceType = publicSnapshot ? "public_shop" : "merchant_search";
        const sourceKey = row.supplier_key || "unknown";
        const merchantId = publicSnapshot ? null : Number.parseInt(String(raw?.id ?? ""), 10) || null;
        const connectable = sourceType === "merchant_search" && merchantId ? 1 : 0;
        const price = row.cost_price ?? row.agent_price1 ?? row.agent_price2 ?? row.agent_price3 ?? row.price_limit ?? null;
        const hash = createHash("sha256").update(row.raw_json || "{}").digest("hex");
        insert.run(
          row.platform_product_key, sourceType, sourceKey,
          publicSnapshot ? "public_sale" : "merchant_cost", price,
          row.cost_price, row.agent_price1, row.agent_price2, row.agent_price3,
          row.price_limit, row.stock, row.status, row.connected, connectable,
          merchantId, row.goods_key, row.shop_token, row.agent_key, row.source_url,
          row.raw_json || "{}", hash, row.first_seen_at, row.last_seen_at,
        );
        updateProduct.run(sourceType, connectable, row.id);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return rows.length;
  }

  backfillClassifications() {
    const rows = this.database
      .prepare(`
        SELECT id, name, category_name, matched_keyword
        FROM products
        WHERE COALESCE(manual_override, 0) = 0
          AND COALESCE(classification_rule_version, '') <> ?
      `)
      .all(CLASSIFICATION_RULE_VERSION);
    if (!rows.length) return 0;

    const update = this.database.prepare(`
      UPDATE products SET
        platform = ?, canonical_product = ?, canonical_label = ?, delivery_type = ?,
        account_mode = ?, duration_days = ?, warranty_type = ?, warranty_days = ?,
        region = ?, binding_state = ?, price_unit = ?, risk_flags_json = ?,
        comparison_key = ?, classification_confidence = ?, classification_status = ?,
        classification_reason = ?, classification_rule_version = ?
      WHERE id = ?
    `);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        const result = classifyProduct({
          name: row.name,
          categoryName: row.category_name,
          matchedKeyword: row.matched_keyword,
        });
        update.run(
          result.platform,
          result.canonicalProduct,
          result.canonicalLabel,
          result.deliveryType,
          result.accountMode,
          result.durationDays,
          result.warrantyType,
          result.warrantyDays,
          result.region,
          result.bindingState,
          result.priceUnit,
          json(result.riskFlags),
          result.comparisonKey,
          result.classificationConfidence,
          result.classificationStatus,
          result.classificationReason,
          result.classificationRuleVersion,
          row.id,
        );
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return rows.length;
  }

  backfillConnectionStates() {
    const rows = this.database
      .prepare("SELECT id, raw_json FROM products WHERE connected IS NULL")
      .all();
    if (!rows.length) return 0;
    const update = this.database.prepare("UPDATE products SET connected = ? WHERE id = ?");
    let updated = 0;
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        let raw;
        try {
          raw = JSON.parse(row.raw_json || "{}");
        } catch {
          continue;
        }
        if (!raw || !Object.prototype.hasOwnProperty.call(raw, "child")) continue;
        const child = raw.child;
        const connected = Array.isArray(child)
          ? (child.length ? 1 : 0)
          : child && typeof child === "object"
            ? (Object.keys(child).length ? 1 : 0)
            : child ? 1 : 0;
        update.run(connected, row.id);
        updated += 1;
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return updated;
  }

  prepareStatements() {
    this.upsertShopStatement = this.database.prepare(`
      INSERT INTO shops (
        source_key, agent_key, shop_token, name, url, goods_count, tags_json,
        raw_json, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_key) DO UPDATE SET
        agent_key = excluded.agent_key,
        shop_token = excluded.shop_token,
        name = excluded.name,
        url = excluded.url,
        goods_count = excluded.goods_count,
        tags_json = excluded.tags_json,
        raw_json = excluded.raw_json,
        last_seen_at = excluded.last_seen_at
    `);
    this.upsertProductStatement = this.database.prepare(`
      INSERT INTO products (
        platform_product_key, name, normalized_name, supplier_key, supplier_name,
        category_name, cost_price, agent_price1, agent_price2, agent_price3,
        price_limit, stock, status, connected, goods_key, shop_token, agent_key,
        source_url, matched_keyword, platform, canonical_product, canonical_label,
        delivery_type, account_mode, duration_days, warranty_type, warranty_days,
        region, binding_state, price_unit, risk_flags_json, comparison_key,
        classification_confidence, classification_status, classification_reason,
        classification_rule_version, manual_override, raw_json, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(platform_product_key) DO UPDATE SET
        name = excluded.name,
        normalized_name = excluded.normalized_name,
        supplier_key = excluded.supplier_key,
        supplier_name = excluded.supplier_name,
        category_name = excluded.category_name,
        cost_price = excluded.cost_price,
        agent_price1 = excluded.agent_price1,
        agent_price2 = excluded.agent_price2,
        agent_price3 = excluded.agent_price3,
        price_limit = excluded.price_limit,
        stock = excluded.stock,
        status = excluded.status,
        connected = excluded.connected,
        goods_key = excluded.goods_key,
        shop_token = excluded.shop_token,
        agent_key = excluded.agent_key,
        source_url = excluded.source_url,
        matched_keyword = excluded.matched_keyword,
        platform = CASE WHEN products.manual_override = 1 THEN products.platform ELSE excluded.platform END,
        canonical_product = CASE WHEN products.manual_override = 1 THEN products.canonical_product ELSE excluded.canonical_product END,
        canonical_label = CASE WHEN products.manual_override = 1 THEN products.canonical_label ELSE excluded.canonical_label END,
        delivery_type = CASE WHEN products.manual_override = 1 THEN products.delivery_type ELSE excluded.delivery_type END,
        account_mode = CASE WHEN products.manual_override = 1 THEN products.account_mode ELSE excluded.account_mode END,
        duration_days = CASE WHEN products.manual_override = 1 THEN products.duration_days ELSE excluded.duration_days END,
        warranty_type = CASE WHEN products.manual_override = 1 THEN products.warranty_type ELSE excluded.warranty_type END,
        warranty_days = CASE WHEN products.manual_override = 1 THEN products.warranty_days ELSE excluded.warranty_days END,
        region = CASE WHEN products.manual_override = 1 THEN products.region ELSE excluded.region END,
        binding_state = CASE WHEN products.manual_override = 1 THEN products.binding_state ELSE excluded.binding_state END,
        price_unit = CASE WHEN products.manual_override = 1 THEN products.price_unit ELSE excluded.price_unit END,
        risk_flags_json = CASE WHEN products.manual_override = 1 THEN products.risk_flags_json ELSE excluded.risk_flags_json END,
        comparison_key = CASE WHEN products.manual_override = 1 THEN products.comparison_key ELSE excluded.comparison_key END,
        classification_confidence = CASE WHEN products.manual_override = 1 THEN products.classification_confidence ELSE excluded.classification_confidence END,
        classification_status = CASE WHEN products.manual_override = 1 THEN products.classification_status ELSE excluded.classification_status END,
        classification_reason = CASE WHEN products.manual_override = 1 THEN products.classification_reason ELSE excluded.classification_reason END,
        classification_rule_version = CASE WHEN products.manual_override = 1 THEN products.classification_rule_version ELSE excluded.classification_rule_version END,
        raw_json = excluded.raw_json,
        last_seen_at = excluded.last_seen_at
    `);
    this.getProductSourceStateStatement = this.database.prepare(`
      SELECT id, primary_source_type, connected FROM products WHERE platform_product_key = ?
    `);
    this.getProductOfferStatement = this.database.prepare(`
      SELECT price_type, price, stock, status, connected FROM product_offers
      WHERE product_key = ? AND source_type = ? AND source_key = ?
    `);
    this.upsertProductOfferStatement = this.database.prepare(`
      INSERT INTO product_offers (
        product_key, source_type, source_key, price_type, price, cost_price,
        agent_price1, agent_price2, agent_price3, price_limit, stock, status,
        connected, connectable, merchant_product_id, goods_key, shop_token,
        agent_key, source_url, raw_json, raw_hash, available, stale_since,
        last_scan_id, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?)
      ON CONFLICT(product_key, source_type, source_key) DO UPDATE SET
        price_type = excluded.price_type,
        price = excluded.price,
        cost_price = excluded.cost_price,
        agent_price1 = excluded.agent_price1,
        agent_price2 = excluded.agent_price2,
        agent_price3 = excluded.agent_price3,
        price_limit = excluded.price_limit,
        stock = excluded.stock,
        status = excluded.status,
        connected = excluded.connected,
        connectable = excluded.connectable,
        merchant_product_id = excluded.merchant_product_id,
        goods_key = excluded.goods_key,
        shop_token = excluded.shop_token,
        agent_key = excluded.agent_key,
        source_url = excluded.source_url,
        raw_json = excluded.raw_json,
        raw_hash = excluded.raw_hash,
        available = 1,
        missing_count = 0,
        stale_since = NULL,
        last_scan_id = excluded.last_scan_id,
        last_seen_at = excluded.last_seen_at
    `);
    this.touchProductStatement = this.database.prepare(`
      UPDATE products SET last_seen_at = ?, availability_status = 'active', stale_since = NULL
      WHERE platform_product_key = ?
    `);
    this.setProductAuthorityStatement = this.database.prepare(`
      UPDATE products SET primary_source_type = ?, connectable = ?, availability_status = 'active', stale_since = NULL
      WHERE platform_product_key = ?
    `);
    this.upsertProductSourceStatement = this.database.prepare(`
      INSERT INTO product_sources (
        product_key, source_type, source_key, discovery_term, first_seen_at, last_seen_at, raw_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(product_key, source_type, source_key, discovery_term) DO UPDATE SET
        last_seen_at = excluded.last_seen_at,
        raw_hash = excluded.raw_hash
    `);
    this.upsertKeywordMatchStatement = this.database.prepare(`
      INSERT INTO keyword_matches (product_key, keyword, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(product_key, keyword) DO UPDATE SET last_seen_at = excluded.last_seen_at
    `);
    this.insertPriceHistoryStatement = this.database.prepare(`
      INSERT INTO price_history (product_key, price_type, price, stock, status, observed_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.upsertCollectionSourceStatement = this.database.prepare(`
      INSERT INTO collection_sources (
        source_type, source_key, shop_source_key, name, base_url, shop_token,
        enabled, is_manual, priority, score, score_reason, interval_minutes,
        next_run_at, config_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_type, source_key) DO UPDATE SET
        shop_source_key = excluded.shop_source_key,
        name = excluded.name,
        base_url = excluded.base_url,
        shop_token = excluded.shop_token,
        priority = excluded.priority,
        score = excluded.score,
        score_reason = excluded.score_reason,
        interval_minutes = CASE WHEN collection_sources.is_manual = 1 THEN collection_sources.interval_minutes ELSE excluded.interval_minutes END,
        config_json = excluded.config_json,
        updated_at = excluded.updated_at
    `);
  }

  transaction(fn) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  upsertShop(shop, seenAt = nowIso()) {
    return this.upsertShopStatement.run(
      shop.sourceKey,
      shop.agentKey || null,
      shop.shopToken || null,
      shop.name,
      shop.url || null,
      shop.goodsCount,
      json(shop.tags || []),
      json(shop.raw),
      seenAt,
      seenAt,
    );
  }

  upsertProduct(product, seenAt = nowIso()) {
    const classification = product.platform
      ? product
      : {
          ...product,
          ...classifyProduct({
            name: product.name,
            categoryName: product.categoryName,
            matchedKeyword: product.matchedKeyword,
          }),
        };
    return this.upsertProductStatement.run(
      classification.platformProductKey,
      classification.name,
      classification.normalizedName,
      classification.supplierKey,
      classification.supplierName,
      classification.categoryName || null,
      classification.costPrice,
      classification.agentPrice1,
      classification.agentPrice2,
      classification.agentPrice3,
      classification.priceLimit,
      classification.stock,
      classification.status,
      classification.connected,
      classification.goodsKey || null,
      classification.shopToken || null,
      classification.agentKey || null,
      classification.sourceUrl || null,
      classification.matchedKeyword || null,
      classification.platform,
      classification.canonicalProduct,
      classification.canonicalLabel,
      classification.deliveryType,
      classification.accountMode,
      classification.durationDays,
      classification.warrantyType,
      classification.warrantyDays,
      classification.region,
      classification.bindingState,
      classification.priceUnit,
      json(classification.riskFlags),
      classification.comparisonKey,
      classification.classificationConfidence,
      classification.classificationStatus,
      classification.classificationReason,
      classification.classificationRuleVersion,
      classification.manualOverride || 0,
      json(classification.raw),
      seenAt,
      seenAt,
    );
  }

  recordCollectedProduct(product, source = {}, seenAt = nowIso()) {
    const sourceType = source.sourceType || "merchant_search";
    const sourceKey = source.sourceKey || product.supplierKey || "unknown";
    const discoveryTerm = source.discoveryTerm || product.matchedKeyword || "";
    const priceType = source.priceType || (sourceType === "public_shop" ? "public_sale" : "merchant_cost");
    const price = sourcePrice(product);
    const merchantId = sourceType === "merchant_search" ? upstreamProductId(product) : null;
    const connectable = sourceType === "merchant_search" && merchantId ? 1 : 0;
    const rawJson = json(product.raw);
    const rawHash = createHash("sha256").update(rawJson).digest("hex");
    const previousOffer = this.getProductOfferStatement.get(
      product.platformProductKey,
      sourceType,
      sourceKey,
    );
    const existingProduct = this.getProductSourceStateStatement.get(product.platformProductKey);

    this.upsertProductOfferStatement.run(
      product.platformProductKey, sourceType, sourceKey, priceType, price,
      product.costPrice, product.agentPrice1, product.agentPrice2, product.agentPrice3,
      product.priceLimit, product.stock, product.status, product.connected, connectable,
      merchantId, product.goodsKey || null, product.shopToken || null,
      product.agentKey || null, product.sourceUrl || null, rawJson, rawHash,
      source.scanId || null, seenAt, seenAt,
    );

    const merchantAuthoritative = sourceType === "merchant_search";
    const shouldUpdatePrimary = !existingProduct || merchantAuthoritative ||
      existingProduct.primary_source_type !== "merchant_search";
    let result;
    if (shouldUpdatePrimary) {
      result = this.upsertProduct(product, seenAt);
      this.setProductAuthorityStatement.run(sourceType, connectable, product.platformProductKey);
    } else {
      result = this.touchProductStatement.run(seenAt, product.platformProductKey);
    }

    this.upsertProductSourceStatement.run(
      product.platformProductKey, sourceType, sourceKey, discoveryTerm,
      seenAt, seenAt, rawHash,
    );
    if (discoveryTerm) {
      this.upsertKeywordMatchStatement.run(
        product.platformProductKey,
        discoveryTerm,
        seenAt,
        seenAt,
      );
    }

    if (!previousOffer || previousOffer.price_type !== priceType ||
      previousOffer.price !== price || previousOffer.stock !== product.stock ||
      previousOffer.status !== product.status || previousOffer.connected !== product.connected) {
      this.insertPriceHistoryStatement.run(
        product.platformProductKey,
        priceType,
        price,
        product.stock,
        product.status,
        seenAt,
      );
    }
    return result;
  }

  finalizeProductOfferScan({ sourceType, sourceKey = "", scanId, completed, seenAt = nowIso() }) {
    if (!completed || !sourceType || !scanId) return { marked: 0, products: 0 };
    const sourceClause = sourceKey ? "source_type = ? AND source_key = ?" : "source_type = ?";
    const sourceParams = sourceKey ? [sourceType, sourceKey] : [sourceType];
    const affected = this.database.prepare(`
      SELECT DISTINCT product_key FROM product_offers
      WHERE ${sourceClause} AND COALESCE(last_scan_id, '') <> ?
    `).all(...sourceParams, scanId);
    if (!affected.length) return { marked: 0, products: 0 };

    const result = this.database.prepare(`
      UPDATE product_offers SET
        missing_count = missing_count + 1,
        available = CASE WHEN missing_count + 1 >= 2 THEN 0 ELSE 1 END,
        stale_since = COALESCE(stale_since, ?)
      WHERE ${sourceClause} AND COALESCE(last_scan_id, '') <> ?
    `).run(seenAt, ...sourceParams, scanId);

    const refresh = this.database.prepare(`
      UPDATE products SET
        availability_status = CASE
          WHEN EXISTS (
            SELECT 1 FROM product_offers po
            WHERE po.product_key = products.platform_product_key AND po.missing_count = 0
          ) THEN 'active'
          WHEN EXISTS (
            SELECT 1 FROM product_offers po
            WHERE po.product_key = products.platform_product_key AND po.missing_count = 1
          ) THEN 'stale'
          ELSE 'unavailable'
        END,
        stale_since = CASE
          WHEN EXISTS (
            SELECT 1 FROM product_offers po
            WHERE po.product_key = products.platform_product_key AND po.missing_count = 0
          ) THEN NULL
          ELSE COALESCE(products.stale_since, ?)
        END,
        connectable = CASE WHEN EXISTS (
          SELECT 1 FROM product_offers po
          WHERE po.product_key = products.platform_product_key
            AND po.source_type = 'merchant_search'
            AND po.missing_count = 0 AND po.connectable = 1
        ) THEN 1 ELSE 0 END
      WHERE platform_product_key = ?
    `);
    for (const row of affected) refresh.run(seenAt, row.product_key);
    return { marked: Number(result.changes || 0), products: affected.length };
  }

  upsertCollectionSource(source, updatedAt = nowIso()) {
    const intervalMinutes = clampInteger(source.intervalMinutes, 1440, 30, 43200);
    const nextRunAt = source.nextRunAt || initialSchedule(source.sourceKey, intervalMinutes, updatedAt);
    return this.upsertCollectionSourceStatement.run(
      source.sourceType || "public_shop",
      source.sourceKey,
      source.shopSourceKey || source.sourceKey,
      source.name || "未命名店铺",
      source.baseUrl || null,
      source.shopToken || null,
      source.enabled === false ? 0 : 1,
      source.isManual ? 1 : 0,
      source.priority || 0,
      source.score || 0,
      source.scoreReason || null,
      intervalMinutes,
      nextRunAt,
      json(source.config || {}),
      updatedAt,
      updatedAt,
    );
  }

  refreshCollectionSources(shopBaseUrl) {
    const shops = this.database.prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM products p
          WHERE p.supplier_key IN (s.source_key, COALESCE(s.agent_key, ''), COALESCE(s.shop_token, ''))
        ) AS matched_product_count
      FROM shops s
      WHERE COALESCE(s.shop_token, '') <> ''
    `).all();
    const aiPattern = /(chatgpt|openai|gpt|claude|anthropic|gemini|grok|cursor|copilot|midjourney|suno|api|k12|\u4eba\u5de5\u667a\u80fd|\u8d26\u53f7|\u90ae\u7bb1|\u63a5\u7801|\u8f6f\u4ef6|\u4f1a\u5458)/i;
    let updated = 0;
    this.transaction(() => {
      for (const shop of shops) {
        let tags = [];
        try { tags = JSON.parse(shop.tags_json || "[]"); } catch { tags = []; }
        const textMatched = aiPattern.test(`${shop.name} ${tags.join(" ")}`);
        const matchedProducts = Number(shop.matched_product_count || 0);
        const score = (matchedProducts > 0 ? 20 : 0) + (textMatched ? 10 : 0) + (Number(shop.goods_count || 0) > 0 ? 2 : 0);
        const reasons = [];
        if (matchedProducts > 0) reasons.push(`已有 ${matchedProducts} 个 AI 商品`);
        if (textMatched) reasons.push("店铺名称或标签命中 AI 词");
        if (Number(shop.goods_count || 0) > 0) reasons.push("历史记录显示有商品");
        let baseUrl = shopBaseUrl;
        try { if (shop.url) baseUrl = new URL(shop.url).origin; } catch { /* use configured base URL */ }
        this.upsertCollectionSource({
          sourceType: "public_shop",
          sourceKey: shop.source_key,
          shopSourceKey: shop.source_key,
          name: shop.name,
          baseUrl,
          shopToken: shop.shop_token,
          enabled: true,
          priority: score,
          score,
          scoreReason: reasons.join("；") || "待抽样识别",
          intervalMinutes: matchedProducts > 0 ? 360 : textMatched ? 1440 : 10080,
        });
        updated += 1;
      }
    });
    return updated;
  }

  addManualCollectionShop(input) {
    const seenAt = nowIso();
    const existing = this.database.prepare(`
      SELECT cs.source_key, cs.shop_source_key
      FROM collection_sources cs
      WHERE cs.source_type = 'public_shop'
        AND LOWER(RTRIM(TRIM(COALESCE(cs.base_url, '')), '/')) = LOWER(RTRIM(TRIM(?), '/'))
        AND TRIM(COALESCE(cs.shop_token, '')) = TRIM(?)
      ORDER BY cs.is_manual DESC, cs.priority DESC, cs.updated_at DESC
      LIMIT 1
    `).get(input.baseUrl, input.shopToken);
    const sourceKey = existing?.source_key || input.sourceKey ||
      `manual:${createHash("sha256").update(`${input.baseUrl}|${input.shopToken}`).digest("hex").slice(0, 20)}`;
    const shopSourceKey = existing?.shop_source_key || sourceKey;
    if (existing) {
      this.database.prepare(`
        UPDATE collection_sources SET
          shop_source_key = ?, name = CASE WHEN TRIM(?) <> '' THEN ? ELSE name END,
          base_url = ?, shop_token = ?, enabled = 1, is_manual = 1,
          priority = MAX(priority, 100), score = MAX(score, 100), score_reason = '人工添加或导入',
          next_run_at = ?, disabled_reason = NULL, consecutive_failures = 0, updated_at = ?
        WHERE source_type = 'public_shop' AND source_key = ?
      `).run(shopSourceKey, input.name || "", input.name || "", input.baseUrl, input.shopToken,
        seenAt, seenAt, sourceKey);
    }
    this.upsertShop({
      sourceKey: shopSourceKey,
      agentKey: null,
      shopToken: input.shopToken,
      name: input.name || `手动店铺 ${input.shopToken.slice(0, 8)}`,
      url: input.url,
      goodsCount: null,
      tags: ["手动添加"],
      raw: { source: "manual", addedAt: seenAt },
    }, seenAt);
    if (existing) return sourceKey;
    this.upsertCollectionSource({
      sourceType: "public_shop",
      sourceKey,
      shopSourceKey: sourceKey,
      name: input.name || `手动店铺 ${input.shopToken.slice(0, 8)}`,
      baseUrl: input.baseUrl,
      shopToken: input.shopToken,
      enabled: true,
      isManual: true,
      priority: 100,
      score: 100,
      scoreReason: "人工添加",
      intervalMinutes: input.intervalMinutes || 360,
      nextRunAt: seenAt,
    }, seenAt);
    return sourceKey;
  }

  listCollectionSourceRows(limit, offset = 0) {
    return this.database.prepare(`
      WITH ranked_sources AS (
        SELECT cs.id, cs.source_type, cs.source_key, cs.name, cs.base_url, cs.enabled,
          cs.is_manual, cs.priority, cs.score, cs.score_reason, cs.interval_minutes,
          cs.last_run_at, cs.next_run_at, cs.last_status, cs.last_error,
          cs.created_at, cs.updated_at, s.url AS shop_url, cs.shop_token AS _shop_token,
          CASE WHEN LENGTH(COALESCE(cs.shop_token, '')) > 4
            THEN '••••' || SUBSTR(cs.shop_token, -4) ELSE cs.shop_token END AS token_hint,
          (SELECT COUNT(*) FROM product_sources ps WHERE ps.source_key = cs.source_key) AS collected_product_count,
          ROW_NUMBER() OVER (
            PARTITION BY LOWER(TRIM(COALESCE(NULLIF(s.url, ''),
              CASE WHEN COALESCE(cs.base_url, '') <> '' AND COALESCE(cs.shop_token, '') <> ''
                THEN RTRIM(cs.base_url, '/') || '/shop/' || cs.shop_token END, cs.source_key)))
            ORDER BY cs.is_manual DESC, cs.priority DESC, cs.score DESC, cs.updated_at DESC
          ) AS duplicate_rank
        FROM collection_sources cs
        LEFT JOIN shops s ON s.source_key = cs.shop_source_key
        WHERE cs.source_type = 'public_shop'
      )
      SELECT * FROM ranked_sources
      WHERE duplicate_rank = 1
      ORDER BY is_manual DESC, priority DESC, score DESC, updated_at DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset).map((row) => {
      const { _shop_token, duplicate_rank, ...source } = row;
      return { ...source, shop_url: collectionSourceShopUrl(row) };
    });
  }

  listCollectionSources(limit = 200) {
    return this.listCollectionSourceRows(clampInteger(limit, 200, 1, 1000));
  }

  listCollectionSourcesPage(filters = {}) {
    const requestedPage = clampInteger(filters.page, 1, 1, 100000);
    const pageSize = clampInteger(filters.pageSize, 12, 1, 100);
    const total = Number(this.database.prepare(`
      SELECT COUNT(DISTINCT LOWER(TRIM(COALESCE(NULLIF(s.url, ''),
        CASE WHEN COALESCE(cs.base_url, '') <> '' AND COALESCE(cs.shop_token, '') <> ''
          THEN RTRIM(cs.base_url, '/') || '/shop/' || cs.shop_token END, cs.source_key)))) AS count
      FROM collection_sources cs
      LEFT JOIN shops s ON s.source_key = cs.shop_source_key
      WHERE cs.source_type = 'public_shop'
    `).get().count || 0);
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, pageCount);
    const rows = this.listCollectionSourceRows(pageSize, (page - 1) * pageSize);
    return {
      rows,
      total,
      page,
      pageSize,
      pageCount,
      hasPrevious: page > 1,
      hasNext: page < pageCount,
    };
  }

  getCollectionSourceView(sourceKey) {
    const row = this.database.prepare(`
      SELECT cs.id, cs.source_type, cs.source_key, cs.name, cs.base_url, cs.enabled,
        cs.is_manual, cs.priority, cs.score, cs.score_reason, cs.interval_minutes,
        cs.last_run_at, cs.next_run_at, cs.last_status, cs.last_error,
        cs.created_at, cs.updated_at, s.url AS shop_url, cs.shop_token AS _shop_token,
        CASE WHEN LENGTH(COALESCE(cs.shop_token, '')) > 4
          THEN '••••' || SUBSTR(cs.shop_token, -4) ELSE cs.shop_token END AS token_hint,
        (SELECT COUNT(*) FROM product_sources ps WHERE ps.source_key = cs.source_key) AS collected_product_count
      FROM collection_sources cs
      LEFT JOIN shops s ON s.source_key = cs.shop_source_key
      WHERE cs.source_type = 'public_shop' AND cs.source_key = ?
    `).get(sourceKey);
    if (!row) return null;
    const { _shop_token, ...source } = row;
    return { ...source, shop_url: collectionSourceShopUrl(row) };
  }

  exportCollectionSources() {
    return this.listCollectionSourceRows(1000000, 0).map((source) => ({
      source_key: source.source_key,
      shop_url: source.shop_url,
      shop_name: source.name,
      enabled: Boolean(source.enabled),
      is_manual: Boolean(source.is_manual),
      priority: Number(source.priority || 0),
      score: Number(source.score || 0),
      interval_minutes: Number(source.interval_minutes || 1440),
      last_run_at: source.last_run_at || null,
      next_run_at: source.next_run_at || null,
      last_status: source.last_status || null,
      created_at: source.created_at,
      updated_at: source.updated_at,
    }));
  }

  getCollectionSource(sourceKey) {
    return this.database.prepare(`
      SELECT cs.*, s.url, s.agent_key
      FROM collection_sources cs
      LEFT JOIN shops s ON s.source_key = cs.shop_source_key
      WHERE cs.source_type = 'public_shop' AND cs.source_key = ?
    `).get(sourceKey);
  }

  listDueCollectionSources(limit = 20, sourceKey = "") {
    const cleanedLimit = clampInteger(limit, 20, 1, 500);
    if (sourceKey) {
      return this.database.prepare(`
        SELECT cs.*, s.url, s.agent_key
        FROM collection_sources cs
        LEFT JOIN shops s ON s.source_key = cs.shop_source_key
        WHERE cs.source_type = 'public_shop' AND cs.enabled = 1 AND cs.source_key = ?
        LIMIT 1
      `).all(sourceKey);
    }
    const current = nowIso();
    return this.database.prepare(`
      WITH ranked_sources AS (
        SELECT cs.*, s.url, s.agent_key,
          ROW_NUMBER() OVER (
            PARTITION BY LOWER(TRIM(COALESCE(NULLIF(s.url, ''),
              CASE WHEN COALESCE(cs.base_url, '') <> '' AND COALESCE(cs.shop_token, '') <> ''
                THEN RTRIM(cs.base_url, '/') || '/shop/' || cs.shop_token END, cs.source_key)))
            ORDER BY cs.is_manual DESC, cs.priority DESC, cs.score DESC, cs.updated_at DESC
          ) AS duplicate_rank
        FROM collection_sources cs
        LEFT JOIN shops s ON s.source_key = cs.shop_source_key
        WHERE cs.source_type = 'public_shop' AND cs.enabled = 1
      ), due AS (
        SELECT ranked_sources.*,
          CASE
            WHEN is_manual = 1 THEN 4
            WHEN priority >= 20 THEN 3
            WHEN priority >= 10 THEN 2
            ELSE 1
          END AS priority_weight,
          MAX(0.0,
            (julianday(?) - julianday(COALESCE(next_run_at, created_at))) * 1440.0 /
            MAX(30, interval_minutes)
          ) AS overdue_ratio
        FROM ranked_sources
        WHERE duplicate_rank = 1 AND (next_run_at IS NULL OR next_run_at <= ?)
      ), ranked AS (
        SELECT due.*,
          ROW_NUMBER() OVER (
            PARTITION BY priority_weight
            ORDER BY overdue_ratio DESC, COALESCE(last_run_at, '') ASC, score DESC
          ) AS band_rank
        FROM due
      )
      SELECT * FROM ranked
      ORDER BY
        CAST((band_rank - 1) / priority_weight AS INTEGER) ASC,
        priority_weight DESC,
        overdue_ratio DESC,
        COALESCE(last_run_at, '') ASC
      LIMIT ?
    `).all(current, current, cleanedLimit);
  }

  setCollectionSourceEnabled(sourceKey, enabled) {
    const current = nowIso();
    const target = this.database.prepare(`
      SELECT cs.base_url, cs.shop_token, s.url AS shop_url
      FROM collection_sources cs
      LEFT JOIN shops s ON s.source_key = cs.shop_source_key
      WHERE cs.source_type = 'public_shop' AND cs.source_key = ?
      LIMIT 1
    `).get(sourceKey);
    if (!target) return { changes: 0 };
    const publicUrlKey = collectionSourceShopUrl({ ...target, _shop_token: target.shop_token })
      .trim().replace(/\/+$/, "").toLowerCase();
    const baseUrlKey = String(target.base_url || "").trim().replace(/\/+$/, "").toLowerCase();
    const shopTokenKey = String(target.shop_token || "").trim();
    return this.database.prepare(`
      UPDATE collection_sources SET
        enabled = ?,
        next_run_at = CASE WHEN ? = 1 THEN COALESCE(next_run_at, ?) ELSE next_run_at END,
        disabled_reason = CASE WHEN ? = 1 THEN NULL ELSE disabled_reason END,
        consecutive_failures = CASE WHEN ? = 1 THEN 0 ELSE consecutive_failures END,
        updated_at = ?
      WHERE source_type = 'public_shop' AND source_key IN (
        SELECT candidate.source_key
        FROM collection_sources candidate
        LEFT JOIN shops candidate_shop ON candidate_shop.source_key = candidate.shop_source_key
        WHERE candidate.source_type = 'public_shop' AND (
          LOWER(RTRIM(TRIM(COALESCE(NULLIF(candidate_shop.url, ''),
            CASE WHEN COALESCE(candidate.base_url, '') <> '' AND COALESCE(candidate.shop_token, '') <> ''
              THEN RTRIM(candidate.base_url, '/') || '/shop/' || candidate.shop_token END, candidate.source_key)), '/')) = ?
          OR (
            LOWER(RTRIM(TRIM(COALESCE(candidate.base_url, '')), '/')) = ?
            AND TRIM(COALESCE(candidate.shop_token, '')) = ?
          )
        )
      )
    `).run(enabled ? 1 : 0, enabled ? 1 : 0, current, enabled ? 1 : 0,
      enabled ? 1 : 0, current, publicUrlKey, baseUrlKey, shopTokenKey);
  }

  markCollectionSourceResult(sourceKey, result) {
    const current = nowIso();
    const source = this.database.prepare(`
      SELECT interval_minutes, consecutive_failures, enabled
      FROM collection_sources WHERE source_type = 'public_shop' AND source_key = ?
    `).get(sourceKey);
    if (!source) return { changes: 0 };

    const success = result.status === "success";
    const errorCode = success ? null : String(result.code || "COLLECTION_ERROR");
    const upstreamStatus = Number(result.upstreamStatus || 0);
    const permanentMissing = [404, 410].includes(upstreamStatus) ||
      ["SHOP_NOT_FOUND", "SHOP_GONE"].includes(errorCode);
    const failures = success ? 0 : Number(source.consecutive_failures || 0) + 1;
    const disable = !success && permanentMissing && failures >= 3;
    const baseInterval = Math.max(30, Number(result.intervalMinutes || source.interval_minutes || 1440));
    let delayMinutes = baseInterval;
    if (!success) {
      if (errorCode === "RATE_LIMITED" || upstreamStatus === 429) {
        delayMinutes = Math.max(1440, baseInterval);
      } else if (permanentMissing) {
        delayMinutes = Math.min(10080, Math.max(1440, baseInterval * (2 ** Math.min(failures - 1, 3))));
      } else {
        delayMinutes = Math.min(10080, baseInterval * (2 ** Math.min(failures, 5)));
      }
    }
    const nextRun = new Date(Date.now() + delayMinutes * 60000).toISOString();
    return this.database.prepare(`
      UPDATE collection_sources SET
        last_run_at = ?, next_run_at = ?, last_status = ?, last_error = ?,
        last_error_code = ?, consecutive_failures = ?, last_request_count = ?,
        enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
        disabled_reason = CASE WHEN ? = 1 THEN ? WHEN ? = 1 THEN NULL ELSE disabled_reason END,
        updated_at = ?
      WHERE source_type = 'public_shop' AND source_key = ?
    `).run(
      current, nextRun, result.status, result.error || null, errorCode, failures,
      Math.max(0, Number(result.requestCount || 0)), disable ? 1 : 0,
      disable ? 1 : 0, disable ? `连续 ${failures} 次返回 HTTP ${upstreamStatus}` : null,
      success ? 1 : 0, current, sourceKey,
    );
  }

  startCollectionRun(triggerType, mode, sourceKey = null) {
    const result = this.database.prepare(`
      INSERT INTO collection_runs (trigger_type, mode, source_key, status, started_at)
      VALUES (?, ?, ?, 'running', ?)
    `).run(triggerType, mode, sourceKey, nowIso());
    return Number(result.lastInsertRowid);
  }

  finishCollectionRun(id, result) {
    this.database.prepare(`
      UPDATE collection_runs SET status = ?, finished_at = ?, shops_seen = ?, products_seen = ?,
        request_count = ?, warning_count = ?, message = ? WHERE id = ?
    `).run(result.status, nowIso(), result.shopsSeen || 0, result.productsSeen || 0,
      result.requestCount || 0, result.warningCount || 0, result.message || null, id);
  }

  getCollectionStats() {
    const current = nowIso();
    const sources = this.database.prepare(`
      WITH source_rows AS (
        SELECT cs.*,
          ROW_NUMBER() OVER (
            PARTITION BY LOWER(TRIM(COALESCE(NULLIF(s.url, ''),
              CASE WHEN COALESCE(cs.base_url, '') <> '' AND COALESCE(cs.shop_token, '') <> ''
                THEN RTRIM(cs.base_url, '/') || '/shop/' || cs.shop_token END, cs.source_key)))
            ORDER BY cs.is_manual DESC, cs.priority DESC, cs.score DESC, cs.updated_at DESC
          ) AS duplicate_rank
        FROM collection_sources cs
        LEFT JOIN shops s ON s.source_key = cs.shop_source_key
        WHERE cs.source_type = 'public_shop'
      )
      SELECT
        COUNT(*) AS source_count,
        SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled_count,
        SUM(CASE WHEN last_status = 'success' THEN 1 ELSE 0 END) AS successful_count,
        SUM(CASE WHEN last_status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
        SUM(CASE WHEN duplicate_rank = 1 THEN 1 ELSE 0 END) AS known_shop_count,
        SUM(CASE WHEN duplicate_rank = 1 AND enabled = 1 THEN 1 ELSE 0 END) AS enabled_shop_count,
        SUM(CASE WHEN duplicate_rank = 1 AND enabled = 1
          AND (next_run_at IS NULL OR next_run_at <= ?) THEN 1 ELSE 0 END) AS due_count
      FROM source_rows
    `).get(current);
    const latestRun = this.database.prepare("SELECT * FROM collection_runs ORDER BY id DESC LIMIT 1").get();
    return { ...sources, latest_run: latestRun || null };
  }

  listCollectionRuns(limit = 20) {
    return this.database.prepare("SELECT * FROM collection_runs ORDER BY id DESC LIMIT ?")
      .all(clampInteger(limit, 20, 1, 100));
  }

  startSyncRun(triggerType) {
    const result = this.database
      .prepare("INSERT INTO sync_runs (trigger_type, status, started_at) VALUES (?, 'running', ?)")
      .run(triggerType, nowIso());
    return Number(result.lastInsertRowid);
  }

  finishSyncRun(id, result) {
    this.database
      .prepare(`
        UPDATE sync_runs SET
          status = ?, finished_at = ?, shops_seen = ?, products_seen = ?,
          keywords_completed = ?, warning_count = ?, message = ?
        WHERE id = ?
      `)
      .run(
        result.status,
        nowIso(),
        result.shopsSeen || 0,
        result.productsSeen || 0,
        result.keywordsCompleted || 0,
        result.warningCount || 0,
        result.message || null,
        id,
      );
  }

  getStats() {
    const aggregate = this.database.prepare(`
      SELECT
        COUNT(*) AS product_count,
        COUNT(DISTINCT supplier_key) AS supplier_count,
        SUM(CASE WHEN availability_status = 'active' AND (
          EXISTS (
            SELECT 1 FROM product_offers po
            WHERE po.product_key = products.platform_product_key
              AND po.missing_count = 0
              AND COALESCE(po.stock, 0) > 0 AND COALESCE(po.status, 1) = 1
          )
          OR (
            NOT EXISTS (SELECT 1 FROM product_offers po WHERE po.product_key = products.platform_product_key)
            AND COALESCE(products.stock, 0) > 0 AND COALESCE(products.status, 1) = 1
          )
        ) THEN 1 ELSE 0 END) AS available_count,
        SUM(CASE WHEN connected = 1 THEN 1 ELSE 0 END) AS connected_count,
        SUM(CASE WHEN classification_status IN ('review', 'unclassified') THEN 1 ELSE 0 END) AS review_count,
        MIN(COALESCE(cost_price, agent_price1, agent_price2, agent_price3, price_limit)) AS lowest_price,
        MAX(last_seen_at) AS latest_product_at
      FROM products
    `).get();
    const shopCount = this.database.prepare("SELECT COUNT(*) AS count FROM shops").get();
    const lastRun = this.database
      .prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1")
      .get();
    return {
      ...aggregate,
      shop_count: shopCount.count,
      last_run: lastRun || null,
    };
  }

  listProducts(filters = {}) {
    const page = clampInteger(filters.page, 1, 1, 100000);
    const pageSize = clampInteger(filters.pageSize, 50, 10, filters.export ? 10000 : 200);
    const clauses = [];
    const params = [];
    const query = String(filters.query || "").trim().slice(0, 120);

    if (query) {
      const fullTextQuery = this.ftsEnabled ? ftsSearchQuery(query) : "";
      if (fullTextQuery) {
        clauses.push("products.id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ?)");
        params.push(fullTextQuery);
      } else {
        const search = `%${query}%`;
        clauses.push("(name LIKE ? OR supplier_name LIKE ? OR category_name LIKE ? OR canonical_label LIKE ?)");
        params.push(search, search, search, search);
      }
    }
    if (filters.availability === "available") {
      clauses.push(`availability_status = 'active' AND (
        EXISTS (
          SELECT 1 FROM product_offers po
          WHERE po.product_key = products.platform_product_key
            AND po.missing_count = 0
            AND COALESCE(po.stock, 0) > 0 AND COALESCE(po.status, 1) = 1
        )
        OR (
          NOT EXISTS (SELECT 1 FROM product_offers po WHERE po.product_key = products.platform_product_key)
          AND COALESCE(products.stock, 0) > 0 AND COALESCE(products.status, 1) = 1
        )
      )`);
    } else if (filters.availability === "unavailable") {
      clauses.push(`availability_status <> 'active' OR NOT (
        EXISTS (
          SELECT 1 FROM product_offers po
          WHERE po.product_key = products.platform_product_key
            AND po.missing_count = 0
            AND COALESCE(po.stock, 0) > 0 AND COALESCE(po.status, 1) = 1
        )
        OR (
          NOT EXISTS (SELECT 1 FROM product_offers po WHERE po.product_key = products.platform_product_key)
          AND COALESCE(products.stock, 0) > 0 AND COALESCE(products.status, 1) = 1
        )
      )`);
    }
    if (filters.connected === "connected") clauses.push("connected = 1");
    if (filters.connected === "unconnected") clauses.push("connected = 0");
    if (filters.platform) {
      clauses.push("platform = ?");
      params.push(String(filters.platform).slice(0, 60));
    }
    if (filters.canonicalProduct) {
      clauses.push("canonical_product = ?");
      params.push(String(filters.canonicalProduct).slice(0, 100));
    }
    if (filters.deliveryType) {
      clauses.push("delivery_type = ?");
      params.push(String(filters.deliveryType).slice(0, 60));
    }
    if (filters.accountMode) {
      clauses.push("account_mode = ?");
      params.push(String(filters.accountMode).slice(0, 60));
    }
    if (filters.reviewOnly) clauses.push("classification_status IN ('review', 'unclassified')");

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const comparisonPrice = `COALESCE((
      SELECT MIN(po.price) FROM product_offers po
      WHERE po.product_key = products.platform_product_key
        AND po.missing_count = 0
        AND COALESCE(po.stock, 0) > 0 AND COALESCE(po.status, 1) = 1
        AND po.price IS NOT NULL
    ), cost_price, agent_price1, agent_price2, agent_price3, price_limit)`;
    const sortMap = {
      cost_asc:
        "CASE WHEN comparison_price IS NULL THEN 1 ELSE 0 END, comparison_price ASC, last_seen_at DESC",
      cost_desc:
        "CASE WHEN comparison_price IS NULL THEN 1 ELSE 0 END, comparison_price DESC, last_seen_at DESC",
      stock_desc: "COALESCE(stock, 0) DESC, comparison_price ASC",
      updated_desc: "last_seen_at DESC",
      name_asc: "normalized_name ASC, comparison_price ASC",
    };
    const orderBy = sortMap[filters.sort] || sortMap.cost_asc;
    const offset = (page - 1) * pageSize;

    let count;
    let rows;
    if (filters.bestOnly) {
      // "Best price only" needs the window function to pick one row per
      // comparison group; keep the ranked CTE for this branch only.
      const rankedSql = `
        WITH ranked AS (
          SELECT
            products.*,
            ${comparisonPrice} AS comparison_price,
            ROW_NUMBER() OVER (
              PARTITION BY COALESCE(comparison_key, normalized_name)
              ORDER BY
                CASE WHEN COALESCE(stock, 0) > 0 AND COALESCE(status, 1) = 1 THEN 0 ELSE 1 END,
                CASE WHEN ${comparisonPrice} IS NULL THEN 1 ELSE 0 END,
                ${comparisonPrice},
                last_seen_at DESC
            ) AS price_rank
          FROM products
          ${where}
        )
      `;
      count = this.database
        .prepare(`${rankedSql} SELECT COUNT(*) AS count FROM ranked WHERE price_rank = 1`)
        .get(...params).count;
      rows = this.database
        .prepare(`${rankedSql} SELECT * FROM ranked WHERE price_rank = 1 ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
        .all(...params, pageSize, offset);
    } else {
      // No deduplication requested: skip the window function entirely so the
      // count is a plain indexed aggregate and rows avoid a full re-sort.
      count = this.database
        .prepare(`SELECT COUNT(*) AS count FROM products ${where}`)
        .get(...params).count;
      rows = this.database
        .prepare(`SELECT products.*, ${comparisonPrice} AS comparison_price FROM products ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
        .all(...params, pageSize, offset);
    }

    return {
      rows,
      total: count,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(count / pageSize)),
    };
  }

  listShops(limit = 200) {
    return this.database
      .prepare("SELECT * FROM shops ORDER BY last_seen_at DESC LIMIT ?")
      .all(clampInteger(limit, 200, 1, 1000));
  }

  getProductById(id) {
    return this.database.prepare("SELECT * FROM products WHERE id = ? LIMIT 1").get(id) || null;
  }

  markProductConnected(id) {
    return this.transaction(() => {
      const product = this.getProductById(id);
      if (!product) return { changes: 0 };
      const result = this.database.prepare("UPDATE products SET connected = 1 WHERE id = ?").run(id);
      this.database.prepare(`
        UPDATE product_offers SET connected = 1
        WHERE product_key = ? AND source_type = 'merchant_search'
      `).run(product.platform_product_key);
      return result;
    });
  }

  applyClassificationUpdate(id, result, manualOverride) {
    this.database.prepare(`
      UPDATE products SET
        platform = ?, canonical_product = ?, canonical_label = ?, delivery_type = ?,
        account_mode = ?, duration_days = ?, warranty_type = ?, warranty_days = ?,
        region = ?, binding_state = ?, price_unit = ?, risk_flags_json = ?,
        comparison_key = ?, classification_confidence = ?, classification_status = ?,
        classification_reason = ?, classification_rule_version = ?, manual_override = ?
      WHERE id = ?
    `).run(
      result.platform,
      result.canonicalProduct,
      result.canonicalLabel,
      result.deliveryType,
      result.accountMode,
      result.durationDays,
      result.warrantyType,
      result.warrantyDays,
      result.region,
      result.bindingState,
      result.priceUnit,
      json(result.riskFlags),
      result.comparisonKey,
      result.classificationConfidence,
      result.classificationStatus,
      result.classificationReason,
      result.classificationRuleVersion,
      manualOverride,
      id,
    );
  }

  setProductClassification(id, input) {
    const product = this.getProductById(id);
    if (!product) return { ok: false, code: "PRODUCT_NOT_FOUND" };

    if (input?.reset) {
      const fresh = classifyProduct({
        name: product.name,
        categoryName: product.category_name,
        matchedKeyword: product.matched_keyword,
      });
      this.applyClassificationUpdate(product.id, fresh, 0);
      return { ok: true, product: this.getProductById(product.id) };
    }

    let riskFlags = [];
    try { riskFlags = JSON.parse(product.risk_flags_json || "[]"); } catch { riskFlags = []; }
    const manual = manualClassification(input, {
      durationDays: product.duration_days,
      warrantyType: product.warranty_type,
      warrantyDays: product.warranty_days,
      region: product.region,
      bindingState: product.binding_state,
      riskFlags,
    });
    if (!manual) return { ok: false, code: "INVALID_CLASSIFICATION" };
    this.applyClassificationUpdate(product.id, manual, 1);
    return { ok: true, product: this.getProductById(product.id) };
  }

  getProductHistory(id, limit = 500) {
    const product = this.getProductById(id);
    if (!product) return null;
    const key = product.platform_product_key;
    const priceHistory = this.database.prepare(`
      SELECT price_type, price, stock, status, observed_at FROM (
        SELECT id, price_type, price, stock, status, observed_at
        FROM price_history WHERE product_key = ?
        ORDER BY observed_at DESC, id DESC LIMIT ?
      ) ORDER BY observed_at ASC, id ASC
    `).all(key, clampInteger(limit, 500, 1, 2000));
    const sources = this.database.prepare(`
      SELECT source_type, source_key, discovery_term, first_seen_at, last_seen_at
      FROM product_sources WHERE product_key = ?
      ORDER BY last_seen_at DESC LIMIT 100
    `).all(key);
    const keywords = this.database.prepare(`
      SELECT keyword, first_seen_at, last_seen_at
      FROM keyword_matches WHERE product_key = ?
      ORDER BY last_seen_at DESC LIMIT 100
    `).all(key);
    const offers = this.database.prepare(`
      SELECT source_type, source_key, price_type, price, stock, status, connected,
        connectable, merchant_product_id, source_url, available, missing_count, stale_since,
        first_seen_at, last_seen_at
      FROM product_offers WHERE product_key = ?
      ORDER BY CASE source_type WHEN 'merchant_search' THEN 0 ELSE 1 END, last_seen_at DESC
    `).all(key);
    return {
      product: {
        id: product.id,
        name: product.name,
        supplier_name: product.supplier_name,
        canonical_label: product.canonical_label,
        source_url: product.source_url,
        cost_price: product.cost_price,
        price_limit: product.price_limit,
        last_seen_at: product.last_seen_at,
      },
      priceHistory,
      sources,
      keywords,
      offers,
    };
  }

  getProductSparklines(ids, pointsPerProduct = 20) {
    const cleaned = [...new Set((Array.isArray(ids) ? ids : [])
      .map((value) => Number.parseInt(String(value), 10))
      .filter((id) => Number.isInteger(id) && id > 0))].slice(0, 200);
    if (!cleaned.length) return {};
    const placeholders = cleaned.map(() => "?").join(",");
    const rows = this.database.prepare(`
      SELECT id, price, price_type, observed_at FROM (
        SELECT p.id AS id, ph.price, ph.price_type, ph.observed_at,
          ROW_NUMBER() OVER (PARTITION BY ph.product_key ORDER BY ph.observed_at DESC, ph.id DESC) AS rn
        FROM products p
        JOIN price_history ph ON ph.product_key = p.platform_product_key
        WHERE p.id IN (${placeholders}) AND ph.price IS NOT NULL
      ) WHERE rn <= ?
      ORDER BY id, observed_at ASC
    `).all(...cleaned, clampInteger(pointsPerProduct, 20, 2, 100));
    const map = {};
    for (const row of rows) {
      (map[row.id] ||= []).push({
        price: row.price,
        price_type: row.price_type,
        observed_at: row.observed_at,
      });
    }
    return map;
  }

  getClassificationOptions() {
    const catalog = classificationCatalog();
    const platformCounts = this.database
      .prepare("SELECT platform AS value, COUNT(*) AS count FROM products WHERE platform IS NOT NULL GROUP BY platform ORDER BY count DESC")
      .all();
    const productCounts = this.database
      .prepare(`
        SELECT canonical_product AS value, canonical_label AS label, platform, COUNT(*) AS count
        FROM products
        WHERE canonical_product IS NOT NULL
        GROUP BY canonical_product, canonical_label, platform
        ORDER BY platform, count DESC, canonical_label
      `)
      .all();
    const deliveryCounts = this.database
      .prepare("SELECT delivery_type AS value, COUNT(*) AS count FROM products WHERE delivery_type IS NOT NULL GROUP BY delivery_type ORDER BY count DESC")
      .all();
    const modeCounts = this.database
      .prepare("SELECT account_mode AS value, COUNT(*) AS count FROM products WHERE account_mode IS NOT NULL GROUP BY account_mode ORDER BY count DESC")
      .all();
    const labelRows = (rows, labels) => rows.map((row) => ({ ...row, label: labels[row.value] || row.value }));
    const toOptions = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));
    return {
      ruleVersion: catalog.ruleVersion,
      platforms: labelRows(platformCounts, catalog.platformLabels),
      products: productCounts,
      deliveryTypes: labelRows(deliveryCounts, catalog.deliveryTypeLabels),
      accountModes: labelRows(modeCounts, catalog.accountModeLabels),
      // Full catalogs (independent of what exists in the DB) for the manual
      // classification dialog.
      catalog: {
        platforms: toOptions(catalog.platformLabels),
        products: toOptions(catalog.productLabels),
        deliveryTypes: toOptions(catalog.deliveryTypeLabels),
        accountModes: toOptions(catalog.accountModeLabels),
      },
    };
  }

  listSyncRuns(limit = 10) {
    return this.database
      .prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?")
      .all(clampInteger(limit, 10, 1, 100));
  }

  getStartupMaintenance() {
    return { ...this.startupMaintenance };
  }

  close() {
    this.database.close();
  }
}
