/**
 * 云端 Embedding：走 OpenAI 兼容的 /embeddings 接口。
 * 只要服务商兼容该格式（OpenAI / DeepSeek / 通义等），改 baseUrl + model 即可。
 */
import { resolveCloudBaseUrl } from "../../../shared/provider-url";
import type { AppConfig, EmbeddingProvider } from "../types";

type EmbeddingConfig = AppConfig["embedding"];

export function createCloudProvider(config: EmbeddingConfig): EmbeddingProvider {
  const baseUrl = resolveCloudBaseUrl(config.baseUrl);
  const apiKey = config.apiKey ?? process.env.OPENAI_API_KEY ?? "";

  return {
    name: `cloud:${config.model}`,
    dimension: config.dimension,
    async embed(texts: string[]): Promise<number[][]> {
      if (!apiKey) {
        throw new Error("[embed:cloud] 缺少 apiKey，请在 config.json 或环境变量 EMBEDDING_API_KEY 配置");
      }
      const res = await fetch(`${baseUrl}/embeddings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: config.model, input: texts }),
      });
      if (!res.ok) {
        throw new Error(`[embed:cloud] HTTP ${res.status}: ${await res.text()}`);
      }
      const data = (await res.json()) as {
        data: Array<{ embedding: number[]; index: number }>;
      };
      // 按 index 还原顺序（API 理论上按顺序返回，但显式排序更稳妥）
      const vectors = data.data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
      if (vectors.length !== texts.length) {
        throw new Error(`[embed:cloud] 返回数量 ${vectors.length} ≠ 输入 ${texts.length}`);
      }
      for (const v of vectors) {
        if (v.length !== config.dimension) {
          throw new Error(`[embed:cloud] 向量维度 ${v.length} ≠ 配置的 ${config.dimension}`);
        }
      }
      return vectors;
    },
  };
}
