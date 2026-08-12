(() => {
  const APP_SOURCE = "ldxp-radar-app";
  const EXTENSION_SOURCE = "ldxp-auth-bridge";

  function reply(type, detail = {}) {
    window.postMessage({ source: EXTENSION_SOURCE, type, ...detail }, window.location.origin);
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const message = event.data;
    if (message?.source !== APP_SOURCE) return;
    if (message?.type === "PING_EXTENSION") {
      reply("EXTENSION_READY");
      return;
    }
    if (message?.type !== "START_EXTENSION_AUTH") return;

    chrome.runtime.sendMessage({ type: "START_PAIRING", pairing: message.pairing }, (response) => {
      if (chrome.runtime.lastError) {
        reply("PAIRING_ERROR", { error: "授权扩展连接失败，请重新加载扩展和当前页面。" });
        return;
      }
      if (!response?.ok) {
        reply("PAIRING_ERROR", { error: response?.error || "授权扩展无法开始配对。" });
        return;
      }
      reply("PAIRING_ACCEPTED", { pairingId: response.pairingId });
    });
  });

  reply("EXTENSION_READY");
})();
