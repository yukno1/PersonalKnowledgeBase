/**
 * 主链路编排：把各环节串成组合式 step，暴露两个高层 API。
 *
 * 这里刻意保持"组合式"——每一步都是独立的函数/类，
 * 既方便逐环节学习调试，也为未来的工作流编排预留扩展点。
 *
 *   ingestUrl: URL → fetch → extract → chunk → embed → store
 *   ask:       问题 → embed → hybrid retrieve → prompt → LLM → evaluate
 */
import type {
  AnswerWithSources,
  AppConfig,
  Chunk,
  Document,
  StoredChunk,
  StoreStats,
  ChatMessage,
  PipelineDeps,
  TraceStep,
} from "./types";
import { fetchHtml, makeDocumentStub } from "./ingest/fetcher";
import { extractWithMarkdown } from "./ingest/extract";
import { createDocsStore } from "./docs";
import { chunkDocument } from "./chunk/chunker";
import { createEmbeddingProvider } from "./embed/provider";
import { createStore } from "./store/provider";
import { createHybridRetriever } from "./retrieve/hybrid";
import { createLLMProvider } from "./generate/llm";
import { buildMessages, buildContext } from "./generate/prompt";
import { evaluateAnswer } from "./evaluate/evaluate";
import { createTracer } from "./trace";
import { answerDirect, routeQuestion } from "./router";

export interface Pipeline {
  /** 抓取一个 URL，分块入库并落盘 Markdown，返回入库统计 */
  ingestUrl(url: string): Promise<{ document: Document; chunks: number; docFile?: string }>;
  /** 直接入库一个已提取的文档（便于本地文件/测试） */
  ingestDocument(doc: Document): Promise<{ document: Document; chunks: number }>;
  /** 问答：返回带来源、评估与执行轨迹的答案 */
  ask(
    question: string,
    onToken?: (token: string) => void,
    onStep?: (step: TraceStep) => void,
  ): Promise<AnswerWithSources>;
  /** 知识库统计 */
  stats(): Promise<StoreStats>;
  /** 列出片段 */
  listChunks(documentId?: string): Promise<Chunk[]>;
  /** 删除文档 */
  deleteDocument(documentId: string): Promise<void>;
  /** 重建索引 */
  rebuild(): Promise<void>;
  /** 关闭资源 */
  close(): Promise<void>;
}

export type { PipelineDeps } from "./types";

