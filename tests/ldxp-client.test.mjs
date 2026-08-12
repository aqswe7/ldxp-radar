import test from "node:test";
import assert from "node:assert/strict";
import { LdxpClient, LdxpClientError } from "../src/ldxp-client.mjs";

function clientConfig(merchantToken = "") {
  return {
    merchantBaseUrl: "https://www.ldxp.cn",
    merchantToken,
    pageSize: 50,
    requestDelayMs: 1000,
    requestTimeoutMs: 20000,
    maxPages: 10,
  };
}

test("uses an in-memory token without overwriting the environment token", () => {
  const client = new LdxpClient(clientConfig("environment-token"));

  assert.deepEqual(client.credentialStatus(), { configured: true, mode: "environment" });
  client.setSessionToken("session-token-123");
  assert.equal(client.token, "session-token-123");
  assert.deepEqual(client.credentialStatus(), { configured: true, mode: "session" });

  client.clearSessionToken();
  assert.equal(client.token, "environment-token");
  assert.deepEqual(client.credentialStatus(), { configured: true, mode: "environment" });
});

test("rejects malformed session credentials", () => {
  const client = new LdxpClient(clientConfig());

  assert.throws(
    () => client.setSessionToken("short"),
    (error) => error instanceof LdxpClientError && error.code === "TOKEN_INVALID",
  );
  assert.throws(
    () => client.setSessionToken("valid-token\nsecond-line"),
    (error) => error instanceof LdxpClientError && error.code === "TOKEN_INVALID",
  );
  assert.deepEqual(client.credentialStatus(), { configured: false, mode: "none" });
});


test("validates a candidate token before keeping it as the session credential", async () => {
  const client = new LdxpClient(clientConfig("environment-token"));
  client.post = async (pathname, body) => {
    assert.equal(client.token, "candidate-token-123");
    assert.equal(pathname, "/merchantApi/GoodsPool/list");
    assert.deepEqual(body, { current: 1, pageSize: 1, tags_id: 0 });
    return { code: 1, data: { total: 0, list: [] } };
  };

  const status = await client.validateAndSetSessionToken("candidate-token-123");

  assert.deepEqual(status, { configured: true, mode: "session" });
  assert.equal(client.token, "candidate-token-123");
});

test("restores the previous session credential when online validation fails", async () => {
  const client = new LdxpClient(clientConfig("environment-token"));
  client.setSessionToken("existing-session-token");
  client.post = async () => {
    throw new LdxpClientError("商家登录已失效", { code: "TOKEN_EXPIRED" });
  };

  await assert.rejects(
    () => client.validateAndSetSessionToken("invalid-candidate-token"),
    (error) => error instanceof LdxpClientError && error.code === "TOKEN_EXPIRED",
  );
  assert.equal(client.token, "existing-session-token");
  assert.deepEqual(client.credentialStatus(), { configured: true, mode: "session" });
});

test("fetchAll reports completion only after reaching the upstream total", async () => {
  const client = new LdxpClient({ ...clientConfig("merchant-token-123"), pageSize: 2, maxPages: 3, requestDelayMs: 0 });
  client.post = async (_pathname, body) => ({
    code: 1,
    data: {
      total: 3,
      list: body.current === 1 ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }],
    },
  });
  const result = await client.fetchAll("/test", (current) => ({ current }));
  assert.equal(result.completed, true);
  assert.equal(result.truncated, false);
  assert.equal(result.pages, 2);
  assert.equal(result.rows.length, 3);
});

test("fetchAll reports truncation when maxPages stops a full result set", async () => {
  const client = new LdxpClient({ ...clientConfig("merchant-token-123"), pageSize: 2, maxPages: 1, requestDelayMs: 0 });
  client.post = async () => ({
    code: 1,
    data: { total: 5, list: [{ id: 1 }, { id: 2 }] },
  });
  const result = await client.fetchAll("/test", (current) => ({ current }));
  assert.equal(result.completed, false);
  assert.equal(result.truncated, true);
  assert.equal(result.pages, 1);
  assert.equal(result.rows.length, 2);
});
