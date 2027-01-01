import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  Document as LiDocument,
  MetadataMode,
  Settings,
  TextNode,
  VectorStoreIndex,
  VectorStoreQueryMode,
} from "llamaindex";
import type { BaseEmbedding } from "llamaindex";
import { DEFAULT_CONFIG, loadConfig } from "../config";
import { createEnginePipeline } from "../engine";
import { chunkDocument } from "../chunk/chunker";
import { makeDocumentStub } from "../ingest/fetcher";
import { createOramaStore } from "../store/orama-store";
import { projectPath } from "../paths";
import type { EmbeddingProvider, SearchHit, StoredChunk, VectorStore } from "../types";
import { OnnxEmbeddingAdapter } from "../llamaindex/embedding";
import { HandwrittenChunkNodeParser } from "../llamaindex/node-parser";
import { LlamaIndexVectorStoreBridge } from "../llamaindex/vector-store";
import { createLlamaIndexPipeline } from "../llamaindex/pipeline";

/** 内存假 store：记录 upsert/delete 并确定性返回 SearchHit，不碰生产索引 */
function makeFakeStore(): VectorStore & {
  upserted: StoredChunk[];
  deleted: string[];
} {
  const upserted: StoredChunk[] = [],
    deleted: string[] = [];
  const hit = (id: string, source: SearchHit["source"], score: number): SearchHit => ({
    chunkId: id,
    documentId: "d1",
    index: 0,
    text: `text of ${id}`,
    url: "https://example.com/a",
    title: "标题",
    score,
    source,
  });
  return {
    name: "fake",
    upserted,
    deleted,
    async upsert(chunks) {
      upserted.push(...chunks);
    },
    async vectorSearch(_q, k) {
      return [hit("d1:0", "vector", 0.9), hit("d1:1", "vector", 0.7)].slice(0, k);
    },
    async fullTextSearch(_q, k) {
      return [hit("d1:1", "fulltext", 12), hit("d1:0", "fulltext", 8)].slice(0, k);
    },
    async deleteByDocument(docId) {
      deleted.push(docId);
    },
    async clear() {},
    async stats() {
      return { documents: 1, chunks: upserted.length, dimension: 3 };
    },
    async listChunks() {
      return upserted.map(({ embedding: _e, ...c }) => c);
    },
    async close() {},
  };
}

const fakeEmbedding: EmbeddingProvider = {
  name: "fake-embed",
  dimension: 3,
  embed: async (texts) => texts.map((t, i) => [t.length, i + 1, 0.5]),
};

