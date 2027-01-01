/**
 * 编译并打包桌面应用：bun run compile
 *
 * 产物只有桌面应用（release/Minerva.app；Windows/Linux 为 release/Minerva-<platform>-<arch>/）：
 *   应用内 Resources/backend/ 即完整后端：
 *     ├─ minerva-server           单文件后端（编译下以 Resources/backend 为 PROJECT_ROOT）
 *     ├─ dist/                    前端静态资源（server.ts 静态托管）
 *     ├─ node_modules/onnxruntime-web/  ORT 入口 + .wasm/.mjs（ort.ts 定位）
 *     └─ data/                    运行时数据；项目 data/models/ 存在时会一并打包
 *   main.cjs 打包态直接 spawn 该后端，运行时资源与内置模型同步到 userData，
 *   用户自定义模型仍放 <userData>/data/models/。
 *
 * 中间产物编译到系统临时目录，结束后删除，release/ 下不保留独立 server 目录。
 * 只打包当前平台的 Electron（复用 node_modules/electron/dist，不联网下载）。
 * 源码运行（bun run server / electron）不受影响，仍走项目根目录。
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { projectPath } from "../src/bun/rag/paths";

const args = process.argv.slice(2);
const targetArg = args.find((a) => a.startsWith("--target="))?.slice("--target=".length);
const target = targetArg ?? `bun-${process.platform}-${process.arch}`;
const isWindows = target.includes("windows");
const releaseDir = projectPath("release");
// 后端先编译到临时目录，再整体复制为应用的 Resources/backend，避免 release/ 下多出一份副本
const serverDir = path.join(tmpdir(), `minerva-build-${process.pid}`);
const binName = isWindows ? "minerva-server.exe" : "minerva-server";
const APP_VERSION = "0.1.0";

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
  const dst = path.join(serverDir, "node_modules", name);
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

// 2. 清理并生成单文件后端（临时目录）
rmSync(releaseDir, { recursive: true, force: true });
rmSync(serverDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
mkdirSync(serverDir, { recursive: true });
// transformers 的 node 产物在模块顶层静态 import "onnxruntime-node" / "sharp" 并加载原生库；
// 编译产物里原生 dylib 不随 .node 一起解包会直接 dlopen 失败，本项目也不做图片嵌入，故替身掉。
// 但 onnxruntime-node 不能只给空对象：transformers 的 isONNXTensor 会执行
// `x instanceof ONNX.Tensor`，ONNX.Tensor 缺失会抛 "Right hand side of instanceof is not an object"
// （路由模型加载 tokenizer 时即触发）；且嵌入后端是稍后才把 WASM ORT 注入 globalThis 的，
// 所以替身用 Proxy 按需转发到全局 ORT，未注入前用最小 Tensor 兜底（tokenizer 只读 .data）。
const stubNativeModules: Bun.BunPlugin = {
  name: "stub-native-modules",
  setup(build) {
    build.onResolve({ filter: /^(onnxruntime-node|sharp)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
    build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
      // transformers 在模块初始化时用 `if (sharp)` 判断图片库可用性，必须给真值对象，
      // 否则加载即抛 "Unable to load image processing library."（本项目不调用图片路径）
      if (args.path === "sharp") return { contents: "export default {};", loader: "js" };
      const contents = `
class FallbackTensor {
  constructor(type, data, dims) {
    this.type = type;
    this.data = data;
    this.dims = dims;
  }
  get location() {
    return "cpu";
  }
}
const fallback = {
  Tensor: FallbackTensor,
  // transformers 在模块初始化时就执行 const InferenceSession = ONNX.InferenceSession，
  // 若此时全局 ORT 尚未注入（路由先于嵌入加载），捕获到 undefined 会让后续嵌入加载失败。
  // 因此给一个延迟转发到全局 ORT 的门面，真正建会话时再取真实实现。
  InferenceSession: {
    create(...args) {
      const ort = getGlobalOrt();
      if (!ort || !ort.InferenceSession) {
        throw new Error("onnxruntime-node 替身：全局 ORT 尚未注入，无法创建推理会话");
      }
      return ort.InferenceSession.create(...args);
    },
  },
};
const getGlobalOrt = () => globalThis[Symbol.for("onnxruntime")];
const proxy = new Proxy({}, {
  get(_target, prop) {
    const ort = getGlobalOrt();
    if (ort && prop in ort) return ort[prop];
    if (prop === "default") return proxy;
    if (prop in fallback) return fallback[prop];
    return undefined;
  },
  has(_target, prop) {
    const ort = getGlobalOrt();
    return Boolean((ort && prop in ort) || prop in fallback || prop === "default");
  },
});
export default proxy;
export const Tensor = FallbackTensor;
`;
      return { contents, loader: "js" };
    });
  },
};
console.log("[compile] 编译后端：" + target);
const buildResult = await Bun.build({
  entrypoints: [projectPath("src/bun/server.ts")],
  target: "bun",
  compile: { target: target as Bun.Build.CompileTarget, outfile: path.join(serverDir, binName) },
  plugins: [stubNativeModules],
});
if (!buildResult.success) {
  for (const log of buildResult.logs) console.error(log);
  console.error("[compile] 编译后端失败");
  process.exit(1);
}

// 3. 外置静态资源与运行时数据
cpSync(projectPath("dist"), path.join(serverDir, "dist"), { recursive: true });
copyOrtPackage("onnxruntime-web", (rel) => rel.startsWith(`dist${path.sep}`) && /\.(js|mjs|wasm)$/.test(rel));
// 单文件运行时无法从磁盘 node_modules 解析裸包名：把 onnxruntime-common 的 CJS 产物
// 搬到同目录，并把 ort.node.min.js 中的 bare require 改写为相对路径
const ortDist = path.join(serverDir, "node_modules", "onnxruntime-web", "dist");
const ortCommonSrc = projectPath("node_modules/onnxruntime-common/dist/cjs");
if (!existsSync(ortCommonSrc)) throw new Error("[compile] 缺少 onnxruntime-common/dist/cjs，请先执行 bun install");
cpSync(ortCommonSrc, path.join(ortDist, "ort-common-cjs"), { recursive: true });
const ortEntryFile = path.join(ortDist, "ort.node.min.js");
const patched = readFileSync(ortEntryFile, "utf8").replaceAll(
  'require("onnxruntime-common")',
  'require("./ort-common-cjs/index.js")',
);
writeFileSync(ortEntryFile, patched);
mkdirSync(path.join(serverDir, "data"), { recursive: true });
if (existsSync(projectPath("data/config.example.json"))) {
  cpSync(projectPath("data/config.example.json"), path.join(serverDir, "data/config.example.json"));
}
// 把本地 data/models/（嵌入模型、路由模型等）一并打进后端与桌面应用，避免目标机器缺模型
const localModelsDir = projectPath("data/models");
let packedModels: string[] = [];
if (existsSync(localModelsDir)) {
  cpSync(localModelsDir, path.join(serverDir, "data", "models"), { recursive: true, verbatimSymlinks: true });
  // 列出打包的模型目录（<组织>/<模型名>）
  for (const org of readdirSync(localModelsDir, { withFileTypes: true })) {
    if (!org.isDirectory()) continue;
    for (const model of readdirSync(path.join(localModelsDir, org.name), { withFileTypes: true })) {
      if (model.isDirectory()) packedModels.push(`${org.name}/${model.name}`);
    }
  }
}

const files = readdirSync(path.join(serverDir, "node_modules", "onnxruntime-web", "dist")).filter((f) =>
  f.endsWith(".wasm"),
);

/**
 * 打包 Electron：复用已安装的 node_modules/electron/dist（不联网下载），
 * 把主进程与单文件后端放进 Resources，去掉默认 default_app.asar，并重命名可执行文件。
 */
