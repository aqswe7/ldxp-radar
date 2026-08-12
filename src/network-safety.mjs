import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export class UnsafeNetworkTargetError extends Error {
  constructor(message, code = "UNSAFE_NETWORK_TARGET") {
    super(message);
    this.name = "UnsafeNetworkTargetError";
    this.code = code;
  }
}

function ipv4Number(address) {
  const parts = String(address).split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3]) >>> 0;
}

function inIpv4Range(value, base, prefix) {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) === (ipv4Number(base) & mask);
}

export function isPrivateIp(address) {
  const value = String(address || "").trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const version = isIP(value);
  if (version === 4) {
    const number = ipv4Number(value);
    return [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
      ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
      ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
      ["224.0.0.0", 4], ["240.0.0.0", 4],
    ].some(([base, prefix]) => inIpv4Range(number, base, prefix));
  }
  if (version === 6) {
    if (value === "::" || value === "::1") return true;
    const mapped = value.match(/^(?:::ffff:)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^(?:fc|fd)/.test(value)
      || /^fe[89ab]/.test(value)
      || /^ff/.test(value)
      || /^2001:db8(?::|$)/.test(value);
  }
  return false;
}

export function isPrivateHostname(hostname) {
  const host = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (isIP(host)) return isPrivateIp(host);
  return host === "localhost"
    || host.endsWith(".localhost")
    || host.endsWith(".local")
    || host.endsWith(".internal")
    || host.endsWith(".lan")
    || host.endsWith(".home");
}

export async function validatePublicHttpUrl(input, lookupImpl = dnsLookup) {
  const url = input instanceof URL ? new URL(input.href) : new URL(String(input));
  if (!["http:", "https:"].includes(url.protocol) || isPrivateHostname(url.hostname)) {
    throw new UnsafeNetworkTargetError("目标地址不是可访问的公网 HTTP 地址。", "UNSAFE_URL");
  }
  if (!isIP(url.hostname)) {
    let records;
    try {
      records = await lookupImpl(url.hostname, { all: true, verbatim: true });
    } catch {
      throw new UnsafeNetworkTargetError("无法解析店铺域名。", "DNS_LOOKUP_FAILED");
    }
    const addresses = (Array.isArray(records) ? records : [records]).map((record) => record?.address).filter(Boolean);
    if (!addresses.length) throw new UnsafeNetworkTargetError("店铺域名没有可用地址。", "DNS_LOOKUP_FAILED");
    if (addresses.some(isPrivateIp)) {
      throw new UnsafeNetworkTargetError("店铺域名解析到了内网或保留地址。", "UNSAFE_DNS_RESULT");
    }
  }
  return url;
}
