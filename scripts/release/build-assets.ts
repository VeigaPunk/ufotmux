#!/usr/bin/env bun
/**
 * Build the public standalone release twice and require byte-identical assets.
 * Only public-safe capability modules are reachable from the bundle entries;
 * host-only CLI imports use a runtime-selected specifier and are not embedded.
 * No compiled Bun executable, network fetch, private sibling, or host fallback.
 */
import { build } from "bun";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
if (outIndex >= 0 && args[outIndex + 1] === undefined) throw new Error("--out requires a directory");
if (args.some((arg, index) => arg !== "--out" && index !== outIndex + 1)) {
  throw new Error("usage: bun scripts/release/build-assets.ts [--out DIR]");
}
const OUT = resolve(outIndex >= 0 ? args[outIndex + 1]! : join(ROOT, "out", "release"));
const metadata = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
const PACKAGE_NAME = `bettermux-${metadata.version}`;
const EXECUTABLES = new Set(["bettermux.mjs", "showcase.mjs", "demo.mjs", "demos/verify-demos.mjs"]);

interface BuiltAsset {
  relativePath: string;
  bytes: Uint8Array;
}

function hash(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function walk(root: string): string[] {
  const result: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (!entry.isFile()) throw new Error(`release staging contains a non-regular file: ${path}`);
      else result.push(path);
    }
  };
  visit(root);
  return result;
}

function run(command: string, argv: string[], options: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv; stdout?: number } = {}): void {
  const child = spawnSync(command, argv, {
    cwd: options.cwd,
    input: options.input,
    env: options.env ?? process.env,
    encoding: options.stdout === undefined ? "utf8" : undefined,
    stdio: ["pipe", options.stdout ?? "pipe", "pipe"],
    maxBuffer: 1024 * 1024,
  });
  if (child.error !== undefined) throw new Error(`${command}: ${child.error.message}`);
  if (child.status !== 0) {
    const detail = typeof child.stderr === "string" ? child.stderr.trim() : `exit ${String(child.status)}`;
    throw new Error(`${command} ${argv.join(" ")}: ${detail}`);
  }
}

for (const [tool, versionArgs] of [["tar", ["--version"]], ["gzip", ["--version"]], ["zip", ["-v"]]] as const) {
  run(tool, [...versionArgs]);
}

const fixtureText: Record<string, string> = {};
for (const version of ["3.4", "3.7", "3.8"]) {
  const directory = join(ROOT, "src", "fixtures", "tmux", version);
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile()) throw new Error(`nested tmux fixture directories are not supported: ${entry.name}`);
    fixtureText[`${version}/${entry.name}`] = readFileSync(join(directory, entry.name), "utf8");
  }
}
if (Object.keys(fixtureText).length !== 21) throw new Error("release build requires exactly 21 committed tmux fixture files");

async function compile(entry: string, name: string): Promise<BuiltAsset> {
  const result = await build({
    entrypoints: [join(ROOT, entry)],
    target: "bun",
    minify: true,
    plugins: [{
      name: "public-safe-embedded-tmux-fixtures",
      setup(plugin) {
        plugin.onLoad({ filter: /src[\\/](spatial|bridge)[\\/]|src[\\/]autoresearch[\\/]run\.ts$/ }, (load) => {
          throw new Error(`public release build attempted to embed excluded extended module ${load.path}`);
        });
        plugin.onLoad({ filter: /src[\\/]tmux[\\/]capabilities\.ts$/ }, (load) => {
          const source = readFileSync(load.path, "utf8");
          const marker = `  const read = (file: string) => readFileSync(fixturePath("tmux", version, file), "utf8");`;
          if (!source.includes(marker)) throw new Error("release build: tmux fixture read marker not found");
          const declaration = `const EMBEDDED_FIXTURES: Record<string, string> = ${JSON.stringify(fixtureText)};\n`;
          const replacement = `  const read = (file: string) => {\n    const text = EMBEDDED_FIXTURES[\`${"$"}{version}/${"$"}{file}\`];\n    if (text === undefined) throw new Error(\`missing embedded tmux fixture ${"$"}{version}/${"$"}{file}\`);\n    return text;\n  };`;
          return { contents: declaration + source.replace(marker, replacement), loader: "ts" };
        });
      },
    }],
  });
  if (!result.success) throw new Error(`release build failed for ${entry}: ${result.logs.join("\n")}`);
  if (result.outputs.length !== 1) throw new Error(`release build emitted ${result.outputs.length} files for ${entry}`);
  const text = await result.outputs[0]!.text();
  for (const forbidden of ["/home/vgpnk", "/fast/scratch", "src/capture/hid/dualsense", "src/dict/tmux-dictionary", "bridge/server.mjs"]) {
    if (text.includes(forbidden)) throw new Error(`release bundle ${name} contains forbidden host/private reference ${forbidden}`);
  }
  return { relativePath: name, bytes: Buffer.from(text) };
}

