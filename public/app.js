const state = {
  config: null,
  stats: null,
  products: null,
  classificationOptions: null,
  connectOptions: null,
  runs: [],
  maintenanceShown: false,
  filters: {
    query: "",
    platform: "",
    canonicalProduct: "",
    deliveryType: "",
    accountMode: "",
    availability: "all",
    connected: "all",
    reviewOnly: false,
    sort: "cost_asc",
    bestOnly: false,
    page: 1,
    pageSize: 50,
  },
};

const elements = {
  connectionStatus: document.querySelector("#connection-status"),
  credentialButton: document.querySelector("#credential-button"),
  credentialDialog: document.querySelector("#credential-dialog"),
  credentialForm: document.querySelector("#credential-form"),
  credentialClose: document.querySelector("#credential-close"),
  credentialCancel: document.querySelector("#credential-cancel"),
  credentialSubmit: document.querySelector("#credential-submit"),
  credentialClear: document.querySelector("#credential-clear"),
  credentialPaste: document.querySelector("#credential-paste"),
  credentialToken: document.querySelector("#credential-token"),
  credentialMode: document.querySelector("#credential-mode"),
  credentialError: document.querySelector("#credential-error"),
  credentialExtensionStart: document.querySelector("#credential-extension-start"),
  credentialExtensionStatus: document.querySelector("#credential-extension-status"),
  credentialExtensionInstall: document.querySelector(".credential-extension-install"),
  syncButton: document.querySelector("#sync-button"),
  refreshButton: document.querySelector("#refresh-button"),
  exportButton: document.querySelector("#export-button"),
  notice: document.querySelector("#notice"),
  lastSync: document.querySelector("#last-sync"),
  metrics: document.querySelector("#metrics"),
  resultSummary: document.querySelector("#result-summary"),
  filters: document.querySelector("#filters"),
  query: document.querySelector("#query"),
  platform: document.querySelector("#platform"),
  canonicalProduct: document.querySelector("#canonical-product"),
  deliveryType: document.querySelector("#delivery-type"),
  accountMode: document.querySelector("#account-mode"),
  availability: document.querySelector("#availability"),
  connected: document.querySelector("#connected"),
  sort: document.querySelector("#sort"),
  bestOnly: document.querySelector("#best-only"),
  reviewOnly: document.querySelector("#review-only"),
  resetButton: document.querySelector("#reset-button"),
  tableState: document.querySelector("#table-state"),
  productRows: document.querySelector("#product-rows"),
  previousPage: document.querySelector("#previous-page"),
  nextPage: document.querySelector("#next-page"),
  pageLabel: document.querySelector("#page-label"),
  syncRuns: document.querySelector("#sync-runs"),
  connectDialog: document.querySelector("#connect-dialog"),
  connectForm: document.querySelector("#connect-form"),
  connectClose: document.querySelector("#connect-close"),
  connectCancel: document.querySelector("#connect-cancel"),
  connectSubmit: document.querySelector("#connect-submit"),
  connectError: document.querySelector("#connect-error"),
  connectProductName: document.querySelector("#connect-product-name"),
  connectCostPrice: document.querySelector("#connect-cost-price"),
  connectPriceLimit: document.querySelector("#connect-price-limit"),
  connectSalePrice: document.querySelector("#connect-sale-price"),
  connectCategory: document.querySelector("#connect-category"),
  connectAddType: document.querySelector("#connect-add-type"),
  connectRateField: document.querySelector("#connect-rate-field"),
  connectPriceField: document.querySelector("#connect-price-field"),
  connectAddRate: document.querySelector("#connect-add-rate"),
  connectAddPrice: document.querySelector("#connect-add-price"),
  connectName: document.querySelector("#connect-name"),
  connectNameSync: document.querySelector("#connect-name-sync"),
  connectDescription: document.querySelector("#connect-description"),
  connectDescriptionSync: document.querySelector("#connect-description-sync"),
  classifyDialog: document.querySelector("#classify-dialog"),
  classifyForm: document.querySelector("#classify-form"),
  classifyClose: document.querySelector("#classify-close"),
  classifyCancel: document.querySelector("#classify-cancel"),
  classifySubmit: document.querySelector("#classify-submit"),
  classifyReset: document.querySelector("#classify-reset"),
  classifyError: document.querySelector("#classify-error"),
  classifyProductName: document.querySelector("#classify-product-name"),
  classifyPlatform: document.querySelector("#classify-platform"),
  classifyProduct: document.querySelector("#classify-product"),
  classifyDelivery: document.querySelector("#classify-delivery"),
  classifyMode: document.querySelector("#classify-mode"),
  historyDialog: document.querySelector("#history-dialog"),
  historyBody: document.querySelector("#history-body"),
  historyClose: document.querySelector("#history-close"),
  historyDone: document.querySelector("#history-done"),
  historySourceLink: document.querySelector("#history-source-link"),
  toast: document.querySelector("#toast"),
};

let productsController = null;
let searchTimer = null;
let toastTimer = null;
let activeCredentialPairing = null;
let credentialPairingPollTimer = null;
let credentialPairingAckTimer = null;
let credentialExtensionReady = false;
const credentialExtensionReadyWaiters = new Set();
const credentialExtensionSource = "ldxp-auth-bridge";
const credentialAppSource = "ldxp-radar-app";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function formatNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat("zh-CN").format(number) : "0";
}

