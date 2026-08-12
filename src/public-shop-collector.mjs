import { createHash } from "node:crypto";
import { classifyProduct } from "./classifier.mjs";
import { cleanText, normalizeProductName, numberOrNull, shopTokenFromUrl } from "./normalize.mjs";
import { isPrivateHostname, UnsafeNetworkTargetError, validatePublicHttpUrl } from "./network-safety.mjs";

function firstText(...values) {
  for (const value of values) {
    const text = cleanText(value);
    if (text) return text;
  }
  return "";
}

function firstNumber(...values) {
  for (const value of values) {
    const number = numberOrNull(value);
    if (number !== null) return number;
  }
  return null;
}

function stableKey(...parts) {
  return createHash("sha256").update(parts.map(cleanText).filter(Boolean).join("|") || "unknown").digest("hex").slice(0, 24);
}

export class PublicShopCollectorError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "PublicShopCollectorError";
    this.code = details.code || "PUBLIC_SHOP_ERROR";
    this.statusCode = details.statusCode || 422;
    this.upstreamStatus = Number(details.upstreamStatus || 0) || null;
    this.requestCount = Number(details.requestCount || 0) || 0;
  }
}

export function resolvePublicShop(input, fallbackBaseUrl) {
  const suppliedUrl = cleanText(input?.url);
  const suppliedToken = cleanText(input?.shopToken);
  let url;
  try {
    url = new URL(suppliedUrl || `${fallbackBaseUrl}/shop/${encodeURIComponent(suppliedToken)}`);
  } catch {
    throw new PublicShopCollectorError("店铺地址格式不正确。", { code: "INVALID_SHOP_URL", statusCode: 400 });
  }
  if (!["https:", "http:"].includes(url.protocol) || isPrivateHostname(url.hostname)) {
    throw new PublicShopCollectorError("店铺地址格式不正确。", { code: "INVALID_SHOP_URL", statusCode: 400 });
  }
  const shopToken = suppliedToken || shopTokenFromUrl(url.href);
  if (!shopToken || shopToken.length > 256 || /[\u0000-\u001f\s]/.test(shopToken)) {
    throw new PublicShopCollectorError("未能从店铺地址识别 shop_token，请手动填写。", { code: "SHOP_TOKEN_REQUIRED", statusCode: 400 });
  }
  return {
    baseUrl: url.origin,
    url: suppliedUrl || `${url.origin}/shop/${encodeURIComponent(shopToken)}`,
    shopToken,
  };
}

function looksLikeProduct(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const name = firstText(value.name, value.title, value.goods_name, value.product_name);
  if (!name) return false;
  const hasProductIdentity = [
    value.goods_id,
    value.goods_key,
    value.product_id,
    value.product_key,
  ].some((candidate) => candidate !== null && candidate !== undefined && candidate !== "");
  const hasCommerceField = [
    value.price,
    value.cost_price,
    value.sell_price,
    value.sales_price,
    value.shop_price,
    value.amount,
  ].some((candidate) => candidate !== null && candidate !== undefined && candidate !== "");
  return hasProductIdentity || hasCommerceField;
}

export function extractPublicProducts(payload) {
  const rows = [];
  const seenObjects = new Set();
  const walk = (value, inheritedCategory = "") => {
    if (!value || typeof value !== "object" || seenObjects.has(value)) return;
    seenObjects.add(value);
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inheritedCategory);
      return;
    }
    const category = firstText(value.category_name, value.category?.name, inheritedCategory);
    if (looksLikeProduct(value)) rows.push({ row: value, categoryName: category });
    for (const [key, child] of Object.entries(value)) {
      if (!child || typeof child !== "object") continue;
      const nextCategory = /^(goods|goods_list|products|items)$/i.test(key)
        ? firstText(value.category_name, value.name, inheritedCategory)
        : category;
      walk(child, nextCategory);
    }
  };
  walk(payload);
  return rows;
}

function responseTotal(payload) {
  return firstNumber(
    payload?.data?.total,
    payload?.data?.count,
    payload?.total,
    payload?.count,
    payload?.data?.pagination?.total,
  );
}

const publicGoodsTypes = Object.freeze(["article", "card", "resource", "equity"]);

function requireShopApiSuccess(payload) {
  if (!payload || typeof payload !== "object" || Number(payload.code) !== 1) {
    throw new PublicShopCollectorError(
      firstText(payload?.msg, payload?.message) || "店铺接口返回失败状态。",
      { code: "SHOP_API_ERROR", statusCode: 502 },
    );
  }
  return payload;
}

