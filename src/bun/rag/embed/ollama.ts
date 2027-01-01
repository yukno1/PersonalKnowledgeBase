/**
 * 本地 Ollama Embedding：走 /api/embed（新）或 /api/embeddings（旧）。
 * 免费、离线，但维度取决于模型（如 nomic-embed-text 为 768 维），
 * 切换模型/维度后需重建索引。
 */
import { resolveOllamaBaseUrl } from "../../../shared/provider-url";
import type { AppConfig, EmbeddingProvider } from "../types";

type EmbeddingConfig = AppConfig["embedding"];

export function createOllamaProvider(config: EmbeddingConfig): EmbeddingProvider {
  const baseUrl = resolveOllamaBaseUrl(config.baseUrl);
  const model = config.model || "nomic-embed-text";

  return {
    name: `ollama:${model}`,
    dimension: config.dimension,
    async embed(texts: string[]): Promise<number[][]> {
      // Ollama 的 /api/embed 支持一次传多条文本
      const res = await fetch(`${baseUrl}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, input: texts }),
      });
      if (res.ok) {
        const data = (await res.json()) as { embeddings: number[][] };
        if (data.embeddings.length !== texts.length) {
          throw new Error(`[embed:ollama] 返回数量 ${data.embeddings.length} ≠ 输入 ${texts.length}`);
        }
        for (const v of data.embeddings) {
          if (v.length !== config.dimension) {
            throw new Error(`[embed:ollama] 向量维度 ${v.length} ≠ 配置的 ${config.dimension}`);
          }
        }
        return data.embeddings;
      }
      // 兼容旧版：逐条调用 /api/embeddings
      const fallback: number[][] = [];
      for (const text of texts) {
        const r = await fetch(`${baseUrl}/api/embeddings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, prompt: text }),
        });
        if (!r.ok) throw new Error(`[embed:ollama] HTTP ${r.status}: ${await r.text()}`);
        const item = (await r.json()) as { embedding: number[] };
        fallback.push(item.embedding);
      }
      return fallback;
    },
  };
}