function formatMoney(value) {
  if (value === null || value === undefined || value === "") return "未提供";
  const number = Number(value);
  if (!Number.isFinite(number)) return "未提供";
  return `¥${number.toLocaleString("zh-CN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatDate(value) {
  if (!value) return "未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function storedManagementToken() {
  try { return sessionStorage.getItem("ldxp-radar-admin-token") || ""; } catch { return ""; }
}

function saveManagementToken(token) {
  try { sessionStorage.setItem("ldxp-radar-admin-token", token); } catch { /* storage may be disabled */ }
}

async function api(path, options = {}, retryAuth = true) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = { accept: "application/json", ...(options.headers || {}) };
  if (["POST", "PATCH", "DELETE"].includes(method)) {
    const token = storedManagementToken();
    if (token) headers["x-admin-token"] = token;
  }
  const response = await fetch(path, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (retryAuth && ["ADMIN_TOKEN_REQUIRED", "ADMIN_TOKEN_INVALID"].includes(payload.code)) {
      const entered = window.prompt(payload.code === "ADMIN_TOKEN_INVALID"
        ? "管理口令不正确，请重新输入"
        : "此操作需要管理口令");
      if (entered?.trim()) {
        saveManagementToken(entered.trim());
        return api(path, options, false);
      }
    }
    const error = new Error(payload.error || `请求失败: ${response.status}`);
    error.code = payload.code;
    throw error;
  }
  return payload;
}

function showNotice(message, type = "warning") {
  elements.notice.textContent = message;
  elements.notice.className = type === "error" ? "notice error" : "notice";
  elements.notice.hidden = !message;
}

function showToast(message) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  toastTimer = setTimeout(() => {
    elements.toast.hidden = true;
  }, 4000);
}

function showCredentialError(message = "") {
  elements.credentialError.textContent = message;
  elements.credentialError.hidden = !message;
}

function setCredentialExtensionStatus(message, status = "idle") {
  elements.credentialExtensionStatus.textContent = message;
  elements.credentialExtensionStatus.dataset.state = status;
}

function setCredentialExtensionBusy(busy, label = "一键登录并授权") {
  elements.credentialExtensionStart.disabled = busy;
  elements.credentialExtensionStart.textContent = label;
}

function clearCredentialPairingTimers() {
  clearTimeout(credentialPairingPollTimer);
  clearTimeout(credentialPairingAckTimer);
  credentialPairingPollTimer = null;
  credentialPairingAckTimer = null;
}

function postCredentialExtensionMessage(type, detail = {}) {
  window.postMessage({ source: credentialAppSource, type, ...detail }, window.location.origin);
}

function resolveCredentialExtensionReady() {
  credentialExtensionReady = true;
  for (const resolveReady of [...credentialExtensionReadyWaiters]) resolveReady(true);
}

function waitForCredentialExtension(timeoutMs = 900) {
  if (credentialExtensionReady) return Promise.resolve(true);
  return new Promise((resolve) => {
    let timeout;
    const finish = (ready) => {
      clearTimeout(timeout);
      credentialExtensionReadyWaiters.delete(finish);
      resolve(ready);
    };
    credentialExtensionReadyWaiters.add(finish);
    timeout = setTimeout(() => finish(false), timeoutMs);
    postCredentialExtensionMessage("PING_EXTENSION");
  });
}

async function cancelCredentialPairing({ notifyServer = true } = {}) {
  const pairing = activeCredentialPairing;
  activeCredentialPairing = null;
  clearCredentialPairingTimers();
  setCredentialExtensionBusy(false);
  if (!pairing || !notifyServer) return;
  try {
    await api("/api/session/credential/pairing?pairingId=" + encodeURIComponent(pairing.pairingId), {
      method: "DELETE",
    });
  } catch {
    // 配对会在两分钟内自动过期；关闭弹窗时无需打扰用户。
  }
}

function scheduleCredentialPairingPoll(pairingId, delay = 900) {
  clearTimeout(credentialPairingPollTimer);
  credentialPairingPollTimer = setTimeout(() => pollCredentialPairing(pairingId), delay);
}

async function pollCredentialPairing(pairingId) {
  const pairing = activeCredentialPairing;
  if (!pairing || pairing.pairingId !== pairingId) return;

  try {
    const result = await api("/api/session/credential/pairing?pairingId=" + encodeURIComponent(pairingId));
    if (!activeCredentialPairing || activeCredentialPairing.pairingId !== pairingId) return;

    if (result.status === "completed") {
      activeCredentialPairing = null;
      clearCredentialPairingTimers();
      setCredentialExtensionBusy(false);
      state.config = result.config;
      renderConfig();
      setCredentialExtensionStatus("授权成功，Merchant-Token 已经安全导入本机程序。", "success");
      showToast("链动商家授权成功，可以开始同步货源。");
      setTimeout(() => {
        if (elements.credentialDialog.open && !activeCredentialPairing) closeCredentialDialog();
      }, 1100);
      return;
    }

    if (["expired", "cancelled", "blocked"].includes(result.status)) {
      activeCredentialPairing = null;
      clearCredentialPairingTimers();
      setCredentialExtensionBusy(false);
      const message = result.status === "expired"
        ? "本次授权已过期，请重新点击一键授权。"
        : result.status === "blocked"
          ? "本次配对尝试次数过多，请重新发起授权。"
          : "本次授权已经取消。";
      setCredentialExtensionStatus(message, "error");
      return;
    }

    setCredentialExtensionStatus("等待你在链动小铺官方页面确认授权。请保持本机程序运行。", "working");
    scheduleCredentialPairingPoll(pairingId);
  } catch (error) {
    if (!activeCredentialPairing || activeCredentialPairing.pairingId !== pairingId) return;
    const terminalCodes = new Set([
      "PAIRING_NOT_FOUND",
      "PAIRING_EXPIRED",
      "PAIRING_CANCELLED",
      "PAIRING_BLOCKED",
    ]);
    if (terminalCodes.has(error.code) || Date.now() >= Date.parse(pairing.expiresAt)) {
      activeCredentialPairing = null;
      clearCredentialPairingTimers();
      setCredentialExtensionBusy(false);
      setCredentialExtensionStatus(error.message || "本次授权已失效，请重新发起。", "error");
      return;
    }
    setCredentialExtensionStatus("暂时无法读取本机授权状态，正在自动重试。", "working");
    scheduleCredentialPairingPoll(pairingId, 1500);
  }
}

async function startCredentialExtensionAuthorization() {
  showCredentialError();
  setCredentialExtensionBusy(true, "正在检测授权助手...");
  setCredentialExtensionStatus("正在连接浏览器授权助手。", "working");

  const extensionReady = await waitForCredentialExtension();
  if (!elements.credentialDialog.open) {
    setCredentialExtensionBusy(false);
    return;
  }
  if (!extensionReady) {
    setCredentialExtensionBusy(false);
    elements.credentialExtensionInstall.open = true;
    setCredentialExtensionStatus("未检测到授权助手。请先按下方步骤加载扩展，然后刷新本页面。", "error");
    return;
  }

  await cancelCredentialPairing();
  setCredentialExtensionBusy(true, "正在创建安全配对...");
  try {
    const pairing = await api("/api/session/credential/pairing", { method: "POST" });
    if (!elements.credentialDialog.open) {
      try {
        await api("/api/session/credential/pairing?pairingId=" + encodeURIComponent(pairing.pairingId), {
          method: "DELETE",
        });
      } catch {
        // 配对会自动过期。
      }
      setCredentialExtensionBusy(false);
      return;
    }
    activeCredentialPairing = {
      pairingId: pairing.pairingId,
      pairingCode: pairing.pairingCode,
      expiresAt: pairing.expiresAt,
      baseUrl: window.location.origin,
      acknowledged: false,
    };
    setCredentialExtensionBusy(true, "等待官方页面确认...");
    setCredentialExtensionStatus("安全配对已创建，正在打开链动小铺官方页面。", "working");
    postCredentialExtensionMessage("START_EXTENSION_AUTH", { pairing: activeCredentialPairing });

    credentialPairingAckTimer = setTimeout(() => {
      const current = activeCredentialPairing;
      if (!current || current.pairingId !== pairing.pairingId || current.acknowledged) return;
      void cancelCredentialPairing().finally(() => {
        elements.credentialExtensionInstall.open = true;
        setCredentialExtensionStatus("授权助手没有响应。请重新加载扩展和本页面后再试。", "error");
      });
    }, 6000);
  } catch (error) {
    await cancelCredentialPairing({ notifyServer: false });
    setCredentialExtensionStatus(error.message || "无法创建本机安全配对。", "error");
  }
}

function handleCredentialExtensionMessage(event) {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const message = event.data;
  if (message?.source !== credentialExtensionSource) return;

  if (message.type === "EXTENSION_READY") {
    resolveCredentialExtensionReady();
    if (elements.credentialDialog.open && !activeCredentialPairing) {
      setCredentialExtensionStatus("已检测到授权助手，可以一键登录并授权。", "success");
    }
    return;
  }

  const pairing = activeCredentialPairing;
  if (!pairing) return;
  if (message.type === "PAIRING_ACCEPTED" && message.pairingId === pairing.pairingId) {
    pairing.acknowledged = true;
    clearTimeout(credentialPairingAckTimer);
    credentialPairingAckTimer = null;
    setCredentialExtensionStatus("官方商家页面已打开。登录后请在页面右下角点击“确认授权”。", "working");
    scheduleCredentialPairingPoll(pairing.pairingId, 0);
    return;
  }
  if (message.type === "PAIRING_ERROR") {
    const errorMessage = message.error || "授权助手无法开始配对。";
    void cancelCredentialPairing().finally(() => {
      setCredentialExtensionStatus(errorMessage, "error");
    });
  }
}

async function probeCredentialExtension() {
  setCredentialExtensionStatus("正在检测 LDXP Radar 授权助手扩展。", "working");
  const ready = await waitForCredentialExtension(700);
  if (!elements.credentialDialog.open || activeCredentialPairing) return;
  if (ready) {
    setCredentialExtensionStatus("已检测到授权助手，可以一键登录并授权。", "success");
  } else {
    setCredentialExtensionStatus("未检测到授权助手。首次使用请展开安装说明。", "error");
  }
}

function openCredentialDialog() {
  if (!state.config?.sessionCredentialAllowed) {
    showNotice("临时授权只能在运行服务的本机配置；远程部署请使用服务端环境变量。", "error");
    return;
  }
  const mode = state.config.credentialMode || "none";
  elements.credentialMode.textContent = mode === "session"
    ? "当前正在使用本次运行的临时授权。保存新令牌会立即替换它。"
    : mode === "environment"
      ? "当前正在使用 .env.local 或环境变量中的授权。这里保存的临时授权会优先使用，清除后恢复原配置。"
      : "尚未配置授权。完成一键授权或手动粘贴令牌后即可同步货源。";
  elements.credentialClear.hidden = mode !== "session";
  elements.credentialToken.value = "";
  showCredentialError();
  setCredentialExtensionBusy(false);
  elements.credentialDialog.showModal();
  void probeCredentialExtension();
  queueMicrotask(() => elements.credentialExtensionStart.focus());
}

function closeCredentialDialog() {
  if (elements.credentialDialog.open) elements.credentialDialog.close();
}

async function pasteCredentialFromClipboard() {
  if (!navigator.clipboard?.readText) {
    showCredentialError("当前浏览器不允许读取剪贴板，请点击输入框后按 Ctrl+V 粘贴。");
    elements.credentialToken.focus();
    return;
  }

  elements.credentialPaste.disabled = true;
  showCredentialError();
  try {
    const token = (await navigator.clipboard.readText()).trim();
    if (!token) {
      showCredentialError("剪贴板中没有可用内容，请先复制 Merchant-Token。");
      return;
    }
    elements.credentialToken.value = token;
    elements.credentialToken.focus();
  } catch {
    showCredentialError("浏览器拒绝读取剪贴板，请点击输入框后按 Ctrl+V 粘贴。");
    elements.credentialToken.focus();
  } finally {
    elements.credentialPaste.disabled = false;
  }
}

async function saveCredential(event) {
  event.preventDefault();
  const token = elements.credentialToken.value.trim();
  if (!token) {
    showCredentialError("请粘贴 Merchant-Token。");
    return;
  }
  const originalSubmitText = elements.credentialSubmit.textContent;
  elements.credentialSubmit.disabled = true;
  elements.credentialSubmit.textContent = "正在在线校验...";
  showCredentialError();
  try {
    await cancelCredentialPairing();
    const result = await api("/api/session/credential", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    state.config = result.config;
    elements.credentialToken.value = "";
    renderConfig();
    closeCredentialDialog();
    showToast(result.message);
  } catch (error) {
    showCredentialError(error.message);
  } finally {
    elements.credentialSubmit.disabled = false;
    elements.credentialSubmit.textContent = originalSubmitText;
  }
}

async function clearCredential() {
  elements.credentialClear.disabled = true;
  showCredentialError();
  try {
    const result = await api("/api/session/credential", { method: "DELETE" });
    state.config = result.config;
    renderConfig();
    closeCredentialDialog();
    showToast(result.message);
  } catch (error) {
    showCredentialError(error.message);
  } finally {
    elements.credentialClear.disabled = false;
  }
}

function renderConfig() {
  if (!state.config) return;
  const sessionAllowed = Boolean(state.config.sessionCredentialAllowed);
  const mode = state.config.credentialMode || "none";
  elements.credentialButton.disabled = !sessionAllowed;
  elements.credentialButton.title = sessionAllowed
    ? "令牌只保存在当前服务进程内存中"
    : "远程访问不能设置临时授权，请在服务端配置环境变量";

  if (state.config.tokenConfigured) {
    elements.connectionStatus.textContent = mode === "session" ? "临时授权已配置" : "商家授权已配置";
    elements.connectionStatus.className = "status-badge success";
    elements.credentialButton.textContent = mode === "session" ? "更新授权" : "临时覆盖";
    elements.syncButton.disabled = false;
    showNotice("");
  } else {
    elements.connectionStatus.textContent = "等待商家授权";
    elements.connectionStatus.className = "status-badge warning";
    elements.credentialButton.textContent = "配置授权";
    elements.syncButton.disabled = true;
    // 首页不再展示商家授权入口，因此未授权状态不主动显示提示条。
    showNotice("");
  }
}

function renderStats() {
  const stats = state.stats || {};
  const values = [
    ["商品", formatNumber(stats.product_count)],
    ["供货商", formatNumber(stats.supplier_count || stats.shop_count)],
    ["有库存", formatNumber(stats.available_count)],
    ["已对接", formatNumber(stats.connected_count)],
    ["最低成本", stats.lowest_price === null ? "未提供" : formatMoney(stats.lowest_price)],
  ];
  elements.metrics.innerHTML = values
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("");
  elements.metrics.setAttribute("aria-busy", "false");

  const run = stats.last_run;
  if (!run) {
    elements.lastSync.textContent = "尚无同步记录";
    return;
  }
  const statusText = {
    success: "成功",
    partial: "部分完成",
    failed: "失败",
    running: "进行中",
  }[run.status] || run.status;
  elements.lastSync.textContent = `最近同步: ${formatDate(run.finished_at || run.started_at)}，${statusText}`;
}

function fillSelect(element, items, emptyLabel, selectedValue = "") {
  element.innerHTML = [
    `<option value="">${escapeHtml(emptyLabel)}</option>`,
    ...items.map((item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}（${formatNumber(item.count)}）</option>`),
  ].join("");
  element.value = items.some((item) => item.value === selectedValue) ? selectedValue : "";
}