function goodsTypesFromShopInfo(payload) {
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const configured = Array.isArray(data.goods_type_sort)
    ? data.goods_type_sort.map(cleanText).filter((type) => publicGoodsTypes.includes(type))
    : [];
  const candidates = configured.length ? [...new Set(configured)] : [...publicGoodsTypes];
  const active = candidates.filter((type) => {
    const count = numberOrNull(data[`${type}_count`]);
    return count === null || count > 0;
  });
  if (active.length || firstNumber(data.goods_count, 0) === 0) return active;
  return candidates;
}

function normalizePublicProduct(entry, shop, config) {
  const row = entry.row || {};
  const extend = row.extend && typeof row.extend === "object" ? row.extend : {};
  const name = firstText(row.name, row.title, row.goods_name, row.product_name);
  if (!name) return null;
  const goodsKey = firstText(row.goods_key, row.key, row.goods_id, row.id, row.uuid);
  const supplierKey = shop.sourceKey || shop.shopToken;
  const platformProductKey = `${supplierKey}:${goodsKey || stableKey(name, shop.shopToken)}`;
  const categoryName = firstText(entry.categoryName, row.category_name, row.category?.name);
  const classification = classifyProduct({ name, categoryName, matchedKeyword: "" });
  const sourceUrl = firstText(row.link, row.url, row.goods_url) ||
    (goodsKey ? `${shop.baseUrl}/item/${encodeURIComponent(goodsKey)}` : shop.url);
  return {
    platformProductKey,
    name,
    normalizedName: normalizeProductName(name),
    supplierKey,
    supplierName: firstText(shop.name, row.shop_name, row.merchant_name) || "未知供货商",
    categoryName,
    costPrice: firstNumber(row.cost_price, row.price, row.sell_price, row.sales_price, row.shop_price, row.amount),
    agentPrice1: firstNumber(row.agent_price1),
    agentPrice2: firstNumber(row.agent_price2),
    agentPrice3: firstNumber(row.agent_price3),
    priceLimit: firstNumber(row.agent_price_limit, row.price_limit),
    stock: firstNumber(extend.stock_count, row.stock_count, row.stock, row.inventory),
    status: firstNumber(row.status, row.goods_status, 1),
    connected: null,
    goodsKey: goodsKey || null,
    shopToken: shop.shopToken,
    agentKey: shop.agentKey || null,
    sourceUrl,
    matchedKeyword: "",
    raw: { collectionMode: "public_shop", publicPrice: true, source: row },
    ...classification,
  };
}

