import test from "node:test";
import assert from "node:assert/strict";
import {
  assertManagementAccess,
  assertSameOrigin,
  expectedRequestOrigin,
  SecurityError,
} from "../src/security.mjs";
import { isPrivateIp, validatePublicHttpUrl } from "../src/network-safety.mjs";

function request({ address = "203.0.113.50", headers = {}, encrypted = false } = {}) {
  return { headers, socket: { remoteAddress: address, encrypted } };
}

test("same-origin validation honors a trusted proxy protocol and host", () => {
  const proxied = request({ headers: {
    host: "127.0.0.1:3210",
    origin: "https://radar.example.com",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "radar.example.com",
  } });
  assert.equal(expectedRequestOrigin(proxied), "https://radar.example.com");
  assert.doesNotThrow(() => assertSameOrigin(proxied));
  assert.throws(
    () => assertSameOrigin(request({ headers: { host: "radar.example.com", origin: "https://evil.example" } })),
    (error) => error instanceof SecurityError && error.code === "INVALID_ORIGIN",
  );
});

test("remote mutations require the configured management token while localhost is exempt", () => {
  assert.doesNotThrow(() => assertManagementAccess(request({ address: "127.0.0.1" }), ""));
  assert.throws(
    () => assertManagementAccess(request(), ""),
    (error) => error instanceof SecurityError && error.code === "ADMIN_TOKEN_NOT_CONFIGURED",
  );
  assert.throws(
    () => assertManagementAccess(request(), "correct-long-token"),
    (error) => error instanceof SecurityError && error.code === "ADMIN_TOKEN_REQUIRED",
  );
  assert.throws(
    () => assertManagementAccess(request({ headers: { "x-admin-token": "wrong" } }), "correct-long-token"),
    (error) => error instanceof SecurityError && error.code === "ADMIN_TOKEN_INVALID",
  );
  assert.doesNotThrow(() => assertManagementAccess(
    request({ headers: { "x-admin-token": "correct-long-token" } }),
    "correct-long-token",
  ));
});

test("private and reserved IP ranges are rejected after DNS resolution", async () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.1.1", "172.16.0.1", "192.168.1.1", "::1", "fd00::1", "fe80::1"]) {
    assert.equal(isPrivateIp(address), true, address);
  }
  assert.equal(isPrivateIp("8.8.8.8"), false);
  await assert.rejects(
    () => validatePublicHttpUrl("https://shop.example", async () => [{ address: "192.168.1.20", family: 4 }]),
    (error) => error.code === "UNSAFE_DNS_RESULT",
  );
  const safe = await validatePublicHttpUrl("https://shop.example", async () => [{ address: "8.8.8.8", family: 4 }]);
  assert.equal(safe.origin, "https://shop.example");
});