function renderProductOptions() {
  const options = state.classificationOptions;
  if (!options) return;
  const products = state.filters.platform
    ? options.products.filter((item) => item.platform === state.filters.platform)
    : options.products;
  fillSelect(elements.canonicalProduct, products, "全部商品", state.filters.canonicalProduct);
  state.filters.canonicalProduct = elements.canonicalProduct.value;
}

function renderClassificationOptions() {
  const options = state.classificationOptions;
  if (!options) return;
  fillSelect(elements.platform, options.platforms, "全部分类", state.filters.platform);
  fillSelect(elements.deliveryType, options.deliveryTypes, "全部方式", state.filters.deliveryType);
  fillSelect(elements.accountMode, options.accountModes, "全部形态", state.filters.accountMode);
  renderProductOptions();
}

function renderLoadingRows() {
  elements.productRows.innerHTML = Array.from({ length: 8 }, () => `
    <tr class="loading-row">
      <td><span class="skeleton long"></span></td>
      <td><span class="skeleton short"></span></td>
      <td><span class="skeleton short"></span></td>
      <td><span class="skeleton short"></span></td>
      <td class="hide-tablet"><span class="skeleton short"></span></td>
      <td class="hide-tablet"><span class="skeleton short"></span></td>
      <td><span class="skeleton short"></span></td>
      <td><span class="skeleton short"></span></td>
      <td class="hide-mobile"><span class="skeleton short"></span></td>
      <td><span class="skeleton short"></span></td>
    </tr>
  `).join("");
}

