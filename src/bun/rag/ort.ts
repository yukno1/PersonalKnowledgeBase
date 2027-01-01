/**
 * onnxruntime-web 资源定位（兼容源码运行与 bun --compile 单文件产物）。
 *
 * 源码运行时从 @huggingface/transformers 的依赖树解析 onnxruntime-web；
 * 编译后 import.meta.url 位于虚拟文件系统，WASM/.mjs 等静态资源不在可执行文件内，
 * 需要回退到可执行文件同目录的 node_modules/onnxruntime-web/dist（或 ORT_WASM_DIR）。
 */
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileExists, projectPath } from "./paths";

export interface OrtAssets {
  /** onnxruntime-web 入口 JS 绝对路径 */
  entry: string;
  /** 包含 .wasm / .mjs 的资源目录，用于设置 env.wasm.wasmPaths */
  wasmDir: string;
}

/** 用于校验 wasmPaths 目录确实可用的探针文件 */
const WASM_PROBE = "ort-wasm-simd-threaded.wasm";

function resolveEntryFrom(baseUrl: string): string | null {
  try {
    const require = createRequire(baseUrl);
    const tfEntry = require.resolve("@huggingface/transformers");
    const ortEntry = require.resolve("onnxruntime-web", { paths: [path.dirname(tfEntry)] });
    // 编译产物可能解析到虚拟路径，磁盘上并不存在 .wasm，需回落外部目录
    if (!fileExists(path.join(path.dirname(ortEntry), WASM_PROBE))) return null;
    return ortEntry;
  } catch {
    return null;
  }
}

/** 优先取根目录 node_modules（源码运行与 release 布局都成立），编译后不依赖模块解析 */
function resolveEntryFromDisk(): string | null {
  const entry = projectPath(`node_modules/onnxruntime-web/dist/ort.node.min.js`);
  if (!fileExists(entry) || !fileExists(path.join(path.dirname(entry), WASM_PROBE))) return null;
  return entry;
}

/** 定位 onnxruntime-web 入口与 WASM 资源目录，缺失时给出可操作的提示 */
export function resolveOrtAssets(): OrtAssets {
  const entry =
    resolveEntryFromDisk() ??
    resolveEntryFrom(import.meta.url) ??
    resolveEntryFrom(pathToFileURL(projectPath("package.json")).href);
  if (!entry) {
    throw new Error(
      `[embed:onnx] 找不到 onnxruntime-web 的 WASM 资源（${WASM_PROBE}）。\n` +
        `  源码运行请先执行 bun install；单文件编译产物请在可执行文件同目录保留\n` +
        `  node_modules/onnxruntime-web/dist（或用 ORT_WASM_DIR 指向资源目录），\n` +
        `  也可在「设置」里把 embedding provider 切到 cloud / ollama。`,
    );
  }
  const override = process.env.ORT_WASM_DIR?.trim();
  const wasmDir = override ? path.resolve(override) : path.dirname(entry);
  if (!fileExists(path.join(wasmDir, WASM_PROBE))) {
    throw new Error(
      `[embed:onnx] ORT_WASM_DIR 指向的目录缺少 ${WASM_PROBE}：${wasmDir}\n` +
        `  请指向 onnxruntime-web/dist（包含 .wasm 与 .mjs 文件）。`,
    );
  }
  return { entry, wasmDir };
}