async function buildJavaScript(): Promise<BuiltAsset[]> {
  return Promise.all([
    compile("bin/bettermux.ts", "bettermux.mjs"),
    compile("scripts/showcase/interactive-demo.ts", "showcase.mjs"),
    compile("demos/release-demo.ts", "demo.mjs"),
    compile("demos/verify-demos.ts", "demos/verify-demos.mjs"),
  ]);
}

function copySource(source: string, destination: string): void {
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
}

function writePackageFiles(packageDir: string, built: BuiltAsset[]): void {
  for (const asset of built) {
    const destination = join(packageDir, asset.relativePath);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, asset.bytes);
  }
  copySource(join(ROOT, "LICENSE"), join(packageDir, "LICENSE"));
  copySource(join(ROOT, "THIRD_PARTY_NOTICES.md"), join(packageDir, "THIRD_PARTY_NOTICES.md"));
  copySource(join(ROOT, "README.md"), join(packageDir, "README.md"));
  copySource(join(ROOT, "docs", "SHOWCASE.md"), join(packageDir, "docs", "SHOWCASE.md"));
  copySource(join(ROOT, "demos", "fixtures", "red8.png"), join(packageDir, "demos", "fixtures", "red8.png"));
  copySource(
    join(ROOT, "demos", "fixtures", "red8.png.generation.json"),
    join(packageDir, "demos", "fixtures", "red8.png.generation.json"),
  );
  const manifest = JSON.parse(readFileSync(join(ROOT, "demos", "demo-manifest.json"), "utf8")) as {
    repo_commit: string;
    demos: Array<{ id: string; command: string[]; env?: { set?: Record<string, string> } }>;
  };
  for (const demo of manifest.demos) {
    if (demo.env?.set !== undefined) delete demo.env.set;
    // The compiled dispatcher imports the same demo implementations as the source commands.
    demo.command = ["bun", "demo.mjs", demo.id];
  }
  manifest.repo_commit = "release-package";
  writeFileSync(join(packageDir, "demos", "demo-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const packageJson = {
    name: "ufotmux-standalone",
    version: metadata.version,
    type: "module",
    license: "MIT",
    bin: { bettermux: "bettermux.mjs", "bettermux-showcase": "showcase.mjs" },
    engines: { bun: ">=1.4" },
  };
  writeFileSync(join(packageDir, "package.json"), `${JSON.stringify(packageJson, null, 2)}\n`);
  const fileRecords = walk(packageDir).map((path) => ({
    path: relative(packageDir, path).replaceAll("\\", "/"),
    bytes: statSync(path).size,
    sha256: hash(readFileSync(path)),
  }));
  const manifestJson = {
    kind: "bettermux-standalone-manifest-v1",
    name: "bettermux",
    version: metadata.version,
    runtime: "bun>=1.4",
    platform: "Linux/POSIX",
    capabilities: ["tmux-probe", "clean-room-dictionary", "bootstrap", "theme", "omegag", "image-verify"],
    excluded: ["spatial", "bridge", "live-autoresearch", "wall", "ytchan"],
    files: fileRecords,
  };
  writeFileSync(join(packageDir, "manifest.json"), `${JSON.stringify(manifestJson, null, 2)}\n`);
  const checksums = walk(packageDir)
    .filter((path) => relative(packageDir, path) !== "SHA256SUMS")
    .map((path) => `${hash(readFileSync(path))}  ./${relative(packageDir, path).replaceAll("\\", "/")}`)
    .join("\n");
  writeFileSync(join(packageDir, "SHA256SUMS"), `${checksums}\n`);
  for (const path of walk(packageDir)) {
    chmodSync(path, EXECUTABLES.has(relative(packageDir, path)) ? 0o755 : 0o644);
    utimesSync(path, new Date(0), new Date(0));
  }
  for (const directory of [packageDir, join(packageDir, "demos"), join(packageDir, "demos", "fixtures"), join(packageDir, "docs")]) {
    chmodSync(directory, 0o755);
    utimesSync(directory, new Date(0), new Date(0));
  }
}

