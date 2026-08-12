import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProduct, normalizeProductName, normalizeShop } from "../src/normalize.mjs";

const options = { shopBaseUrl: "https://pay.ldxp.cn" };

test("normalizeProductName collapses common title punctuation", () => {
  assert.equal(normalizeProductName("【ChatGPT Plus】  独享 / 月卡"), "chatgpt plus 独享 月卡");
});

test("normalizeShop separates merchant and public shop hosts", () => {
  const shop = normalizeShop(
    {
      user: {
        agent_key: "agent-1",
        token: "shop-token",
        nickname: "示例供货商",
        link: "https://www.ldxp.cn/shop/shop-token",
      },
      goods_count: 18,
      tags_list: [{ name: "AI" }],
    },
    options,
  );

  assert.equal(shop.sourceKey, "agent-1");
  assert.equal(shop.url, "https://pay.ldxp.cn/shop/shop-token");
  assert.equal(shop.goodsCount, 18);
  assert.deepEqual(shop.tags, ["AI"]);
});

test("normalizeProduct keeps wholesale prices and connection state", () => {
  const product = normalizeProduct(
    {
      id: 42,
      name: "ChatGPT Plus 独享月卡",
      cost_price: "49.90",
      agent_price1: 52,
      agent_price2: 54,
      agent_price3: 56,
      agent_price_limit: 59,
      extend: { stock_count: 12 },
      status: 1,
      child: { id: 5 },
      goods_key: "goods-key",
      category: { name: "ChatGPT" },
      user: { agent_key: "agent-1", token: "shop-token", nickname: "示例供货商" },
    },
    { ...options, keyword: "ChatGPT" },
  );

  assert.equal(product.costPrice, 49.9);
  assert.equal(product.agentPrice1, 52);
  assert.equal(product.priceLimit, 59);
  assert.equal(product.stock, 12);
  assert.equal(product.connected, 1);
  assert.equal(product.sourceUrl, "https://pay.ldxp.cn/item/goods-key");
  assert.equal(product.matchedKeyword, "ChatGPT");
});

test("normalizeProduct treats an explicit null child as not connected", () => {
  const product = normalizeProduct(
    {
      id: 43,
      name: "Claude Pro 月卡",
      child: null,
      goods_key: "goods-key-2",
      user: { agent_key: "agent-1", nickname: "示例供货商" },
    },
    { ...options, keyword: "Claude" },
  );
  assert.equal(product.connected, 0);
});
