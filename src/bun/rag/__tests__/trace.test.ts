import { describe, expect, test } from "bun:test";
import { createTracer } from "../trace";
import { createHybridRetriever } from "../retrieve/hybrid";
import { DEFAULT_CONFIG } from "../config";
import type { SearchHit, TraceStep, VectorStore } from "../types";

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

describe("RAG 执行轨迹收集器", () => {
  test("running → done 保留首条元信息并补上耗时", () => {
    const pushed: TraceStep[] = [];
    const tracer = createTracer((s) => pushed.push(s));
    tracer.start("embedding", "embedding", "问题向量化", "onnx · 512 维", "embed", {
      dimension: 512,
    });
    tracer.finish("embedding", "已生成 512 维查询向量");
    expect(pushed.length).toBe(2);
    expect(pushed[0]!.status).toBe("running");
    expect(pushed[1]!.status).toBe("done");
    expect(pushed[1]!.tool).toBe("embed");
    expect(pushed[1]!.meta?.dimension).toBe(512);
    expect(pushed[1]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(tracer.steps).toEqual(pushed);
  });

  test("fail 标记失败步骤与耗时", () => {
    const tracer = createTracer();
    tracer.start("generation", "generation", "生成回答", "extractive", "llm.chat");
    tracer.fail("generation", "模型不可用");
    const last = tracer.steps.at(-1)!;
    expect(last.status).toBe("error");
    expect(last.detail).toBe("模型不可用");
    expect(last.tool).toBe("llm.chat");
    expect(last.durationMs).toBeGreaterThanOrEqual(0);
  });

  test("混合检索发出两路工具调用与 RRF 融合步骤", async () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.retrieve = { topK: 2, candidateK: 10, rrfK: 60, minScore: 0.5 };
    const steps: TraceStep[] = [];
    const retriever = createHybridRetriever(makeFakeStore(["a", "b"], ["b", "c"]), config);
    await retriever.retrieve("q", [1, 0, 0], (s) => steps.push(s));

    const ids = [...new Set(steps.map((s) => s.id))];
    expect(ids).toEqual(["tool.vectorSearch", "tool.fullTextSearch", "reasoning.rrf"]);
    const vectorDone = steps.find((s) => s.id === "tool.vectorSearch" && s.status === "done")!;
    const textDone = steps.find((s) => s.id === "tool.fullTextSearch" && s.status === "done")!;
    const rrfDone = steps.find((s) => s.id === "reasoning.rrf" && s.status === "done")!;
    expect(vectorDone.meta?.hits).toBe(2);
    expect(vectorDone.meta?.filtered).toBe(2);
    expect(textDone.meta?.hits).toBe(2);
    expect(rrfDone.meta?.output).toBe(2);
  });
});
