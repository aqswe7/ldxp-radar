export const ACTIVE_PAIRING_KEY = "activePairing";
export const OFFICIAL_MERCHANT_URL = "https://www.ldxp.cn/merchant/my_parent/source_square";

function requiredText(value, label, minimum, maximum) {
  const text = String(value || "").trim();
  if (text.length < minimum || text.length > maximum || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new Error(`${label}无效。`);
  }
  return text;
}

export function isLoopbackBaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:"
      && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      && url.username === ""
      && url.password === "";
  } catch {
    return false;
  }
}

export function isOfficialMerchantUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "www.ldxp.cn";
  } catch {
    return false;
  }
}

export function normalizePairing(value, now = Date.now()) {
  const pairingId = requiredText(value?.pairingId, "配对编号", 8, 128);
  const pairingCode = requiredText(value?.pairingCode, "配对密钥", 16, 256);
  const baseUrl = String(value?.baseUrl || "").trim();
  if (!isLoopbackBaseUrl(baseUrl)) throw new Error("只允许连接本机 LDXP Radar。");

  const expiresAtMs = Date.parse(value?.expiresAt);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) throw new Error("配对请求已过期。");
  if (expiresAtMs - now > 5 * 60 * 1000) throw new Error("配对有效期异常。");

  return {
    pairingId,
    pairingCode,
    baseUrl: new URL(baseUrl).origin,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export function parseStoredAuthToken(rawValue, now = Date.now()) {
  if (typeof rawValue !== "string" || rawValue.length < 2 || rawValue.length > 16384) {
    throw new Error("当前页面没有可用的链动登录凭证，请先完成登录。");
  }

  let stored;
  try {
    stored = JSON.parse(rawValue);
  } catch {
    throw new Error("链动登录凭证格式无法识别，请刷新官方页面后重试。");
  }

  const token = requiredText(stored?.value, "Merchant-Token", 8, 8192);
  const expiry = Number(stored?.expiry);
  if (!Number.isFinite(expiry) || expiry <= now) {
    throw new Error("链动登录状态已过期，请重新登录。");
  }
  return token;
}