describe("LlamaIndex 适配层", () => {
  test("NodeParser 复用 chunkDocument，产出稳定 chunk ID 与溯源 metadata", async () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const parser = new HandwrittenChunkNodeParser(config.chunk);
    const doc = makeDocumentStub("https://example.com/li", "标题", "第一段正文内容，足够长以形成分块。\n\n第二段正文内容，同样足够长以形成分块。");
    const liDoc = new LiDocument({
      id_: doc.id,
      text: doc.content,
      metadata: { documentId: doc.id, url: doc.url, title: doc.title },
    });
    const nodes = await parser.getNodesFromDocuments([liDoc]);
    const expected = chunkDocument(doc, config.chunk);

    expect(nodes.map((n) => n.id_)).toEqual(expected.map((c) => c.id));
    expect(nodes.map((n) => n.getContent(MetadataMode.NONE))).toEqual(expected.map((c) => c.text));
    expect(nodes[0]!.metadata).toMatchObject({
      documentId: doc.id,
      index: 0,
      url: doc.url,
      title: doc.title,
    });
  });

  test("OnnxEmbeddingAdapter 批量委托 EmbeddingProvider 并记录维度", async () => {
    const calls: string[][] = [];
    const adapter = new OnnxEmbeddingAdapter(structuredClone(DEFAULT_CONFIG), {
      ...fakeEmbedding,
      embed: async (texts) => {
        calls.push(texts);
        return fakeEmbedding.embed(texts);
      },
    });
    expect(adapter.embedInfo?.dimensions).toBe(DEFAULT_CONFIG.embedding.dimension);
    expect(await adapter.getTextEmbedding("你好")).toEqual([2, 1, 0.5]);
    expect(await adapter.getTextEmbeddings(["a", "bb"])).toEqual([
      [1, 1, 0.5],
      [2, 2, 0.5],
    ]);
    expect(calls).toEqual([["你好"], ["a", "bb"]]);
    expect(await adapter.getTextEmbeddings([])).toEqual([]);
  });

  test("BaseVectorStore 桥接双向映射 add/delete/query，HYBRID 明确报错", async () => {
    const store = makeFakeStore();
    const embed = new OnnxEmbeddingAdapter(structuredClone(DEFAULT_CONFIG), fakeEmbedding);
    const bridge = new LlamaIndexVectorStoreBridge(store, embed);
    expect(bridge.storesText).toBe(true);
    expect(bridge.client()).toBe(store);

    const node = new TextNode({
      id_: "d1:0",
      text: "片段正文",
      metadata: { documentId: "d1", index: 0, url: "https://example.com/a", title: "标题" },
      embedding: [0.1, 0.2, 0.3],
    });
    expect(await bridge.add([node])).toEqual(["d1:0"]);
    expect(store.upserted[0]).toMatchObject({
      id: "d1:0",
      documentId: "d1",
      index: 0,
      text: "片段正文",
      url: "https://example.com/a",
      title: "标题",
      embedding: [0.1, 0.2, 0.3],
    });

    const vectorResult = await bridge.query({
      queryEmbedding: [0.1, 0.2, 0.3],
      similarityTopK: 2,
      mode: VectorStoreQueryMode.DEFAULT,
    });
    expect(vectorResult.ids).toEqual(["d1:0", "d1:1"]);
    expect(vectorResult.similarities).toEqual([0.9, 0.7]);
    expect(vectorResult.nodes?.[0]!.id_).toBe("d1:0");
    expect(vectorResult.nodes?.[0]!.metadata.title).toBe("标题");

    const textResult = await bridge.query({
      queryStr: "片段",
      similarityTopK: 1,
      mode: VectorStoreQueryMode.SPARSE,
    });
    expect(textResult.ids).toEqual(["d1:1"]);

    await bridge.delete("d1");
    expect(store.deleted).toEqual(["d1"]);

    await expect(
      bridge.query({ similarityTopK: 2, mode: VectorStoreQueryMode.HYBRID }),
    ).rejects.toThrow("手写 RRF");
  });

  test("VectorStoreIndex.fromVectorStore 能经桥接召回节点", async () => {
    const store = makeFakeStore();
    const embed = new OnnxEmbeddingAdapter(structuredClone(DEFAULT_CONFIG), fakeEmbedding);
    const bridge = new LlamaIndexVectorStoreBridge(store, embed);
    Settings.embedModel = embed;
    const index = await VectorStoreIndex.fromVectorStore(bridge);
    const hits = await index.asRetriever({ similarityTopK: 1 }).retrieve({ query: "片段" });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.node.id_).toBe("d1:0");
    expect(hits[0]!.score).toBeCloseTo(0.9);
  });
});

