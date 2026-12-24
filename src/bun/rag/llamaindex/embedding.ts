/**
 * LlamaIndex BaseEmbedding 适配器：把项目的 EmbeddingProvider 接入 LlamaIndex。
 *
 * 关键约束（与 embed/onnx.ts 配合）：
 *  1. provider 必须懒创建——onnx.ts 在 createOnnxProvider 里先注入 onnxruntime-web
 *     到 globalThis，再动态 import @huggingface/transformers；模块顶层 import 会打乱顺序，
 *     在 Bun 下触发 native onnxruntime-node 的 segfault。
 *  2. 覆写 getTextEmbeddings 批量委托，避免 BaseEmbedding 默认逐条调用导致 ONNX 重复推理。
 */
import { BaseEmbedding } from "llamaindex";
import type { AppConfig, EmbeddingProvider } from "../types";
import { createEmbeddingProvider } from "../embed/provider";

export class OnnxEmbeddingAdapter extends BaseEmbedding {
  readonly dimension: number;
  private providerPromise?: Promise<EmbeddingProvider>;

  constructor(private readonly config: AppConfig, provider?: EmbeddingProvider) {
    super();
    this.dimension = config.embedding.dimension;
    this.embedInfo = { dimensions: this.dimension };
    if (provider) this.providerPromise = Promise.resolve(provider);
  }

  private getProvider(): Promise<EmbeddingProvider> {
    return (this.providerPromise ??= Promise.resolve().then(() => createEmbeddingProvider(this.config)));
  }

  async getTextEmbedding(text: string): Promise<number[]> {
    const vectors = await (await this.getProvider()).embed([text]);
    const vector = vectors[0];
    if (!vector) throw new Error("[llamaindex] embedding 未返回向量");
    return vector;
  }

  override getTextEmbeddings = async (texts: string[]): Promise<number[][]> => {
    if (texts.length === 0) return [];
    return (await this.getProvider()).embed(texts);
  };
}
