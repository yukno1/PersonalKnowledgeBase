/**
 * RAG 核心的共享类型定义。
 *
 * 这是整个学习项目的"契约中心"：上游 pipeline 只依赖这里的接口，
 * 不关心底层是 Orama 还是未来手写的 SQLite 实现。
 * 改这一个文件，就能看清整条链路的数据长什么样。
 */

/** 抓取到的原始网页文档（抓取阶段的输出） */
export interface Document {
  id: string;          // 稳定唯一 ID，取 URL 的 hash
  url: string;         // 来源网址，用于溯源
  title: string;       // 网页标题
  content: string;     // 清洗后的正文纯文本
  fetchedAt: string;   // ISO 时间戳
  metadata?: Record<string, string>;
}

/** 分块后的片段（分块阶段的输出）。此时还没有向量 */
export interface Chunk {
  id: string;          // 稳定唯一 ID：`${documentId}:${index}`
  documentId: string;  // 所属文档
  index: number;       // 在文档中的序号
  text: string;        // 片段文本
  url: string;         // 继承来源，用于溯源
  title: string;       // 继承标题
}

/** 入库片段：Chunk + 向量。这是 VectorStore.upsert 的输入 */
export interface StoredChunk extends Chunk {
  embedding: number[];
}

/** 单次召回的候选（vectorSearch / fullTextSearch 的返回值） */
export interface SearchHit {
  chunkId: string;
  documentId: string;
  index: number;
  text: string;
  url: string;
  title: string;
  score: number;       // 原始分：向量相似度或 BM25 分，仅用于观察
  source: "vector" | "fulltext";
}

/** RRF 融合后的检索结果（hybrid.ts 的输出，喂给 prompt） */
export interface RetrievedResult {
  chunk: Chunk;
  rrfScore: number;    // 融合分
  vectorRank?: number; // 在向量召回中的名次（1-based）
  fulltextRank?: number; // 在全文召回中的名次（1-based）
}

/** 答案中的一条引用来源 */
export interface SourceRef {
  index: number;       // 引用编号，对应 prompt 中的 [1] [2]
  chunkId: string;
  documentId: string;
  url: string;
  title: string;
  text: string;
}

/**
 * 单次问答执行轨迹中的一步（真实链路事件，不是伪造的大模型思维链）。
 * 同一个 id 会先以 running 发出、再以 done/error 发出，前端按 id 合并展示。
 */
export type TraceStepKind = "router" | "embedding" | "tool" | "reasoning" | "generation" | "evaluation";

export interface TraceStep {
  id: string;
  kind: TraceStepKind;
  title: string;
  detail: string;
  status: "running" | "done" | "error";
  /** 对应的真实工具/函数名，如 embed / vectorSearch / fullTextSearch / llm.chatStream */
  tool?: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean>;
}

/** 路由决策：rag 走知识库检索，direct 由 LLM 直接回答 */
export type RouteDecision = "rag" | "direct";

/** 带溯源与执行轨迹的问答结果 */
export interface AnswerWithSources {
  answer: string;
  sources: SourceRef[];
  retrieved: RetrievedResult[];
  evaluation?: EvaluationResult;
  /** 本次问答是否走了知识库检索；direct 时无 sources / evaluation */
  route?: RouteDecision;
  trace?: TraceStep[];
}

/** 轻量评估：命中率 + 溯源校验 */
export interface EvaluationResult {
  /**
   * 命中率：召回到人工标注相关文档的比例。
   * 无标注样本时为 null（诚实表示"无法计算"，绝不伪造 100%）。
   */
  hitRate: number | null;
  /** 检索结果 top1 的 RRF 融合分——无标注时唯一可信的检索强度信号 */
  topScore: number;
  /** 答案里实际引用到的来源编号 */
  citedSources: number[];
  /** 答案是否至少引用了一条来源（防幻觉的粗略信号） */
  grounded: boolean;
  retrievedCount: number;
}

/**
 * 存储层统一接口 —— 整个项目唯一的可插拔点。
 *
 * 关键设计：两个实现（Orama / 手写 SQLite）只负责"原始召回"，
 * 融合逻辑（RRF）在 hybrid.ts 里手写且共享。这样切换 store 时，
 * 上游 pipeline 一行都不用改，且能用同一套契约测试对比两者行为。
 */
export interface VectorStore {
  readonly name: string;   // 实现名，便于日志/调试
  /** 入库：写入带向量的片段 */
  upsert(chunks: StoredChunk[]): Promise<void>;
  /** 向量召回：返回按相似度降序的 top-k */
  vectorSearch(queryEmbedding: number[], k: number): Promise<SearchHit[]>;
  /** 全文召回（BM25）：返回按相关性降序的 top-k */
  fullTextSearch(query: string, k: number): Promise<SearchHit[]>;
  /** 按文档删除所有片段 */
  deleteByDocument(documentId: string): Promise<void>;
  /** 清空索引（重建索引用） */
  clear(): Promise<void>;
  /** 统计：文档数、片段数、向量维度 */
  stats(): Promise<StoreStats>;
  /** 列出片段（供 UI 浏览 / 调试） */
  listChunks(documentId?: string): Promise<Chunk[]>;
  /** 关闭存储、释放资源 */
  close(): Promise<void>;
}

