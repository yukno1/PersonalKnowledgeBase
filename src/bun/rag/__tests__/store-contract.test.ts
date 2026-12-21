/**
 * VectorStore 契约测试：同一组用例可跑任意实现。
 * 这是保证"可切换"的关键——未来手写 SQLite 实现后，把 createStore 换成它，
 * 这组测试必须全部通过，才说明行为与 Orama 一致。
 *
 * 隔离：索引写在临时目录，绝不碰生产 data/kb.orama——跑测试不会销毁用户知识库。
 */
import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOramaStore } from "../store/orama-store";
import { DEFAULT_CONFIG } from "../config";
import type { StoredChunk, VectorStore } from "../types";

let tempDir: string;
let indexFile: string;

beforeAll(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), "rag-orama-contract-"));
  indexFile = path.join(tempDir, "kb.orama");
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function makeStore(): VectorStore {
  const config = structuredClone(DEFAULT_CONFIG);
  config.embedding.dimension = 4;
  return createOramaStore(config, { indexFile });
}

/** 构造一个正交基向量，便于验证向量检索顺序 */
function makeChunks(n: number): StoredChunk[] {
  return Array.from({ length: n }, (_, i) => {
    const embedding = new Array(4).fill(0);
    embedding[i % 4] = 1;
    return {
      id: `c${i}`,
      documentId: i < 2 ? "d1" : "d2",
      index: i,
      text: `alpha beta gamma delta ${i}`,
      title: `标题 ${i}`,
      url: `https://example.com/${i}`,
      embedding,
    };
  });
}

describe("VectorStore 契约 · Orama", () => {
  test("upsert → stats 反映文档/块数", async () => {
    const store = makeStore();
    await store.clear();
    await store.upsert(makeChunks(4));
    const stats = await store.stats();
    expect(stats.chunks).toBe(4);
    expect(stats.documents).toBe(2);
    expect(stats.dimension).toBe(4);
    await store.close();
  });

  test("向量检索返回 top-k 且带 source=vector", async () => {
    const store = makeStore();
    await store.clear();
    await store.upsert(makeChunks(4));
    const hits = await store.vectorSearch([1, 0, 0, 0], 2);
    expect(hits.length).toBe(2);
    expect(hits[0]!.source).toBe("vector");
    expect(hits[0]!.score).toBeGreaterThanOrEqual(hits[1]!.score);
    await store.close();
  });

  test("全文检索命中关键词", async () => {
    const store = makeStore();
    await store.clear();
    await store.upsert(makeChunks(3));
    const hits = await store.fullTextSearch("alpha", 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.source).toBe("fulltext");
    await store.close();
  });

  test("deleteByDocument 只删指定文档", async () => {
    const store = makeStore();
    await store.clear();
    await store.upsert(makeChunks(4));
    await store.deleteByDocument("d1");
    const stats = await store.stats();
    expect(stats.documents).toBe(1);
    expect(stats.chunks).toBe(2);
    const chunks = await store.listChunks();
    expect(chunks.every((c) => c.documentId !== "d1")).toBe(true);
    await store.close();
  });

  test("clear 清空索引", async () => {
    const store = makeStore();
    await store.upsert(makeChunks(2));
    await store.clear();
    const stats = await store.stats();
    expect(stats.chunks).toBe(0);
    expect(stats.documents).toBe(0);
    await store.close();
  });
});
