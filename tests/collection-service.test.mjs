import test from "node:test";
import assert from "node:assert/strict";
import { RadarDatabase } from "../src/db.mjs";
import {
  CollectionService,
  CollectionServiceError,
} from "../src/collection-service.mjs";

function createFixture(validatePublicUrl = async () => {}) {
  const database = new RadarDatabase(":memory:");
  const service = new CollectionService({
    database,
    collector: {},
    config: { shopBaseUrl: "https://pay.ldxp.cn" },
    logger: { log() {}, error() {} },
    validatePublicUrl,
  });
  return { database, service };
}

test("known shop import accepts a JSON array of links", async () => {
  const { database, service } = createFixture();
  try {
    const result = await service.importKnownShops([
      "https://pay.ldxp.cn/shop/KNOWN-IMPORT-001",
      "https://pay.ldxp.cn/shop/KNOWN-IMPORT-002",
    ]);
    assert.deepEqual(result, {
      processed: 2,
      added: 2,
      reused: 0,
      failed: 0,
      errors: [],
    });
    assert.equal(database.exportCollectionSources().length, 2);
  } finally {
    database.close();
  }
});

test("known shop import accepts a shops wrapper and reuses duplicate URLs", async () => {
  const { database, service } = createFixture();
  try {
    const first = await service.importKnownShops({
      shops: [{ shop_url: "https://pay.ldxp.cn/shop/KNOWN-IMPORT-003", shop_name: "店铺三" }],
    });
    const second = await service.importKnownShops({
      shops: [{ url: "https://pay.ldxp.cn/shop/KNOWN-IMPORT-003/", name: "更新后的店铺三" }],
    });
    assert.equal(first.added, 1);
    assert.equal(second.reused, 1);
    assert.equal(database.exportCollectionSources().length, 1);
    assert.equal(database.exportCollectionSources()[0].shop_name, "更新后的店铺三");
  } finally {
    database.close();
  }
});

test("known shop import ignores supplied shop_token and source_key fields", async () => {
  const { database, service } = createFixture();
  try {
    const result = await service.importKnownShops([{
      shop_url: "https://pay.ldxp.cn/shop/REAL-PATH-TOKEN",
      shop_name: "安全导入测试",
      shop_token: "MALICIOUS-OVERRIDE",
      source_key: "MALICIOUS-SOURCE",
    }]);
    assert.equal(result.added, 1);
    const row = database.database.prepare(
      "SELECT source_key, shop_token FROM collection_sources LIMIT 1",
    ).get();
    assert.equal(row.shop_token, "REAL-PATH-TOKEN");
    assert.notEqual(row.source_key, "MALICIOUS-SOURCE");
    const exported = database.exportCollectionSources()[0];
    assert.equal(Object.hasOwn(exported, "shop_token"), false);
    assert.equal(Object.hasOwn(exported, "_shop_token"), false);
  } finally {
    database.close();
  }
});

test("known shop import rejects localhost and private-network URLs per row", async () => {
  const { database, service } = createFixture();
  try {
    const result = await service.importKnownShops([
      "http://localhost/shop/LOCAL-ONLY",
      "http://127.0.0.1/shop/LOOPBACK-ONLY",
      "http://192.168.1.8/shop/PRIVATE-ONLY",
    ]);
    assert.equal(result.processed, 3);
    assert.equal(result.added, 0);
    assert.equal(result.failed, 3);
    assert.equal(result.errors.length, 3);
    assert.equal(database.exportCollectionSources().length, 0);
  } finally {
    database.close();
  }
});

test("known shop import records injected public URL validation failures", async () => {
  let validations = 0;
  const { database, service } = createFixture(async () => {
    validations += 1;
    throw new Error("测试环境阻止该公网来源");
  });
  try {
    const result = await service.importKnownShops([
      "https://example.com/shop/REMOTE-001",
    ]);
    assert.equal(validations, 1);
    assert.equal(result.failed, 1);
    assert.match(result.errors[0].error, /阻止该公网来源/);
    assert.equal(database.exportCollectionSources().length, 0);
  } finally {
    database.close();
  }
});

test("known shop import enforces the 5000-row request limit", async () => {
  const { database, service } = createFixture();
  try {
    await assert.rejects(
      () => service.importKnownShops(Array.from({ length: 5001 }, (_, index) =>
        `https://pay.ldxp.cn/shop/LIMIT-${index}`)),
      (error) => {
        assert.ok(error instanceof CollectionServiceError);
        assert.equal(error.code, "IMPORT_LIMIT_EXCEEDED");
        assert.equal(error.statusCode, 413);
        return true;
      },
    );
  } finally {
    database.close();
  }
});
