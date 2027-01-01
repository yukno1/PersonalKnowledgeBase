/**
 * 配置加载：从 data/config.json 读取，缺失项用默认值补齐。
 * API key 不硬编码，可由环境变量覆盖（见 applyEnvOverrides）。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileExists, projectPath } from "./paths";
import { resolveCloudBaseUrl, resolveOllamaBaseUrl } from "../../shared/provider-url";
import type { AppConfig } from "./types";

/**
 * 默认配置：应用默认用 onnx 本地语义模型（bge-small-zh-v1.5，512 维）。
 * 模型文件需用户手动放到 data/models/，首次向量化时懒加载；缺失会给出放置提示。
 * embedding 只支持 onnx（本地模型）与 cloud / ollama（API），无免模型哈希向量入口。
 */
export const DEFAULT_CONFIG: AppConfig = {
  engine: "llamaindex",
  embedding: {
    provider: "onnx",
    model: "Xenova/bge-small-zh-v1.5",
    dimension: 512,
    onnxBackend: "wasm",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
  },
  llm: {
    provider: "extractive",
    model: "extractive-v1",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
  },
  store: "orama",
  chunk: {
    strategy: "paragraph",
    size: 300,
    overlap: 80,
  },
  retrieve: {
    topK: 5,
    candidateK: 20,
    rrfK: 60,
    minScore: 0.0,
  },
  docs: {
    syncMode: "manual",
  },
};

/** 深度合并：用默认值补齐用户配置里缺失的字段 */
function merge<T>(base: T, override: Partial<T> | undefined): T {
  if (!override) return base;
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(override)) {
    const baseVal = (base as Record<string, unknown>)[key];
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      baseVal &&
      typeof baseVal === "object"
    ) {
      out[key] = merge(baseVal as Record<string, unknown>, value as Partial<Record<string, unknown>>);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as T;
}

/** 环境变量覆盖，优先级高于 config.json */
function applyEnvOverrides(config: AppConfig): AppConfig {
  const out = structuredClone(config);
  const env = process.env;
  if (env.EMBEDDING_PROVIDER) {
    const p = env.EMBEDDING_PROVIDER;
    if (p === "onnx" || p === "cloud" || p === "ollama") {
      out.embedding.provider = p;
    } else {
      console.warn(`[config] 忽略非法 EMBEDDING_PROVIDER=${p}，可选：onnx | cloud | ollama`);
    }
  }
  if (env.EMBEDDING_ONNX_BACKEND) {
    const b = env.EMBEDDING_ONNX_BACKEND;
    if (b === "wasm" || b === "node-cpu") {
      out.embedding.onnxBackend = b;
    } else {
      console.warn(`[config] 忽略非法 EMBEDDING_ONNX_BACKEND=${b}，可选：wasm | node-cpu`);
    }
  }
  if (env.EMBEDDING_MODEL) out.embedding.model = env.EMBEDDING_MODEL;
  if (env.EMBEDDING_DIMENSION) out.embedding.dimension = Number(env.EMBEDDING_DIMENSION);
  if (env.EMBEDDING_BASE_URL) out.embedding.baseUrl = env.EMBEDDING_BASE_URL;
  if (env.EMBEDDING_API_KEY) out.embedding.apiKey = env.EMBEDDING_API_KEY;

  if (env.LLM_PROVIDER) out.llm.provider = env.LLM_PROVIDER as AppConfig["llm"]["provider"];
  if (env.LLM_MODEL) out.llm.model = env.LLM_MODEL;
  if (env.LLM_BASE_URL) out.llm.baseUrl = env.LLM_BASE_URL;
  if (env.LLM_API_KEY) out.llm.apiKey = env.LLM_API_KEY;

  if (env.STORE) out.store = env.STORE as AppConfig["store"];
  if (env.ENGINE) {
    if (env.ENGINE === "llamaindex" || env.ENGINE === "handwritten") {
      out.engine = env.ENGINE;
    } else {
      console.warn(`[config] 忽略非法 ENGINE=${env.ENGINE}，可选：llamaindex | handwritten`);
    }
  }
  return out;
}

