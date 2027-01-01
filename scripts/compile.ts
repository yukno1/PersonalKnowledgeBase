/**
 * 编译独立可执行版后端：bun run compile [-- --target=bun-darwin-arm64]
 *
 * bun --compile 只打包 JS/TS 代码与 Bun 运行时，静态资源必须外置到可执行文件同目录：
 *   release/minerva-server        单文件后端（paths.ts 在编译下以自身目录为 PROJECT_ROOT）
 *   release/dist/                 前端静态资源（server.ts 静态托管）
 *   release/node_modules/onnxruntime-web/     ORT 入口 + .wasm/.mjs（ort.ts 定位）
 *   release/data/                 运行时数据；models/ 需手动放模型（离线只读）
 *
 * 源码运行（bun run server / electron）不受影响，仍走项目根目录。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectPath } from "../src/bun/rag/paths";

const args = process.argv.slice(2);
const targetArg = args.find((a) => a.startsWith("--target="))?.slice("--target=".length);
const target = targetArg ?? `bun-${process.platform}-${process.arch}`;
const isWindows = target.includes("windows");
const releaseDir = projectPath("release");
const binName = isWindows ? "minerva-server.exe" : "minerva-server";

function run(cmd: string[], label: string): void {
  console.log(`[compile] ${label}：${cmd.join(" ")}`);
  const res = Bun.spawnSync(cmd, { cwd: projectPath("."), stdout: "inherit", stderr: "inherit" });
  if (res.exitCode !== 0) {
    console.error(`[compile] ${label}失败（exit ${res.exitCode}）`);
    process.exit(res.exitCode ?? 1);
  }
}

/** 只复制 ORT 运行时需要的文件（排除 source map 与类型声明，减小体积） */
function copyOrtPackage(name: string, filter: (file: string) => boolean): void {
  const src = projectPath(`node_modules/${name}`);
  if (!existsSync(src)) throw new Error(`[compile] 缺少依赖 ${name}，请先执行 bun install`);
  const dst = path.join(releaseDir, "node_modules", name);
  cpSync(src, dst, {
    recursive: true,
    filter: (file) => {
      const rel = path.relative(src, file);
      if (rel === "") return true;
      // 跳过包内嵌套的 node_modules，避免复制出缺 package.json 的半成品依赖树
      if (rel.split(path.sep).includes("node_modules")) return false;
      if (rel === "package.json") return true;
      // cpSync 会先对目录调用 filter，目录必须放行才能递归到所需文件
      if (statSync(file).isDirectory()) return true;
      return filter(rel);
    },
  });
}

// 1. 前端构建
run(["bun", "run", "build"], "构建前端");

// 2. 清理并生成单文件后端
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
// transformers 的 node 产物在模块顶层静态 import "onnxruntime-node" / "sharp" 并加载原生库；
// 编译产物里原生 dylib 不随 .node 一起解包会直接 dlopen 失败。默认 WASM 后端会先注入
// globalThis[Symbol.for("onnxruntime")]，不走原生 ORT；本项目也不做图片嵌入，故都用空模块替身。
const stubNativeModules: Bun.BunPlugin = {
  name: "stub-native-modules",
  setup(build) {
    build.onResolve({ filter: /^(onnxruntime-node|sharp)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
    build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default {};", loader: "js" }));
  },
};
console.log("[compile] 编译后端：" + target);
const buildResult = await Bun.build({
  entrypoints: [projectPath("src/bun/server.ts")],
  target: "bun",
  compile: { target: target as Bun.Build.CompileTarget, outfile: path.join(releaseDir, binName) },
  plugins: [stubNativeModules],
});
if (!buildResult.success) {
  for (const log of buildResult.logs) console.error(log);
  console.error("[compile] 编译后端失败");
  process.exit(1);
}

// 3. 外置静态资源与运行时数据
cpSync(projectPath("dist"), path.join(releaseDir, "dist"), { recursive: true });
copyOrtPackage("onnxruntime-web", (rel) => rel.startsWith(`dist${path.sep}`) && /\.(js|mjs|wasm)$/.test(rel));
// 单文件运行时无法从磁盘 node_modules 解析裸包名：把 onnxruntime-common 的 CJS 产物
// 搬到同目录，并把 ort.node.min.js 中的 bare require 改写为相对路径
const ortDist = path.join(releaseDir, "node_modules", "onnxruntime-web", "dist");
const ortCommonSrc = projectPath("node_modules/onnxruntime-common/dist/cjs");
if (!existsSync(ortCommonSrc)) throw new Error("[compile] 缺少 onnxruntime-common/dist/cjs，请先执行 bun install");
cpSync(ortCommonSrc, path.join(ortDist, "ort-common-cjs"), { recursive: true });
const ortEntryFile = path.join(ortDist, "ort.node.min.js");
const patched = readFileSync(ortEntryFile, "utf8").replaceAll(
  'require("onnxruntime-common")',
  'require("./ort-common-cjs/index.js")',
);
writeFileSync(ortEntryFile, patched);
mkdirSync(path.join(releaseDir, "data"), { recursive: true });
if (existsSync(projectPath("data/config.example.json"))) {
  cpSync(projectPath("data/config.example.json"), path.join(releaseDir, "data/config.example.json"));
}

const files = readdirSync(path.join(releaseDir, "node_modules", "onnxruntime-web", "dist")).filter((f) =>
  f.endsWith(".wasm"),
);
console.log(`[compile] 完成：release/${binName}（${target}）`);
console.log(`[compile] ORT WASM 文件：${files.join(", ") || "无"}`);
console.log(`[compile] 首次运行：cd release && ./${binName}；模型请放到 release/data/models/`);
