(() => {
  const ROOT_ID = "ldxp-radar-auth-bridge";

  function send(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: "授权扩展连接失败，请重新加载页面。" });
          return;
        }
        resolve(response || { ok: false, error: "授权扩展没有返回结果。" });
      });
    });
  }

  async function render() {
    const state = await send({ type: "GET_STATE" });
    if (!state?.active || document.getElementById(ROOT_ID)) return;

    const host = document.createElement("aside");
    host.id = ROOT_ID;
    host.setAttribute("aria-label", "LDXP Radar 授权助手");
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .panel { position: fixed; right: 18px; bottom: 18px; z-index: 2147483647; width: min(360px, calc(100vw - 36px)); padding: 16px; box-sizing: border-box; border: 1px solid #cbd8d2; border-radius: 12px; background: #f8fbf9; color: #14231d; box-shadow: 0 18px 50px rgba(9, 28, 20, .2); font: 14px/1.55 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        .top { display: flex; align-items: flex-start; gap: 12px; }
        .copy { min-width: 0; flex: 1; }
        .eyebrow { margin: 0 0 2px; color: #18794e; font-size: 11px; font-weight: 750; letter-spacing: .08em; }
        h2 { margin: 0; font-size: 17px; line-height: 1.35; }
        p { margin: 8px 0 0; color: #52655d; font-size: 12px; }
        code { color: #263b32; font: 600 11px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace; }
        .close { width: 30px; height: 30px; flex: 0 0 auto; border: 1px solid #cbd8d2; border-radius: 50%; background: #fff; color: #52655d; cursor: pointer; font-size: 18px; }
        .actions { display: flex; gap: 8px; margin-top: 14px; }
        button { min-height: 38px; padding: 0 13px; border: 1px solid #18794e; border-radius: 8px; background: #18794e; color: #fff; cursor: pointer; font: 650 13px/1 system-ui, sans-serif; }
        button:disabled { cursor: wait; opacity: .68; }
        .status { min-height: 19px; margin-top: 9px; color: #52655d; font-size: 12px; }
        .status.error { color: #b42318; }
        .status.success { color: #18794e; }
        button:focus-visible { outline: 3px solid rgba(24, 121, 78, .28); outline-offset: 2px; }
        @media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; } }
      </style>
      <div class="panel">
        <div class="top">
          <div class="copy">
            <p class="eyebrow">LDXP RADAR</p>
            <h2>授权给本机货源系统</h2>
            <p>请先确认当前页面已经登录。点击授权后，只会读取当前登录凭证并发送到 <code></code>。</p>
          </div>
          <button class="close" type="button" aria-label="关闭授权提示">×</button>
        </div>
        <div class="actions"><button class="authorize" type="button">确认授权</button></div>
        <div class="status" role="status" aria-live="polite">等待你的确认，不会自动读取。</div>
      </div>`;

    shadow.querySelector("code").textContent = state.baseUrl;
    const authorize = shadow.querySelector(".authorize");
    const status = shadow.querySelector(".status");
    shadow.querySelector(".close").addEventListener("click", () => host.remove());
    authorize.addEventListener("click", async () => {
      authorize.disabled = true;
      status.className = "status";
      status.textContent = "正在读取登录状态并由本机校验...";
      const response = await send({ type: "AUTHORIZE_CURRENT_PAGE" });
      if (!response?.ok) {
        authorize.disabled = false;
        status.className = "status error";
        status.textContent = response?.error || "授权失败，请重试。";
        return;
      }
      status.className = "status success";
      status.textContent = "授权成功，可以返回 LDXP Radar。";
      setTimeout(() => host.remove(), 2200);
    });

    document.documentElement.append(host);
  }

  render();
})();
