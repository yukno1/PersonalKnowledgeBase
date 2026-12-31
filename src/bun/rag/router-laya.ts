/**
 * 本地 ONNX 意图路由模型（onnx-community/laya-onnx）—— 判断问题是否需要检索知识库。
 *
 * 原理要点：
 *  1. Laya 是非自回归的决策模型：每个问题单独拼成一条序列
 *     `[CLS] {type} question: {instructions} [SEP] [MASK] option1 [MASK] option2 [SEP] state [SEP]`，
 *     图的输入还有 marker_pos / marker_mask（[MASK] 位置）与 qtype（choice=0 / score=1 / noul=2）。
 *  2. 每个选项一个 [MASK] 标记、对应一个 logit；按 checkpoint 校准温度缩放后做 softmax 即得概率。
 *     这里把路由构造为二选一的 choice 问题：rag（需检索）vs direct（直接回答）。
 *  3. 运行时约束：懒加载单例、离线只读 data/models/（不触发下载）。替身 transformers.js 自动
 *     加载逻辑，直接用 onnxruntime-web 建会话并显式挂载外部权重：transformers.js 在 Node-like
 *     环境（Bun 满足 process.versions.node）下默认把外部数据交给 native ORT 按路径读取，不会把
 *     externalData 传给 WASM 后端，导致模型加载失败（wasm 异常码，肉眼仅为数字）。
 *  4. 性能：模型是 ModernBERT-large（28 层、hidden 1024、约 4 亿参数，fp16 权重 842MB），
 *     WASM 上按 token 线性耗时。路由独占一份 onnxruntime-web 模块实例以便开启多线程（不影响
 *     embed/onnx.ts 的单线程注入），并把 instructions/options 缩到最短以减少 token 数：
 *     序列长度从 ~103 降到 ~64–80，多线程后单次推理约 0.4–0.8s（单线程约 4s）。
 *
 * 模型文件需手动放到 data/models/onnx-community/laya-onnx/（含 onnx/model_fp16.onnx 及其外部权重
 * onnx/model_fp16.onnx_data）；缺失时抛出带路径的清晰错误，由 router 兜底到规则路由。
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileExists, projectPath } from "./paths";
import type { RouteDecision } from "./types";

const MODEL_ID = "onnx-community/laya-onnx";
const MODEL_BASE_DIR = "data/models";
const FP16_MODEL_FILE = "onnx/model_fp16.onnx";
const FP32_MODEL_FILE = "onnx/model.onnx";
/** WASM 线程数上限：再高收益递减，还给后端/UI 留核 */
const MAX_WASM_THREADS = 8;

/** 与 laya 原始实现一致的选项/预算常量 */
const MAX_OPTION_TOKENS = 48;
const DEFAULT_HEAD_MAX_LEN = 192;
const DEFAULT_MAX_LEN = 512;
const TEMPERATURE_MIN = 0.5;
const TEMPERATURE_MAX = 5;
const QTYPE_CHOICE = 0;

/**
 * 路由问题：选项顺序必须与 interpretRouteLogits 的下标约定一致（0=rag, 1=direct）。
 * 文案保留足够判别信息（提到英文术语/代码名、how/why 等），实测 18 个样例错 1 个（仅把
 * 「今天天气怎么样」判成 rag）；进一步精简会掉到错 3-4 个，故不再压缩 token 数。
 * token 数仍决定耗时，改文案前先用离线样例集回归。
 */
const ROUTE_QUESTION: LayaChoiceQuestion = {
  type: "choice",
  instructions: "Does answering the user's question require retrieving documents from the local knowledge base?",
  options: ["rag", "direct"],
  descriptions: {
    rag:
      "retrieve from the local knowledge base first: questions about documents, project materials, specific technical or business facts, data, steps, concepts, how things work, summaries, or comparisons, including questions containing English terms or code names; choose rag when unsure",
    direct:
      "no retrieval needed: greetings, thanks, farewells, small talk, simple confirmations, weather chat, general translation or rewriting unrelated to the knowledge base, or trivial common knowledge like arithmetic",
  },
};

