import { describe, expect, test } from "bun:test";
import { createHybridRetriever } from "../retrieve/hybrid";
import { DEFAULT_CONFIG } from "../config";
import type { SearchHit, VectorStore } from "../types";

/** 内存假 store：按预置的向量/全文顺序返回，用于确定性地验证 RRF */
function makeFakeStore(vectorOrder: string[], textOrder: string[]): VectorStore {
  const hit = (id: string, source: SearchHit["source"], score: number): SearchHit => ({
    chunkId: id,
    documentId: "d1",
    index: 0,
    text: `text of ${id}`,
    url: "u",
    title: "t",
    score,
    source,
  });
  return {
    name: "fake",
    async upsert() {},
    async vectorSearch(_q, k) {
      return vectorOrder.slice(0, k).map((id, i) => hit(id, "vector", 1 - i * 0.1));
    },
    async fullTextSearch(_q, k) {
      return textOrder.slice(0, k).map((id, i) => hit(id, "fulltext", 10 - i));
    },
    async deleteByDocument() {},
    async clear() {},
    async stats() { return { documents: 1, chunks: 0, dimension: 3 }; },
    async listChunks() { return []; },
    async close() {},
  };
}

describe("hybrid RRF 融合", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  config.retrieve = { topK: 5, candidateK: 20, rrfK: 60, minScore: 0 };

  test("两路都靠前的文档排第一", async () => {
    // c1 在向量第1、全文第1 → 分数最高
    const store = makeFakeStore(["c1", "c2", "c3"], ["c1", "c3", "c2"]);
    const retriever = createHybridRetriever(store, config);
    const results = await retriever.retrieve("q", [1, 0, 0]);
    expect(results[0]!.chunk.id).toBe("c1");
    expect(results[0]!.vectorRank).toBe(1);
    expect(results[0]!.fulltextRank).toBe(1);
  });

  test("只在一路出现的文档也有分数", async () => {
    const store = makeFakeStore(["a", "b"], ["x", "y"]);
    const retriever = createHybridRetriever(store, config);
    const results = await retriever.retrieve("q", [1, 0, 0]);
    expect(results.length).toBe(4);
    const a = results.find((r) => r.chunk.id === "a")!;
    expect(a.rrfScore).toBeCloseTo(1 / 61, 6); // 1/(60+1)
    expect(a.fulltextRank).toBeUndefined();
  });

  test("topK 限制返回数量", async () => {
    const config2 = structuredClone(config);
    config2.retrieve.topK = 2;
    const store = makeFakeStore(["a", "b", "c"], ["d", "e", "f"]);
    const retriever = createHybridRetriever(store, config2);
    const results = await retriever.retrieve("q", [1, 0, 0]);
    expect(results.length).toBe(2);
  });
});
