import { createHash } from "node:crypto";

const DEFAULT_BASE_URL = "https://pay.ldxp.cn";
const MAX_SEED_SHOPS = 5000;

function cleanSeedText(value, maxLength = 240) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function normalizeSeedShopUrl(value) {
  try {
    const url = new URL(cleanSeedText(value, 2048));
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "pay.ldxp.cn") return null;
    const match = url.pathname.match(/^\/shop\/([^/?#]+)\/?$/i);
    if (!match) return null;
    const shopToken = decodeURIComponent(match[1]);
    if (!shopToken || shopToken.length > 256 || /[\u0000-\u001f\s]/.test(shopToken)) return null;
    return {
      baseUrl: DEFAULT_BASE_URL,
      shopToken,
      url: DEFAULT_BASE_URL + "/shop/" + encodeURIComponent(shopToken),
    };
  } catch {
    return null;
  }
}

function seedSourceKey(url) {
  return "seed:" + createHash("sha256").update(url.toLowerCase()).digest("hex").slice(0, 20);
}

export function parseKnownShopSeed(input) {
  const payload = typeof input === "string" ? JSON.parse(input) : input;
  const rows = Array.isArray(payload) ? payload : payload?.shops;
  if (!Array.isArray(rows)) throw new TypeError("内置店铺种子必须是数组或包含 shops 数组的对象。");
  if (rows.length > MAX_SEED_SHOPS) throw new RangeError("内置店铺种子最多允许 " + MAX_SEED_SHOPS + " 家店铺。");

  const seen = new Set();
  const shops = [];
  for (const entry of rows) {
    const row = typeof entry === "string" ? { shop_url: entry } : entry;
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const resolved = normalizeSeedShopUrl(row.shop_url || row.url);
    if (!resolved) continue;
    const urlKey = resolved.url.toLowerCase();
    if (seen.has(urlKey)) continue;
    seen.add(urlKey);
    shops.push({
      ...resolved,
      sourceKey: seedSourceKey(resolved.url),
      name: cleanSeedText(row.shop_name || row.name) || "已知店铺 " + resolved.shopToken.slice(0, 8),
    });
  }

  return {
    version: cleanSeedText(payload?.version || "unversioned", 80) || "unversioned",
    shops,
  };
}
