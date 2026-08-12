import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  isLoopbackBaseUrl,
  isOfficialMerchantUrl,
  normalizePairing,
  parseStoredAuthToken,
} from "../extensions/ldxp-auth-bridge/shared.mjs";

const manifestUrl = new URL("../extensions/ldxp-auth-bridge/manifest.json", import.meta.url);

test("extension manifest keeps the minimum authorization permissions", async () => {
  const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "scripting", "storage"]);
  assert.equal(manifest.permissions.includes("cookies"), false);
  assert.equal(manifest.permissions.includes("webRequest"), false);
  assert.equal(manifest.permissions.includes("tabs"), false);
  assert.equal(manifest.host_permissions.includes("<all_urls>"), false);
  assert.deepEqual(manifest.host_permissions, [
    "https://www.ldxp.cn/*",
    "http://127.0.0.1/*",
    "http://localhost/*",
  ]);
});

test("extension pairing accepts only loopback Radar origins", () => {
  assert.equal(isLoopbackBaseUrl("http://127.0.0.1:4173"), true);
  assert.equal(isLoopbackBaseUrl("http://localhost:4173/path"), true);
  assert.equal(isLoopbackBaseUrl("https://localhost:4173"), false);
  assert.equal(isLoopbackBaseUrl("http://127.0.0.1.evil.example"), false);
  assert.equal(isLoopbackBaseUrl("http://user:pass@localhost:4173"), false);
  assert.equal(isLoopbackBaseUrl("http://192.168.1.10:4173"), false);

  const now = Date.parse("2026-07-28T08:00:00.000Z");
  const pairing = normalizePairing({
    pairingId: "pairing-id-12345",
    pairingCode: "pairing-code-1234567890",
    baseUrl: "http://localhost:4173/private/path",
    expiresAt: new Date(now + 60_000).toISOString(),
  }, now);
  assert.equal(pairing.baseUrl, "http://localhost:4173");

  assert.throws(() => normalizePairing({
    ...pairing,
    baseUrl: "http://example.com",
  }, now), /只允许连接本机/);
});

test("extension reads only a current LDXP auth-token value", () => {
  const now = Date.parse("2026-07-28T08:00:00.000Z");
  const raw = JSON.stringify({ value: "merchant-token-123", expiry: now + 60_000 });

  assert.equal(parseStoredAuthToken(raw, now), "merchant-token-123");
  assert.throws(
    () => parseStoredAuthToken(JSON.stringify({ value: "merchant-token-123", expiry: now - 1 }), now),
    /登录状态已过期/,
  );
  assert.throws(() => parseStoredAuthToken("not-json", now), /格式无法识别/);
  assert.equal(isOfficialMerchantUrl("https://www.ldxp.cn/merchant/my_parent/source_square"), true);
  assert.equal(isOfficialMerchantUrl("https://evil.www.ldxp.cn/merchant"), false);
  assert.equal(isOfficialMerchantUrl("http://www.ldxp.cn/merchant"), false);
});
