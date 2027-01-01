/**
 * ONNX 本地嵌入 provider —— 用 transformers.js 在 Bun 进程内跑 bge-small-zh-v1.5。
 *
 * 设计要点（原理优先，值得读）：
 *  1. 懒加载：不在创建 provider 时加载模型，而在首次 embed() 才初始化 pipeline。
 *     这样应用启动/开配置页/浏览知识库都不受模型文件影响，只有真正需要向量化时才报错。
 *  2. WASM 注入（默认）：transformers.js 在 Node-like 环境（含 Bun）默认加载 native 的
 *     onnxruntime-node，后者在 Bun 下有 segfault 记录（oven-sh/bun#26081）。
 *     我们在 import 前把纯 WASM 的 onnxruntime-web 注入 globalThis[Symbol.for("onnxruntime")]，
 *     transformers.js 会优先使用它，从而完全绕开 native binding（也保持零 native 依赖）。
 *     可选 embedding.onnxBackend="node-cpu" 在启动期跳过注入，走原生 CPU EP 提速约 8 倍；
 *     因 transformers.js 在模块加载时定死 ORT 实例，切换后端需重启服务并重建索引。
 *     注意：v3.8.1 的 global ORT 分支不会填充 supportedDevices，所以必须用 device:"auto"
 *     让 ORT Web 自己回落到 wasm；传 "wasm" 反而会抛 Unsupported device。
 *  3. 离线：env.allowRemoteModels=false，只读 data/models/ 本地目录，不触发任何下载。
 *  4. CLS pooling + L2 normalize：bge 系列用 [CLS] 位作整句向量；v3 的参数名是小写 "cls"。
 *     归一化后余弦相似度=点积。
 *  5. 兼容三种模型文件布局：transformers.js 标准的 onnx/model_quantized.onnx，
 *     以及部分镜像/转换脚本产出的 model_qint8.onnx（根目录或 onnx/ 子目录，见 resolveModelLayout）。
 *
 * 可注入依赖（deps）仅用于测试：无需真实模型/WASM 即可验证校验逻辑与调用契约。
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import type { AppConfig, EmbeddingProvider } from "../types";
import { fileExists, projectPath } from "../paths";

type EmbeddingConfig = AppConfig["embedding"];

/** transformers.js 的 Tensor：这里只用到 tolist() */
interface TensorLike {
  tolist(): unknown;
}

/** feature-extraction pipeline 的调用签名 */
type FeatureExtractor = (
  texts: string[],
  options: { pooling: "cls"; normalize: boolean },
) => Promise<TensorLike>;

/** 可注入依赖：测试时替换掉真实模型加载，避免下载/WASM */
export interface OnnxDeps {
  /** 校验模型文件是否齐全，缺失则抛错（含放置路径提示） */
  assertModelFiles(): void;
  /** 在 import transformers 前准备 ORT 后端；契约测试可省略以保持完全 mock */
  prepareBackend?(): Promise<void>;
  /** 懒加载 extractor（只会被调用一次） */
  loadExtractor(): Promise<FeatureExtractor>;
}

export type OnnxBackend = "wasm" | "node-cpu";

/** 进程内已生效的后端状态：transformers.js 模块加载后不可热切，据此给出明确报错 */
export interface OnnxBackendState {
  active: OnnxBackend | null;
}

const ORT_SYMBOL = Symbol.for("onnxruntime");
const backendState: OnnxBackendState = { active: null };

/** 在 import transformers 前准备 ORT 后端；依赖可注入以便离线契约测试 */
export async function prepareOnnxBackend(
  backend: OnnxBackend,
  state: OnnxBackendState,
  inject: () => Promise<void> = injectWasmBackend,
  hasGlobalOrt: () => boolean = () => ORT_SYMBOL in globalThis,
): Promise<void> {
  if (state.active !== null && state.active !== backend) {
    throw new Error(
      `[embed:onnx] 当前进程已使用 ${state.active} 后端，切换到 ${backend} 需重启服务并重建索引`,
    );
  }
  if (backend === "wasm") {
    await inject();
  } else if (hasGlobalOrt()) {
    throw new Error("[embed:onnx] WASM 后端已注入当前进程，切换到 node-cpu 需重启服务");
  }
  state.active = backend;
}
const MODEL_BASE_DIR = "data/models";
const COMMON_FILES = ["config.json", "tokenizer.json"];
const CANONICAL_MODEL_FILE = "onnx/model_quantized.onnx";
const FLAT_MODEL_FILE = "model_qint8.onnx";
const ONNX_SUBFOLDER_MODEL_FILE = `onnx/${FLAT_MODEL_FILE}`;

