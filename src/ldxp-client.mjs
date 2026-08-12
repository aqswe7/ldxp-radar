function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeToken(value) {
  const token = String(value ?? "").trim();
  if (token.length < 8) {
    throw new LdxpClientError("Merchant-Token 长度无效。", { code: "TOKEN_INVALID" });
  }
  if (token.length > 8192) {
    throw new LdxpClientError("Merchant-Token 内容过长。", { code: "TOKEN_INVALID" });
  }
  if (/[\u0000-\u001f\u007f]/.test(token)) {
    throw new LdxpClientError("Merchant-Token 不能包含换行或控制字符。", {
      code: "TOKEN_INVALID",
    });
  }
  return token;
}

export class LdxpClientError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "LdxpClientError";
    Object.assign(this, details);
  }
}

export class LdxpClient {
  constructor(config) {
    this.baseUrl = config.merchantBaseUrl;
    this.environmentToken = String(config.merchantToken || "").trim();
    this.sessionToken = "";
    this.pageSize = config.pageSize;
    this.delayMs = config.requestDelayMs;
    this.timeoutMs = config.requestTimeoutMs;
    this.maxPages = config.maxPages;
    this.searchGoodsTypes = Array.isArray(config.searchGoodsTypes) && config.searchGoodsTypes.length
      ? config.searchGoodsTypes
      : ["card"];
  }

  get token() {
    return this.sessionToken || this.environmentToken;
  }

  hasCredential() {
    return Boolean(this.token);
  }

  credentialStatus() {
    return {
      configured: this.hasCredential(),
      mode: this.sessionToken ? "session" : this.environmentToken ? "environment" : "none",
    };
  }

  setSessionToken(value) {
    this.sessionToken = normalizeToken(value);
    return this.credentialStatus();
  }

  async validateAndSetSessionToken(value) {
    const candidateToken = normalizeToken(value);
    const previousSessionToken = this.sessionToken;
    this.sessionToken = candidateToken;

    try {
      await this.post("/merchantApi/GoodsPool/list", {
        current: 1,
        pageSize: 1,
        tags_id: 0,
      });
      return this.credentialStatus();
    } catch (error) {
      this.sessionToken = previousSessionToken;
      throw error;
    }
  }

  clearSessionToken() {
    this.sessionToken = "";
    return this.credentialStatus();
  }

  assertConfigured() {
    if (!this.token) {
      throw new LdxpClientError("尚未配置 LDXP_MERCHANT_TOKEN。", { code: "TOKEN_MISSING" });
    }
  }

  async post(pathname, body) {
    this.assertConfigured();
    const token = this.token;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}${pathname}`, {
        method: "POST",
        headers: {
          accept: "application/json, text/plain, */*",
          "accept-language": "zh-CN,zh;q=0.9",
          "content-type": "application/json;charset=UTF-8",
          "merchant-token": token,
          origin: this.baseUrl,
          referer: `${this.baseUrl}/merchant/my_parent/source_square`,
          "user-agent": "LDXP-Radar/0.1 (local internal tool)",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new LdxpClientError(`链动接口返回 HTTP ${response.status}。`, {
          code: "HTTP_ERROR",
          status: response.status,
          detail: text.slice(0, 300),
        });
      }

      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new LdxpClientError("链动接口没有返回 JSON，可能遇到访问验证。", {
          code: "INVALID_RESPONSE",
          detail: text.slice(0, 300),
        });
      }

      if (Number(payload?.code) === 401 || /登录|token/i.test(String(payload?.msg || ""))) {
        throw new LdxpClientError("商家登录已失效，请更新自己的 Merchant-Token。", {
          code: "TOKEN_EXPIRED",
        });
      }
      if (Number(payload?.code) !== 1) {
        throw new LdxpClientError(payload?.msg || payload?.message || "链动接口返回失败状态。", {
          code: "API_ERROR",
          apiCode: payload?.code,
        });
      }
      return payload;
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new LdxpClientError("链动接口请求超时。", { code: "TIMEOUT" });
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async fetchAll(pathname, bodyFactory) {
    const rows = [];
    let total = null;
    let pages = 0;
    let completed = false;

    for (let page = 1; page <= this.maxPages; page += 1) {
      const payload = await this.post(pathname, bodyFactory(page));
      pages = page;
      const data = payload?.data || {};
      const pageRows = Array.isArray(data.list) ? data.list : Array.isArray(data) ? data : [];
      rows.push(...pageRows);
      const parsedTotal = Number(data.total);
      if (Number.isFinite(parsedTotal)) total = parsedTotal;

      const reachedTotal = total !== null && rows.length >= total;
      if (!pageRows.length || pageRows.length < this.pageSize || reachedTotal) {
        completed = true;
        break;
      }
      if (page < this.maxPages) await wait(this.delayMs);
    }

    return {
      rows,
      total: total ?? rows.length,
      pages,
      completed,
      truncated: !completed,
    };
  }

  fetchSourceSquare() {
    return this.fetchAll("/merchantApi/GoodsPool/list", (current) => ({
      current,
      pageSize: this.pageSize,
      tags_id: 0,
    }));
  }

  async searchGoods(keyword) {
    const rows = [];
    let total = 0;
    let pages = 0;
    let completed = true;
    // Search each configured goods type (default just "card"). Duplicate rows
    // across types are collapsed downstream by platformProductKey.
    for (let index = 0; index < this.searchGoodsTypes.length; index += 1) {
      const goodsType = this.searchGoodsTypes[index];
      const result = await this.fetchAll("/merchantApi/MyParent/searchGoodsList", (current) => ({
        current,
        pageSize: this.pageSize,
        name: "",
        goods_type: goodsType,
        keywords: keyword,
      }));
      rows.push(...result.rows);
      total += result.total;
      pages += result.pages;
      completed = completed && result.completed;
      if (index < this.searchGoodsTypes.length - 1) await wait(this.delayMs);
    }
    return { rows, total, pages, completed, truncated: !completed };
  }

  async goodsCategories(goodsType = "card") {
    const payload = await this.post("/merchantApi/MyParent/goodsCategory", {
      goods_type: goodsType,
    });
    return payload?.data || [];
  }

  connectGoods(settings) {
    return this.post("/merchantApi/MyParent/connectGoods", settings);
  }

  delay() {
    return wait(this.delayMs);
  }
}
