/**
 * 混合检索 + 手写 RRF（Reciprocal Rank Fusion）—— 本项目最值得读的文件之一。
 *
 * 为什么需要融合？
 *  - 向量检索懂语义，但说不出"精确关键词"；
 *  - BM25 全文检索懂精确词，但不懂同义；
 *  - RRF 不比较两种分数的绝对大小（它们量纲不同），只看"各自排第几名"：
 *        RRF(d) = Σ  1 / (k + rank(d))
 *    其中 k 是常数（通常 60），遍历每个检索器。
 *  一个文档在两路都靠前 → 总分高；只在一路靠前 → 总分中等。
 */
import type { AppConfig, RetrievedResult, SearchHit, TraceStep, VectorStore } from "../types";
import type { TraceCallback } from "../trace";

/** 余弦相似度：手写版本，供学习/测试对照（Orama 内部也做类似计算） */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error(`[cosine] 维度不一致 ${a.length} vs ${b.length}`);
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** 把单路召回结果转成"chunkId → 名次"的映射（1-based） */
function rankMap(hits: SearchHit[]): Map<string, number> {
  const map = new Map<string, number>();
  hits.forEach((hit, i) => {
    if (!map.has(hit.chunkId)) map.set(hit.chunkId, i + 1);
  });
  return map;
}

export interface HybridRetriever {
  /** 检索：embedding + 关键词 → 融合后的 top-k；onStep 用于上报真实工具调用轨迹 */
  retrieve(
    query: string,
    queryEmbedding: number[],
    onStep?: TraceCallback,
  ): Promise<RetrievedResult[]>;
}

export function createHybridRetriever(store: VectorStore, config: AppConfig): HybridRetriever {
  const { candidateK, topK, rrfK, minScore } = config.retrieve;

  return {
    async retrieve(query: string, queryEmbedding: number[], onStep?: TraceCallback): Promise<RetrievedResult[]> {
      const emit = (step: TraceStep) => onStep?.(step);
      const vectorStart = performance.now();
      const textStart = performance.now();
      emit({
        id: "tool.vectorSearch",
        kind: "tool",
        tool: "vectorSearch",
        title: "向量检索",
        detail: `以查询向量召回 Top ${candidateK} 候选`,
        status: "running",
        meta: { candidateK, minScore },
      });
      emit({
        id: "tool.fullTextSearch",
        kind: "tool",
        tool: "fullTextSearch",
        title: "全文检索 (BM25)",
        detail: `按关键词召回 Top ${candidateK} 候选`,
        status: "running",
        meta: { candidateK, queryLength: query.length },
      });

      // 1) 两路并行召回（各自取候选集）
      const [vectorHits, textHits] = await Promise.all([
        store.vectorSearch(queryEmbedding, candidateK),
        store.fullTextSearch(query, candidateK),
      ]);

      // 2) 归一化向量相似度到 [0,1] 并过滤低分（Orama 的向量 score 已是相似度）
      const filteredVector = vectorHits.filter((h) => h.score >= minScore);
      emit({
        id: "tool.vectorSearch",
        kind: "tool",
        tool: "vectorSearch",
        title: "向量检索",
        detail: `召回 ${vectorHits.length} 条，相似度 ≥ ${minScore} 过滤后 ${filteredVector.length} 条`,
        status: "done",
        durationMs: Math.max(0, Math.round(performance.now() - vectorStart)),
        meta: { candidateK, minScore, hits: vectorHits.length, filtered: filteredVector.length },
      });
      emit({
        id: "tool.fullTextSearch",
        kind: "tool",
        tool: "fullTextSearch",
        title: "全文检索 (BM25)",
        detail: `召回 ${textHits.length} 条候选`,
        status: "done",
        durationMs: Math.max(0, Math.round(performance.now() - textStart)),
        meta: { candidateK, hits: textHits.length },
      });

      const fusionStart = performance.now();
      emit({
        id: "reasoning.rrf",
        kind: "reasoning",
        title: "RRF 融合排序",
        detail: `按名次融合两路结果（k=${rrfK}），取 Top ${topK}`,
        status: "running",
        meta: { rrfK, topK },
      });

      // 3) 建立名次映射
      const vRank = rankMap(filteredVector);
      const tRank = rankMap(textHits);

      // 4) 收集所有候选 chunk，按 RRF 累加分数
      const hitById = new Map<string, SearchHit>();
      for (const h of [...filteredVector, ...textHits]) {
        if (!hitById.has(h.chunkId)) hitById.set(h.chunkId, h);
      }

      const scores = new Map<string, number>();
      for (const id of hitById.keys()) {
        let s = 0;
        const vr = vRank.get(id);
        const tr = tRank.get(id);
        if (vr !== undefined) s += 1 / (rrfK + vr);
        if (tr !== undefined) s += 1 / (rrfK + tr);
        scores.set(id, s);
      }

      // 5) 按 RRF 分数降序，取 top-k
      const ranked = [...scores.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, topK);

      emit({
        id: "reasoning.rrf",
        kind: "reasoning",
        title: "RRF 融合排序",
        detail: `合并 ${hitById.size} 个候选，输出 Top ${ranked.length}`,
        status: "done",
        durationMs: Math.max(0, Math.round(performance.now() - fusionStart)),
        meta: { rrfK, topK, candidates: hitById.size, output: ranked.length },
      });

      console.log(`[hybrid] 向量候选=${filteredVector.length} 全文候选=${textHits.length} 融合后=${ranked.length}`);

      return ranked.map(([id, rrfScore]) => {
        const hit = hitById.get(id)!;
        return {
          chunk: {
            id: hit.chunkId,
            documentId: hit.documentId,
            index: hit.index,
            text: hit.text,
            url: hit.url,
            title: hit.title,
          },
          rrfScore,
          vectorRank: vRank.get(id),
          fulltextRank: tRank.get(id),
        };
      });
    },
  };
}
