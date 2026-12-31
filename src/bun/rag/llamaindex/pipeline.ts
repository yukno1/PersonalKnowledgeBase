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
import type { AppConfig, ChatMessage, Document, PipelineDeps, StoreStats, TraceStep } from "../types";
import { createTracer } from "../trace";
import type { Pipeline } from "../pipeline";
import { fetchHtml, makeDocumentStub } from "../ingest/fetcher";
import { extractWithMarkdown } from "../ingest/extract";
import { createDocsStore } from "../docs";
import { createStore } from "../store/provider";
import { createHybridRetriever } from "../retrieve/hybrid";
import { createLLMProvider } from "../generate/llm";
import { buildMessages, buildContext } from "../generate/prompt";
import { evaluateAnswer } from "../evaluate/evaluate";
import { answerDirect, routeQuestion } from "../router";
import { OnnxEmbeddingAdapter } from "./embedding";
import { HandwrittenChunkNodeParser } from "./node-parser";
import { LlamaIndexVectorStoreBridge } from "./vector-store";

export function createLlamaIndexPipeline(config: AppConfig, deps: PipelineDeps = {}): Pipeline {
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

    async ask(question, onToken, onStep?: (step: TraceStep) => void) {
      console.log(`[llamaindex] 提问：${question}`);
      const tracer = createTracer(onStep);
      const llm = createLLMProvider(config);

      // 0) 意图路由：由本地 ONNX laya 模型判断是否需要检索知识库
      const route = await routeQuestion(question, tracer);
      if (route.decision === "direct") {
        const answer = await answerDirect(question, llm, onToken, tracer);
        console.log(`[llamaindex] 直接回答（无需检索）：${route.reason}`);
        return { answer, sources: [], retrieved: [], route: "direct", trace: tracer.steps };
      }

      tracer.start(
        "embedding",
        "embedding",
        "问题向量化 (LlamaIndex)",
        `${embedModel.name} · ${embedModel.dimension} 维`,
        "getQueryEmbedding",
        { engine: "llamaindex", provider: embedModel.name, dimension: embedModel.dimension },
      );
      let queryVector: number[] | null | undefined;
      try {
        const index = await ensureIndex();
        queryVector = await (index.embedModel ?? embedModel).getQueryEmbedding({ type: "text", text: question });
      } catch (err) {
        tracer.fail("embedding", err instanceof Error ? err.message : String(err));
        throw err;
      }
      if (!queryVector) {
        tracer.fail("embedding", "未返回查询向量");
        throw new Error("[llamaindex] 问题向量化失败：未返回向量");
      }
      tracer.finish("embedding", `已生成 ${queryVector.length} 维查询向量`);

      // 手写 RRF 融合：保留 vectorRank / fulltextRank 与评估面板契约
      const retrieved = await createHybridRetriever(store, config).retrieve(question, queryVector, tracer.collect);

      tracer.start("reasoning.prompt", "reasoning", "上下文组装", `整理 ${retrieved.length} 个片段与 [编号] 引用约束`, undefined, {
        chunks: retrieved.length,
      });
      const messages = buildMessages(question, retrieved) as ChatMessage[];
      tracer.finish("reasoning.prompt", `已组装 ${messages.length} 条消息，注入 ${retrieved.length} 个片段`);

      const tool = onToken ? "llm.chatStream" : "llm.chat";
      tracer.start("generation", "generation", "生成回答", `${llm.name}${onToken ? " · 流式" : ""}`, tool, {
        provider: llm.name,
        streaming: Boolean(onToken),
      });
      let answer: string;
      try {
        answer = onToken ? await llm.chatStream(messages, onToken) : await llm.chat(messages);
      } catch (err) {
        tracer.fail("generation", err instanceof Error ? err.message : String(err));
        throw err;
      }
      tracer.finish("generation", `生成 ${answer.length} 字`);

      tracer.start("evaluation", "evaluation", "引用与 grounded 评估", "校验答案中的 [编号] 与召回来源");
      const sources = buildContext(retrieved).sources;
      const evaluation = evaluateAnswer({ question, answer, retrieved });
      tracer.finish(
        "evaluation",
        `grounded=${evaluation.grounded}，引用 [${evaluation.citedSources.join(", ") || "无"}]，topScore=${evaluation.topScore.toFixed(4)}`,
        { grounded: evaluation.grounded, cited: evaluation.citedSources.length, topScore: evaluation.topScore },
      );
      console.log(`[llamaindex] 回答完成：引用 ${evaluation.citedSources.join(",") || "无"}，grounded=${evaluation.grounded}`);
      return { answer, sources, retrieved, evaluation, route: "rag", trace: tracer.steps };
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
