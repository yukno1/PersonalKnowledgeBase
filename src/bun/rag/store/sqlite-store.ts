/**
 * 手写 SQLite 向量库骨架 —— 未来的核心学习目标（本次不实现）。
 *
 * 路线（已在准备阶段查证可行）：
 *  - bun:sqlite 建 chunks 表 + FTS5 虚表（内置 BM25，无需扩展）；
 *  - 向量以 Float32Array 的 BLOB 存取，读出为 Uint8Array 再转回 Float32Array；
 *  - vectorSearch 手写余弦相似度暴力扫描（学习向量检索本质）；
 *  - fullTextSearch 用 FTS5 的 bm25() 排序；
 *  - 持久化到 data/kb.sqlite。
 *
 * 实现后通过 config.store = "sqlite" 切换，复用 store/__tests__ 的契约测试
 * 验证与 Orama 行为一致，不改上游 pipeline 一行代码。
 */
import type { AppConfig, VectorStore } from "../types";

export function createSqliteStore(_config: AppConfig): VectorStore {
  const notImplemented = (method: string): never => {
    throw new Error(
      `[sqlite-store] ${method} 尚未实现。这是预留的学习任务：请用 bun:sqlite + FTS5 + 手写余弦相似度填充本文件。`
    );
  };

  return {
    name: "sqlite",
    async upsert() { notImplemented("upsert"); },
    async vectorSearch() { return notImplemented("vectorSearch"); },
    async fullTextSearch() { return notImplemented("fullTextSearch"); },
    async deleteByDocument() { notImplemented("deleteByDocument"); },
    async clear() { notImplemented("clear"); },
    async stats() { return notImplemented("stats"); },
    async listChunks() { return notImplemented("listChunks"); },
    async close() { /* nothing to close yet */ },
  };
}
