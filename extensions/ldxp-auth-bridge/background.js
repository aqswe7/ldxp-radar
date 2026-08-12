import {
  ACTIVE_PAIRING_KEY,
  OFFICIAL_MERCHANT_URL,
  isLoopbackBaseUrl,
  isOfficialMerchantUrl,
  normalizePairing,
  parseStoredAuthToken,
} from "./shared.mjs";

async function readActivePairing() {
  const stored = await chrome.storage.session.get(ACTIVE_PAIRING_KEY);
  if (!stored[ACTIVE_PAIRING_KEY]) return null;
  try {
    return normalizePairing(stored[ACTIVE_PAIRING_KEY]);
  } catch {
    await chrome.storage.session.remove(ACTIVE_PAIRING_KEY);
    return null;
  }
}

function senderUrl(sender) {
  return sender?.tab?.url || sender?.url || "";
}

function assertLoopbackSender(sender) {
  if (!isLoopbackBaseUrl(senderUrl(sender))) {
    throw new Error("只能从本机 LDXP Radar 发起授权。");
  }
}

async function startPairing(message, sender) {
  assertLoopbackSender(sender);
  const pairing = normalizePairing(message?.pairing);
  await chrome.storage.session.set({ [ACTIVE_PAIRING_KEY]: pairing });
  await chrome.tabs.create({ url: OFFICIAL_MERCHANT_URL });
  return { ok: true, pairingId: pairing.pairingId };
}

async function activeAuthorizationTab(sender) {
  if (sender?.tab?.id && isOfficialMerchantUrl(sender.tab.url)) return sender.tab;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab?.id || !isOfficialMerchantUrl(tab.url)) {
    throw new Error("请先切换到已经登录的链动小铺官方页面。");
  }
  return tab;
}

async function authorizeCurrentPage(sender) {
  const pairing = await readActivePairing();
  if (!pairing) throw new Error("没有等待处理的授权请求，请先在 LDXP Radar 点击一键授权。");
  const tab = await activeAuthorizationTab(sender);

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: "MAIN",
    func: () => window.localStorage.getItem("auth-token"),
  });

  let token = parseStoredAuthToken(results?.[0]?.result);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`${pairing.baseUrl}/api/session/credential/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pairingId: pairing.pairingId,
        pairingCode: pairing.pairingCode,
        token,
      }),
      cache: "no-store",
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const terminalCodes = new Set([
        "PAIRING_NOT_FOUND",
        "PAIRING_EXPIRED",
        "PAIRING_ALREADY_USED",
        "PAIRING_CANCELLED",
        "PAIRING_BLOCKED",
      ]);
      if (terminalCodes.has(payload.code)) {
        await chrome.storage.session.remove(ACTIVE_PAIRING_KEY);
      }
      throw new Error(payload.error || `本机授权接口返回 HTTP ${response.status}。`);
    }

    await chrome.storage.session.remove(ACTIVE_PAIRING_KEY);
    await chrome.action.setBadgeBackgroundColor({ color: "#18794e" });
    await chrome.action.setBadgeText({ text: "✓" });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }).catch(() => {}), 5000);
    return { ok: true, message: payload.message || "授权成功。" };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("连接本机 LDXP Radar 超时，请确认程序正在运行。");
    throw error;
  } finally {
    clearTimeout(timeout);
    token = "";
  }
}

async function openOfficialPage() {
  await chrome.tabs.create({ url: OFFICIAL_MERCHANT_URL });
  return { ok: true };
}

async function getState() {
  const pairing = await readActivePairing();
  return pairing
    ? { active: true, pairingId: pairing.pairingId, baseUrl: pairing.baseUrl, expiresAt: pairing.expiresAt }
    : { active: false };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let operation;
  switch (message?.type) {
    case "START_PAIRING":
      operation = startPairing(message, sender);
      break;
    case "AUTHORIZE_CURRENT_PAGE":
      operation = authorizeCurrentPage(sender);
      break;
    case "OPEN_OFFICIAL_PAGE":
      operation = openOfficialPage();
      break;
    case "GET_STATE":
      operation = getState();
      break;
    default:
      return false;
  }

  operation
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: error?.message || "授权助手处理失败。" }));
  return true;
});
