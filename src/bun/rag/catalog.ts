/**
 * SQLite 元数据目录缓存 —— data/kbs/app.sqlite。
 *
 * 磁盘上的知识库文件夹、Markdown 文件与 kb.orama 仍是唯一事实来源；本模块把
 * 「目录发现结果 / 文档元信息与同步哈希 / 已入库文档 ID / 索引统计」缓存进 SQLite，
 * 让浏览器刷新与 API 读取直接查库，不再遍历目录、逐个解析 md 头或全量遍历 Orama chunks。
 *
 * 一致性策略：
 *  1. 服务端启动时 sync() 与磁盘对账一次；
 *  2. 应用内所有写入（知识库增删改名、文档保存/删除、入库/清空索引）同步写穿 SQLite；
 *  3. 读取前 checkStale() 只做少量目录 stat，发现外部改动才增量重扫受影响的目录，
 *     并返回索引缓存可能过期的知识库名交给服务端从 pipeline 刷新。
 */
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  contentHash,
  DocsError,
  docFolderOf,
  listDocFiles,
  listNotebooks,
  parseDoc,
  resolveSafe,
} from "./docs";
import { createKnowledgeBaseManager, DEFAULT_KB_ROOT } from "./kb";
import type { DocDetail, DocMeta, StoreStats } from "./types";

const ROOT_SCOPE = "__root__";
const SCHEMA_VERSION = "1";

/** 需要监控 mtime 的文档目录：知识库根、docs 与每个笔记本子目录 */
function docDirRels(docsDir: string): string[] {
  return [
    ".",
    "docs",
    ...listNotebooks(docsDir).map((name) => `docs/${name}`),
  ];
}

interface DocRow {
  name: string;
  id: string;
  title: string;
  url: string;
  fetched_at: string;
  updated_at: string;
  size: number;
  synced: number;
}

interface DocFileRow {
  kb: string;
  name: string;
  id: string;
  title: string;
  url: string;
  fetchedAt: string;
  updatedAt: string;
  size: number;
  syncedHash: string;
  contentHash: string;
}

export interface Catalog {
  readonly file: string;
  /** 启动时全量对账：同步知识库注册表与所有文档元数据，并标记索引需刷新 */
  sync(): void;
  /** 轻量 mtime 检测：必要时增量重扫文档目录，返回索引缓存待刷新的知识库名 */
  checkStale(): string[];
  /** 从 SQLite 读取知识库名称（按中文排序，不扫描目录） */
  listKbs(): string[];
  /** 写穿：新增知识库 */
  addKb(name: string): void;
  /** 写穿：重命名知识库（连带文档与索引缓存） */
  renameKb(from: string, to: string): void;
  /** 写穿：删除知识库及其全部缓存 */
  removeKb(name: string): void;
  /** 从 SQLite 读取文档列表；synced 由缓存的哈希与已入库 ID 实时计算 */
  listDocs(kb: string): DocMeta[];
  /** 从 SQLite 读取元数据，仅读该 md 正文 */
  readDoc(kb: string, name: string): DocDetail;
  /** 写穿：刷新单个文档的元数据缓存并返回详情 */
  syncDocFile(kb: string, name: string): DocDetail;
  /** 写穿：移除单个文档元数据 */
  removeDocFile(kb: string, name: string): void;
  /** 写穿：重新扫描某知识库 docs 目录（笔记本新建/重命名/删除后调用） */
  resyncDocs(kb: string): void;
  /** 从 SQLite 读取索引统计 */
  stats(kb: string): StoreStats | null;
  /** 从 SQLite 读取已入库文档 ID 集合 */
  indexedIds(kb: string): Set<string>;
  /** 索引缓存是否新鲜 */
  hasIndex(kb: string): boolean;
  /** 写穿：同步索引统计与已入库文档 ID */
  syncIndex(kb: string, stats: StoreStats, indexedIds: Iterable<string>): void;
  /** 关闭数据库连接 */
  close(): void;
}

export interface CatalogOptions {
  /** data/kbs 根目录，测试注入临时目录 */
  root?: string;
  /** SQLite 文件路径，默认 <root>/app.sqlite */
  file?: string;
}

/** 默认目录缓存文件：位于 data/kbs/ 下，目录发现只认文件夹故不会把它当知识库 */
export const DEFAULT_CATALOG_FILE = path.join(DEFAULT_KB_ROOT, "app.sqlite");