/** 解析出的模型文件布局，决定 pipeline 的 subfolder / model_file_name / dtype */
export interface ModelLayout {
  subfolder: string;
  modelFileName: string;
  /** "q8" 走 transformers.js 标准命名；"fp32" 只是取消后缀拼接，文件本身仍是 q8 权重 */
  dtype: "q8" | "fp32";
  descriptor: string;
}

/**
 * 校验模型文件并返回加载布局。兼容三种常见目录：
 *   A. transformers.js 标准：onnx/model_quantized.onnx（dtype=q8 + subfolder=onnx）
 *   B. 根目录扁平 qint8 文件：model_qint8.onnx（dtype=fp32 + 显式文件名，避免被拼成 _quantized.onnx）
 *   C. onnx/ 子目录的 qint8 文件：onnx/model_qint8.onnx（同上，仅多 subfolder=onnx，镜像常见布局）
 */
export function checkModelFiles(modelId: string, baseDir: string = projectPath(MODEL_BASE_DIR)): ModelLayout {
  const dir = path.join(baseDir, modelId);
  const missingCommon = COMMON_FILES.filter((f) => !fileExists(path.join(dir, f)));
  if (missingCommon.length > 0) {
    throw new Error(
      `[embed:onnx] 模型文件缺失，无法加载 ${modelId}。\n` +
        `  期望目录：${dir}\n` +
        `  缺失文件：${missingCommon.join(", ")}\n` +
        `  ONNX 权重三选一：${CANONICAL_MODEL_FILE}、${FLAT_MODEL_FILE} 或 ${ONNX_SUBFOLDER_MODEL_FILE}\n` +
        `  请把模型文件放到上述目录（可从 https://hf-mirror.com/${modelId} 手动下载），` +
        `或在「设置」里把 embedding provider 切到 cloud / ollama API。`,
    );
  }

  if (fileExists(path.join(dir, CANONICAL_MODEL_FILE))) {
    return { subfolder: "onnx", modelFileName: "model", dtype: "q8", descriptor: CANONICAL_MODEL_FILE };
  }
  if (fileExists(path.join(dir, FLAT_MODEL_FILE))) {
    return { subfolder: "", modelFileName: "model_qint8", dtype: "fp32", descriptor: FLAT_MODEL_FILE };
  }
  if (fileExists(path.join(dir, ONNX_SUBFOLDER_MODEL_FILE))) {
    return { subfolder: "onnx", modelFileName: "model_qint8", dtype: "fp32", descriptor: ONNX_SUBFOLDER_MODEL_FILE };
  }

  throw new Error(
    `[embed:onnx] 模型文件缺失，无法加载 ${modelId}。\n` +
      `  目录：${dir}\n` +
      `  已有 config.json / tokenizer.json，但 ONNX 权重文件三选一即可：\n` +
      `    A. ${CANONICAL_MODEL_FILE}（transformers.js 标准 q8 布局）\n` +
      `    B. ${FLAT_MODEL_FILE}（部分镜像/转换脚本的根目录扁平文件）\n` +
      `    C. ${ONNX_SUBFOLDER_MODEL_FILE}（onnx/ 子目录下的扁平文件）\n` +
      `  可从 https://hf-mirror.com/${modelId} 手动下载，或在「设置」里把 embedding provider 切到 cloud / ollama API。`,
  );
}

/**
 * 注入 WASM 后端：从 transformers 入口解析其依赖的 onnxruntime-web，
 * 先设好 wasmPaths 再挂到 globalThis，让 transformers 优先用它而非 native binding。
 * 单线程，覆盖嵌入加载路径；意图路由（router-laya.ts）另起独立实例以开启多线程。
 */
