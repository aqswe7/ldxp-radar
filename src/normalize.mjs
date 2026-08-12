import { createHash } from "node:crypto";
import { classifyProduct } from "./classifier.mjs";

export function cleanText(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
}

export function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function firstText(...values) {
  for (const value of values) {
    const result = cleanText(value);
    if (result) return result;
  }
  return "";
}

function firstNumber(...values) {
  for (const value of values) {
    const result = numberOrNull(value);
    if (result !== null) return result;
  }
  return null;
}

export function normalizeProductName(value) {
  return cleanText(value)
    .normalize("NFKC")
    .toLocaleLowerCase("zh-CN")
    .replace(/[【】\[\]（）()]/g, " ")
    .replace(/[|｜/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function shopTokenFromUrl(value) {
  try {
    const url = new URL(value);
    return decodeURIComponent(url.pathname.match(/^\/shop\/([^/?#]+)/i)?.[1] || "");
  } catch {
    return "";
  }
}

function connectionState(value) {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.length ? 1 : 0;
  if (typeof value === "object") return Object.keys(value).length ? 1 : 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  const normalized = String(value).toLowerCase();
  if (["1", "true", "yes", "connected", "已对接"].includes(normalized)) return 1;
  if (["0", "false", "no", "unconnected", "未对接"].includes(normalized)) return 0;
  return null;
}

function productConnectionState(source, goods) {
  for (const [owner, key] of [
    [source, "child"],
    [goods, "child"],
    [source, "connected"],
    [source, "is_connect"],
  ]) {
    if (!owner || !Object.prototype.hasOwnProperty.call(owner, key)) continue;
    if (key === "child" && (owner[key] === null || owner[key] === undefined)) return 0;
    return connectionState(owner[key]);
  }
  return null;
}

function stableKey(parts) {
  const input = parts.map(cleanText).filter(Boolean).join("|");
  return createHash("sha256").update(input || "unknown").digest("hex").slice(0, 24);
}

export function normalizeShop(row, { shopBaseUrl }) {
  const source = row && typeof row === "object" ? row : {};
  const user =
    source.user || source.parent_user || source.shop || source.parent || source.supplier || {};
  const rawLink = firstText(user.link, source.link, user.shop_link, source.shop_link);
  const shopToken = firstText(
    user.token,
    user.shop_key,
    source.shop_token,
    source.shop_key,
    shopTokenFromUrl(rawLink),
  );
  const agentKey = firstText(user.agent_key, source.agent_key, source.parent_agent_key);
  const name = firstText(user.nickname, user.name, source.nickname, source.shop_name, source.name);
  const sourceKey = agentKey || shopToken || firstText(source.id, user.id) || stableKey([name, rawLink]);
  const url = shopToken ? `${shopBaseUrl}/shop/${encodeURIComponent(shopToken)}` : rawLink;
  const tags = Array.isArray(source.tags_list)
    ? source.tags_list.map((tag) => firstText(tag?.name, tag)).filter(Boolean)
    : [];

  return {
    sourceKey,
    agentKey,
    shopToken,
    name: name || `链动店铺 ${sourceKey.slice(0, 8)}`,
    url,
    goodsCount: firstNumber(source.goods_count, source.goodsCount, user.goods_count),
    tags,
    raw: source,
  };
}

export function normalizeProduct(row, { shopBaseUrl, keyword = "" }) {
  const source = row && typeof row === "object" ? row : {};
  const goods = source.goods || source.parent_goods || source.product || source;
  const user =
    goods.user || goods.parent_user || source.user || source.parent_user || source.parent ||
    source.supplier || {};
  const category = goods.category || source.category || {};
  const name = firstText(goods.name, goods.title, source.goods_name, source.product_name);
  if (!name) return null;

  const rawShopLink = firstText(user.link, source.shop_link, goods.shop_link);
  const shopToken = firstText(
    user.token,
    user.shop_key,
    source.shop_token,
    goods.shop_token,
    shopTokenFromUrl(rawShopLink),
  );
  const agentKey = firstText(user.agent_key, source.agent_key, goods.agent_key, source.parent_agent_key);
  const supplierName = firstText(
    user.nickname,
    user.name,
    source.parent_name,
    source.supplier_name,
    goods.shop_name,
  );
  const goodsKey = firstText(goods.goods_key, source.goods_key, goods.key, source.key);
  const sourceId = firstText(goods.id, source.goods_id, source.id);
  const platformProductKey = `${agentKey || shopToken || stableKey([supplierName])}:${
    goodsKey || sourceId || stableKey([name, goods.cost_price, supplierName])
  }`;
  const sourceUrl = firstText(goods.link, source.link) ||
    (goodsKey ? `${shopBaseUrl}/item/${encodeURIComponent(goodsKey)}` :
      shopToken ? `${shopBaseUrl}/shop/${encodeURIComponent(shopToken)}` : rawShopLink);

  const categoryName = firstText(category.name, goods.category_name, source.category_name);
  const classification = classifyProduct({ name, categoryName, matchedKeyword: keyword });

  return {
    platformProductKey,
    name,
    normalizedName: normalizeProductName(name),
    supplierKey: agentKey || shopToken || stableKey([supplierName, rawShopLink]),
    supplierName: supplierName || "未知供货商",
    categoryName,
    costPrice: firstNumber(goods.cost_price, source.cost_price, goods.current_cost_price),
    agentPrice1: firstNumber(goods.agent_price1, source.agent_price1),
    agentPrice2: firstNumber(goods.agent_price2, source.agent_price2),
    agentPrice3: firstNumber(goods.agent_price3, source.agent_price3),
    priceLimit: firstNumber(goods.agent_price_limit, source.agent_price_limit, goods.price_limit),
    stock: firstNumber(
      goods.extend?.stock_count,
      source.extend?.stock_count,
      goods.stock_count,
      source.stock_count,
      goods.stock,
      source.stock,
    ),
    status: firstNumber(goods.status, source.status),
    connected: productConnectionState(source, goods),
    goodsKey,
    shopToken,
    agentKey,
    sourceUrl,
    matchedKeyword: cleanText(keyword),
    raw: source,
    ...classification,
  };
}