export interface LayaSpecialTokens {
  cls: number;
  sep: number;
  mask: number;
  pad: number;
  maskText: string;
  space: number;
}

export interface LayaConfigSection {
  headMaxLen: number;
  maxLen: number;
  splitWords: boolean;
  /** 按 qtype 下标（choice=0 / score=1 / noul=2）的校准温度 */
  temperature: number[];
  /** 按 `${qtype}:${选项数区间}` 的校准温度，如 choice:2 */
  temperatureByOptions: Record<string, number>;
}

export interface LayaChoiceQuestion {
  type: "choice";
  instructions: string;
  options: string[];
  descriptions?: Record<string, string>;
}

export interface LayaSequence {
  inputIds: number[];
  /** 每个选项 [MASK] 在 inputIds 中的下标 */
  markerPositions: number[];
  qtype: number;
  stateTokens: number;
  stateTruncated: boolean;
}

export interface LayaRoutePrediction {
  decision: RouteDecision;
  probabilities: { rag: number; direct: number };
}

export interface LayaExternalDataFile {
  /** ONNX 图中引用的相对路径（如 model_fp16.onnx_data），需与权重引用一致 */
  path: string;
  /** 相对模型目录的磁盘路径（如 onnx/model_fp16.onnx_data） */
  file: string;
}

export interface LayaModelLayout {
  readonly baseDir: string;
  readonly dir: string;
  readonly dtype: "fp16" | "fp32";
  readonly descriptor: string;
  /** ONNX 图引用的外部权重分片，加载时需随图一起交给 ORT 会话 */
  readonly externalData: LayaExternalDataFile[];
  readonly config: LayaConfigSection;
}

export interface LayaRuntime {
  readonly config: LayaConfigSection;
  readonly special: LayaSpecialTokens;
  encode(text: string): number[];
  run(seq: LayaSequence): Promise<number[]>;
}

export interface LayaDeps {
  assertModelFiles(): LayaModelLayout;
  loadModel(layout: LayaModelLayout): Promise<LayaRuntime>;
}

