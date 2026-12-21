/**
 * 轻量评估模块：让"效果好不好"可观测。
 *  - 命中率：仅当提供人工标注的相关 chunkId 时才有意义；无标注则为 null（不伪造）。
 *  - topScore：top1 的 RRF 融合分，无标注时作为检索强度的唯一可信信号。
 *  - 溯源：答案里是否真的引用了 [编号]，引用编号是否在有效范围内；
 *  - grounded：至少引用一条来源（防幻觉的粗略信号）。
 */
import type { EvaluationResult, RetrievedResult } from "../types";
import { extractCitations } from "../generate/prompt";

export interface EvaluateInput {
  question: string;
  answer: string;
  retrieved: RetrievedResult[];
  /** 人工标注的相关 chunkId；提供后才计算命中率，否则 hitRate=null */
  relevantChunkIds?: string[];
}

/** 评估一次问答 */
export function evaluateAnswer(input: EvaluateInput): EvaluationResult {
  const { answer, retrieved, relevantChunkIds } = input;
  const citations = extractCitations(answer);
  const validRange = retrieved.length > 0;
  const grounded = citations.some((n) => n >= 1 && n <= retrieved.length);

  // 命中率：无人工标注时诚实返回 null，不再用恒真的启发式冒充 100%
  let hitRate: number | null = null;
  if (relevantChunkIds && relevantChunkIds.length > 0) {
    const relevantSet = new Set(relevantChunkIds);
    const hits = retrieved.filter((r) => relevantSet.has(r.chunk.id)).length;
    hitRate = round(hits / relevantChunkIds.length);
  }

  return {
    hitRate,
    topScore: retrieved.length ? round(retrieved[0]!.rrfScore) : 0,
    citedSources: citations,
    grounded: validRange && grounded,
    retrievedCount: retrieved.length,
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
