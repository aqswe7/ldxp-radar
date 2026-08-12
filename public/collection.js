(function () {
  const summary = document.querySelector("#collection-summary");
  const metrics = document.querySelector("#collection-metrics");
  const sources = document.querySelector("#collection-sources");
  const sourcePagination = document.querySelector("#collection-pagination");
  const previousSourcePageButton = document.querySelector("#collection-previous-page");
  const nextSourcePageButton = document.querySelector("#collection-next-page");
  const sourcePageStatus = document.querySelector("#collection-page-status");
  const runButton = document.querySelector("#collection-run-button");
  const exportJsonButton = document.querySelector("#collection-export-json");
  const exportCsvButton = document.querySelector("#collection-export-csv");
  const importButton = document.querySelector("#collection-import-button");
  const importFileInput = document.querySelector("#collection-import-file");
  const importStatus = document.querySelector("#collection-import-status");
  const form = document.querySelector("#collection-shop-form");
  const urlInput = document.querySelector("#collection-shop-url");
  const nameInput = document.querySelector("#collection-shop-name");
  const tokenInput = document.querySelector("#collection-shop-token");
  const probeButton = document.querySelector("#collection-probe-button");
  const probeResult = document.querySelector("#collection-probe-result");
  if (!summary || !metrics || !sources || !sourcePagination || !runButton) return;

  let sourcePage = 1;
  const sourcePageSize = 10;
  let sourcePageCount = 1;
  let loadRequestId = 0;

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return ["https:", "http:"].includes(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }

  function storedManagementToken() {
    try { return sessionStorage.getItem("ldxp-radar-admin-token") || ""; } catch { return ""; }
  }

  function saveManagementToken(token) {
    try { sessionStorage.setItem("ldxp-radar-admin-token", token); } catch { /* storage may be disabled */ }
  }

  async function request(path, options, retryAuth) {
    const settings = Object.assign({}, options || {});
    const method = String(settings.method || "GET").toUpperCase();
    settings.headers = Object.assign({ accept: "application/json" }, settings.headers || {});
    if (["POST", "PATCH", "DELETE"].includes(method)) {
      const token = storedManagementToken();
      if (token) settings.headers["x-admin-token"] = token;
    }
    const response = await fetch(path, settings);
    const payload = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      if (retryAuth !== false && ["ADMIN_TOKEN_REQUIRED", "ADMIN_TOKEN_INVALID"].includes(payload.code)) {
        const entered = window.prompt(payload.code === "ADMIN_TOKEN_INVALID"
          ? "管理口令不正确，请重新输入"
          : "此操作需要管理口令");
        if (entered && entered.trim()) {
          saveManagementToken(entered.trim());
          return request(path, options, false);
        }
      }
      const error = new Error(payload.error || "请求失败");
      error.code = payload.code;
      throw error;
    }
    return payload;
  }

  function shopInput() {
    return {
      url: urlInput.value.trim(),
      name: nameInput.value.trim(),
      shopToken: tokenInput.value.trim(),
    };
  }

  function render(stats, pageResult) {
    const rows = Array.isArray(pageResult.rows) ? pageResult.rows : [];
    const total = Math.max(0, Number(pageResult.total || 0));
    const knownShopCount = Math.max(0, Number(stats.known_shop_count ?? total));
    const enabledShopCount = Math.max(0, Number(stats.enabled_shop_count ?? stats.enabled_count ?? 0));
    const sourceCount = Math.max(0, Number(stats.source_count || 0));
    sourcePage = Math.max(1, Number(pageResult.page || 1));
    sourcePageCount = Math.max(1, Number(pageResult.pageCount || 1));

    const running = Boolean(stats.status && stats.status.running);
    runButton.disabled = running || enabledShopCount === 0;
    runButton.setAttribute("aria-busy", running ? "true" : "false");
    runButton.textContent = running ? "正在逐店采集" : "采集已知店铺";

    if (running) {
      const startedAt = stats.status.startedAt
        ? new Date(stats.status.startedAt).toLocaleTimeString("zh-CN", { hour12: false })
        : "刚刚";
      summary.textContent = "已知店铺采集正在运行，启动时间 " + startedAt + "，请保持本页打开…";
    } else if (stats.latest_run && stats.latest_run.finished_at) {
      const latest = stats.latest_run;
      const outcome = latest.status === "success" ? "完成" : latest.status === "partial" ? "部分完成" : "失败";
      const detail = String(latest.message || "");
      const shortDetail = detail.length > 120 ? detail.slice(0, 120) + "…" : detail;
      summary.textContent = "上次采集" + outcome + "：处理 " + Number(latest.shops_seen || 0) +
        " 家店铺，发现 " + Number(latest.products_seen || 0) + " 个商品" +
        (shortDetail ? "；" + shortDetail : "") +
        "；当前到期 " + Number(stats.due_count || 0) + " 家店铺";
    } else if (knownShopCount > 0) {
      summary.textContent = "已保存 " + knownShopCount + " 家公开店铺，已启用 " + enabledShopCount +
        " 家，当前到期 " + Number(stats.due_count || 0) + " 家。";
    } else {
      summary.textContent = "当前没有已知店铺，请手工添加店铺地址或导入店铺库。";
    }

    metrics.innerHTML = "<span>已知店铺 <strong>" + knownShopCount + "</strong></span>" +
      "<span>已启用 <strong>" + enabledShopCount + "</strong></span>" +
      "<span>采集成功 <strong>" + Number(stats.successful_count || 0) + "</strong></span>" +
      "<span>采集失败 <strong>" + Number(stats.failed_count || 0) + "</strong></span>" +
      (sourceCount > knownShopCount
        ? '<span title="相同公开店铺的历史来源已合并展示">历史来源 <strong>' + sourceCount + '</strong></span>'
        : "");

    sources.innerHTML = rows.length ? rows.map(function (source) {
      const state = !source.enabled ? "已停用"
        : source.last_status === "failed" ? "失败"
          : source.last_status === "success" ? "正常" : "待采集";
      const stateKey = !source.enabled ? "disabled"
        : source.last_status === "failed" ? "failed"
          : source.last_status === "success" ? "success" : "pending";
      const shopUrl = safeHttpUrl(source.shop_url);
      const directLink = shopUrl
        ? '<a class="button text collection-shop-link" href="' + escapeHtml(shopUrl) + '" target="_blank" rel="noopener noreferrer">直达店铺</a>'
        : '<span class="collection-shop-link-missing" title="该来源没有可用的公开店铺地址">无直达地址</span>';
      const detail = [source.score_reason || "已知店铺", source.token_hint || ""]
        .filter(Boolean).map(escapeHtml).join(" · ");
      return '<article class="collection-source-row" role="listitem"><div class="collection-source-copy"><strong>' +
        escapeHtml(source.name || "未命名店铺") + '</strong><small>' + detail +
        '</small></div><span class="collection-source-state" data-state="' + stateKey + '">' + state +
        '</span><div class="collection-source-actions">' + directLink +
        '<button class="button text" type="button" data-run="' + escapeHtml(source.source_key) + '"' +
        (source.enabled ? "" : " disabled") + '>采集</button><button class="button text" type="button" data-toggle="' +
        escapeHtml(source.source_key) + '" data-enabled="' + (source.enabled ? "0" : "1") + '">' +
        (source.enabled ? "停用" : "启用") + '</button></div></article>';
    }).join("") : '<p class="muted">当前没有已知店铺，请手工添加店铺地址或导入店铺库。</p>';

    sources.setAttribute("aria-busy", "false");
    sourcePagination.hidden = total === 0 || sourcePageCount <= 1;
    sourcePageStatus.textContent = "第 " + sourcePage + " 页，共 " + sourcePageCount + " 页，" + total + " 家店铺";
    previousSourcePageButton.disabled = sourcePage <= 1;
    nextSourcePageButton.disabled = sourcePage >= sourcePageCount;
  }

  async function load() {
    const requestId = ++loadRequestId;
    sources.setAttribute("aria-busy", "true");
    previousSourcePageButton.disabled = true;
    nextSourcePageButton.disabled = true;
    try {
      const sourcePath = "/api/collection/sources?page=" + sourcePage + "&pageSize=" + sourcePageSize;
      const values = await Promise.all([request("/api/collection"), request(sourcePath)]);
      if (requestId !== loadRequestId) return;
      render(values[0], values[1]);
    } catch (error) {
      if (requestId !== loadRequestId) return;
      sources.setAttribute("aria-busy", "false");
      previousSourcePageButton.disabled = sourcePage <= 1;
      nextSourcePageButton.disabled = sourcePage >= sourcePageCount;
      summary.textContent = error.message;
    }
  }

  async function waitForRun() {
    const startedAt = Date.now();
    for (;;) {
      await new Promise(function (resolve) { setTimeout(resolve, 1800); });
      const status = await request("/api/collection");
      if (!status.status || !status.status.running) return;
      const elapsedSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      summary.textContent = "已知店铺采集正在运行，已等待 " + elapsedSeconds + " 秒…";
    }
  }

  async function start(sourceKey) {
    runButton.disabled = true;
    runButton.setAttribute("aria-busy", "true");
    runButton.textContent = sourceKey ? "正在采集店铺" : "正在启动采集";
    summary.textContent = sourceKey ? "正在启动该店铺的采集任务…" : "正在启动已知店铺采集任务…";
    try {
      const path = sourceKey
        ? "/api/collection/sources/" + encodeURIComponent(sourceKey) + "/run"
        : "/api/collection/run";
      await request(path, { method: "POST" });
      await waitForRun();
      await load();
    } catch (error) {
      summary.textContent = "采集启动失败：" + error.message;
      runButton.disabled = false;
      runButton.setAttribute("aria-busy", "false");
      runButton.textContent = "采集已知店铺";
    }
  }

  function startExport(format) {
    const link = document.createElement("a");
    link.href = "/api/collection/sources/export?format=" + format;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function importKnownShops(file) {
    if (!file) return;
    importButton.disabled = true;
    importStatus.textContent = "正在读取并导入店铺库…";
    try {
      if (file.size > 5000000) throw new Error("导入文件不能超过 5 MB");
      const input = JSON.parse(await file.text());
      const result = await request("/api/collection/sources/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      importStatus.textContent = result.message || ("导入完成：新增 " + result.added +
        "，复用 " + result.reused + "，失败 " + result.failed);
      if (result.failed && Array.isArray(result.errors) && result.errors.length) {
        importStatus.textContent += "；首个错误：第 " + result.errors[0].row + " 条 " + result.errors[0].error;
      }
      sourcePage = 1;
      await load();
    } catch (error) {
      importStatus.textContent = "导入失败：" + error.message;
    } finally {
      importButton.disabled = false;
      importFileInput.value = "";
    }
  }

  probeButton.addEventListener("click", async function () {
    probeButton.disabled = true;
    probeResult.textContent = "正在探测公开商品接口…";
    try {
      const result = await request("/api/collection/probe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(shopInput()),
      });
      probeResult.textContent = "接口可用，第一页识别到 " + result.productCount + " 个商品";
    } catch (error) {
      probeResult.textContent = error.message;
    } finally {
      probeButton.disabled = false;
    }
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    try {
      await request("/api/collection/sources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(shopInput()),
      });
      form.reset();
      probeResult.textContent = "店铺已保存到已知店铺库";
      sourcePage = 1;
      await load();
    } catch (error) {
      probeResult.textContent = error.message;
    }
  });

  previousSourcePageButton.addEventListener("click", function () {
    if (sourcePage <= 1) return;
    sourcePage -= 1;
    load();
  });
  nextSourcePageButton.addEventListener("click", function () {
    if (sourcePage >= sourcePageCount) return;
    sourcePage += 1;
    load();
  });
  runButton.addEventListener("click", function () { start(""); });
  exportJsonButton.addEventListener("click", function () { startExport("json"); });
  exportCsvButton.addEventListener("click", function () { startExport("csv"); });
  importButton.addEventListener("click", function () { importFileInput.click(); });
  importFileInput.addEventListener("change", function () { importKnownShops(importFileInput.files[0]); });

  sources.addEventListener("click", async function (event) {
    const run = event.target.closest("[data-run]");
    if (run) return start(run.dataset.run);
    const toggle = event.target.closest("[data-toggle]");
    if (!toggle) return;
    try {
      await request("/api/collection/sources/" + encodeURIComponent(toggle.dataset.toggle), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: toggle.dataset.enabled === "1" }),
      });
      await load();
    } catch (error) {
      summary.textContent = error.message;
    }
  });

  load();
  setInterval(load, 60000);
})();