function productState(product) {
  if (product.availability_status === "stale") {
    return '<span class="state-text partial" title="最近一次完整扫描未发现，下一次仍未发现才会判定失效">待确认</span>';
  }
  if (product.availability_status === "unavailable") {
    return '<span class="state-text unavailable">已失效</span>';
  }
  const available = Number(product.stock || 0) > 0 && Number(product.status ?? 1) === 1;
  return available
    ? '<span class="state-text available">有库存</span>'
    : '<span class="state-text unavailable">不可售</span>';
}

function connectionState(product) {
  if (Number(product.connected) === 1) return '<span class="state-text connected">已对接</span>';
  if (Number(product.connected) === 0) return '<span class="state-text unconnected">未对接</span>';
  return '<span class="state-text unknown">未知</span>';
}

function classificationState(product) {
  if (product.classification_status === "manual") return '<span class="state-text connected">人工分类</span>';
  if (product.classification_status === "auto") return '<span class="state-text available">自动分类</span>';
  if (product.classification_status === "review") return '<span class="state-text partial">待复核</span>';
  return '<span class="state-text unavailable">待分类</span>';
}

const deliveryLabels = {
  finished_account: "成品号",
  recharge: "代充/直充",
  invitation_seat: "席位",
  cdk: "CDK/卡密",
  api_credit: "API/额度",
  rental: "租用",
  verification_service: "验证服务",
  support_service: "辅助服务",
  account: "普通账号",
};

const modeLabels = { exclusive: "独享", shared: "共享/拼车", parent: "母号", seat: "子号/席位" };

function classificationTags(product) {
  const tags = [];
  if (deliveryLabels[product.delivery_type]) tags.push(deliveryLabels[product.delivery_type]);
  if (modeLabels[product.account_mode]) tags.push(modeLabels[product.account_mode]);
  if (product.duration_days) tags.push(`${formatNumber(product.duration_days)}天`);
  if (product.warranty_type === "first_login") tags.push("质保首登");
  else if (product.warranty_type === "none") tags.push("无质保");
  else if (product.warranty_days) tags.push(`质保${formatNumber(product.warranty_days)}天`);
  return tags.map((tag) => `<span class="classification-tag">${escapeHtml(tag)}</span>`).join("");
}

function productRow(product) {
  const link = safeUrl(product.source_url);
  const category = product.category_name ? escapeHtml(product.category_name) : "未分类";
  const keyword = product.matched_keyword ? `匹配 ${escapeHtml(product.matched_keyword)}` : "";
  const agentPrices = [product.agent_price1, product.agent_price2, product.agent_price3]
    .filter((price) => price !== null && price !== undefined)
    .map(formatMoney)
    .join(" / ") || "未提供";
  const connectAction = Number(product.connected) === 1
    ? '<span class="muted action-complete">已对接</span>'
    : Number(product.connectable) === 1 && product.primary_source_type === "merchant_search"
      ? `<button class="table-link table-action connect-action" type="button" data-connect-id="${Number(product.id)}">对接</button>`
      : '<span class="muted">仅公开快照</span>';

  return `
    <tr>
      <td>
        <div class="product-name">${escapeHtml(product.name)}</div>
        <div class="product-meta">${category}${keyword ? `，${keyword}` : ""}，${productState(product)}</div>
      </td>
      <td class="classification-cell" title="${escapeHtml(product.classification_reason || "")}">
        <div class="canonical-name">${escapeHtml(product.canonical_label || "待分类")}</div>
        <div class="classification-tags">${classificationTags(product)}</div>
        <div class="classification-confidence">${classificationState(product)} ${escapeHtml(Math.round(Number(product.classification_confidence || 0) * 100))}% <button class="table-link table-action classify-action" type="button" data-classify-id="${Number(product.id)}">改分类</button></div>
      </td>
      <td>${escapeHtml(product.supplier_name)}</td>
      <td class="price primary-price">
        <div>${escapeHtml(formatMoney(product.comparison_price ?? product.cost_price))}</div>
        <div class="price-spark" data-spark-id="${Number(product.id)}"></div>
      </td>
      <td class="price hide-tablet">${escapeHtml(agentPrices)}</td>
      <td class="price hide-tablet">${escapeHtml(formatMoney(product.price_limit))}</td>
      <td class="stock">${product.stock === null ? "未知" : escapeHtml(formatNumber(product.stock))}</td>
      <td>${connectionState(product)}</td>
      <td class="muted hide-mobile">${escapeHtml(formatDate(product.last_seen_at))}</td>
      <td>
        <div class="table-actions">
          ${link ? `<a class="table-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">查看</a>` : '<span class="muted">无链接</span>'}
          <button class="table-link table-action history-action" type="button" data-history-id="${Number(product.id)}">历史</button>
          ${connectAction}
        </div>
      </td>
    </tr>
  `;
}

function renderProducts() {
  const result = state.products;
  if (!result) return;
  elements.productRows.innerHTML = result.rows.map(productRow).join("");
  elements.resultSummary.textContent = `共 ${formatNumber(result.total)} 条，当前显示 ${result.rows.length} 条`;
  elements.pageLabel.textContent = `第 ${result.page} / ${result.pageCount} 页`;
  elements.previousPage.disabled = result.page <= 1;
  elements.nextPage.disabled = result.page >= result.pageCount;

  if (!result.rows.length) {
    const noData = Number(state.stats?.product_count || 0) === 0;
    elements.tableState.textContent = noData
      ? "当前数据库为空。请先在“已知店铺采集中心”添加或导入店铺，再运行已知店铺采集。"
      : "没有符合当前筛选条件的商品。";
    elements.tableState.className = "table-state message";
  } else {
    elements.tableState.textContent = "";
    elements.tableState.className = "table-state";
  }
}

function connectError(message = "") {
  elements.connectError.textContent = message;
  elements.connectError.hidden = !message;
}

function roundedMoney(value) {
  return Math.ceil((Number(value) + Number.EPSILON) * 100) / 100;
}

function updateConnectPrice() {
  const product = state.connectOptions?.product;
  if (!product) return;
  const addType = Number(elements.connectAddType.value);
  const addRate = Number(elements.connectAddRate.value || 0);
  const addPrice = Number(elements.connectAddPrice.value || 0);
  elements.connectRateField.hidden = addType !== 1;
  elements.connectPriceField.hidden = addType !== 2;

  let calculated = Number(product.costPrice || 0);
  if (addType === 1) calculated *= 1 + Math.max(0, addRate) / 100;
  if (addType === 2) calculated += Math.max(0, addPrice);
  if (addType === 3) calculated = Number(product.sourceRetailPrice || 0);
  const salePrice = Math.max(roundedMoney(calculated), Number(product.priceLimit || 0));
  elements.connectSalePrice.textContent = formatMoney(salePrice);
}

