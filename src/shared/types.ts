/**
 * 前后端共享协议类型 —— 单一来源（SSOT）。
 *
 * 所有类型都从后端契约中心 `src/bun/rag/types.ts` 派生，前端不再手写副本，
 * 避免字面量联合（如 provider 取值）漂移。桌面端与 Web 端共用同一套 HTTP API 协议。
 */
export type {
  AnswerWithSources,
  AppConfig,
  Chunk,
  DocDetail,
  DocFolder,
  DocMeta,
  DocsSyncMode,
  EvaluationResult,
  KnowledgeBaseInfo,
  NotebookInfo,
  RetrievedResult,
  SourceRef,
  StoreStats,
  TraceStep,
  TraceStepKind,
} from "../bun/rag/types";