export function createPipeline(config: AppConfig, deps: PipelineDeps = {}): Pipeline {
  const docs = createDocsStore(deps.docsDir ? { dir: deps.docsDir } : {});
  const embedder = createEmbeddingProvider(config);
  const store = deps.store ?? createStore(config, { indexFile: deps.indexFile });
  const retriever = createHybridRetriever(store, config);
  const llm = createLLMProvider(config);

  /** 把文档变成带向量的块并入库（ingest 的公共后半段） */
  async function ingestChunks(doc: Document): Promise<{ document: Document; chunks: number }> {
    const rawChunks = chunkDocument(doc, config.chunk);
    if (rawChunks.length === 0) {
      console.warn("[pipeline] 文档没有可入库的正文");
      return { document: doc, chunks: 0 };
    }
    // 批量向量化：一次请求 embed 所有块，减少网络往返
    const vectors = await embedder.embed(rawChunks.map((c) => c.text));
    if (vectors.length !== rawChunks.length) {
      throw new Error(`[pipeline] embedding 返回 ${vectors.length} 条 ≠ 分块 ${rawChunks.length} 条`);
    }
    const stored: StoredChunk[] = rawChunks.map((c, i) => ({ ...c, embedding: vectors[i]! }));
    // 维度不匹配由 store 层处理（orama-store 遇到不同维度会忽略旧索引）；
    // 这里不能每次 clear，否则第二次抓取会清空第一次入库的文档。
    await store.upsert(stored);
    console.log(`[pipeline] 入库完成：${stored.length} 块，维度 ${embedder.dimension}`);
    return { document: doc, chunks: stored.length };
  }

  return {
    async ingestUrl(url) {
      console.log(`[pipeline] 抓取：${url}`);
      const { html, finalUrl } = await fetchHtml(url);
      const { title, content, markdown } = extractWithMarkdown(html, finalUrl);
      const doc = makeDocumentStub(finalUrl, title, content);
      if (!doc.content || doc.content.length < 50) {
        throw new Error(`[pipeline] 正文过短（${doc.content.length}字），可能抓取失败或页面无正文`);
      }
      const result = await ingestChunks(doc);
      const saved = await docs.saveScraped(doc, markdown);
      console.log(`[pipeline] Markdown 已落盘：${saved.name}`);
      return { ...result, docFile: saved.name };
    },

    async ingestDocument(doc) {
      return ingestChunks(doc);
    },

    async ask(question, onToken, onStep) {
      console.log(`[pipeline] 提问：${question}`);
      const tracer = createTracer(onStep);

      // 0) 意图路由：由本地 ONNX laya 模型判断是否需要检索知识库
      const route = await routeQuestion(question, tracer);
      if (route.decision === "direct") {
        const answer = await answerDirect(question, llm, onToken, tracer);
        console.log(`[pipeline] 直接回答（无需检索）：${route.reason}`);
        return { answer, sources: [], retrieved: [], route: "direct", trace: tracer.steps };
      }

      // 1) 问题向量化（与入库用同一个 embedder，保证同一向量空间）
      tracer.start(
        "embedding",
        "embedding",
        "问题向量化",
        `${embedder.name} · ${embedder.dimension} 维`,
        "embed",
        { provider: embedder.name, dimension: embedder.dimension },
      );
      let queryVector: number[] | undefined;
      try {
        [queryVector] = await embedder.embed([question]);
      } catch (err) {
        tracer.fail("embedding", err instanceof Error ? err.message : String(err));
        throw err;
      }
      if (!queryVector) {
        tracer.fail("embedding", "未返回查询向量");
        throw new Error("[pipeline] 问题向量化失败：未返回向量");
      }
      tracer.finish("embedding", `已生成 ${queryVector.length} 维查询向量`);

      // 2) 混合检索 + RRF 融合（两路工具调用与融合细节由 hybrid.ts 上报）
      const retrieved = await retriever.retrieve(question, queryVector, tracer.collect);

      // 3) 组装 prompt
      tracer.start("reasoning.prompt", "reasoning", "上下文组装", `整理 ${retrieved.length} 个片段与 [编号] 引用约束`, undefined, {
        chunks: retrieved.length,
      });
      const messages = buildMessages(question, retrieved) as ChatMessage[];
      tracer.finish("reasoning.prompt", `已组装 ${messages.length} 条消息，注入 ${retrieved.length} 个片段`);

      // 4) 生成（流式或非流式）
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

      // 5) 评估
      tracer.start("evaluation", "evaluation", "引用与 grounded 评估", "校验答案中的 [编号] 与召回来源");
      const sources = buildContext(retrieved).sources;
      const evaluation = evaluateAnswer({ question, answer, retrieved });
      tracer.finish(
        "evaluation",
        `grounded=${evaluation.grounded}，引用 [${evaluation.citedSources.join(", ") || "无"}]，topScore=${evaluation.topScore.toFixed(4)}`,
        { grounded: evaluation.grounded, cited: evaluation.citedSources.length, topScore: evaluation.topScore },
      );
      console.log(`[pipeline] 回答完成：引用 ${evaluation.citedSources.join(",") || "无"}，grounded=${evaluation.grounded}`);
      return { answer, sources, retrieved, evaluation, route: "rag", trace: tracer.steps };
    },

    async stats() {
      return store.stats();
    },

    async listChunks(documentId) {
      return store.listChunks(documentId);
    },

    async deleteDocument(documentId) {
      await store.deleteByDocument(documentId);
    },

    async rebuild() {
      // 重建索引：清空即可，内容需要重新 ingest（UI 会提示）
      await store.clear();
      console.log("[pipeline] 索引已清空，请重新抓取入库");
    },

    async close() {
      await store.close();
    },
  };
}