describe("引擎分派与配置", () => {
  test("createEnginePipeline 按 engine 分派且两条引擎暴露相同契约", () => {
    const base = { ...structuredClone(DEFAULT_CONFIG), store: "sqlite" as const };
    const li = createEnginePipeline({ ...base, engine: "llamaindex" });
    const hw = createEnginePipeline({ ...base, engine: "handwritten" });
    for (const p of [li, hw]) {
      expect(typeof p.ingestUrl).toBe("function");
      expect(typeof p.ingestDocument).toBe("function");
      expect(typeof p.ask).toBe("function");
      expect(typeof p.stats).toBe("function");
      expect(typeof p.close).toBe("function");
    }
  });

  test("ENGINE 环境变量校验：合法值生效，非法值回退默认", () => {
    const prev = process.env.ENGINE;
    try {
      process.env.ENGINE = "handwritten";
      expect(loadConfig().engine).toBe("handwritten");
      process.env.ENGINE = "llamaindex";
      expect(loadConfig().engine).toBe("llamaindex");
      process.env.ENGINE = "not-an-engine";
      expect(["llamaindex", "handwritten"]).toContain(loadConfig().engine);
    } finally {
      if (prev === undefined) delete process.env.ENGINE;
      else process.env.ENGINE = prev;
    }
  });

  test("EMBEDDING_PROVIDER 校验：仅接受 onnx/cloud/ollama，拒绝 local 与非法值", () => {
    const prev = process.env.EMBEDDING_PROVIDER;
    try {
      delete process.env.EMBEDDING_PROVIDER;
      const baseline = loadConfig().embedding.provider;
      expect(["onnx", "cloud", "ollama"]).toContain(baseline);
      for (const p of ["onnx", "cloud", "ollama"] as const) {
        process.env.EMBEDDING_PROVIDER = p;
        expect(loadConfig().embedding.provider).toBe(p);
      }
      process.env.EMBEDDING_PROVIDER = "local";
      expect(loadConfig().embedding.provider).toBe(baseline);
      process.env.EMBEDDING_PROVIDER = "bogus";
      expect(loadConfig().embedding.provider).toBe(baseline);
    } finally {
      if (prev === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = prev;
    }
  });

  test("EMBEDDING_ONNX_BACKEND 校验：仅接受 wasm/node-cpu，非法值回退默认", () => {
    const prev = process.env.EMBEDDING_ONNX_BACKEND;
    try {
      delete process.env.EMBEDDING_ONNX_BACKEND;
      const baseline = loadConfig().embedding.onnxBackend;
      expect(baseline).toBe("wasm");
      for (const b of ["wasm", "node-cpu"] as const) {
        process.env.EMBEDDING_ONNX_BACKEND = b;
        expect(loadConfig().embedding.onnxBackend).toBe(b);
      }
      process.env.EMBEDDING_ONNX_BACKEND = "coreml";
      expect(loadConfig().embedding.onnxBackend).toBe(baseline);
      process.env.EMBEDDING_ONNX_BACKEND = "bogus";
      expect(loadConfig().embedding.onnxBackend).toBe(baseline);
    } finally {
      if (prev === undefined) delete process.env.EMBEDDING_ONNX_BACKEND;
      else process.env.EMBEDDING_ONNX_BACKEND = prev;
    }
  });
});

/** 真实 ONNX 集成回归：只在用户已放好模型时跑，CI/无模型环境自动跳过 */
const REAL_MODEL_DIR = projectPath("data/models/Xenova/bge-small-zh-v1.5");
const hasRealModel =
  ["config.json", "tokenizer.json"].every((f) => existsSync(path.join(REAL_MODEL_DIR, f))) &&
  (existsSync(path.join(REAL_MODEL_DIR, "model_qint8.onnx")) ||
    existsSync(path.join(REAL_MODEL_DIR, "onnx/model_qint8.onnx")) ||
    existsSync(path.join(REAL_MODEL_DIR, "onnx/model_quantized.onnx")));
const realModelTest = hasRealModel ? test : test.skip;

describe("LlamaIndex + ONNX 真实集成", () => {
  let tempDir = "";
  beforeAll(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), "rag-llamaindex-"));
  });
  afterAll(() => {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  realModelTest("入库 → 召回 → 问答：稳定 ID、RRF 双路排名与 grounded 评估", async () => {
    const config = {
      ...structuredClone(DEFAULT_CONFIG),
      engine: "llamaindex" as const,
      store: "orama" as const,
    };
    const store = createOramaStore(config, { indexFile: path.join(tempDir, "kb.orama") });
    const pipeline = createLlamaIndexPipeline(config, { store });
    try {
      const doc = makeDocumentStub(
        "https://example.com/li",
        "LlamaIndex 学习笔记",
        "LlamaIndex 是面向大模型应用的 TypeScript 数据框架。本项目通过自定义 BaseVectorStore 桥接 Orama，并保留手写 RRF 混合检索与引用溯源评估。",
      );
      const ingested = await pipeline.ingestDocument(doc);
      expect(ingested.chunks).toBe(1);
      expect((await pipeline.listChunks()).map((c) => c.id)).toEqual([`${doc.id}:0`]);

      const answer = await pipeline.ask("LlamaIndex 通过什么桥接 Orama？");
      expect(answer.retrieved).toHaveLength(1);
      expect(answer.retrieved[0]!.chunk.id).toBe(`${doc.id}:0`);
      expect(answer.retrieved[0]!.vectorRank).toBe(1);
      expect(answer.retrieved[0]!.fulltextRank).toBe(1);
      expect(answer.evaluation?.grounded).toBe(true);
      expect(answer.sources[0]!.url).toBe(doc.url);
    } finally {
      await pipeline.close();
    }
  });
});