/** 只读取磁盘上的原始配置（不含默认值、不含 env 覆盖）；文件不存在/损坏返回空对象 */
export function readConfigFile(): Partial<AppConfig> {
  const configPath = projectPath("data/config.json");
  if (!fileExists(configPath)) return {};
  try {
    return JSON.parse(readFileSync(configPath, "utf8")) as Partial<AppConfig>;
  } catch (err) {
    console.warn("[config] 读取 config.json 失败，使用默认配置：", err);
    return {};
  }
}

/**
 * 数值安全约束：防止非法配置导致死循环或崩溃。
 * size=0 会让分块 `i += size` 无限循环；dimension=0 产生空向量；overlap≥size 破坏滑窗。
 */
function clampPositive(config: AppConfig): AppConfig {
  const size = Math.max(1, Math.floor(config.chunk.size) || DEFAULT_CONFIG.chunk.size);
  const overlap = Math.min(size - 1, Math.max(0, Math.floor(config.chunk.overlap) || 0));
  const provider =
    config.embedding.provider === "onnx" ||
    config.embedding.provider === "cloud" ||
    config.embedding.provider === "ollama"
      ? config.embedding.provider
      : DEFAULT_CONFIG.embedding.provider;
  if (provider !== config.embedding.provider) {
    console.warn(`[config] 忽略非法 embedding.provider=${String(config.embedding.provider)}，使用 ${provider}`);
  }
  const onnxBackend =
    config.embedding.onnxBackend === "wasm" || config.embedding.onnxBackend === "node-cpu"
      ? config.embedding.onnxBackend
      : DEFAULT_CONFIG.embedding.onnxBackend;
  if (onnxBackend !== config.embedding.onnxBackend) {
    console.warn(
      `[config] 忽略非法 embedding.onnxBackend=${String(config.embedding.onnxBackend)}，使用 ${onnxBackend}`,
    );
  }
  const resolveBaseUrl = (p: string, baseUrl: string | undefined) =>
    p === "ollama" ? resolveOllamaBaseUrl(baseUrl) : p === "cloud" ? resolveCloudBaseUrl(baseUrl) : baseUrl;
  return {
    ...config,
    engine: config.engine === "llamaindex" || config.engine === "handwritten" ? config.engine : DEFAULT_CONFIG.engine,
    docs: {
      syncMode: config.docs?.syncMode === "auto" ? "auto" : "manual",
    },
    embedding: {
      ...config.embedding,
      provider,
      onnxBackend,
      baseUrl: resolveBaseUrl(provider, config.embedding.baseUrl),
      dimension: Math.max(1, Math.floor(config.embedding.dimension) || DEFAULT_CONFIG.embedding.dimension),
    },
    llm: {
      ...config.llm,
      baseUrl: resolveBaseUrl(config.llm.provider, config.llm.baseUrl) ?? config.llm.baseUrl,
    },
    chunk: { ...config.chunk, size, overlap },
  };
}

/** 读取配置；文件不存在时返回默认配置（不自动写入，避免污染） */
export function loadConfig(): AppConfig {
  return clampPositive(applyEnvOverrides(merge(DEFAULT_CONFIG, readConfigFile())));
}

/**
 * 保存配置（供 UI 的 Settings 使用）。
 * 安全：若 apiKey 来自环境变量，则不落盘——env 是密钥的唯一来源，写盘会泄密。
 */
export function saveConfig(config: AppConfig): void {
  const toSave = structuredClone(config);
  if (process.env.EMBEDDING_API_KEY) toSave.embedding.apiKey = "";
  if (process.env.LLM_API_KEY) toSave.llm.apiKey = "";
  const configPath = projectPath("data/config.json");
  mkdirSync(path.dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(toSave, null, 2) + "\n", "utf8");
}
