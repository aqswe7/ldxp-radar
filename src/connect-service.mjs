function finiteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function integer(value, fallback = null) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function money(value) {
  return Math.ceil((Number(value) + Number.EPSILON) * 100) / 100;
}

function text(value, maxLength) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function parseRawProduct(product) {
  try {
    const raw = JSON.parse(product.raw_json || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function hasConnectedChild(child) {
  if (Array.isArray(child)) return child.length > 0;
  if (child && typeof child === "object") return Object.keys(child).length > 0;
  return Boolean(child);
}

export class ConnectServiceError extends Error {
  constructor(message, { code = "CONNECT_ERROR", statusCode = 400 } = {}) {
    super(message);
    this.name = "ConnectServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class ConnectService {
  constructor({ database, client }) {
    this.database = database;
    this.client = client;
  }

  requireProduct(localProductId) {
    const id = integer(localProductId);
    if (!id || id < 1) {
      throw new ConnectServiceError("商品编号无效。", { code: "INVALID_PRODUCT_ID" });
    }
    const product = this.database.getProductById(id);
    if (!product) {
      throw new ConnectServiceError("本地数据库中没有这个商品。", {
        code: "PRODUCT_NOT_FOUND",
        statusCode: 404,
      });
    }
    if (Number(product.connectable) !== 1 || product.primary_source_type !== "merchant_search") {
      throw new ConnectServiceError("该商品只有公开店铺快照，缺少可授权对接的商家货源数据。", {
        code: "PRODUCT_NOT_CONNECTABLE",
        statusCode: 409,
      });
    }
    const raw = parseRawProduct(product);
    const upstreamId = integer(raw.id);
    if (!upstreamId || upstreamId < 1) {
      throw new ConnectServiceError("商品缺少链动货源 ID，请重新同步后再试。", {
        code: "UPSTREAM_ID_MISSING",
        statusCode: 409,
      });
    }
    if (Number(product.connected) === 1 || hasConnectedChild(raw.child)) {
      throw new ConnectServiceError("这个商品已经对接，无需重复操作。", {
        code: "ALREADY_CONNECTED",
        statusCode: 409,
      });
    }
    return { product, raw, upstreamId };
  }

  productSummary(product, raw) {
    const costPrice = finiteNumber(product.cost_price, finiteNumber(raw.cost_price, 0));
    const priceLimit = Math.max(0, finiteNumber(product.price_limit, finiteNumber(raw.agent_price_limit, 0)) || 0);
    const sourceRetailPrice = Math.max(0, finiteNumber(raw.price, costPrice) || 0);
    const defaultRate = priceLimit > costPrice && costPrice > 0
      ? Number((((priceLimit - costPrice) / costPrice) * 100).toFixed(6))
      : 10;
    return {
      id: product.id,
      name: product.name,
      description: text(raw.description, 200000),
      goodsType: text(raw.goods_type || "card", 20),
      categoryName: text(product.category_name || raw.category?.name || "未分类", 120),
      costPrice,
      priceLimit,
      sourceRetailPrice,
      sourceUrl: product.source_url,
      defaultRate,
    };
  }

  async getOptions(localProductId) {
    this.client.assertConfigured();
    const { product, raw } = this.requireProduct(localProductId);
    const summary = this.productSummary(product, raw);
    const categories = await this.client.goodsCategories(summary.goodsType);
    return {
      product: summary,
      categories: (Array.isArray(categories) ? categories : [])
        .map((category) => ({ id: integer(category?.id), name: text(category?.name, 120) }))
        .filter((category) => category.id && category.name),
      defaults: {
        categoryId: 0,
        addType: 1,
        addRate: summary.defaultRate,
        addPrice: 0,
        nameSync: true,
        descriptionSync: true,
      },
    };
  }

  buildPayload(product, raw, input) {
    const summary = this.productSummary(product, raw);
    const addType = integer(input?.addType, 1);
    if (![1, 2, 3].includes(addType)) {
      throw new ConnectServiceError("请选择有效的加价方式。", { code: "INVALID_ADD_TYPE" });
    }

    const categoryId = integer(input?.categoryId, 0);
    if (categoryId === null || categoryId < 0) {
      throw new ConnectServiceError("商品分类无效。", { code: "INVALID_CATEGORY" });
    }

    const addRate = finiteNumber(input?.addRate, 0);
    const addPrice = finiteNumber(input?.addPrice, 0);
    if (addRate < 0 || addRate > 100000) {
      throw new ConnectServiceError("加价百分比必须在 0 到 100000 之间。", { code: "INVALID_ADD_RATE" });
    }
    if (addPrice < 0 || addPrice > 10000000) {
      throw new ConnectServiceError("固定加价金额必须在 0 到 10000000 之间。", { code: "INVALID_ADD_PRICE" });
    }

    const name = text(input?.name || product.name, 300);
    if (!name) throw new ConnectServiceError("商品名不能为空。", { code: "NAME_REQUIRED" });
    const description = text(input?.description ?? raw.description, 200000);
    let calculatedPrice = summary.costPrice;
    if (addType === 1) calculatedPrice = summary.costPrice * (1 + addRate / 100);
    if (addType === 2) calculatedPrice = summary.costPrice + addPrice;
    if (addType === 3) calculatedPrice = summary.sourceRetailPrice;
    const price = Math.max(money(calculatedPrice), summary.priceLimit);

    return {
      name,
      name_sync: input?.nameSync === false ? 0 : 1,
      description,
      description_sync: input?.descriptionSync === false ? 0 : 1,
      category_id: categoryId,
      add_type: addType,
      add_rate: addRate,
      add_price: addPrice,
      price,
      goods_id: integer(raw.id),
    };
  }

  async connect(localProductId, input) {
    this.client.assertConfigured();
    const { product, raw } = this.requireProduct(localProductId);
    const payload = this.buildPayload(product, raw, input || {});
    const response = await this.client.connectGoods(payload);
    this.database.markProductConnected(product.id);
    return {
      connected: true,
      productId: product.id,
      price: payload.price,
      message: response?.msg || response?.message || "商品对接成功",
    };
  }
}