function fillConnectDialog(options) {
  const { product, defaults, categories } = options;
  elements.connectProductName.textContent = product.name;
  elements.connectCostPrice.textContent = formatMoney(product.costPrice);
  elements.connectPriceLimit.textContent = product.priceLimit > 0 ? formatMoney(product.priceLimit) : "未限制";
  elements.connectCategory.innerHTML = [
    `<option value="0">【继承货源】${escapeHtml(product.categoryName)}</option>`,
    ...categories.map((category) => `<option value="${Number(category.id)}">${escapeHtml(category.name)}</option>`),
  ].join("");
  elements.connectCategory.value = String(defaults.categoryId || 0);
  elements.connectAddType.value = String(defaults.addType || 1);
  elements.connectAddRate.value = String(defaults.addRate ?? 10);
  elements.connectAddPrice.value = String(defaults.addPrice ?? 0);
  elements.connectName.value = product.name;
  elements.connectNameSync.checked = defaults.nameSync !== false;
  elements.connectDescription.value = product.description || "";
  elements.connectDescriptionSync.checked = defaults.descriptionSync !== false;
  connectError();
  updateConnectPrice();
}

async function openConnectDialog(productId, trigger) {
  if (!state.config?.tokenConfigured) {
    showNotice("请先配置 Merchant-Token，再进行商品对接。", "warning");
    return;
  }
  trigger.disabled = true;
  trigger.textContent = "读取中";
  try {
    const options = await api(`/api/products/${productId}/connect-options`);
    state.connectOptions = options;
    fillConnectDialog(options);
    if (!elements.connectDialog.open) elements.connectDialog.showModal();
  } catch (error) {
    showNotice(error.message, "error");
  } finally {
    trigger.disabled = false;
    trigger.textContent = "对接";
  }
}

function closeConnectDialog() {
  if (elements.connectDialog.open) elements.connectDialog.close();
  state.connectOptions = null;
  connectError();
}

async function submitConnection(event) {
  event.preventDefault();
  const options = state.connectOptions;
  if (!options) return;
  elements.connectSubmit.disabled = true;
  elements.connectSubmit.textContent = "正在对接";
  connectError();
  try {
    const result = await api(`/api/products/${options.product.id}/connect`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        categoryId: Number(elements.connectCategory.value),
        addType: Number(elements.connectAddType.value),
        addRate: Number(elements.connectAddRate.value || 0),
        addPrice: Number(elements.connectAddPrice.value || 0),
        name: elements.connectName.value.trim(),
        nameSync: elements.connectNameSync.checked,
        description: elements.connectDescription.value,
        descriptionSync: elements.connectDescriptionSync.checked,
      }),
    });
    closeConnectDialog();
    showToast(`${result.message}，销售价 ${formatMoney(result.price)}`);
    await Promise.all([loadProducts(), loadSummary()]);
  } catch (error) {
    connectError(error.message);
  } finally {
    elements.connectSubmit.disabled = false;
    elements.connectSubmit.textContent = "确认对接";
  }
}

const priceTypeLabels = { merchant_cost: "商家成本", public_sale: "公开售价" };
const sourceTypeLabels = { merchant_search: "商家搜索", public_shop: "公开店铺" };

function priceChartSvg(points) {
  const parsed = points
    .map((point) => ({
      t: Date.parse(point.observed_at),
      iso: point.observed_at,
      price: point.price === null || point.price === undefined ? NaN : Number(point.price),
      stock: point.stock === null || point.stock === undefined ? NaN : Number(point.stock),
      type: point.price_type || "merchant_cost",
    }))
    .filter((point) => Number.isFinite(point.t));
  const priced = parsed.filter((point) => Number.isFinite(point.price));
  if (priced.length < 2) return null;

  const stocked = parsed.filter((point) => Number.isFinite(point.stock));
  const showStock = stocked.length >= 2;

  // Two stacked panels sharing one time axis (never a dual y-axis):
  // prices on top, stock as a compact step panel below.
  const width = 640;
  const padL = 52;
  const padR = 18;
  const priceTop = 16;
  const priceBottom = 172;
  const stockTop = priceBottom + 34;
  const stockBottom = stockTop + 56;
  const height = showStock ? stockBottom + 12 : priceBottom + 14;

  const tMin = Math.min(...parsed.map((point) => point.t));
  const tMax = Math.max(...parsed.map((point) => point.t));
  const spanT = tMax - tMin || 1;
  const px = (t) => padL + ((t - tMin) / spanT) * (width - padL - padR);

  const prices = priced.map((point) => point.price);
  const pMin = Math.min(...prices);
  const pMax = Math.max(...prices);
  const spanP = pMax - pMin || 1;
  const py = (price) => priceBottom - ((price - pMin) / spanP) * (priceBottom - priceTop);

  const axisLabel = (x, y, text) =>
    `<text x="${x}" y="${y}" text-anchor="end" dominant-baseline="middle" class="chart-axis-label">${escapeHtml(text)}</text>`;

  const gridLevels = pMax === pMin ? [pMax] : [pMax, (pMin + pMax) / 2, pMin];
  let shapes = gridLevels
    .map((price) => {
      const y = py(price).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" class="chart-grid" />${axisLabel(padL - 8, y, formatMoney(price))}`;
    })
    .join("");

  const typeStyles = {
    merchant_cost: { key: "cost", label: priceTypeLabels.merchant_cost },
    public_sale: { key: "sale", label: priceTypeLabels.public_sale },
  };
  const series = [];
  for (const type of [...new Set(priced.map((point) => point.type))]) {
    const styling = typeStyles[type] || { key: "other", label: type };
    const dashed = styling.key !== "cost";
    const seriesPoints = priced.filter((point) => point.type === type);
    if (seriesPoints.length >= 2) {
      const line = seriesPoints
        .map((point, index) => `${index === 0 ? "M" : "L"}${px(point.t).toFixed(1)},${py(point.price).toFixed(1)}`)
        .join(" ");
      shapes += `<path class="chart-line-${styling.key}" d="${line}" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${dashed ? ' stroke-dasharray="6 4"' : ""} />`;
    }
    // Square markers for the secondary series keep identity readable without color.
    shapes += seriesPoints
      .map((point) => {
        const tip = `<title>${escapeHtml(`${styling.label} ${formatMoney(point.price)} · ${formatDate(point.iso)}`)}</title>`;
        return dashed
          ? `<rect class="chart-dot-${styling.key}" x="${(px(point.t) - 2.6).toFixed(1)}" y="${(py(point.price) - 2.6).toFixed(1)}" width="5.2" height="5.2">${tip}</rect>`
          : `<circle class="chart-dot-${styling.key}" cx="${px(point.t).toFixed(1)}" cy="${py(point.price).toFixed(1)}" r="2.6">${tip}</circle>`;
      })
      .join("");
    series.push({ key: styling.key, label: styling.label, dashed });
  }

  if (showStock) {
    const sMin = Math.min(...stocked.map((point) => point.stock));
    const sMax = Math.max(...stocked.map((point) => point.stock));
    const spanS = sMax - sMin || 1;
    const sy = (stock) => stockBottom - ((stock - sMin) / spanS) * (stockBottom - stockTop);
    shapes += `<text x="${padL}" y="${stockTop - 10}" class="chart-panel-title">库存</text>`;
    const stockLevels = sMax === sMin ? [sMax] : [sMax, sMin];
    shapes += stockLevels
      .map((value) => {
        const y = sy(value).toFixed(1);
        return `<line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" class="chart-grid" />${axisLabel(padL - 8, y, formatNumber(value))}`;
      })
      .join("");
    let path = "";
    stocked.forEach((point, index) => {
      const x = px(point.t).toFixed(1);
      const y = sy(point.stock).toFixed(1);
      path += index === 0 ? `M${x},${y}` : `H${x}V${y}`;
    });
    shapes += `<path class="chart-line-stock" d="${path}" fill="none" stroke-width="1.5" />`;
  }

  const svg = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="价格与库存趋势图" preserveAspectRatio="xMidYMid meet">
      ${shapes}
    </svg>
  `;
  return { svg, series, showStock };
}

function sparklineSvg(points) {
  const latestType = points[points.length - 1]?.price_type;
  const valid = points
    .filter((point) => (point.price_type || latestType) === latestType)
    .map((point) => ({ t: Date.parse(point.observed_at), price: Number(point.price) }))
    .filter((point) => Number.isFinite(point.t) && Number.isFinite(point.price));
  if (valid.length < 2) return "";
  const width = 92;
  const height = 22;
  const pad = 3;
  const tMin = valid[0].t;
  const tMax = valid[valid.length - 1].t;
  const spanT = tMax - tMin || 1;
  const prices = valid.map((point) => point.price);
  const pMin = Math.min(...prices);
  const pMax = Math.max(...prices);
  const spanP = pMax - pMin || 1;
  const px = (t) => pad + ((t - tMin) / spanT) * (width - pad * 2);
  const py = (price) => (height - pad) - ((price - pMin) / spanP) * (height - pad * 2);
  const line = valid
    .map((point, index) => `${index === 0 ? "M" : "L"}${px(point.t).toFixed(1)},${py(point.price).toFixed(1)}`)
    .join(" ");
  const first = valid[0].price;
  const last = valid[valid.length - 1].price;
  const trend = last > first ? "trend-up" : last < first ? "trend-down" : "trend-flat";
  const end = valid[valid.length - 1];
  return `
    <svg class="${trend}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="价格走势">
      <title>${escapeHtml(`${valid.length} 次观测：${formatMoney(first)} → ${formatMoney(last)}`)}</title>
      <path class="spark-line" d="${line}" />
      <circle class="spark-dot" cx="${px(end.t).toFixed(1)}" cy="${py(end.price).toFixed(1)}" r="2" />
    </svg>
  `;
}

async function loadSparklines(rows, signal) {
  const ids = rows.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return;
  try {
    const data = await api(`/api/products/sparklines?ids=${ids.join(",")}`, { signal });
    for (const id of ids) {
      const points = data[id];
      if (!Array.isArray(points) || points.length < 2) continue;
      const cell = elements.productRows.querySelector(`[data-spark-id="${id}"]`);
      if (cell) cell.innerHTML = sparklineSvg(points);
    }
  } catch {
    // Sparklines are decorative; ignore aborts and fetch errors.
  }
}

function classifyError(message = "") {
  elements.classifyError.textContent = message;
  elements.classifyError.hidden = !message;
}

function fillCatalogSelect(element, options, selectedValue) {
  element.innerHTML = options
    .map((option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`)
    .join("");
  if (options.some((option) => option.value === selectedValue)) element.value = selectedValue;
}

