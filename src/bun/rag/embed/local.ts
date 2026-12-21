/**
 * 本地确定性 Embedding（学习用，无需任何 API key）。
 *
 * 原理：用 token 的哈希把文本"投进"一个固定维度的向量桶（bag-of-words hashing）。
 * 相似文本共享更多 token → 向量更接近（余弦相似度更高）。
 *
 * 注意：这不是真正的语义 embedding（不懂同义词、上下文），
 * 但它让你在没有 API key 的情况下完整跑通"切分→向量化→检索→问答"链路，
 * 并且能直观看到"向量检索本质就是比相似度"。生产环境请换 cloud/ollama。
 */
import type { EmbeddingProvider } from "../types";

/** 简单字符串哈希（FNV-1a 变体），输出非负整数 */
function hashToken(token: string): number {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 极简分词：小写化，抽出字母数字与 CJK 单字/词 */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  // 英文/数字词
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  tokens.push(...words);
  // 中文：逐字（学习场景足够，避免引入分词依赖）
  const cjk = text.match(/[\u4e00-\u9fff]/g) ?? [];
  tokens.push(...cjk);
  return tokens;
}

/** L2 归一化：让余弦相似度 = 向量点积 */
function normalize(vec: number[]): number[] {
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export function createLocalProvider(dimension: number): EmbeddingProvider {
  return {
    name: "local-hash",
    dimension,
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((text) => {
        const vec = new Array<number>(dimension).fill(0);
        const tokens = tokenize(text);
        for (const token of tokens) {
          const h = hashToken(token);
          // 一个 token 投两个桶，符号由第二个哈希位决定，降低冲突
          const idx1 = h % dimension;
          const sign = (h >>> 16) % 2 === 0 ? 1 : -1;
          vec[idx1] = vec[idx1]! + sign;
          const idx2 = (h >>> 8) % dimension;
          if (idx2 !== idx1) vec[idx2] = vec[idx2]! - sign;
        }
        return normalize(vec);
      });
    },
  };
}