export interface LayaRouter {
  readonly name: string;
  predict(question: string): Promise<LayaRoutePrediction>;
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function clampTemperature(value: unknown): number {
  const t = typeof value === "number" && Number.isFinite(value) ? value : 1;
  return Math.min(TEMPERATURE_MAX, Math.max(TEMPERATURE_MIN, t));
}

function parseLayaConfig(configRaw: unknown): LayaConfigSection {
  const root = (configRaw ?? {}) as Record<string, unknown>;
  const section = (root.laya ?? {}) as Record<string, unknown>;
  const perType = Array.isArray(section.temperature)
    ? section.temperature.map(clampTemperature)
    : [1, 1, 1];
  const byOptions: Record<string, number> = {};
  if (section.temperature_by_options && typeof section.temperature_by_options === "object") {
    for (const [key, value] of Object.entries(section.temperature_by_options as Record<string, unknown>)) {
      byOptions[key] = clampTemperature(value);
    }
  }
  return {
    headMaxLen: num(section.head_max_len, DEFAULT_HEAD_MAX_LEN),
    maxLen: num(section.max_len, DEFAULT_MAX_LEN),
    splitWords: section.split_words === true,
    temperature: perType,
    temperatureByOptions: byOptions,
  };
}

/** 从 transformers.js_config 读取某个 onnx 文件声明了多少个外部数据分片 */
function externalDataChunks(configRaw: unknown, fileName: string): number {
  const root = (configRaw ?? {}) as Record<string, unknown>;
  const tfConfig = (root["transformers.js_config"] ?? {}) as Record<string, unknown>;
  const useExternal = tfConfig.use_external_data_format;
  if (!useExternal) return 0;
  if (typeof useExternal === "object") {
    const record = useExternal as Record<string, unknown>;
    // 配置里的 key 可能是 "model_fp16.onnx" 或 "model_fp16"
    const value = record[fileName] ?? record[fileName.replace(/\.onnx$/, "")];
    return typeof value === "number" && value > 0 ? Math.floor(value) : 0;
  }
  return useExternal === true ? 1 : 0;
}

function externalDataNames(fileName: string, configRaw: unknown): string[] {
  const chunks = externalDataChunks(configRaw, fileName);
  const base = fileName.replace(/^onnx\//, "");
  const names: string[] = [];
  for (let i = 0; i < chunks; i++) {
    names.push(`onnx/${base}_data${i === 0 ? "" : `_${i}`}`);
  }
  return names;
}

function missingForCandidate(
  dir: string,
  fileName: string,
  configRaw: unknown,
): string[] {
  const relativePath = `onnx/${fileName}`;
  if (!fileExists(path.join(dir, relativePath))) return [relativePath];
  const missing: string[] = [];
  for (const dataFile of externalDataNames(fileName, configRaw)) {
    if (!fileExists(path.join(dir, dataFile))) missing.push(dataFile);
  }
  return missing;
}

/**
 * 校验本地 model 文件是否齐全（含外部权重文件），返回加载布局。
 * 模型目录固定为 data/models/onnx-community/laya-onnx/。
 */
export function checkLayaModelFiles(baseDir: string = projectPath(MODEL_BASE_DIR)): LayaModelLayout {
  const dir = path.join(baseDir, MODEL_ID);
  const missingCommon = ["config.json", "tokenizer.json"].filter(
    (f) => !fileExists(path.join(dir, f)),
  );

  let configRaw: unknown = null;
  if (fileExists(path.join(dir, "config.json"))) {
    try {
      configRaw = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
    } catch (err) {
      throw new Error(
        `[router:laya] 读取模型配置失败：${path.join(dir, "config.json")}（${err instanceof Error ? err.message : String(err)}）`,
      );
    }
  }

  const fp16Missing = missingForCandidate(dir, "model_fp16.onnx", configRaw);
  const fp32Missing = missingForCandidate(dir, "model.onnx", configRaw);
  const chosen =
    fp16Missing.length === 0
      ? { dtype: "fp16" as const, fileName: "model_fp16.onnx", descriptor: FP16_MODEL_FILE }
      : fp32Missing.length === 0
        ? { dtype: "fp32" as const, fileName: "model.onnx", descriptor: FP32_MODEL_FILE }
        : null;

  if (missingCommon.length > 0 || !chosen) {
    const missing = [...missingCommon];
    if (fp16Missing.length === 0 || fp32Missing.length === 0) {
      // 至少存在一个布局才报告其缺失细节
      missing.push(...(fp16Missing.length > 0 ? fp16Missing : fp32Missing));
    } else {
      const onlyModelMissing =
        fp16Missing.length === 1 &&
        fp32Missing.length === 1 &&
        fp16Missing[0] === FP16_MODEL_FILE &&
        fp32Missing[0] === FP32_MODEL_FILE;
      if (onlyModelMissing) {
        missing.push(`${FP16_MODEL_FILE}（或 ${FP32_MODEL_FILE}）`);
      } else {
        missing.push(...fp16Missing);
      }
    }
    throw new Error(
      `[router:laya] 模型文件缺失，无法加载 ${MODEL_ID}。\n` +
        `  模型目录：${dir}\n` +
        `  缺失文件：${missing.join(", ")}\n` +
        `  ONNX 权重需同时放置 onnx/model_fp16.onnx 与外部权重 onnx/model_fp16.onnx_data` +
        `（或 fp32 布局 onnx/model.onnx + onnx/model.onnx_data）。\n` +
        `  可从 https://hf-mirror.com/onnx-community/laya-ONNX 手动下载并放到上述目录。`,
    );
  }

  const externalData: LayaExternalDataFile[] = externalDataNames(chosen.fileName, configRaw).map(
    (file) => ({ path: path.posix.basename(file), file }),
  );

  return {
    baseDir,
    dir,
    dtype: chosen.dtype,
    descriptor: chosen.descriptor,
    externalData,
    config: parseLayaConfig(configRaw),
  };
}

/** 与 laya 原始实现一致的选项文本渲染 */
function optionTexts(question: LayaChoiceQuestion): string[] {
  const descriptions = question.descriptions ?? {};
  return question.options.map((option) => {
    const description = descriptions[option];
    return description ? `${option}: ${description}` : option;
  });
}

/**
 * 按 laya 的 build_sequence 拼出一条问题序列（单序列）。
 * 纯函数，便于用假 tokenizer 测试；token 预算规则与 checkpoint 训练时保持一致。
 */
export function buildLayaSequence(params: {
  question: LayaChoiceQuestion;
  stateIds: number[];
  encode(text: string): number[];
  special: LayaSpecialTokens;
  config: Pick<LayaConfigSection, "headMaxLen" | "maxLen">;
  /** 默认不限制 state 独立预算，只受 maxLen 约束 */
  maxStateTokens?: number;
}): LayaSequence {
  const { question, stateIds, encode, special, config } = params;
  const { cls, sep, mask } = special;
  const maxLen = Math.max(8, Math.floor(config.maxLen));
  const headMaxLen = Math.max(16, Math.floor(config.headMaxLen));

  let options = optionTexts(question).map((text) => [
    mask,
    ...encode(` ${text}`).slice(0, MAX_OPTION_TOKENS),
  ]);
  const size = () => options.reduce((sum, option) => sum + option.length, 0);

  let budget = headMaxLen - size();
  if (budget < 16) {
    const per = Math.max(4, Math.floor((headMaxLen - 16) / Math.max(1, options.length)));
    options = options.map((option) => option.slice(0, per));
    budget = headMaxLen - size();
  }

  const head = encode(`${question.type} question: ${question.instructions}`).slice(
    0,
    Math.max(8, budget),
  );
  const ids: number[] = [cls, ...head, sep];
  const markers: number[] = [];
  for (const option of options) {
    markers.push(ids.length);
    ids.push(...option);
  }
  ids.push(sep);

  const room = Math.max(
    0,
    Math.min(params.maxStateTokens ?? maxLen, maxLen - ids.length - 1),
  );
  const kept = stateIds.slice(0, room);
  const inputIds = [...ids, ...kept, sep].slice(0, maxLen);
  const markerPositions = markers.filter((position) => position < maxLen);
  if (markerPositions.length < options.length) {
    throw new Error(`[router:laya] 路由问题与选项超出 ${maxLen} token 预算`);
  }

  return {
    inputIds,
    markerPositions,
    qtype: QTYPE_CHOICE,
    stateTokens: kept.length,
    stateTruncated: kept.length < stateIds.length,
  };
}

/** softmax 二选一：logits[0]=rag, logits[1]=direct（已按校准温度缩放） */
export function interpretRouteLogits(
  logits: number[],
  temperature: number,
): LayaRoutePrediction {
  if (logits.length < 2 || !Number.isFinite(logits[0]) || !Number.isFinite(logits[1])) {
    throw new Error(`[router:laya] 模型输出 logits 非法：${JSON.stringify(logits.slice(0, 2))}`);
  }
  const t = clampTemperature(temperature);
  const scaled = [logits[0]! / t, logits[1]! / t];
  const max = Math.max(...scaled);
  const exps = scaled.map((value) => Math.exp(value - max));
  const sum = exps[0]! + exps[1]!;
  const rag = exps[0]! / sum;
  const direct = exps[1]! / sum;
  return {
    decision: rag >= direct ? "rag" : "direct",
    probabilities: { rag, direct },
  };
}

function temperatureFor(config: LayaConfigSection, qtype: number, optionCount: number): number {
  const size = optionCount <= 2 ? "2" : optionCount <= 5 ? "3-5" : optionCount <= 10 ? "6-10" : "11+";
  const qtypeName = (["choice", "score", "noul"] as const)[qtype] ?? "choice";
  return clampTemperature(
    config.temperatureByOptions[`${qtypeName}:${size}`] ?? config.temperature[qtype] ?? 1,
  );
}

interface TfTokenizerLike {
  (text: string, options: { add_special_tokens: boolean }): {
    input_ids: { data: ArrayLike<number> | ArrayLike<bigint> };
  };
  config?: Record<string, unknown>;
}

interface TfModuleLike {
  env: { allowRemoteModels: boolean; allowLocalModels: boolean; localModelPath: string };
  AutoTokenizer: { from_pretrained(id: string): Promise<TfTokenizerLike> };
}

interface OrtTensorLike {
  readonly data: ArrayLike<number | bigint>;
}

interface OrtSessionLike {
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike | undefined>>;
}

interface OrtModuleLike {
  env: { wasm: { wasmPaths: string; numThreads: number } };
  Tensor: new (type: string, data: BigInt64Array | Uint8Array, dims: number[]) => OrtTensorLike;
  InferenceSession: {
    create(model: Uint8Array, options: Record<string, unknown>): Promise<OrtSessionLike>;
  };
}

/**
 * 为路由单独实例化一份 onnxruntime-web：用查询串绕开模块缓存，拿到独立的 env，
 * 从而开启多线程 WASM 又不会改掉 embed/onnx.ts 注入的单线程全局实例。
 * WASM 后端靠线程池并行矩阵乘：20 核机器上 8 线程可把单次推理从 ~4s 降到 ~0.7s。
 */
async function createRouterOrt(): Promise<OrtModuleLike> {
  const require = createRequire(import.meta.url);
  const tfEntry = require.resolve("@huggingface/transformers");
  const ortEntry = require.resolve("onnxruntime-web", { paths: [path.dirname(tfEntry)] });
  const ort = (await import(`${pathToFileURL(ortEntry).href}?router-laya`)) as OrtModuleLike;
  ort.env.wasm.wasmPaths = pathToFileURL(path.dirname(ortEntry) + path.sep).href;
  const cores = availableParallelism();
  ort.env.wasm.numThreads = Math.max(1, Math.min(MAX_WASM_THREADS, cores - 1));
  return ort;
}

/** 与 laya 原始实现一致的 tokenizer 包装：屏蔽 [MASK] 文本、可选逐词编码 */
function createEncoder(
  raw: (text: string) => number[],
  special: LayaSpecialTokens,
  splitWords: boolean,
): (text: string) => number[] {
  return (input) => {
    const text = input.split(special.maskText).join(" ");
    if (text === "") return [];
    if (!splitWords) return raw(text);
    const spaced = text.startsWith(" ") ? text : ` ${text}`;
    const ids: number[] = [];
    for (const piece of spaced.split(/(?= )/)) {
      const word = piece.slice(1);
      if (word === "") ids.push(special.space);
      else ids.push(...raw(word));
    }
    return ids;
  };
}

async function loadLayaRuntime(layout: LayaModelLayout): Promise<LayaRuntime> {
  const ort = await createRouterOrt();
  const threads = ort.env.wasm.numThreads;

  const tf = (await import("@huggingface/transformers")) as unknown as TfModuleLike;
  // 离线模式：只读本地目录，不触发任何下载（tokenizer 仍由 transformers.js 解析）
  tf.env.allowRemoteModels = false;
  tf.env.allowLocalModels = true;
  tf.env.localModelPath = layout.baseDir;

  console.log(
    `[router:laya] 加载本地模型 ${MODEL_ID}（WASM ${threads} 线程，${layout.descriptor}）…`,
  );
  const tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL_ID);

  // 模型图与外部权重（*_data）自行读入并显式传给 ORT Web。
  // 不能靠 transformers.js 的 AutoModel：其节点环境下不向 WASM 后端传 externalData，
  // ORT 会因缺少可挂载的外部权重而以 wasm 异常码失败。
  const readBytes = (relative: string): Uint8Array => {
    const buf = readFileSync(path.join(layout.dir, relative));
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  };
  let modelBuffer: Uint8Array;
  let externalData: Array<{ path: string; data: Uint8Array }>;
  try {
    modelBuffer = readBytes(layout.descriptor);
    externalData = layout.externalData.map((item) => ({
      path: item.path,
      data: readBytes(item.file),
    }));
  } catch (err) {
    throw new Error(
      `[router:laya] 读取模型文件失败：${layout.dir}（${err instanceof Error ? err.message : String(err)}）`,
    );
  }
  const session = await ort.InferenceSession.create(modelBuffer, {
    executionProviders: ["wasm"],
    ...(externalData.length > 0 ? { externalData } : {}),
    logSeverityLevel: 3,
  });

  const tokenizerConfig = tokenizer.config ?? {};
  const readString = (key: string, fallback: string): string =>
    typeof tokenizerConfig[key] === "string" ? (tokenizerConfig[key] as string) : fallback;
  const maskText = readString("mask_token", "[MASK]");
  const raw = (text: string): number[] => {
    const { input_ids } = tokenizer(text, { add_special_tokens: false });
    return Array.from(input_ids.data, Number);
  };
  const single = (text: string): number => {
    const ids = raw(text);
    if (ids.length !== 1) {
      throw new Error(`[router:laya] tokenizer 无法识别单 token：${JSON.stringify(text)}`);
    }
    return ids[0]!;
  };
  const special: LayaSpecialTokens = {
    cls: single(readString("cls_token", "[CLS]")),
    sep: single(readString("sep_token", "[SEP]")),
    mask: single(maskText),
    pad: single(readString("pad_token", "[PAD]")),
    maskText,
    space: raw(" ")[0] ?? 0,
  };
  const encode = createEncoder(raw, special, layout.config.splitWords);
  console.log(`[router:laya] 模型就绪（${layout.descriptor}）`);

  return {
    config: layout.config,
    special,
    encode,
    async run(seq: LayaSequence): Promise<number[]> {
      const length = seq.inputIds.length;
      const count = seq.markerPositions.length;
      const output = await session.run({
        input_ids: new ort.Tensor(
          "int64",
          BigInt64Array.from(seq.inputIds, BigInt),
          [1, length],
        ),
        attention_mask: new ort.Tensor(
          "int64",
          BigInt64Array.from(seq.inputIds, () => 1n),
          [1, length],
        ),
        marker_pos: new ort.Tensor(
          "int64",
          BigInt64Array.from(seq.markerPositions, BigInt),
          [1, count],
        ),
        marker_mask: new ort.Tensor(
          "bool",
          Uint8Array.from(seq.markerPositions, () => 1),
          [1, count],
        ),
        qtype: new ort.Tensor("int64", BigInt64Array.from([BigInt(seq.qtype)]), [1]),
      });
      const logits = output.logits;
      if (!logits) throw new Error("[router:laya] 模型输出缺少 logits");
      return Array.from(logits.data, Number).slice(0, count);
    },
  };
}

function defaultDeps(): LayaDeps {
  return {
    assertModelFiles: () => checkLayaModelFiles(),
    loadModel: (layout) => loadLayaRuntime(layout),
  };
}

/**
 * 创建 Laya 路由模型：懒加载单例（并发共享同一初始化 Promise，失败后允许重试）。
 * deps 可注入以便测试时不加载真实模型。
 */
export function createLayaRouter(deps?: Partial<LayaDeps>): LayaRouter {
  const resolved: LayaDeps = { ...defaultDeps(), ...deps };
  let pending: Promise<LayaRuntime> | null = null;

  function getRuntime(): Promise<LayaRuntime> {
    if (!pending) {
      pending = (async () => {
        const layout = resolved.assertModelFiles();
        return resolved.loadModel(layout);
      })().catch((err) => {
        pending = null;
        throw err;
      });
    }
    return pending;
  }

  return {
    name: `onnx:${MODEL_ID}`,

    async predict(question: string): Promise<LayaRoutePrediction> {
      const runtime = await getRuntime();
      const stateIds = runtime.encode(question);
      const seq = buildLayaSequence({
        question: ROUTE_QUESTION,
        stateIds,
        encode: runtime.encode,
        special: runtime.special,
        config: runtime.config,
      });
      const logits = await runtime.run(seq);
      const temperature = temperatureFor(runtime.config, seq.qtype, ROUTE_QUESTION.options.length);
      return interpretRouteLogits(logits, temperature);
    },
  };
}