let classifyTargetId = null;

function isManualClassification(row) {
  return Number(row.manual_override) === 1 || row.classification_status === "manual";
}

function openClassifyDialog(productId) {
  const catalog = state.classificationOptions?.catalog;
  const row = state.products?.rows?.find((product) => Number(product.id) === productId);
  if (!catalog || !row) {
    showNotice("分类目录尚未加载，请刷新页面数据后重试。", "warning");
    return;
  }
  classifyTargetId = productId;
  elements.classifyProductName.textContent = row.name;
  fillCatalogSelect(elements.classifyPlatform, catalog.platforms, row.platform || "other");
  fillCatalogSelect(elements.classifyProduct, catalog.products, row.canonical_product || "other-unknown");
  fillCatalogSelect(elements.classifyDelivery, catalog.deliveryTypes, row.delivery_type || "unknown");
  fillCatalogSelect(elements.classifyMode, catalog.accountModes, row.account_mode || "unknown");
  elements.classifyReset.hidden = !isManualClassification(row);
  classifyError();
  if (!elements.classifyDialog.open) elements.classifyDialog.showModal();
}

function closeClassifyDialog() {
  if (elements.classifyDialog.open) elements.classifyDialog.close();
  classifyTargetId = null;
  classifyError();
}

async function patchClassification(body, busyButton, busyText) {
  if (!classifyTargetId) return;
  const original = busyButton.textContent;
  busyButton.disabled = true;
  busyButton.textContent = busyText;
  classifyError();
  try {
    const result = await api(`/api/products/${classifyTargetId}/classification`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    closeClassifyDialog();
    showToast(result.message);
    await Promise.all([loadProducts(), loadSummary()]);
  } catch (error) {
    classifyError(error.message);
  } finally {
    busyButton.disabled = false;
    busyButton.textContent = original;
  }
}

function submitClassification(event) {
  event.preventDefault();
  patchClassification({
    platform: elements.classifyPlatform.value,
    canonicalProduct: elements.classifyProduct.value,
    deliveryType: elements.classifyDelivery.value,
    accountMode: elements.classifyMode.value,
  }, elements.classifySubmit, "正在保存");
}

function resetClassification() {
  patchClassification({ reset: true }, elements.classifyReset, "正在恢复");
}

function deltaCell(delta) {
  if (delta === null) return '<span class="muted">暂无</span>';
  if (Math.abs(delta) < 0.005) return '<span class="muted">±0</span>';
  const direction = delta > 0 ? "up" : "down";
  const arrow = delta > 0 ? "▲" : "▼";
  return `<span class="delta ${direction}">${arrow} ${escapeHtml(formatMoney(Math.abs(delta)))}</span>`;
}

function renderHistory(data) {
  const { product, priceHistory, sources, keywords } = data;
  const chart = priceChartSvg(priceHistory);
  const priced = priceHistory.filter((point) => point.price !== null && point.price !== undefined);
  const first = priced[0];
  const latest = priced[priced.length - 1];

  // Deltas compare consecutive observations of the SAME price type, so a
  // merchant-cost point is never diffed against a public-sale point.
  const lastByType = new Map();
  const withDelta = priceHistory.map((point) => {
    const prev = lastByType.get(point.price_type);
    const hasPrice = point.price !== null && point.price !== undefined;
    if (hasPrice) lastByType.set(point.price_type, point);
    const delta = prev && hasPrice ? point.price - prev.price : null;
    return { point, delta };
  });

  const priceRows = withDelta.length
    ? [...withDelta].reverse().slice(0, 30).map(({ point, delta }) => `
        <tr>
          <td>${escapeHtml(formatDate(point.observed_at))}</td>
          <td>${escapeHtml(priceTypeLabels[point.price_type] || point.price_type || "暂无")}</td>
          <td class="num">${escapeHtml(formatMoney(point.price))}</td>
          <td class="num">${deltaCell(delta)}</td>
          <td class="num">${point.stock === null || point.stock === undefined ? "未知" : escapeHtml(formatNumber(point.stock))}</td>
        </tr>`).join("")
    : '<tr><td colspan="5" class="history-empty">尚无价格观测记录。</td></tr>';

  const sourceRows = sources.length
    ? sources.map((source) => `
        <tr>
          <td>${escapeHtml(sourceTypeLabels[source.source_type] || source.source_type)}</td>
          <td>${source.discovery_term ? escapeHtml(source.discovery_term) : '<span class="muted">暂无</span>'}</td>
          <td>${escapeHtml(formatDate(source.first_seen_at))}</td>
          <td>${escapeHtml(formatDate(source.last_seen_at))}</td>
        </tr>`).join("")
    : '<tr><td colspan="4" class="history-empty">尚无采集来源记录。</td></tr>';

  const keywordChips = keywords.length
    ? keywords.map((match) => `<span class="history-chip" title="首次 ${escapeHtml(formatDate(match.first_seen_at))} · 最近 ${escapeHtml(formatDate(match.last_seen_at))}">${escapeHtml(match.keyword)}</span>`).join(" ")
    : '<span class="muted">无关键词命中记录。</span>';

  const caption = chart
    ? `<div class="history-chart-caption"><span>${escapeHtml(formatDate(first?.observed_at))}</span><span>最新 ${escapeHtml(formatMoney(latest?.price))}</span><span>${escapeHtml(formatDate(latest?.observed_at))}</span></div>`
    : "";
  const legend = chart && chart.series.length >= 2
    ? `<div class="history-legend">${chart.series
        .map((entry) => `<span class="legend-item"><span class="legend-swatch legend-${entry.key}${entry.dashed ? " dashed" : ""}"></span>${escapeHtml(entry.label)}</span>`)
        .join("")}</div>`
    : "";

  elements.historyBody.innerHTML = `
    <p class="history-summary">${escapeHtml(product.name)}</p>
    <p class="history-sub">${escapeHtml(product.canonical_label || "未分类")} · ${escapeHtml(product.supplier_name || "未知供货商")} · 共 ${formatNumber(priceHistory.length)} 条价格观测</p>
    ${chart ? `<div class="history-chart">${chart.svg}${legend}${caption}</div>` : '<p class="history-empty">价格数据点不足（少于 2 次观测），暂无法绘制趋势图。</p>'}
    <h3 class="history-section-title">价格观测（最近 30 条）</h3>
    <table class="history-table">
      <thead><tr><th>时间</th><th>价格类型</th><th>价格</th><th>变化</th><th>库存</th></tr></thead>
      <tbody>${priceRows}</tbody>
    </table>
    <h3 class="history-section-title">采集来源</h3>
    <table class="history-table">
      <thead><tr><th>来源</th><th>发现关键词</th><th>首次</th><th>最近</th></tr></thead>
      <tbody>${sourceRows}</tbody>
    </table>
    <h3 class="history-section-title">关键词命中</h3>
    <div class="history-chips">${keywordChips}</div>
  `;

  const link = safeUrl(product.source_url);
  if (link) {
    elements.historySourceLink.href = link;
    elements.historySourceLink.hidden = false;
  } else {
    elements.historySourceLink.hidden = true;
  }
}

async function openHistoryDialog(productId, trigger) {
  trigger.disabled = true;
  const original = trigger.textContent;
  trigger.textContent = "读取中";
  try {
    const data = await api(`/api/products/${productId}/history`);
    renderHistory(data);
    if (!elements.historyDialog.open) elements.historyDialog.showModal();
  } catch (error) {
    showNotice(error.message, "error");
  } finally {
    trigger.disabled = false;
    trigger.textContent = original;
  }
}

function closeHistoryDialog() {
  if (elements.historyDialog.open) elements.historyDialog.close();
}

function runState(run) {
  const labels = { success: "成功", partial: "部分完成", failed: "失败", running: "进行中" };
  return `<span class="state-text ${escapeHtml(run.status)}">${escapeHtml(labels[run.status] || run.status)}</span>`;
}

function renderRuns() {
  if (!state.runs.length) {
    elements.syncRuns.innerHTML = '<p class="muted">尚无同步记录。</p>';
    return;
  }
  elements.syncRuns.innerHTML = state.runs
    .map((run) => `
      <div class="run-row">
        <time datetime="${escapeHtml(run.started_at)}">${escapeHtml(formatDate(run.started_at))}</time>
        <div>${runState(run)}</div>
        <div class="run-summary">店铺 ${formatNumber(run.shops_seen)}，商品 ${formatNumber(run.products_seen)}，关键词 ${formatNumber(run.keywords_completed)}</div>
        <div class="run-message" title="${escapeHtml(run.message || "")}">${escapeHtml(run.message || "无额外信息")}</div>
      </div>
    `)
    .join("");
}

function filtersQuery(exportMode = false) {
  const params = new URLSearchParams({
    q: state.filters.query,
    platform: state.filters.platform,
    product: state.filters.canonicalProduct,
    delivery: state.filters.deliveryType,
    mode: state.filters.accountMode,
    availability: state.filters.availability,
    connected: state.filters.connected,
    sort: state.filters.sort,
    best: state.filters.bestOnly ? "1" : "0",
    review: state.filters.reviewOnly ? "1" : "0",
    page: exportMode ? "1" : String(state.filters.page),
    pageSize: exportMode ? "10000" : String(state.filters.pageSize),
  });
  return params.toString();
}

async function loadProducts() {
  productsController?.abort();
  productsController = new AbortController();
  renderLoadingRows();
  elements.tableState.textContent = "";
  elements.tableState.className = "table-state";
  try {
    state.products = await api(`/api/products?${filtersQuery()}`, { signal: productsController.signal });
    renderProducts();
    loadSparklines(state.products.rows, productsController.signal);
  } catch (error) {
    if (error.name === "AbortError") return;
    elements.productRows.innerHTML = "";
    elements.tableState.textContent = error.message;
    elements.tableState.className = "table-state message error";
  }
}

async function loadSummary() {
  const [configResult, statsResult, runsResult, classificationResult] = await Promise.all([
    api("/api/config"),
    api("/api/stats"),
    api("/api/sync-runs?limit=8"),
    api("/api/classifications"),
  ]);
  state.config = configResult;
  state.stats = statsResult;
  state.runs = runsResult.rows;
  state.classificationOptions = classificationResult;
  renderConfig();
  renderStats();
  renderRuns();
  renderClassificationOptions();
  if (!state.maintenanceShown) {
    const maintenance = configResult.startupMaintenance || {};
    const changed = Number(maintenance.connectionStatesUpdated || 0)
      + Number(maintenance.productOffersCreated || 0)
      + Number(maintenance.classificationsUpdated || 0);
    const recovered = Number(maintenance.interruptedRunsRecovered?.syncRuns || 0)
      + Number(maintenance.interruptedRunsRecovered?.collectionRuns || 0);
    const cleaned = Number(maintenance.retention?.priceHistoryDeleted || 0)
      + Number(maintenance.retention?.syncRunsDeleted || 0)
      + Number(maintenance.retention?.collectionRunsDeleted || 0);
    const seeded = Number(maintenance.knownShopSeed?.added || 0);
    if (changed > 0 || recovered > 0 || cleaned > 0 || seeded > 0) {
      showToast(`启动数据维护完成：导入 ${seeded} 家店铺，更新 ${changed} 项，恢复 ${recovered} 个任务，清理 ${cleaned} 条历史记录`);
    }
    state.maintenanceShown = true;
  }
}

async function refreshAll() {
  elements.refreshButton.disabled = true;
  try {
    await Promise.all([loadSummary(), loadProducts()]);
  } catch (error) {
    showNotice(error.message, "error");
  } finally {
    elements.refreshButton.disabled = false;
  }
}

async function waitForSync() {
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const status = await api("/api/sync/status");
    if (!status.running) break;
  }
}