function packageElectron(): string {
  const electronDist = projectPath("node_modules/electron/dist");
  if (!existsSync(electronDist)) throw new Error("[compile] 缺少 Electron 发行目录，请先执行 bun install");

  const appPackage = JSON.stringify(
    { name: "minerva", productName: "Minerva", version: APP_VERSION, main: "src/electron/main.cjs", private: true },
    null,
    2,
  );

  /** 写入 Resources/app（主进程入口）与 Resources/backend（内置后端及静态资源） */
  function populateResources(resourcesDir: string): void {
    rmSync(path.join(resourcesDir, "default_app.asar"), { force: true });
    const appDir = path.join(resourcesDir, "app");
    mkdirSync(path.join(appDir, "src", "electron"), { recursive: true });
    writeFileSync(path.join(appDir, "package.json"), appPackage);
    cpSync(projectPath("src/electron/main.cjs"), path.join(appDir, "src", "electron", "main.cjs"));
    const backendDir = path.join(resourcesDir, "backend");
    rmSync(backendDir, { recursive: true, force: true });
    cpSync(serverDir, backendDir, { recursive: true });
    writeFileSync(path.join(backendDir, ".build-stamp"), `${APP_VERSION}-${Date.now()}`);
  }

  let outPath: string;
  if (process.platform === "darwin") {
    const appPath = path.join(releaseDir, "Minerva.app");
    rmSync(appPath, { recursive: true, force: true });
    cpSync(path.join(electronDist, "Electron.app"), appPath, { recursive: true, verbatimSymlinks: true });
    const contents = path.join(appPath, "Contents");
    const macosDir = path.join(contents, "MacOS");
    renameSync(path.join(macosDir, "Electron"), path.join(macosDir, "Minerva"));
    const plist = path.join(contents, "Info.plist");
    const plistValues: Array<[string, string]> = [
      ["CFBundleExecutable", "Minerva"],
      ["CFBundleName", "Minerva"],
      ["CFBundleDisplayName", "Minerva"],
      ["CFBundleIdentifier", "com.minerva.desktop"],
      ["CFBundleShortVersionString", APP_VERSION],
      ["CFBundleVersion", APP_VERSION],
    ];
    for (const [key, value] of plistValues) {
      run(["/usr/bin/plutil", "-replace", key, "-string", value, plist], `写入 Info.plist ${key}`);
    }
    populateResources(path.join(contents, "Resources"));
    // 改了包内容后原签名失效，Apple Silicon 要求可执行文件至少有 ad-hoc 签名
    const sign = Bun.spawnSync(["/usr/bin/codesign", "--force", "--deep", "--sign", "-", appPath], {
      stdout: "inherit",
      stderr: "inherit",
    });
    if (sign.exitCode !== 0) console.warn("[compile] ad-hoc 签名失败，应用可能无法直接启动");
    outPath = appPath;
  } else {
    const dirName = process.platform === "win32" ? "Minerva-win32-x64" : "Minerva-linux-x64";
    const appPath = path.join(releaseDir, dirName);
    rmSync(appPath, { recursive: true, force: true });
    cpSync(electronDist, appPath, { recursive: true, verbatimSymlinks: true });
    const exeName = process.platform === "win32" ? "electron.exe" : "electron";
    const newExeName = process.platform === "win32" ? "Minerva.exe" : "Minerva";
    renameSync(path.join(appPath, exeName), path.join(appPath, newExeName));
    populateResources(path.join(appPath, "resources"));
    outPath = appPath;
  }
  return outPath;
}

let electronOut: string;
try {
  electronOut = packageElectron();
} finally {
  rmSync(serverDir, { recursive: true, force: true });
}

console.log(`[compile] Electron 应用：${path.relative(projectPath("."), electronOut)}（${target}）`);
console.log(`[compile] ORT WASM 文件：${files.join(", ") || "无"}`);
console.log(`[compile] 内置模型：${packedModels.join(", ") || "无（请手动放到 data/models/）"}`);
console.log("[compile] 运行：直接打开打包后的应用；自定义模型放应用 userData 下的 data/models/");
