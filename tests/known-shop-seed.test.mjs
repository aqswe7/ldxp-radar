import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseKnownShopSeed } from "../src/known-shop-seed.mjs";

test("known shop seed accepts only canonical public shop URLs and deduplicates them", () => {
  const parsed = parseKnownShopSeed({
    version: " test-v1 ",
    shops: [
      {
        shop_url: "https://pay.ldxp.cn/shop/SHOP-001",
        shop_name: "  Shop\u0000  One  ",
        source_key: "untrusted-source",
        shop_token: "untrusted-token",
      },
      { shop_url: "https://pay.ldxp.cn/shop/SHOP-001/", shop_name: "Duplicate" },
      { shop_url: "http://pay.ldxp.cn/shop/INSECURE", shop_name: "Invalid" },
      { shop_url: "https://example.com/shop/EXTERNAL", shop_name: "Invalid" },
      { shop_url: "https://pay.ldxp.cn/item/NOT-A-SHOP", shop_name: "Invalid" },
    ],
  });

  assert.equal(parsed.version, "test-v1");
  assert.equal(parsed.shops.length, 1);
  assert.equal(parsed.shops[0].url, "https://pay.ldxp.cn/shop/SHOP-001");
  assert.equal(parsed.shops[0].shopToken, "SHOP-001");
  assert.equal(parsed.shops[0].name, "Shop One");
  assert.match(parsed.shops[0].sourceKey, /^seed:[a-f0-9]{20}$/);
  assert.notEqual(parsed.shops[0].sourceKey, "untrusted-source");
  assert.notEqual(parsed.shops[0].shopToken, "untrusted-token");
});

test("bundled known shop resource contains 1,236 unique safe public shop links", () => {
  const raw = readFileSync(new URL("../resources/known-shops-seed.json", import.meta.url), "utf8");
  const payload = JSON.parse(raw);
  const parsed = parseKnownShopSeed(payload);
  const urls = payload.shops.map((shop) => shop.shop_url);

  assert.deepEqual(Object.keys(payload).sort(), ["count", "shops", "source", "version"]);
  assert.equal(payload.source, "historical_public_shop_links");
  assert.equal(payload.count, 1236);
  assert.equal(payload.shops.length, 1236);
  assert.equal(parsed.shops.length, 1236);
  assert.equal(new Set(urls.map((url) => url.toLowerCase())).size, 1236);
  assert.ok(payload.shops.every((shop) => {
    assert.deepEqual(Object.keys(shop).sort(), ["shop_name", "shop_url"]);
    const url = new URL(shop.shop_url);
    return url.protocol === "https:" && url.hostname === "pay.ldxp.cn" && /^\/shop\/[^/]+$/.test(url.pathname);
  }));
  assert.doesNotMatch(raw, /merchant-token|authorization|cookie|password|secret/i);
});
