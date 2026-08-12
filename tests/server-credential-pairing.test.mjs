import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function freePort() {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForHealth(baseUrl, child, logs) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("LDXP Radar exited before startup:\n" + logs());
    try {
      const response = await fetch(baseUrl + "/api/health");
      if (response.ok) return;
    } catch {
      // Service is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error("Timed out waiting for LDXP Radar:\n" + logs());
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

test("local extension pairing imports and validates a Merchant-Token", { timeout: 20_000 }, async () => {
  const upstreamRequests = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    upstreamRequests.push({
      path: request.url,
      token: request.headers["merchant-token"],
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ code: 1, data: { total: 0, list: [] } }));
  });

  const upstreamPort = await listen(upstream);
  const appPort = await freePort();
  const directory = await mkdtemp(join(tmpdir(), "ldxp-radar-auth-"));
  const origin = "http://127.0.0.1:" + appPort;
  let output = "";
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(appPort),
      DATABASE_PATH: join(directory, "radar.sqlite"),
      LDXP_MERCHANT_BASE_URL: "http://127.0.0.1:" + upstreamPort,
      LDXP_MERCHANT_TOKEN: "",
      SYNC_INTERVAL_MINUTES: "0",
      COLLECTION_INTERVAL_MINUTES: "0",
      SHUTDOWN_GRACE_MS: "1000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });

  try {
    await waitForHealth(origin, child, () => output);

    const created = await jsonRequest(origin + "/api/session/credential/pairing", {
      method: "POST",
      headers: { origin },
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.payload.status, "pending");
    assert.ok(created.payload.pairingId);
    assert.ok(created.payload.pairingCode);

    const preflight = await fetch(origin + "/api/session/credential/import", {
      method: "OPTIONS",
      headers: {
        origin: "chrome-extension://test-extension-id",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");

    const imported = await jsonRequest(origin + "/api/session/credential/import", {
      method: "POST",
      headers: {
        origin: "chrome-extension://test-extension-id",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        pairingId: created.payload.pairingId,
        pairingCode: created.payload.pairingCode,
        token: "merchant-token-from-extension",
      }),
    });
    assert.equal(imported.response.status, 200);
    assert.equal(imported.response.headers.get("access-control-allow-origin"), "*");
    assert.equal(imported.payload.status, "completed");
    assert.equal(upstreamRequests.length, 1);
    assert.deepEqual(upstreamRequests[0], {
      path: "/merchantApi/GoodsPool/list",
      token: "merchant-token-from-extension",
      body: { current: 1, pageSize: 1, tags_id: 0 },
    });

    const status = await jsonRequest(origin + "/api/session/credential/pairing?pairingId=" + encodeURIComponent(created.payload.pairingId));
    assert.equal(status.response.status, 200);
    assert.equal(status.payload.status, "completed");
    assert.equal(status.payload.config.tokenConfigured, true);
    assert.equal(status.payload.config.credentialMode, "session");

    const replay = await jsonRequest(origin + "/api/session/credential/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pairingId: created.payload.pairingId,
        pairingCode: created.payload.pairingCode,
        token: "merchant-token-from-extension",
      }),
    });
    assert.equal(replay.response.status, 409);
    assert.equal(replay.response.headers.get("access-control-allow-origin"), "*");
    assert.equal(replay.payload.code, "PAIRING_ALREADY_USED");
    assert.equal(upstreamRequests.length, 1);
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        once(child, "exit"),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
    await new Promise((resolve) => upstream.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