async function startSync() {
  elements.syncButton.disabled = true;
  elements.syncButton.textContent = "正在同步";
  elements.connectionStatus.textContent = "同步进行中";
  elements.connectionStatus.className = "status-badge neutral";
  try {
    const result = await api("/api/sync", { method: "POST" });
    showToast(result.message);
    await waitForSync();
    await refreshAll();
    const latest = state.stats?.last_run;
    if (latest?.status === "failed") showNotice(latest.message || "同步失败", "error");
    if (latest?.status === "partial") showNotice(latest.message || "部分关键词同步失败", "warning");
  } catch (error) {
    showNotice(error.message, "error");
  } finally {
    elements.syncButton.textContent = "同步货源";
    renderConfig();
  }
}

function updateFilters() {
  state.filters.query = elements.query.value.trim();
  state.filters.platform = elements.platform.value;
  state.filters.canonicalProduct = elements.canonicalProduct.value;
  state.filters.deliveryType = elements.deliveryType.value;
  state.filters.accountMode = elements.accountMode.value;
  state.filters.availability = elements.availability.value;
  state.filters.connected = elements.connected.value;
  state.filters.sort = elements.sort.value;
  state.filters.bestOnly = elements.bestOnly.checked;
  state.filters.reviewOnly = elements.reviewOnly.checked;
  state.filters.page = 1;
  loadProducts();
}

