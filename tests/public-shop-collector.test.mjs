import test from "node:test";
import assert from "node:assert/strict";
import {
  PublicShopCollector,
  PublicShopCollectorError,
  extractPublicProducts,
  resolvePublicShop,
} from "../src/public-shop-collector.mjs";

function config() {
  return {
    shopBaseUrl: "https://pay.ldxp.cn",
    pageSize: 50,
    requestDelayMs: 0,
    requestTimeoutMs: 2000,
    collectionMaxPagesPerShop: 5,
  };
}

test("extracts products nested under public shop categories", () => {
  const rows = extractPublicProducts({
    data: {
      categories: [{
        name: "ChatGPT",
        goods: [{ id: 1, name: "ChatGPT Free white account", price: 1.5, stock: 8 }],
      }],
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].categoryName, "ChatGPT");
});

test("does not mistake nested category metadata for a product", () => {
  const rows = extractPublicProducts({
    code: 1,
    data: {
      total: 1,
      list: [{
        goods_key: "g1",
        name: "ChatGPT Plus",
        price: 45,
        category: { id: 10, name: "ChatGPT" },
      }],
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].row.goods_key, "g1");
});

test("collects and normalizes a public shop product list", async () => {
  const requests = [];
  const collector = new PublicShopCollector(config(), async (url, options) => {
    const requestUrl = new URL(url);
    const body = JSON.parse(options.body);
    requests.push({ url: String(url), method: options.method || "GET", body });
    if (requestUrl.pathname === "/shopApi/Shop/info") {
      return new Response(JSON.stringify({
        code: 1,
        data: {
          nickname: "Shop A",
          goods_type_sort: ["card"],
          card_count: 2,
          goods_count: 2,
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      code: 1,
      data: {
        total: 2,
        list: [
          { goods_key: "g1", name: "ChatGPT Plus monthly account", price: 45, extend: { stock_count: 9 } },
          { goods_key: "g2", name: "Claude Pro monthly account", price: 38, extend: { stock_count: 4 } },
        ],
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  });

  const result = await collector.collect({
    sourceKey: "shop-a",
    name: "Shop A",
    url: "https://pay.ldxp.cn/shop/token-a",
  });

  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[0].url).pathname, "/shopApi/Shop/info");
  assert.equal(new URL(requests[1].url).pathname, "/shopApi/Shop/goodsList");
  assert.equal(requests[1].method, "POST");
  assert.deepEqual(requests[1].body, {
    token: "token-a",
    keywords: "",
    category_id: 0,
    goods_type: "card",
    current: 1,
    pageSize: 50,
  });
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].supplierKey, "shop-a");
  assert.equal(result.rows[0].costPrice, 45);
  assert.equal(result.rows[0].stock, 9);
  assert.equal(result.rows[0].raw.collectionMode, "public_shop");
});

test("blocks private addresses in manual public shop inputs", () => {
  assert.throws(
    () => resolvePublicShop({ url: "http://127.0.0.1/shop/token" }, "https://pay.ldxp.cn"),
    (error) => error instanceof PublicShopCollectorError && error.code === "INVALID_SHOP_URL",
  );
});


test("marks a public shop scan truncated when the page limit is reached", async () => {
  const limited = { ...config(), pageSize: 2, collectionMaxPagesPerShop: 1 };
  const collector = new PublicShopCollector(limited, async (url) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/shopApi/Shop/info") {
      return new Response(JSON.stringify({
        code: 1,
        data: { nickname: "Large Shop", goods_type_sort: ["card"], goods_count: 5 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      code: 1,
      data: {
        total: 5,
        list: [
          { goods_key: "g1", name: "ChatGPT Plus A", price: 45 },
          { goods_key: "g2", name: "ChatGPT Plus B", price: 46 },
        ],
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  });

  const result = await collector.collect({ url: "https://pay.ldxp.cn/shop/large-token" });
  assert.equal(result.completed, false);
  assert.equal(result.truncated, true);
  assert.equal(result.rows.length, 2);
  assert.equal(result.pages, 1);
});


test("blocks a public-looking hostname when DNS resolves to a private address", async () => {
  let fetched = false;
  const collector = new PublicShopCollector(config(), async () => {
    fetched = true;
    return new Response("{}", { status: 200 });
  }, async () => [{ address: "127.0.0.1", family: 4 }]);

  await assert.rejects(
    () => collector.request(new URL("https://example.test/shopApi/Shop/info"), { method: "POST", body: "{}" }),
    (error) => error instanceof PublicShopCollectorError && error.code === "UNSAFE_DNS_RESULT",
  );
  assert.equal(fetched, false);
});

test("validates redirect targets and blocks redirects to private addresses", async () => {
  const collector = new PublicShopCollector(config(), async () => new Response(null, {
    status: 302,
    headers: { location: "http://127.0.0.1/internal" },
  }), async () => [{ address: "93.184.216.34", family: 4 }]);

  await assert.rejects(
    () => collector.request(new URL("https://example.test/shopApi/Shop/info"), { method: "POST", body: "{}" }),
    (error) => error instanceof PublicShopCollectorError && error.code === "UNSAFE_URL",
  );
});
