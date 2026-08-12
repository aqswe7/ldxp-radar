import test from "node:test";
import assert from "node:assert/strict";
import { ConnectService, ConnectServiceError } from "../src/connect-service.mjs";
import { RadarDatabase } from "../src/db.mjs";

function sourceProduct(overrides = {}) {
  const raw = {
    id: 559023,
    goods_type: "card",
    price: 80,
    description: "<p>货源说明</p>",
    agent_price_limit: 65,
    category: { name: "ChatGPT" },
    child: null,
    ...overrides.raw,
  };
  return {
    platformProductKey: "supplier-a:goods-a",
    name: "ChatGPT Plus 独享月卡",
    normalizedName: "chatgpt plus 独享月卡",
    supplierKey: "supplier-a",
    supplierName: "供货商 A",
    categoryName: "ChatGPT",
    costPrice: 50,
    agentPrice1: 55,
    agentPrice2: null,
    agentPrice3: null,
    priceLimit: 65,
    stock: 10,
    status: 1,
    connected: null,
    goodsKey: "goods-a",
    shopToken: "shop-a",
    agentKey: "supplier-a",
    sourceUrl: "https://pay.ldxp.cn/item/goods-a",
    matchedKeyword: "ChatGPT",
    raw,
    ...overrides,
    raw,
  };
}

function fakeClient() {
  return {
    payload: null,
    assertConfigured() {},
    async goodsCategories(goodsType) {
      assert.equal(goodsType, "card");
      return [{ id: 7, name: "AI 会员" }];
    },
    async connectGoods(payload) {
      this.payload = payload;
      return { code: 1, msg: "操作成功" };
    },
  };
}

test("loads official category options and safe connection defaults", async () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(sourceProduct());
  const row = database.listProducts().rows[0];
  const service = new ConnectService({ database, client: fakeClient() });

  const options = await service.getOptions(row.id);
  assert.equal(options.product.costPrice, 50);
  assert.equal(options.product.priceLimit, 65);
  assert.equal(options.product.categoryName, "ChatGPT");
  assert.deepEqual(options.categories, [{ id: 7, name: "AI 会员" }]);
  assert.equal(options.defaults.categoryId, 0);
  assert.equal(options.defaults.nameSync, true);
  database.close();
});

test("connects through the official payload and updates local state only after success", async () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(sourceProduct());
  const row = database.listProducts().rows[0];
  const client = fakeClient();
  const service = new ConnectService({ database, client });

  const result = await service.connect(row.id, {
    categoryId: 7,
    addType: 1,
    addRate: 10,
    addPrice: 0,
    name: "我的 ChatGPT Plus",
    nameSync: true,
    description: "商品说明",
    descriptionSync: false,
  });

  assert.equal(result.connected, true);
  assert.equal(result.price, 65, "the supplier minimum price is enforced");
  assert.equal(client.payload.goods_id, 559023);
  assert.equal(client.payload.category_id, 7);
  assert.equal(client.payload.description_sync, 0);
  assert.equal(database.getProductById(row.id).connected, 1);

  await assert.rejects(
    () => service.connect(row.id, {}),
    (error) => error instanceof ConnectServiceError && error.code === "ALREADY_CONNECTED",
  );
  database.close();
});

test("does not mark a product connected when the official request fails", async () => {
  const database = new RadarDatabase(":memory:");
  database.upsertProduct(sourceProduct());
  const row = database.listProducts().rows[0];
  const client = fakeClient();
  client.connectGoods = async () => {
    throw new Error("official request failed");
  };
  const service = new ConnectService({ database, client });

  await assert.rejects(() => service.connect(row.id, { addType: 1, addRate: 10 }));
  assert.equal(database.getProductById(row.id).connected, null);
  database.close();
});


test("empty child containers are treated as not connected", async () => {
  for (const child of [[], {}]) {
    const database = new RadarDatabase(":memory:");
    database.upsertProduct(sourceProduct({ raw: { child } }));
    const row = database.listProducts().rows[0];
    const service = new ConnectService({ database, client: fakeClient() });
    const options = await service.getOptions(row.id);
    assert.equal(options.product.id, row.id);
    database.close();
  }
});

test("public-only snapshots cannot use the merchant connection flow", async () => {
  const database = new RadarDatabase(":memory:");
  database.recordCollectedProduct(sourceProduct({
    connected: null,
    raw: { collectionMode: "public_shop", publicPrice: true, source: { id: 559023 } },
  }), {
    sourceType: "public_shop",
    sourceKey: "supplier-a",
    priceType: "public_sale",
  });
  const row = database.listProducts().rows[0];
  const service = new ConnectService({ database, client: fakeClient() });
  await assert.rejects(
    () => service.getOptions(row.id),
    (error) => error instanceof ConnectServiceError && error.code === "PRODUCT_NOT_CONNECTABLE",
  );
  database.close();
});