export async function injectWasmBackend(): Promise<void> {
  const g = globalThis as Record<symbol, unknown>;
  if (ORT_SYMBOL in g) return; // 已注入，幂等；与 transformers.js 的 `in` 判据一致

  const require = createRequire(import.meta.url);
  const tfEntry = require.resolve("@huggingface/transformers");
  const ortEntry = require.resolve("onnxruntime-web", { paths: [path.dirname(tfEntry)] });
  const ort = (await import(pathToFileURL(ortEntry).href)) as {
    env: { wasm: { wasmPaths: string; numThreads: number } };
  };
  ort.env.wasm.wasmPaths = pathToFileURL(path.dirname(ortEntry) + path.sep).href;
  ort.env.wasm.numThreads = 1; // Bun 下单线程最稳（避免 SharedArrayBuffer/worker 差异）
  g[ORT_SYMBOL] = ort;
}

/** 默认依赖：真实加载模型 */
function defaultDeps(config: EmbeddingConfig): OnnxDeps {
  const modelId = config.model || "Xenova/bge-small-zh-v1.5";
  const baseDir = projectPath(MODEL_BASE_DIR);
  const backend: OnnxBackend = config.onnxBackend === "node-cpu" ? "node-cpu" : "wasm";
  const backendLabel = backend === "node-cpu" ? "node-cpu（原生 CPU）" : "WASM";
  return {
    assertModelFiles() {
      checkModelFiles(modelId, baseDir);
    },
    async prepareBackend() {
      await prepareOnnxBackend(backend, backendState);
    },
    async loadExtractor() {
      const layout = checkModelFiles(modelId, baseDir);
      const tf = await import("@huggingface/transformers");
      // 离线模式：只读本地目录，绝不联网
      tf.env.allowRemoteModels = false;
      tf.env.allowLocalModels = true;
      tf.env.localModelPath = baseDir;
      console.log(`[embed:onnx] 加载本地模型 ${modelId}（${backendLabel}，${layout.descriptor}）…`);
      // device:"auto" 让注入的 ORT Web 回落到 wasm；v3.8.1 的 global ORT 分支不支持显式 "wasm"。
      // node-cpu 则显式指定原生 CPU EP，避免 ORT 自动挑选其他后端导致结果漂移。
      const session_options =
        backend === "node-cpu" ? { executionProviders: ["cpu"], logSeverityLevel: 3 as const } : undefined;
      const extractor = await tf.pipeline("feature-extraction", modelId, {
        dtype: layout.dtype,
        model_file_name: layout.modelFileName,
        subfolder: layout.subfolder,
        device: "auto",
        ...(session_options ? { session_options } : {}),
      });
      console.log(`[embed:onnx] 模型就绪，维度=${config.dimension}`);
      return extractor as unknown as FeatureExtractor;
    },
  };
}

/**
 * 创建 ONNX provider。
 * @param config embedding 配置
 * @param deps  可选依赖注入（仅测试用）
 */
export function createOnnxProvider(config: EmbeddingConfig, deps?: Partial<OnnxDeps>): EmbeddingProvider {
  const resolved: OnnxDeps = { ...defaultDeps(config), ...deps };
  // 单例懒加载：并发调用共享同一个初始化 Promise，失败后允许下次重试
  let pending: Promise<FeatureExtractor> | null = null;

  function getExtractor(): Promise<FeatureExtractor> {
    if (!pending) {
      pending = (async () => {
        resolved.assertModelFiles();
        await resolved.prepareBackend?.();
        return resolved.loadExtractor();
      })().catch((err) => {
        pending = null;
        throw err;
      });
    }
    return pending;
  }

  return {
    name: `onnx:${config.model}`,
    dimension: config.dimension,

    async embed(texts: string[]): Promise<number[][]> {
      if (texts.length === 0) return [];
      const extractor = await getExtractor();
      const output = await extractor(texts, { pooling: "cls", normalize: true });
      const raw = output.tolist();

      // 归一化成 number[][]：pipeline 对数组输入一般返回 [batch, dim]，
      // 单条时个别版本可能返回 [dim]，这里统一包一层。
      let vectors: number[][];
      if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === "number") {
        vectors = [raw as number[]];
      } else {
        vectors = raw as number[][];
      }

      if (vectors.length !== texts.length) {
        throw new Error(`[embed:onnx] 返回数量 ${vectors.length} ≠ 输入 ${texts.length}`);
      }
      for (const v of vectors) {
        if (v.length !== config.dimension) {
          throw new Error(
            `[embed:onnx] 向量维度 ${v.length} ≠ 配置的 ${config.dimension}（模型与维度不匹配，请重建索引）`,
          );
        }
      }
      return vectors;
    },
  };
}
