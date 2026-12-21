/**
 * 对比实验：同一问题、同一批已入库 chunk，分别用 local（哈希假向量）与
 * onnx（真实语义向量）在内存里重算向量、各自 top-k，观察召回差异。
 *
 * 为什么"重算"而不是直接用生产索引？
 *  - 生产索引里存的是当前 provider 算出的向量，无法同时代表两路；
 *  - 两路维度不同（local 384 / onnx 512），不能共存于一个向量索引；
 *  - 内存重算不动生产索引，是纯只读的学习实验。
 */
import type { AppConfig, Chunk, CompareResult, CompareSide } from "./types";
import { createLocalProvider } from "./embed/local";
import { createOnnxProvider } from "./embed/onnx";
import { cosineSimilarity } from "./retrieve/hybrid";

/** local 哈希向量维度：与配置无关，固定值（见 local.ts 的用法） */
const LOCAL_DIMENSION = 384;
/** 对比页固定的 onnx 模型：不跟随当前配置，保证两路语义明确 */
const ONNX_MODEL = "Xenova/bge-small-zh-v1.5";
const ONNX_DIMENSION = 512;

export interface CompareOptions {
  /** 每路展示的 top-k 条数 */
  k?: number;
  /** 可注入 onnx provider（测试用），默认真实创建 */
  onnxProviderFactory?: (config: AppConfig) => ReturnType<typeof createOnnxProvider>;
}

/**
 * 对某一路 provider 计算 top-k。
 * 返回 CompareSide；失败时 ok=false 且带错误信息，不抛出（让另一路照常展示）。
 */
async function computeSide(
  provider: ReturnType<typeof createOnnxProvider>,
  chunks: Chunk[],
  question: string,
  k: number,
): Promise<Omit<CompareSide, "hits"> & { hits: Array<{ chunkId: string; text: string; title: string; url: string; score: number; inBoth: boolean }> }> {
  try {
    // 文本 + 问题一起批量向量化，保证同一向量空间
    const vectors = await provider.embed([...chunks.map((c) => c.text), question]);
    const queryVec = vectors[vectors.length - 1]!;
    const scored = chunks.map((c, i) => ({
      chunkId: c.id,
      text: c.text,
      title: c.title,
      url: c.url,
      score: cosineSimilarity(vectors[i]!, queryVec),
      inBoth: false,
    }));
    scored.sort((a, b) => b.score - a.score);
    return { provider: provider.name, dimension: provider.dimension, ok: true, hits: scored.slice(0, k) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { provider: provider.name, dimension: provider.dimension, ok: false, error: message, hits: [] };
  }
}

/** 执行双路召回对比 */
export async function compareRetrieval(
  config: AppConfig,
  question: string,
  chunks: Chunk[],
  options: CompareOptions = {},
): Promise<CompareResult> {
  const k = Math.max(1, options.k ?? 10);

  if (chunks.length === 0) {
    const empty = (provider: string, dimension: number): CompareSide => ({
      provider, dimension, ok: true, hits: [],
    });
    return {
      question,
      chunkCount: 0,
      local: empty("local", LOCAL_DIMENSION),
      onnx: empty("onnx", ONNX_DIMENSION),
    };
  }

  const localProvider = createLocalProvider(LOCAL_DIMENSION);
  const onnxEmbeddingConfig = {
    ...config.embedding,
    provider: "onnx" as const,
    model: ONNX_MODEL,
    dimension: ONNX_DIMENSION,
  };
  const onnxProvider = options.onnxProviderFactory
    ? options.onnxProviderFactory(config)
    : createOnnxProvider(onnxEmbeddingConfig);

  const [local, onnx] = await Promise.all([
    computeSide(localProvider, chunks, question, k),
    computeSide(onnxProvider, chunks, question, k),
  ]);

  // 标记两路都召回到的 chunk（按 chunkId 交集）
  const localIds = new Set(local.hits.map((h) => h.chunkId));
  const onnxIds = new Set(onnx.hits.map((h) => h.chunkId));
  for (const h of local.hits) h.inBoth = onnxIds.has(h.chunkId);
  for (const h of onnx.hits) h.inBoth = localIds.has(h.chunkId);

  return { question, chunkCount: chunks.length, local, onnx };
}
