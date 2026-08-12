import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { build } from "esbuild";
import { inject } from "postject";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const buildRoot = path.join(root, "build", "windows-portable");
const distRoot = path.join(root, "dist");
const outputPath = path.join(distRoot, "LDXP-Radar-Windows-x64.exe");
const knownShopSeedPath = path.join(root, "resources", "known-shops-seed.json");
const nodeVersion = process.version;
const expectedNodeVersion = "v24.14.0";
const expectedNodeSha256 = "63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088";
const seaFuse = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

function run(command, args, options = {}) {
  console.log(`> ${path.basename(command)} ${args.join(" ")}`);
  execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

async function filesRecursively(directory) {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesRecursively(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

async function verifyNodeRuntime(nodePath) {
  const actual = createHash("sha256").update(await readFile(nodePath)).digest("hex");
  if (actual !== expectedNodeSha256) throw new Error(`Node.js SHA-256 不匹配：${actual}`);
}

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Windows x64 单文件构建必须在 Windows x64 上运行。");
}
if (nodeVersion !== expectedNodeVersion) {
  throw new Error(`构建要求 Node.js ${expectedNodeVersion}，当前为 ${nodeVersion}。`);
}

await rm(buildRoot, { recursive: true, force: true });
await mkdir(buildRoot, { recursive: true });
await mkdir(distRoot, { recursive: true });

const runtimePath = path.join(buildRoot, "node.exe");
await copyFile(process.execPath, runtimePath);
await verifyNodeRuntime(runtimePath);

const bundlePath = path.join(buildRoot, "server-bundle.mjs");
await build({
  entryPoints: [path.join(root, "server.mjs")],
  outfile: bundlePath,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: false,
  legalComments: "none",
  banner: { js: "import { createRequire as __ldxpCreateRequire } from 'node:module'; const require = __ldxpCreateRequire(import.meta.url);" },
});

const publicRoot = path.join(root, "public");
const assets = {};
const manifest = [];
for (const filePath of await filesRecursively(publicRoot)) {
  const relativePath = toPosix(path.relative(publicRoot, filePath));
  const assetName = `public/${relativePath}`;
  assets[assetName] = filePath;
  manifest.push({ path: relativePath, asset: assetName });
}
manifest.sort((a, b) => a.path.localeCompare(b.path));

const manifestPath = path.join(buildRoot, "public-manifest.json");
const versionPath = path.join(buildRoot, "app-version.txt");
await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
await writeFile(versionPath, `${packageJson.version}\n`, "utf8");

const seaConfigPath = path.join(buildRoot, "sea-config.json");
const seaBlobPath = path.join(buildRoot, "sea-prep.blob");
await writeFile(seaConfigPath, JSON.stringify({
  main: path.join(root, "tools", "windows-sea-bootstrap.cjs"),
  output: seaBlobPath,
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
  useSnapshot: false,
  execArgv: ["--no-warnings"],
  assets: {
    "server-bundle.mjs": bundlePath,
    "public-manifest.json": manifestPath,
    "app-version.txt": versionPath,
    "known-shops-seed.json": knownShopSeedPath,
    ...assets,
  },
}, null, 2), "utf8");

run(runtimePath, ["--experimental-sea-config", seaConfigPath]);
await copyFile(runtimePath, outputPath);
await inject(outputPath, "NODE_SEA_BLOB", await readFile(seaBlobPath), { sentinelFuse: seaFuse });

const noticesRoot = path.join(distRoot, "licenses");
await rm(noticesRoot, { recursive: true, force: true });
await mkdir(noticesRoot, { recursive: true });
await cp(path.join(root, "LICENSE"), path.join(noticesRoot, "LDXP-Radar-AGPL-3.0.txt"));
await cp(path.join(root, "tools", "node-v24.14.0-LICENSE.txt"), path.join(noticesRoot, "Node.js-v24.14.0-LICENSE.txt"));
await cp(path.join(root, "node_modules", "esbuild", "LICENSE.md"), path.join(noticesRoot, "esbuild-MIT.txt"));
await cp(path.join(root, "node_modules", "postject", "LICENSE"), path.join(noticesRoot, "postject-MIT.txt"));

const sha256 = createHash("sha256").update(await readFile(outputPath)).digest("hex");
await writeFile(path.join(distRoot, "SHA256SUMS.txt"), `${sha256}  ${path.basename(outputPath)}\n`, "utf8");
console.log(`\n构建完成：${outputPath}`);
console.log(`版本：${packageJson.version}`);
console.log(`SHA-256：${sha256}`);
