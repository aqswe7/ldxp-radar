import test from "node:test";
import assert from "node:assert/strict";
import { SyncService } from "../src/sync-service.mjs";
import { LdxpClientError } from "../src/ldxp-client.mjs";

function createDatabaseStub() {
  const calls = {
    refreshCollectionSources: 0,
    finished: [],
  };
  const knownSources = ["saved-shop-a", "saved-shop-b"];
  return {
    calls,
    knownSources,
    startSyncRun() { return 1; },
    transaction(fn) { return fn(); },
    upsertShop() {},
    recordCollectedProduct() {},
    finalizeProductOfferScan() {},
    refreshCollectionSources() {
      calls.refreshCollectionSources += 1;
    },
    finishSyncRun(id, result) {
      calls.finished.push({ id, result });
    },
  };
}

function createService({ fetchSourceSquare, searchGoods }) {
  const database = createDatabaseStub();
  const client = {
    assertConfigured() {},
    fetchSourceSquare,
    searchGoods,
    async delay() {},
  };
  const service = new SyncService({
    database,
    client,
    config: {
      keywords: ["ChatGPT"],
      shopBaseUrl: "https://pay.ldxp.cn",
    },
    logger: { log() {}, error() {} },
  });
  return { database, client, service };
}

test("sync degrades to keyword compatibility search when the source square is unavailable", async () => {
  const { database, service } = createService({
    async fetchSourceSquare() { throw new Error("source square closed"); },
    async searchGoods() { return { rows: [], completed: true }; },
  });

  const result = await service.run("test");

  assert.equal(result.status, "partial");
  assert.equal(result.keywordsCompleted, 1);
  assert.match(result.message, /已保留现有已知店铺库/);
  assert.equal(database.calls.refreshCollectionSources, 1);
  assert.deepEqual(database.knownSources, ["saved-shop-a", "saved-shop-b"]);
  assert.equal(database.calls.finished.at(-1).result.status, "partial");
});

test("ordinary compatibility endpoint failures are recorded without deleting known shops", async () => {
  const { database, service } = createService({
    async fetchSourceSquare() { throw new Error("source square closed"); },
    async searchGoods() { throw new Error("search endpoint closed"); },
  });

  const result = await service.run("test");

  assert.equal(result.status, "failed");
  assert.equal(result.keywordsCompleted, 0);
  assert.equal(result.warningCount, 2);
  assert.equal(database.calls.refreshCollectionSources, 1);
  assert.deepEqual(database.knownSources, ["saved-shop-a", "saved-shop-b"]);
  assert.equal(database.calls.finished.at(-1).result.status, "failed");
});

test("expired merchant credentials still throw while preserving the known shop library", async () => {
  const { database, service } = createService({
    async fetchSourceSquare() {
      throw new LdxpClientError("token expired", { code: "TOKEN_EXPIRED" });
    },
    async searchGoods() { return { rows: [], completed: true }; },
  });

  await assert.rejects(
    () => service.run("test"),
    (error) => error instanceof LdxpClientError && error.code === "TOKEN_EXPIRED",
  );
  assert.equal(database.calls.refreshCollectionSources, 1);
  assert.deepEqual(database.knownSources, ["saved-shop-a", "saved-shop-b"]);
  assert.equal(database.calls.finished.at(-1).result.status, "failed");
  assert.match(database.calls.finished.at(-1).result.message, /token expired/);
});
