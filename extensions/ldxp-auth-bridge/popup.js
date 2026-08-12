const summary = document.querySelector("#summary");
const status = document.querySelector("#status");
const authorize = document.querySelector("#authorize");
const openOfficial = document.querySelector("#open-official");
const openRadar = document.querySelector("#open-radar");
let radarBaseUrl = "http://127.0.0.1:3210";

function send(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: "授权扩展连接失败。" });
        return;
      }
      resolve(response || { ok: false, error: "授权扩展没有返回结果。" });
    });
  });
}

function setStatus(message, type = "") {
  status.textContent = message;
  status.className = type ? `status ${type}` : "status";
}

async function load() {
  const state = await send({ type: "GET_STATE" });
  if (state?.active) {
    radarBaseUrl = state.baseUrl;
    summary.textContent = "检测到等待处理的本机授权请求。请切换到已登录的链动页面后确认授权。";
    authorize.hidden = false;
    setStatus(`目标：${state.baseUrl}`);
  } else {
    summary.textContent = "当前没有等待处理的授权请求。请先在本机货源系统点击“一键授权”。";
    setStatus("等待 LDXP Radar 发起配对。", "");
  }
}

authorize.addEventListener("click", async () => {
  authorize.disabled = true;
  setStatus("正在读取当前链动页面并由本机校验...");
  const response = await send({ type: "AUTHORIZE_CURRENT_PAGE" });
  if (!response?.ok) {
    authorize.disabled = false;
    setStatus(response?.error || "授权失败。", "error");
    return;
  }
  authorize.hidden = true;
  setStatus("授权成功，可以返回货源系统。", "success");
});

openOfficial.addEventListener("click", () => send({ type: "OPEN_OFFICIAL_PAGE" }));
openRadar.addEventListener("click", () => chrome.tabs.create({ url: radarBaseUrl }));
load();
