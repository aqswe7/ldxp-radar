import { timingSafeEqual } from "node:crypto";

export class SecurityError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "SecurityError";
    this.code = details.code || "SECURITY_ERROR";
    this.statusCode = details.statusCode || 403;
  }
}

function firstHeader(value) {
  return String(Array.isArray(value) ? value[0] : value || "").split(",")[0].trim();
}

export function isLocalAddress(value) {
  const address = String(value || "").toLowerCase();
  return address === "::1"
    || address === "127.0.0.1"
    || address.startsWith("127.")
    || address.startsWith("::ffff:127.");
}

export function isLocalRequest(request) {
  return isLocalAddress(request?.socket?.remoteAddress);
}

export function expectedRequestOrigin(request, fallbackHost = "localhost") {
  const forwardedProto = firstHeader(request?.headers?.["x-forwarded-proto"]).toLowerCase();
  const protocol = ["http", "https"].includes(forwardedProto)
    ? forwardedProto
    : request?.socket?.encrypted ? "https" : "http";
  const forwardedHost = firstHeader(request?.headers?.["x-forwarded-host"]);
  const host = forwardedHost || firstHeader(request?.headers?.host) || fallbackHost;
  try {
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    throw new SecurityError("请求主机信息无效。", { code: "INVALID_HOST", statusCode: 400 });
  }
}

export function assertSameOrigin(request, fallbackHost = "localhost") {
  const supplied = firstHeader(request?.headers?.origin);
  if (!supplied) return;
  let origin;
  try {
    origin = new URL(supplied).origin;
  } catch {
    throw new SecurityError("请求来源无效。", { code: "INVALID_ORIGIN", statusCode: 403 });
  }
  if (origin !== expectedRequestOrigin(request, fallbackHost)) {
    throw new SecurityError("请求来源无效。", { code: "INVALID_ORIGIN", statusCode: 403 });
  }
}

function secureEquals(left, right) {
  const leftBytes = Buffer.from(String(left || ""));
  const rightBytes = Buffer.from(String(right || ""));
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function assertManagementAccess(request, configuredToken) {
  if (isLocalRequest(request)) return;
  const expected = String(configuredToken || "").trim();
  if (!expected) {
    throw new SecurityError("远程管理操作未启用。请先在服务端 .env.local 配置 LDXP_RADAR_ADMIN_TOKEN。", {
      code: "ADMIN_TOKEN_NOT_CONFIGURED",
      statusCode: 403,
    });
  }
  const supplied = firstHeader(request?.headers?.["x-admin-token"]);
  if (!supplied) {
    throw new SecurityError("请输入管理口令后再执行该操作。", { code: "ADMIN_TOKEN_REQUIRED", statusCode: 401 });
  }
  if (!secureEquals(supplied, expected)) {
    throw new SecurityError("管理口令不正确。", { code: "ADMIN_TOKEN_INVALID", statusCode: 401 });
  }
}

export function assertLocalRequest(request) {
  if (!isLocalRequest(request)) {
    throw new SecurityError("临时授权只能从运行服务的本机设置。远程部署请使用服务端环境变量。", {
      code: "LOCAL_REQUEST_REQUIRED",
      statusCode: 403,
    });
  }
}
