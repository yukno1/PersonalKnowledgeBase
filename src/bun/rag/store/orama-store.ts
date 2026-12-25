/**
 * Orama 存储实现（当前默认）。
 *
 * 学习要点：
 *  - schema 里 embedding 字段写 `vector[维度]`，维度来自 config；
 *  - 向量召回用 search(db, { mode:'vector', vector:{ value, property:'embedding' }})；
 *  - 全文召回用 search(db, { term, properties:['text','title'] })（Orama 内置 BM25）；
 *  - 持久化用 save(db) 拿到可 JSON 序列化的 RawData，load(db, raw) 恢复；
 *  - 融合逻辑（RRF）刻意不在这里，交给 hybrid.ts 共享，方便未来与手写 SQLite 对比。
 */
import { create, insertMultiple, remove, save, load, search, count, getByID } from "@orama/orama";
import type { AnyOrama } from "@orama/orama";
import type { AppConfig, Chunk, SearchHit, StoredChunk, StoreStats, VectorStore } from "../types";
import { DEFAULT_KB_PATHS } from "../kb";
import { fileExists } from "../paths";

interface OramaState {
  raw: unknown;             // Orama save() 的序列化索引
  chunks: Array<{ id: string; documentId: string }>; // 辅助：按文档删除
  dimension: number;
}

type OramaDb = ReturnType<typeof create>;

export interface OramaStoreOptions {
  /** 自定义索引文件路径；缺省用默认知识库的 kb.orama。测试传入临时目录避免污染生产索引。 */
  indexFile?: string;
}

export function createOramaStore(config: AppConfig, options: OramaStoreOptions = {}): VectorStore {
  const indexFile = options.indexFile ?? DEFAULT_KB_PATHS.indexFile;
  const dimension = config.embedding.dimension;
  let db: OramaDb | null = null;
  let chunkMeta: Array<{ id: string; documentId: string }> = [];

  function buildSchema() {
    return {
      text: "string",
      title: "string",
      url: "string",
      documentId: "string",
      index: "number",
      embedding: `vector[${dimension}]`,
    } as const;
  }

  async function ensureDb(): Promise<OramaDb> {
    if (db) return db;
    // create 在 Orama 3.x 是同步的
    db = create({ schema: buildSchema() });
    if (fileExists(indexFile)) {
      try {
        const file = Bun.file(indexFile);
        const state = (await file.json()) as OramaState;
        if (state.dimension === dimension) {
          load(db, state.raw as Parameters<typeof load>[1]);
          chunkMeta = state.chunks ?? [];
        } else {
          console.warn(`[orama-store] 索引维度 ${state.dimension} ≠ 当前 ${dimension}，忽略旧索引（需重建）`);
        }
      } catch (err) {
        console.warn("[orama-store] 加载索引失败，使用空索引：", err);
        db = create({ schema: buildSchema() });
      }
    }
    return db;
  }

  async function persist(): Promise<void> {
    const database = await ensureDb();
    const state: OramaState = {
      raw: save(database),
      chunks: chunkMeta,
      dimension,
    };
    await Bun.write(indexFile, JSON.stringify(state));
  }

  function toHit(doc: Record<string, unknown>, score: number, source: SearchHit["source"]): SearchHit {
    return {
      chunkId: String(doc.id ?? ""),
      documentId: String(doc.documentId ?? ""),
      index: Number(doc.index ?? 0),
      text: String(doc.text ?? ""),
      url: String(doc.url ?? ""),
      title: String(doc.title ?? ""),
      score,
      source,
    };
  }

  return {
    name: "orama",

    async upsert(chunks: StoredChunk[]): Promise<void> {
      const database = await ensureDb();
      if (chunks.length === 0) return;
      // 用 id 作为文档主键，重复 upsert 覆盖同 id
      const docs = chunks.map((c) => ({
        id: c.id,
        text: c.text,
        title: c.title,
        url: c.url,
        documentId: c.documentId,
        index: c.index,
        embedding: c.embedding,
      }));
      await insertMultiple(database, docs);
      // 更新元数据：移除同文档旧记录再加入
      chunkMeta = chunkMeta.filter((m) => !chunks.some((c) => c.documentId === m.documentId));
      for (const c of chunks) chunkMeta.push({ id: c.id, documentId: c.documentId });
      await persist();
      console.log(`[orama-store] 入库 ${chunks.length} 块`);
    },

    async vectorSearch(queryEmbedding: number[], k: number): Promise<SearchHit[]> {
      const database = await ensureDb();
      const results = await search(database as AnyOrama, {
        mode: "vector",
        vector: { value: queryEmbedding, property: "embedding" },
        similarity: 0,          // 返回所有，阈值交给上层 minScore 控制
        limit: k,
        includeVectors: false,
      });
      return results.hits.map((h) => toHit(h.document as Record<string, unknown>, h.score, "vector"));
    },

    async fullTextSearch(query: string, k: number): Promise<SearchHit[]> {
      const database = await ensureDb();
      // schema 是运行时动态构造的，绕开 Orama 对静态 schema 的 Flatten 递归类型推断
      const results = await search(database as AnyOrama, {
        term: query,
        properties: ["text", "title"],
        limit: k,
      });
      return results.hits.map((h) => toHit(h.document as Record<string, unknown>, h.score, "fulltext"));
    },

    async deleteByDocument(documentId: string): Promise<void> {
      const database = await ensureDb();
      const ids = chunkMeta.filter((m) => m.documentId === documentId).map((m) => m.id);
      for (const id of ids) {
        try {
          await remove(database, id);
        } catch (err) {
          console.warn(`[orama-store] 删除块 ${id} 失败（可能已不存在）：`, err);
        }
      }
      chunkMeta = chunkMeta.filter((m) => m.documentId !== documentId);
      await persist();
      console.log(`[orama-store] 删除文档 ${documentId} 的 ${ids.length} 块`);
    },

    async clear(): Promise<void> {
      db = create({ schema: buildSchema() });
      chunkMeta = [];
      await persist();
      console.log("[orama-store] 索引已清空");
    },

    async stats(): Promise<StoreStats> {
      const database = await ensureDb();
      return {
        documents: new Set(chunkMeta.map((m) => m.documentId)).size,
        chunks: count(database),
        dimension,
      };
    },

    async listChunks(documentId?: string): Promise<Chunk[]> {
      const database = await ensureDb();
      const ids = documentId
        ? chunkMeta.filter((m) => m.documentId === documentId).map((m) => m.id)
        : chunkMeta.map((m) => m.id);
      const chunks: Chunk[] = [];
      for (const id of ids) {
        try {
          const doc = getByID(database, id);
          if (doc) {
            chunks.push({
              id: String(doc.id),
              documentId: String(doc.documentId),
              index: Number((doc as Record<string, unknown>).index ?? 0),
              text: String(doc.text),
              url: String(doc.url),
              title: String(doc.title),
            });
          }
        } catch (err) {
          console.warn(`[orama-store] 读取块 ${id} 失败，跳过：`, err);
        }
      }
      return chunks;
    },

    async close(): Promise<void> {
      // Orama 无外部连接，无需释放；留接口给 SQLite 实现
      db = null;
    },
  };
}
