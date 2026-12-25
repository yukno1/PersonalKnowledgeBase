/**
 * LlamaIndex 驱动的 RAG 主链路，实现与手写 pipeline 完全相同的 Pipeline 契约。
 *
 * 流程：
 *   ingestUrl: URL → fetchHtml → htmlToDocument（SSRF 防护仍走项目代码）
 *              → LlamaIndex Document → Settings.nodeParser → BaseEmbedding
 *              → VectorStoreIndex.fromDocuments → BaseVectorStore 桥接 → VectorStore
 *   ask:       问题 → Settings.embedModel.getQueryEmbedding → 手写 RRF 混合检索
 *              → buildMessages → createLLMProvider → evaluateAnswer
 *
 * 设计取舍：生成与 RRF 融合保留手写共享层，避免替换 prompt.ts 的编号引用格式
 * 与 evaluate.ts 的 grounded 评估契约；LlamaIndex 的 QueryEngine 不参与输出。
 */
import { Document as LiDocument, Settings, VectorStoreIndex } from "llamaindex";
import type { AppConfig, ChatMessage, Document, StoreStats, VectorStore } from "../types";
import type { Pipeline } from "../pipeline";
import { fetchHtml, makeDocumentStub } from "../ingest/fetcher";
import { extractWithMarkdown } from "../ingest/extract";
import { createDocsStore } from "../docs";
import { createStore } from "../store/provider";
import { createHybridRetriever } from "../retrieve/hybrid";
import { createLLMProvider } from "../generate/llm";
import { buildMessages, buildContext } from "../generate/prompt";
import { evaluateAnswer } from "../evaluate/evaluate";
import { OnnxEmbeddingAdapter } from "./embedding";
import { HandwrittenChunkNodeParser } from "./node-parser";
import { LlamaIndexVectorStoreBridge } from "./vector-store";

export interface LlamaIndexPipelineDeps {
  /** 注入自定义 VectorStore（测试用临时索引，避免碰生产 data/kb.orama） */
  store?: VectorStore;
  /** 自定义索引文件路径（多知识库每库一个索引） */
  indexFile?: string;
  /** 自定义 Markdown 目录（多知识库每库一个 docs 目录） */
  docsDir?: string;
}

export function createLlamaIndexPipeline(config: AppConfig, deps: LlamaIndexPipelineDeps = {}): Pipeline {
  const docs = createDocsStore(deps.docsDir ? { dir: deps.docsDir } : {});
  const store = deps.store ?? createStore(config, { indexFile: deps.indexFile });
  const embedModel = new OnnxEmbeddingAdapter(config);
  const nodeParser = new HandwrittenChunkNodeParser(config.chunk);
  const bridge = new LlamaIndexVectorStoreBridge(store, embedModel);

  // CoreSettings.embedModel 是跨子包共享的全局单例（indices 子包构造 VectorStoreIndex 时读取）
  Settings.embedModel = embedModel;

  let indexPromise: Promise<VectorStoreIndex> | undefined;
  function ensureIndex(): Promise<VectorStoreIndex> {
    return (indexPromise ??= VectorStoreIndex.fromVectorStore(bridge));
  }

  async function ingestDocument(doc: Document): Promise<{ document: Document; chunks: number }> {
    const liDoc = new LiDocument({
      id_: doc.id,
      text: doc.content,
      metadata: {
        documentId: doc.id,
        url: doc.url,
        title: doc.title,
        fetchedAt: doc.fetchedAt,
      },
    });
    // 注意：llamaindex 0.12.1 的 indices 子包持有私有 Settings.nodeParser，
    // VectorStoreIndex.fromDocuments 会绕过顶层 Settings.nodeParser 用默认 SentenceSplitter
    // （产生随机 UUID 节点 ID）。因此显式调用本项目的 NodeParser 产出 TextNode[]，
    // 再交给 VectorStoreIndex.insertNodes 完成向量化与入库。
    const nodes = await nodeParser.getNodesFromDocuments([liDoc]);
    // 同 URL 重复入库时先删旧片段，保证幂等
    await store.deleteByDocument(doc.id);
    const index = await ensureIndex();
    await index.insertNodes(nodes);
    const chunks = (await store.listChunks(doc.id)).length;
    console.log(`[llamaindex] 入库完成：${chunks} 块，维度 ${embedModel.dimension}`);
    return { document: doc, chunks };
  }

  return {
    async ingestUrl(url) {
      console.log(`[llamaindex] 抓取：${url}`);
      const { html, finalUrl } = await fetchHtml(url);
      const { title, content, markdown } = extractWithMarkdown(html, finalUrl);
      const doc = makeDocumentStub(finalUrl, title, content);
      if (!doc.content || doc.content.length < 50) {
        throw new Error(`[llamaindex] 正文过短（${doc.content.length}字），可能抓取失败或页面无正文`);
      }
      const result = await ingestDocument(doc);
      const saved = await docs.saveScraped(doc, markdown);
      console.log(`[llamaindex] Markdown 已落盘：${saved.name}`);
      return { ...result, docFile: saved.name };
    },

    ingestDocument,

    async ask(question, onToken) {
      console.log(`[llamaindex] 提问：${question}`);
      const index = await ensureIndex();
      const queryVector = await (index.embedModel ?? embedModel).getQueryEmbedding({ type: "text", text: question });
      if (!queryVector) throw new Error("[llamaindex] 问题向量化失败：未返回向量");

      // 手写 RRF 融合：保留 vectorRank / fulltextRank 与评估面板契约
      const retrieved = await createHybridRetriever(store, config).retrieve(question, queryVector);
      const messages = buildMessages(question, retrieved) as ChatMessage[];
      const llm = createLLMProvider(config);
      const answer = onToken
        ? await llm.chatStream(messages, onToken)
        : await llm.chat(messages);
      const sources = buildContext(retrieved).sources;
      const evaluation = evaluateAnswer({ question, answer, retrieved });
      console.log(`[llamaindex] 回答完成：引用 ${evaluation.citedSources.join(",") || "无"}，grounded=${evaluation.grounded}`);
      return { answer, sources, retrieved, evaluation };
    },

    async stats(): Promise<StoreStats> {
      return store.stats();
    },

    async listChunks(documentId) {
      return store.listChunks(documentId);
    },

    async deleteDocument(documentId) {
      await store.deleteByDocument(documentId);
    },

    async rebuild() {
      await store.clear();
      console.log("[llamaindex] 索引已清空，请重新抓取入库");
    },

    async close() {
      indexPromise = undefined;
      await store.close();
    },
  };
}