export class PublicShopCollector {
  constructor(config, fetchImpl = fetch, lookupImpl) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.lookupImpl = lookupImpl || (fetchImpl === fetch
      ? undefined
      : async () => [{ address: "93.184.216.34", family: 4 }]);
  }

  async request(endpoint, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);
    try {
      let current = await validatePublicHttpUrl(endpoint, this.lookupImpl);
      for (let redirects = 0; redirects <= 5; redirects += 1) {
        const response = await this.fetchImpl(current, {
          ...options,
          redirect: "manual",
          signal: controller.signal,
          headers: {
            accept: "application/json, text/plain, */*",
            "content-type": "application/json",
            "user-agent": "LDXP-Radar/0.3 (+self-hosted internal procurement)",
            ...(options.headers || {}),
          },
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location || redirects === 5) {
            throw new PublicShopCollectorError("店铺接口重定向次数过多或地址无效。", {
              code: "SHOP_REDIRECT_ERROR", statusCode: 502, upstreamStatus: response.status, requestCount: 1,
            });
          }
          const next = await validatePublicHttpUrl(new URL(location, current), this.lookupImpl);
          if (next.origin !== current.origin) {
            throw new PublicShopCollectorError("店铺接口尝试重定向到其他站点，已阻止。", {
              code: "UNSAFE_SHOP_REDIRECT", statusCode: 400, upstreamStatus: response.status, requestCount: 1,
            });
          }
          current = next;
          continue;
        }
        if (!response.ok) {
          throw new PublicShopCollectorError(`店铺接口返回 HTTP ${response.status}。`, {
            code: response.status === 429 ? "RATE_LIMITED" : "SHOP_HTTP_ERROR",
            statusCode: response.status === 429 ? 429 : 502,
            upstreamStatus: response.status,
            requestCount: 1,
          });
        }
        const text = await response.text();
        try {
          return JSON.parse(text);
        } catch {
          throw new PublicShopCollectorError("店铺接口未返回 JSON 数据。", {
            code: "INVALID_SHOP_RESPONSE",
            statusCode: 502,
            requestCount: 1,
          });
        }
      }
      throw new PublicShopCollectorError("店铺接口重定向次数过多。", { code: "SHOP_REDIRECT_ERROR", statusCode: 502 });
    } catch (error) {
      if (error instanceof PublicShopCollectorError) throw error;
      if (error instanceof UnsafeNetworkTargetError) {
        throw new PublicShopCollectorError(error.message, {
          code: error.code,
          statusCode: 400,
          requestCount: 1,
        });
      }
      if (error?.name === "AbortError") {
        throw new PublicShopCollectorError("店铺接口请求超时。", {
          code: "SHOP_TIMEOUT",
          statusCode: 504,
          requestCount: 1,
        });
      }
      throw new PublicShopCollectorError(`无法访问店铺接口：${error?.message || String(error)}`, {
        statusCode: 502,
        requestCount: 1,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchShopInfo(shop) {
    const payload = await this.request(new URL("/shopApi/Shop/info", shop.baseUrl), {
      method: "POST",
      body: JSON.stringify({ token: shop.shopToken }),
    });
    return requireShopApiSuccess(payload);
  }

  async fetchPage(shop, page, goodsType) {
    const payload = await this.request(new URL("/shopApi/Shop/goodsList", shop.baseUrl), {
      method: "POST",
      body: JSON.stringify({
        token: shop.shopToken,
        keywords: "",
        category_id: 0,
        goods_type: goodsType,
        current: page,
        pageSize: this.config.pageSize,
      }),
    });
    return requireShopApiSuccess(payload);
  }

  async collect(input, options = {}) {
    const resolved = resolvePublicShop(input, this.config.shopBaseUrl);
    const shop = { ...input, ...resolved };
    const products = new Map();
    const maxPages = Math.min(options.maxPages || this.config.collectionMaxPagesPerShop, 200);
    let requests = 0;
    let pages = 0;
    let reportedTotal = 0;
    let hasReportedTotal = false;
    let completed = true;
    let truncated = false;

    requests += 1;
    let infoPayload;
    try {
      infoPayload = await this.fetchShopInfo(shop);
    } catch (error) {
      error.requestCount = requests;
      throw error;
    }
    shop.name = firstText(shop.name, infoPayload.data?.nickname) || shop.name;
    const goodsTypes = goodsTypesFromShopInfo(infoPayload);

    for (let typeIndex = 0; typeIndex < goodsTypes.length; typeIndex += 1) {
      const goodsType = goodsTypes[typeIndex];
      let typeTotal = null;
      let typeCompleted = false;
      const typeProductKeys = new Set();
      for (let page = 1; page <= maxPages; page += 1) {
        requests += 1;
        pages += 1;
        let payload;
        try {
          payload = await this.fetchPage(shop, page, goodsType);
        } catch (error) {
          error.requestCount = requests;
          throw error;
        }
        const extracted = extractPublicProducts(payload);
        typeTotal = typeTotal ?? responseTotal(payload);
        let newRows = 0;
        for (const entry of extracted) {
          const product = normalizePublicProduct(entry, shop, this.config);
          if (!product) continue;
          typeProductKeys.add(product.platformProductKey);
          if (products.has(product.platformProductKey)) continue;
          products.set(product.platformProductKey, product);
          newRows += 1;
        }
        const reachedTotal = typeTotal !== null && typeProductKeys.size >= typeTotal;
        if (!extracted.length || extracted.length < this.config.pageSize || reachedTotal) {
          typeCompleted = true;
          break;
        }
        if (!newRows) {
          truncated = true;
          break;
        }
        if (page === maxPages) {
          truncated = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, this.config.requestDelayMs));
      }
      completed = completed && typeCompleted;
      if (typeTotal !== null) {
        reportedTotal += typeTotal;
        hasReportedTotal = true;
      }
      if (typeIndex < goodsTypes.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, this.config.requestDelayMs));
      }
    }

    return {
      shop,
      rows: [...products.values()],
      total: hasReportedTotal ? reportedTotal : products.size,
      requests,
      pages,
      completed,
      truncated: truncated || !completed,
    };
  }

  async probe(input) {
    const result = await this.collect(input, { maxPages: 1 });
    return {
      reachable: true,
      productCount: result.rows.length,
      sample: result.rows.slice(0, 5).map((product) => ({
        name: product.name,
        categoryName: product.categoryName,
        price: product.costPrice,
        stock: product.stock,
      })),
      shop: result.shop,
    };
  }
}