export function createCatalog(options: CatalogOptions = {}): Catalog {
  const manager = createKnowledgeBaseManager(options.root);
  const rootAbs = manager.root;
  const file = options.file ?? path.join(rootAbs, "app.sqlite");
  mkdirSync(path.dirname(file), { recursive: true });

  const db = new Database(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kbs (
      name TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs (
      kb TEXT NOT NULL, name TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
      url TEXT NOT NULL, fetched_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      size INTEGER NOT NULL, synced_hash TEXT NOT NULL DEFAULT '', content_hash TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (kb, name)
    );
    CREATE TABLE IF NOT EXISTS indexed_docs (
      kb TEXT NOT NULL, document_id TEXT NOT NULL, PRIMARY KEY (kb, document_id)
    );
    CREATE TABLE IF NOT EXISTS kb_stats (
      kb TEXT PRIMARY KEY, documents INTEGER NOT NULL DEFAULT 0, chunks INTEGER NOT NULL DEFAULT 0,
      dimension INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dir_state (
      scope TEXT NOT NULL, rel TEXT NOT NULL, mtime_ms REAL NOT NULL, PRIMARY KEY (scope, rel)
    );
  `);
  db.query(
    "INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', ?)",
  ).run(SCHEMA_VERSION);

  const stmts = {
    listKbs: db.query<{ name: string }, []>("SELECT name FROM kbs"),
    hasKb: db.query<{ name: string }, [string]>(
      "SELECT name FROM kbs WHERE name = ?",
    ),
    insertKb: db.query(
      "INSERT OR IGNORE INTO kbs (name, created_at, updated_at) VALUES (?, ?, ?)",
    ),
    renameKb: db.query(
      "UPDATE kbs SET name = ?, updated_at = ? WHERE name = ?",
    ),
    deleteKb: db.query("DELETE FROM kbs WHERE name = ?"),
    listDocs: db.query<DocRow, [string]>(`
      SELECT name, id, title, url, fetched_at, updated_at, size,
        CASE WHEN synced_hash <> '' AND synced_hash = content_hash
          AND EXISTS (SELECT 1 FROM indexed_docs i WHERE i.kb = docs.kb AND i.document_id = docs.id)
          THEN 1 ELSE 0 END AS synced
      FROM docs WHERE kb = ? ORDER BY name
    `),
    getDoc: db.query<DocRow, [string, string]>(`
      SELECT name, id, title, url, fetched_at, updated_at, size,
        CASE WHEN synced_hash <> '' AND synced_hash = content_hash
          AND EXISTS (SELECT 1 FROM indexed_docs i WHERE i.kb = docs.kb AND i.document_id = docs.id)
          THEN 1 ELSE 0 END AS synced
      FROM docs WHERE kb = ? AND name = ?
    `),
    upsertDoc: db.query(`
      INSERT INTO docs (kb, name, id, title, url, fetched_at, updated_at, size, synced_hash, content_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(kb, name) DO UPDATE SET
        id = excluded.id, title = excluded.title, url = excluded.url,
        fetched_at = excluded.fetched_at, updated_at = excluded.updated_at, size = excluded.size,
        synced_hash = excluded.synced_hash, content_hash = excluded.content_hash
    `),
    deleteDocs: db.query("DELETE FROM docs WHERE kb = ?"),
    deleteDoc: db.query("DELETE FROM docs WHERE kb = ? AND name = ?"),
    listIndexedIds: db.query<{ document_id: string }, [string]>(
      "SELECT document_id FROM indexed_docs WHERE kb = ?",
    ),
    deleteIndexedIds: db.query("DELETE FROM indexed_docs WHERE kb = ?"),
    insertIndexedId: db.query(
      "INSERT OR IGNORE INTO indexed_docs (kb, document_id) VALUES (?, ?)",
    ),
    renameIndexedIds: db.query(
      "UPDATE OR IGNORE indexed_docs SET kb = ? WHERE kb = ?",
    ),
    getStats: db.query<
      { documents: number; chunks: number; dimension: number; dirty: number },
      [string]
    >("SELECT documents, chunks, dimension, dirty FROM kb_stats WHERE kb = ?"),
    upsertStats: db.query(`
      INSERT INTO kb_stats (kb, documents, chunks, dimension, dirty, updated_at) VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(kb) DO UPDATE SET
        documents = excluded.documents, chunks = excluded.chunks,
        dimension = excluded.dimension, dirty = 0, updated_at = excluded.updated_at
    `),
    markDirty: db.query(`
      INSERT INTO kb_stats (kb, documents, chunks, dimension, dirty, updated_at) VALUES (?, 0, 0, 0, 1, ?)
      ON CONFLICT(kb) DO UPDATE SET dirty = 1
    `),
    deleteStats: db.query("DELETE FROM kb_stats WHERE kb = ?"),
    renameStats: db.query("UPDATE kb_stats SET kb = ? WHERE kb = ?"),
    getDirState: db.query<{ mtime_ms: number }, [string, string]>(
      "SELECT mtime_ms FROM dir_state WHERE scope = ? AND rel = ?",
    ),
    setDirState: db.query(`
      INSERT INTO dir_state (scope, rel, mtime_ms) VALUES (?, ?, ?)
      ON CONFLICT(scope, rel) DO UPDATE SET mtime_ms = excluded.mtime_ms
    `),
    deleteDirState: db.query("DELETE FROM dir_state WHERE scope = ?"),
  };

  /** 取目录/文件 mtime；不存在返回 -1。只读 stat，不枚举目录内容 */
  function mtimeOf(abs: string): number {
    try {
      return statSync(abs).mtimeMs;
    } catch {
      return -1;
    }
  }

  function recordDir(scope: string, rel: string, abs: string): void {
    stmts.setDirState.run(scope, rel, mtimeOf(abs));
  }

  function storedMtime(scope: string, rel: string): number {
    return stmts.getDirState.get(scope, rel)?.mtime_ms ?? -1;
  }

  /** 记录文档目录 mtime（不触碰 kb.orama，避免掩盖外部索引变更） */
  function recordDocDirs(name: string): void {
    const p = manager.paths(name);
    for (const rel of docDirRels(p.docsDir)) {
      recordDir(name, rel, path.join(p.root, rel));
    }
    recordDir(ROOT_SCOPE, ".", rootAbs);
  }

  function recordKbDirs(name: string): void {
    recordDocDirs(name);
    recordDir(name, "kb.orama", manager.paths(name).indexFile);
  }

  /** 读取单个 md 文件并解析出可入库的元数据行 */
  function readDocFileRow(kb: string, name: string): DocFileRow {
    const docsDir = manager.paths(kb).docsDir;
    const file = resolveSafe(docsDir, name);
    const stat = statSync(file);
    const { fm, body } = parseDoc(readFileSync(file, "utf8"));
    const basename = name.split("/").at(-1) ?? "";
    return {
      kb,
      name,
      id: fm.id || (/^[0-9a-f]{8}-/.test(basename) ? basename.slice(0, 8) : ""),
      title: fm.title || basename.replace(/\.md$/, ""),
      url: fm.url ?? "",
      fetchedAt: fm.fetchedAt ?? stat.mtime.toISOString(),
      updatedAt: stat.mtime.toISOString(),
      size: stat.size,
      syncedHash: fm.syncedHash ?? "",
      contentHash: contentHash(body),
    };
  }

  function rowToMeta(row: DocRow): DocMeta {
    return {
      name: row.name,
      folder: docFolderOf(row.name, row.url),
      id: row.id,
      title: row.title,
      url: row.url,
      fetchedAt: row.fetched_at,
      updatedAt: row.updated_at,
      size: row.size,
      synced: row.synced === 1,
    };
  }

  /** 增量重扫某个知识库的 docs 目录（仅外部变更或启动时执行） */
  function syncDocs(kb: string): void {
    const p = manager.paths(kb);
    const names = listDocFiles(p.docsDir);
    const rows = names.map((name) => readDocFileRow(kb, name));
    const tx = db.transaction(() => {
      stmts.deleteDocs.run(kb);
      for (const row of rows) {
        stmts.upsertDoc.run(
          row.kb,
          row.name,
          row.id,
          row.title,
          row.url,
          row.fetchedAt,
          row.updatedAt,
          row.size,
          row.syncedHash,
          row.contentHash,
        );
      }
      recordDocDirs(kb);
    });
    tx();
  }

  function addKb(name: string): void {
    const now = new Date().toISOString();
    stmts.insertKb.run(name, now, now);
    recordKbDirs(name);
    syncDocs(name);
    stmts.markDirty.run(name, now);
  }

  function renameKb(from: string, to: string): void {
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      stmts.renameKb.run(to, now, from);
      stmts.renameIndexedIds.run(to, from);
      stmts.renameStats.run(to, from);
      // docs 表的 name 是相对 docs/ 的路径，只需改 kb 列
      db.query("UPDATE docs SET kb = ? WHERE kb = ?").run(to, from);
      stmts.deleteDirState.run(from);
      recordKbDirs(to);
      stmts.markDirty.run(to, now);
    });
    tx();
  }

  function removeKb(name: string): void {
    const tx = db.transaction(() => {
      stmts.deleteKb.run(name);
      stmts.deleteDocs.run(name);
      stmts.deleteIndexedIds.run(name);
      stmts.deleteStats.run(name);
      stmts.deleteDirState.run(name);
      recordDir(ROOT_SCOPE, ".", rootAbs);
    });
    tx();
  }

  /** 目录发现结果对账：以磁盘目录为准增删注册表行 */
  function syncKbs(): void {
    const names = manager.list();
    const cached = new Set(stmts.listKbs.all().map((r) => r.name));
    for (const old of cached) {
      if (!names.includes(old)) removeKb(old);
    }
    for (const name of names) {
      if (!cached.has(name)) {
        addKb(name);
      } else {
        recordDir(name, ".", manager.paths(name).root);
        recordDir(ROOT_SCOPE, ".", rootAbs);
      }
    }
  }

  function markIndexDirty(kb: string): void {
    stmts.markDirty.run(kb, new Date().toISOString());
  }

  function syncIndex(
    kb: string,
    stats: StoreStats,
    ids: Iterable<string>,
  ): void {
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      stmts.deleteIndexedIds.run(kb);
      for (const id of ids) {
        if (id) stmts.insertIndexedId.run(kb, id);
      }
      stmts.upsertStats.run(
        kb,
        stats.documents,
        stats.chunks,
        stats.dimension,
        now,
      );
      recordDir(kb, "kb.orama", manager.paths(kb).indexFile);
    });
    tx();
  }

  function readDoc(kb: string, name: string): DocDetail {
    const row = stmts.getDoc.get(kb, name);
    if (!row)
      throw new DocsError("DOC_NOT_FOUND", `[catalog] 文档不存在：${name}`);
    const docsDir = manager.paths(kb).docsDir;
    const file = resolveSafe(docsDir, name);
    if (!existsSync(file))
      throw new DocsError("DOC_NOT_FOUND", `[catalog] 文档文件不存在：${name}`);
    const { body } = parseDoc(readFileSync(file, "utf8"));
    return { ...rowToMeta(row), content: body };
  }

  return {
    file,

    sync() {
      syncKbs();
      for (const name of stmts.listKbs.all().map((r) => r.name)) {
        syncDocs(name);
        markIndexDirty(name);
      }
    },

    checkStale() {
      const dirty = new Set<string>();
      if (mtimeOf(rootAbs) !== storedMtime(ROOT_SCOPE, ".")) syncKbs();

      for (const { name } of stmts.listKbs.all()) {
        const p = manager.paths(name);
        const docsChanged = docDirRels(p.docsDir).some(
          (rel) => mtimeOf(path.join(p.root, rel)) !== storedMtime(name, rel),
        );
        if (docsChanged) {
          syncDocs(name);
          dirty.add(name);
        }
        if (mtimeOf(p.indexFile) !== storedMtime(name, "kb.orama")) {
          markIndexDirty(name);
          dirty.add(name);
        }
      }
      return [...dirty];
    },

    listKbs() {
      return stmts.listKbs
        .all()
        .map((r) => r.name)
        .sort((a, b) => a.localeCompare(b, "zh-CN"));
    },

    addKb,
    renameKb,
    removeKb,

    listDocs(kb) {
      // 与 docs.ts 的 listFiles().sort() 保持一致的 UTF-16 字典序
      return stmts.listDocs
        .all(kb)
        .map(rowToMeta)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    readDoc,

    syncDocFile(kb, name) {
      const row = readDocFileRow(kb, name);
      const tx = db.transaction(() => {
        stmts.upsertDoc.run(
          row.kb,
          row.name,
          row.id,
          row.title,
          row.url,
          row.fetchedAt,
          row.updatedAt,
          row.size,
          row.syncedHash,
          row.contentHash,
        );
        recordDocDirs(kb);
      });
      tx();
      return readDoc(kb, name);
    },

    removeDocFile(kb, name) {
      const tx = db.transaction(() => {
        stmts.deleteDoc.run(kb, name);
        recordDocDirs(kb);
      });
      tx();
    },

    resyncDocs(kb) {
      syncDocs(kb);
    },

    stats(kb) {
      const row = stmts.getStats.get(kb);
      return row
        ? {
            documents: row.documents,
            chunks: row.chunks,
            dimension: row.dimension,
          }
        : null;
    },

    indexedIds(kb) {
      return new Set(stmts.listIndexedIds.all(kb).map((r) => r.document_id));
    },

    hasIndex(kb) {
      const row = stmts.getStats.get(kb);
      return Boolean(row && row.dirty === 0);
    },

    syncIndex,
    close() {
      db.close();
    },
  };
}
