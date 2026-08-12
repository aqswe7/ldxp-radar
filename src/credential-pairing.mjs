import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const DEFAULT_TTL_MS = 2 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 16;
const MAX_ATTEMPTS = 5;

function normalizeText(value, label, minimum, maximum) {
  const text = String(value || "").trim();
  if (text.length < minimum || text.length > maximum || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new CredentialPairingError(`${label}无效。`, {
      code: "PAIRING_INPUT_INVALID",
      statusCode: 400,
    });
  }
  return text;
}

function secretDigest(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function secureDigestEquals(left, right) {
  return Buffer.isBuffer(left)
    && Buffer.isBuffer(right)
    && left.length === right.length
    && timingSafeEqual(left, right);
}

export class CredentialPairingError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "CredentialPairingError";
    this.code = details.code || "PAIRING_ERROR";
    this.statusCode = details.statusCode || 400;
  }
}

export class CredentialPairingService {
  constructor({
    ttlMs = DEFAULT_TTL_MS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    now = () => Date.now(),
    randomBytesFn = randomBytes,
  } = {}) {
    this.ttlMs = Math.max(30_000, Number(ttlMs) || DEFAULT_TTL_MS);
    this.maxEntries = Math.max(2, Number(maxEntries) || DEFAULT_MAX_ENTRIES);
    this.now = now;
    this.randomBytes = randomBytesFn;
    this.entries = new Map();
  }

  create() {
    const createdAt = this.now();
    this.prune(createdAt);
    while (this.entries.size >= this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value);
    }

    const pairingId = this.randomBytes(12).toString("base64url");
    const pairingCode = this.randomBytes(32).toString("base64url");
    const entry = {
      pairingId,
      codeDigest: secretDigest(pairingCode),
      status: "pending",
      attempts: 0,
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      completedAt: null,
    };
    this.entries.set(pairingId, entry);

    return {
      ...this.publicStatus(entry),
      pairingCode,
    };
  }

  getStatus(value) {
    const pairingId = normalizeText(value, "配对编号", 8, 128);
    const entry = this.entries.get(pairingId);
    if (!entry) {
      throw new CredentialPairingError("配对请求不存在或已被清理。", {
        code: "PAIRING_NOT_FOUND",
        statusCode: 404,
      });
    }
    this.refreshStatus(entry);
    return this.publicStatus(entry);
  }

  async complete({ pairingId: idValue, pairingCode: codeValue, validate }) {
    const pairingId = normalizeText(idValue, "配对编号", 8, 128);
    const pairingCode = normalizeText(codeValue, "配对密钥", 16, 256);
    const entry = this.entries.get(pairingId);
    if (!entry) {
      throw new CredentialPairingError("配对请求不存在或已被清理。", {
        code: "PAIRING_NOT_FOUND",
        statusCode: 404,
      });
    }

    this.refreshStatus(entry);
    if (entry.status === "expired") {
      throw new CredentialPairingError("配对请求已过期，请返回货源系统重新发起授权。", {
        code: "PAIRING_EXPIRED",
        statusCode: 410,
      });
    }
    if (entry.status === "completed") {
      throw new CredentialPairingError("该配对请求已经使用。", {
        code: "PAIRING_ALREADY_USED",
        statusCode: 409,
      });
    }
    if (entry.status === "cancelled") {
      throw new CredentialPairingError("该配对请求已取消，请返回货源系统重新发起授权。", {
        code: "PAIRING_CANCELLED",
        statusCode: 410,
      });
    }
    if (entry.status === "blocked") {
      throw new CredentialPairingError("配对尝试次数过多，请重新发起授权。", {
        code: "PAIRING_BLOCKED",
        statusCode: 429,
      });
    }

    const suppliedDigest = secretDigest(pairingCode);
    if (!secureDigestEquals(entry.codeDigest, suppliedDigest)) {
      entry.attempts += 1;
      if (entry.attempts >= MAX_ATTEMPTS) entry.status = "blocked";
      throw new CredentialPairingError("配对密钥不正确。", {
        code: "PAIRING_CODE_INVALID",
        statusCode: 401,
      });
    }
    if (typeof validate !== "function") {
      throw new TypeError("A pairing validator is required.");
    }

    entry.attempts += 1;
    if (entry.attempts > MAX_ATTEMPTS) {
      entry.status = "blocked";
      throw new CredentialPairingError("配对尝试次数过多，请重新发起授权。", {
        code: "PAIRING_BLOCKED",
        statusCode: 429,
      });
    }

    await validate();
    entry.status = "completed";
    entry.completedAt = this.now();
    entry.codeDigest = null;
    return this.publicStatus(entry);
  }

  cancel(value) {
    const pairingId = normalizeText(value, "配对编号", 8, 128);
    const entry = this.entries.get(pairingId);
    if (!entry) return { pairingId, status: "cancelled", expiresAt: null, completedAt: null };
    this.refreshStatus(entry);
    if (entry.status === "pending") {
      entry.status = "cancelled";
      entry.codeDigest = null;
    }
    return this.publicStatus(entry);
  }

  refreshStatus(entry) {
    if (entry.status === "pending" && this.now() >= entry.expiresAt) {
      entry.status = "expired";
      entry.codeDigest = null;
    }
  }

  publicStatus(entry) {
    this.refreshStatus(entry);
    return {
      pairingId: entry.pairingId,
      status: entry.status,
      expiresAt: new Date(entry.expiresAt).toISOString(),
      completedAt: entry.completedAt ? new Date(entry.completedAt).toISOString() : null,
    };
  }

  prune(currentTime = this.now()) {
    for (const [pairingId, entry] of this.entries) {
      this.refreshStatus(entry);
      if (currentTime >= entry.expiresAt + this.ttlMs) this.entries.delete(pairingId);
    }
  }
}