function createArchives(work: string, packageDir: string): { tarGz: Uint8Array; zip: Uint8Array; manifest: Uint8Array } {
  const tar = join(work, `${PACKAGE_NAME}.tar`);
  const tarGzPath = join(work, `${PACKAGE_NAME}.tar.gz`);
  const tarFd = openSync(tar, "w");
  try {
    run("tar", ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "-cf", "-", PACKAGE_NAME], {
      cwd: dirname(packageDir), stdout: tarFd, env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
    });
  } finally {
    closeSync(tarFd);
  }
  const gzFd = openSync(tarGzPath, "w");
  const inputTar = openSync(tar, "r");
  try {
    const child = spawnSync("gzip", ["-9n"], {
      stdio: [inputTar, gzFd, "pipe"], encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
    });
    if (child.error !== undefined || child.status !== 0) throw new Error(`gzip failed: ${child.stderr || child.error?.message}`);
  } finally {
    closeSync(inputTar);
    closeSync(gzFd);
  }
  rmSync(tar);
  const zipPath = join(work, `${PACKAGE_NAME}.zip`);
  const fileList = walk(packageDir)
    .map((path) => `${PACKAGE_NAME}/${relative(packageDir, path).replaceAll("\\", "/")}`)
    .sort().join("\n");
  run("zip", ["-qX", zipPath, "-@"], {
    cwd: dirname(packageDir), input: `${fileList}\n`, env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
  });
  return {
    tarGz: readFileSync(tarGzPath),
    zip: readFileSync(zipPath),
    manifest: readFileSync(join(packageDir, "manifest.json")),
  };
}

async function produce(work: string): Promise<{ tarGz: Uint8Array; zip: Uint8Array; manifest: Uint8Array; packageDir: string }> {
  rmSync(work, { recursive: true, force: true });
  const packageDir = join(work, "stage", PACKAGE_NAME);
  mkdirSync(packageDir, { recursive: true });
  const built = await buildJavaScript();
  writePackageFiles(packageDir, built);
  return { ...createArchives(work, packageDir), packageDir };
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const first = await produce(join(OUT, "work-a"));
const second = await produce(join(OUT, "work-b"));
for (const key of ["tarGz", "zip", "manifest"] as const) {
  if (hash(first[key]) !== hash(second[key]) || Buffer.compare(Buffer.from(first[key]), Buffer.from(second[key])) !== 0) {
    throw new Error(`non-deterministic release asset ${key}: ${hash(first[key])} != ${hash(second[key])}`);
  }
}
cpSync(first.packageDir, join(OUT, PACKAGE_NAME), { recursive: true });
const archiveOutputs: Record<string, Uint8Array> = {
  [`${PACKAGE_NAME}.tar.gz`]: first.tarGz,
  [`${PACKAGE_NAME}.zip`]: first.zip,
  "manifest.json": first.manifest,
};
for (const [name, bytes] of Object.entries(archiveOutputs)) writeFileSync(join(OUT, name), bytes);
writeFileSync(
  join(OUT, "SHA256SUMS"),
  `${Object.entries(archiveOutputs).sort(([a], [b]) => a.localeCompare(b)).map(([name, bytes]) => `${hash(bytes)}  ${name}`).join("\n")}\n`,
);
rmSync(join(OUT, "work-a"), { recursive: true, force: true });
rmSync(join(OUT, "work-b"), { recursive: true, force: true });
console.log(JSON.stringify({
  ok: true,
  deterministic: true,
  out: OUT,
  assets: Object.fromEntries(Object.entries(archiveOutputs).map(([name, bytes]) => [name, { bytes: bytes.length, sha256: hash(bytes) }])),
}, null, 2));