elements.credentialButton.addEventListener("click", openCredentialDialog);
elements.credentialExtensionStart.addEventListener("click", startCredentialExtensionAuthorization);
elements.credentialForm.addEventListener("submit", saveCredential);
elements.credentialClose.addEventListener("click", closeCredentialDialog);
elements.credentialCancel.addEventListener("click", closeCredentialDialog);
elements.credentialClear.addEventListener("click", clearCredential);
elements.credentialPaste.addEventListener("click", pasteCredentialFromClipboard);
elements.credentialDialog.addEventListener("close", () => {
  elements.credentialToken.value = "";
  showCredentialError();
  void cancelCredentialPairing();
});
window.addEventListener("message", handleCredentialExtensionMessage);
elements.filters.addEventListener("submit", (event) => event.preventDefault());
elements.query.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(updateFilters, 280);
});
elements.productRows.addEventListener("click", (event) => {
  const connectTrigger = event.target.closest("[data-connect-id]");
  if (connectTrigger) {
    const productId = Number(connectTrigger.dataset.connectId);
    if (Number.isInteger(productId) && productId > 0) openConnectDialog(productId, connectTrigger);
    return;
  }
  const historyTrigger = event.target.closest("[data-history-id]");
  if (historyTrigger) {
    const productId = Number(historyTrigger.dataset.historyId);
    if (Number.isInteger(productId) && productId > 0) openHistoryDialog(productId, historyTrigger);
    return;
  }
  const classifyTrigger = event.target.closest("[data-classify-id]");
  if (classifyTrigger) {
    const productId = Number(classifyTrigger.dataset.classifyId);
    if (Number.isInteger(productId) && productId > 0) openClassifyDialog(productId);
  }
});
elements.historyClose.addEventListener("click", closeHistoryDialog);
elements.historyDone.addEventListener("click", closeHistoryDialog);
elements.classifyForm.addEventListener("submit", submitClassification);
elements.classifyClose.addEventListener("click", closeClassifyDialog);
elements.classifyCancel.addEventListener("click", closeClassifyDialog);
elements.classifyReset.addEventListener("click", resetClassification);
elements.classifyDialog.addEventListener("close", () => {
  classifyTargetId = null;
  classifyError();
});
elements.connectForm.addEventListener("submit", submitConnection);
elements.connectClose.addEventListener("click", closeConnectDialog);
elements.connectCancel.addEventListener("click", closeConnectDialog);
elements.connectAddType.addEventListener("change", updateConnectPrice);
elements.connectAddRate.addEventListener("input", updateConnectPrice);
elements.connectAddPrice.addEventListener("input", updateConnectPrice);
elements.connectDialog.addEventListener("close", () => {
  state.connectOptions = null;
  connectError();
});
elements.platform.addEventListener("change", () => {
  state.filters.platform = elements.platform.value;
  state.filters.canonicalProduct = "";
  renderProductOptions();
  updateFilters();
});
for (const input of [
  elements.canonicalProduct,
  elements.deliveryType,
  elements.accountMode,
  elements.availability,
  elements.connected,
  elements.sort,
  elements.bestOnly,
  elements.reviewOnly,
]) {
  input.addEventListener("change", updateFilters);
}
elements.resetButton.addEventListener("click", () => {
  elements.filters.reset();
  state.filters.platform = "";
  state.filters.canonicalProduct = "";
  renderProductOptions();
  updateFilters();
});
elements.previousPage.addEventListener("click", () => {
  state.filters.page = Math.max(1, state.filters.page - 1);
  loadProducts();
});
elements.nextPage.addEventListener("click", () => {
  state.filters.page += 1;
  loadProducts();
});
elements.syncButton.addEventListener("click", startSync);
elements.refreshButton.addEventListener("click", refreshAll);
elements.exportButton.addEventListener("click", () => {
  window.location.href = `/api/export.csv?${filtersQuery(true)}`;
});

renderLoadingRows();
refreshAll();

let backgroundSyncRunning = false;
let backgroundCollectionRunning = false;
let observedSyncRunId = null;
let observedCollectionRunId = null;
setInterval(async () => {
  try {
    const [syncStatus, collectionStatus, stats] = await Promise.all([
      api("/api/sync/status"),
      api("/api/collection"),
      api("/api/stats"),
    ]);
    const syncRunId = Number(stats.last_run?.id || 0) || null;
    const collectionRunId = Number(collectionStatus.latest_run?.id || 0) || null;
    const taskFinished = (backgroundSyncRunning && !syncStatus.running)
      || (backgroundCollectionRunning && !collectionStatus.status?.running);
    const unseenRun = (observedSyncRunId !== null && syncRunId !== observedSyncRunId)
      || (observedCollectionRunId !== null && collectionRunId !== observedCollectionRunId);

    backgroundSyncRunning = Boolean(syncStatus.running);
    backgroundCollectionRunning = Boolean(collectionStatus.status?.running);
    if (syncRunId !== null) observedSyncRunId = syncRunId;
    if (collectionRunId !== null) observedCollectionRunId = collectionRunId;

    if (taskFinished || unseenRun) {
      await Promise.all([loadSummary(), loadProducts()]);
      return;
    }
    // Idle polling only refreshes the cheap aggregate; full classifications
    // and the product list reload after a sync or public-shop run completes.
    state.stats = stats;
    renderStats();
  } catch {
    // The next manual refresh will show a contextual error.
  }
}, 60000);