export interface StoreStats {
  documents: number;
  chunks: number;
  dimension: number;
}

/** Embedding 提供者接口：把文本变成向量 */
export interface EmbeddingProvider {
  readonly name: string;
  readonly dimension: number;
  /** 批量向量化；输入 texts，输出等长的向量数组 */
  embed(texts: string[]): Promise<number[][]>;
}

/** Markdown 文档保存后与 RAG 索引的同步方式 */
export type DocsSyncMode = "manual" | "auto";

/** 知识库信息：名称即 data/kbs/ 下的文件夹名 */
export interface KnowledgeBaseInfo {
  name: string;
}

/** 两条 pipeline 共享的依赖注入点（多知识库按库指定目录与索引，测试注入临时 store） */
export interface PipelineDeps {
  /** 自定义 Markdown 目录（多知识库每库一个 docs 目录） */
  docsDir?: string;
  /** 自定义索引文件路径（多知识库每库一个索引） */
  indexFile?: string;
  /** 注入自定义 VectorStore（测试用临时索引，避免碰生产索引） */
  store?: VectorStore;
}

/** 文档所属笔记本：对应 docs/ 下的子文件夹，默认提供「笔记」「资料」，也允许用户自定义 */
export type DocFolder = string;

/** 知识库内的笔记本（docs/ 下的子文件夹） */
export interface NotebookInfo {
  name: string;
  /** 该笔记本下的文档数 */
  count: number;
}

/** data/docs/ 下 .md 文件的列表元信息 */
export interface DocMeta {
  /** 相对 data/docs 的文件名；新文档形如 `<folder>/<安全标题>.md`，旧文件为根目录单文件名 */
  name: string;
  /** 所属目录；旧根目录文件按 url 归类，保证前端分组与默认视图模式一致 */
  folder: DocFolder;
  /** front matter 中的文档 ID，与 kb.orama 的 documentId 对应 */
  id: string;
  title: string;
  /** 抓取来源 URL；UI 新建的本地文档为空字符串 */
  url: string;
  fetchedAt: string;
  /** 文件最后修改时间（ISO） */
  updatedAt: string;
  /** 文件字节数 */
  size: number;
  /** 索引中存在该文档，且 front matter 的 syncedHash 与当前正文一致 */
  synced: boolean;
}

/** Markdown 文档详情：content 为不含 front matter 的正文 */
export interface DocDetail extends DocMeta {
  content: string;
}

/** 对话消息（OpenAI 兼容格式） */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** LLM 提供者接口：统一云端 / Ollama */
export interface LLMProvider {
  readonly name: string;
  /** 非流式生成；maxTokens 用于限制路由等短回答的开销 */
  chat(messages: ChatMessage[], options?: { maxTokens?: number }): Promise<string>;
  /** 流式生成：每产生一段文本回调一次，最后返回完整文本 */
  chatStream(messages: ChatMessage[], onToken: (token: string) => void): Promise<string>;
}

/** 应用配置（对应 data/config.json） */
export interface AppConfig {
  /** RAG 编排引擎：llamaindex 为默认；handwritten 保留原理学习回退入口 */
  engine: "llamaindex" | "handwritten";
  /** embedding 提供者：本地 ONNX 模型或云端 / Ollama API */
  embedding: {
    provider: "onnx" | "cloud" | "ollama";
    model: string;
    dimension: number;
    /** provider=onnx 的执行后端：wasm 为默认（稳定）；node-cpu 走原生 CPU EP（需重启生效） */
    onnxBackend?: "wasm" | "node-cpu";
    baseUrl?: string;
    apiKey?: string;
  };
  /** LLM 提供者（extractive 为无需 API key 的抽取式兜底，便于学习跑通） */
  llm: {
    provider: "extractive" | "cloud" | "ollama";
    model: string;
    baseUrl?: string;
    apiKey?: string;
  };
  /** 存储实现：当前 Orama，未来可切 sqlite */
  store: "orama" | "sqlite";
  /** 分块策略 */
  chunk: {
    strategy: "paragraph" | "fixed" | "overlap";
    size: number;      // 目标块大小（字符数）
    overlap: number;   // 重叠窗口大小（仅 overlap 策略）
  };
  /** 检索参数 */
  retrieve: {
    topK: number;         // 最终返回给 LLM 的片段数
    candidateK: number;   // 每路召回的候选数（RRF 输入）
    rrfK: number;         // RRF 常数，通常 60
    minScore: number;     // 归一化向量相似度下限
  };
  /** Markdown 文档编辑保存与 RAG 索引的同步策略 */
  docs: {
    syncMode: DocsSyncMode;
  };
}
