"use strict";

const { getAsset, isSea } = require("node:sea");
const { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, renameSync } = require("node:fs");
const { join, dirname } = require("node:path");
const { pathToFileURL } = require("node:url");
const { parseEnv } = require("node:util");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const http = require("node:http");

const APP_NAME = "LDXP Radar";
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3210;
const SETTINGS_FILE = ".env.local";
const HEALTH_TIMEOUT_MS = 900;
const STARTUP_TIMEOUT_MS = 60_000;

function integer(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function readSettings(settingsPath) {
  if (!existsSync(settingsPath)) return {};
  try {
    return parseEnv(readFileSync(settingsPath, "utf8"));
  } catch (error) {
    console.warn(`无法解析 ${settingsPath}，将使用安全默认配置：${error.message}`);
    return {};
  }
}

function dataRoot() {
  const base = process.env.LOCALAPPDATA || process.env.APPDATA;
  if (!base) throw new Error("无法确定当前 Windows 用户的数据目录。");
  return join(base, APP_NAME);
}

function browserHost(host) {
  if (host === "0.0.0.0" || host === "::") return "127.0.0.1";
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function openBrowser(url) {
  const child = spawn("cmd.exe", ["/d", "/s", "/c", "start", "", url], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}

function browserDisabled() {
  return process.env.LDXP_RADAR_NO_BROWSER === String(1);
}

function openBrowserUnlessDisabled(url) {
  if (!browserDisabled()) openBrowser(url);
}

async function healthy(url) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const request = http.get(`${url}/api/health`, {
      headers: { connection: "close" },
    }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (body.length < 4096) body += chunk;
      });
      response.on("end", () => {
        if (response.statusCode !== 200) return finish(false);
        try {
          finish(Boolean(JSON.parse(body)?.ok));
        } catch {
          finish(false);
        }
      });
    });
    request.setTimeout(HEALTH_TIMEOUT_MS, () => request.destroy());
    request.on("error", () => finish(false));
  });
}

async function openWhenReady(url) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < STARTUP_TIMEOUT_MS) {
    if (await healthy(url)) {
      openBrowserUnlessDisabled(url);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  console.warn(`浏览器未能自动打开，请手动访问：${url}`);
}

function loadBundledAssets() {
  const manifest = JSON.parse(getAsset("public-manifest.json", "utf8"));
  return new Map(manifest.map((item) => [item.path, Buffer.from(getAsset(item.asset))]));
}

function moduleCacheDirectory(root, version, source) {
  const digest = createHash("sha256").update(source).digest("hex").slice(0, 16);
  return join(root, "runtime", `${version}-${digest}`);
}

function materializeModule(root) {
  const version = getAsset("app-version.txt", "utf8").trim() || "dev";
  const source = getAsset("server-bundle.mjs", "utf8");
  const cacheDirectory = moduleCacheDirectory(root, version, source);
  const modulePath = join(cacheDirectory, "server-bundle.mjs");
  if (!existsSync(modulePath)) {
    mkdirSync(cacheDirectory, { recursive: true });
    const temporaryPath = `${modulePath}.${process.pid}.tmp`;
    writeFileSync(temporaryPath, source, "utf8");
    try {
      renameSync(temporaryPath, modulePath);
    } catch (error) {
      rmSync(temporaryPath, { force: true });
      if (!existsSync(modulePath)) throw error;
    }
  }
  return modulePath;
}

async function main() {
  if (!isSea()) throw new Error("此启动入口只能由打包后的链动货源雷达 EXE 运行。");

  const root = dataRoot();
  mkdirSync(join(root, "data"), { recursive: true });
  const settingsPath = join(root, SETTINGS_FILE);
  const settings = readSettings(settingsPath);
  for (const [key, value] of Object.entries(settings)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }

  process.env.HOST ||= DEFAULT_HOST;
  process.env.PORT ||= String(DEFAULT_PORT);
  process.env.DATABASE_PATH ||= join(root, "data", "ldxp-radar.sqlite");
  process.env.LDXP_RADAR_DESKTOP ||= "1";
  process.chdir(root);

  const port = integer(process.env.PORT, DEFAULT_PORT, 1, 65535);
  const host = String(process.env.HOST || DEFAULT_HOST).trim() || DEFAULT_HOST;
  const url = `http://${browserHost(host)}:${port}`;

  if (await healthy(url)) {
    openBrowserUnlessDisabled(url);
    process.exit(0);
  }

  console.log("链动货源雷达正在启动……");
  console.log(`页面地址：${url}`);
  console.log(`数据目录：${root}`);
  console.log(`配置文件：${settingsPath}`);
  console.log("首次启动会创建数据库并导入内置公开店铺；关闭此窗口或按 Ctrl+C 可停止服务。");

  globalThis.__LDXP_RADAR_ASSETS__ = loadBundledAssets();
  globalThis.__LDXP_RADAR_KNOWN_SHOP_SEED__ = getAsset("known-shops-seed.json", "utf8");
  void openWhenReady(url);
  await import(pathToFileURL(materializeModule(root)).href);
}

main().catch((error) => {
  console.error("");
  console.error(`启动失败：${error?.stack || error?.message || String(error)}`);
  process.exitCode = 1;
  if (process.stdin.isTTY) {
    console.error("按 Enter 键关闭窗口。");
    process.stdin.resume();
    process.stdin.once("data", () => process.exit(process.exitCode || 1));
  }
});
