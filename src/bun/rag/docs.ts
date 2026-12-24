/**
 * Markdown 文档存储：data/docs/*.md 的唯一入口。
 *
 * - 文件名 `<documentId>-<安全标题>.md` 保证唯一、可读，且与向量索引的 documentId 对应；
 * - 文件头用逐行 key/value（不引 YAML 解析器）保存 id/title/url/fetchedAt/syncedHash；
 * - syncedHash 是正文的 FNV-1a 哈希：与当前正文一致且索引中存在该文档时，界面显示「已同步」。
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectPath } from "./paths";
import type { DocDetail, DocMeta, Document } from "./types";

export class DocsError extends Error {
  constructor(
    public readonly code: "INVALID_DOC_NAME" | "DOC_NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "DocsError";
  }
}

export interface DocsStoreOptions {
  /** 文档目录，默认 data/docs；测试可注入临时目录 */
  dir?: string;
}

export interface WriteDocInput {
  /** 更新已有文档时传入文件名；省略则按 id/title 新建 */
  name?: string;
  id?: string;
  title?: string;
  url?: string;
  fetchedAt?: string;
  /** 正文（不含 front matter） */
  content: string;
  /** 仅在调用方已成功同步索引时传入，用于标记「已同步」 */
  syncedHash?: string;
}

export interface DocsStore {
  readonly dir: string;
  list(indexedIds?: ReadonlySet<string>): Promise<DocMeta[]>;
  read(name: string, indexedIds?: ReadonlySet<string>): Promise<DocDetail>;
  write(input: WriteDocInput): Promise<DocDetail>;
  delete(name: string): Promise<DocMeta>;
  /** 抓取成功后落盘：同 id 的旧文件会被替换，保持幂等 */
  saveScraped(doc: Document, markdown: string): Promise<DocDetail>;
  /** 重新入库成功后更新 syncedHash */
  markSynced(name: string): Promise<DocDetail>;
  /** 由 md 构造可直接喂给 pipeline.ingestDocument 的 Document */
  buildDocument(detail: DocDetail): Document;
}

/** FNV-1a 32 位哈希（UTF-8），用于判断正文自上次同步后是否变化 */
export function contentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(text, "utf8")) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function safeTitle(title: string): string {
  return (
    title
      .replace(/[\\/:*?"<>|\r\n\t]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "untitled"
  );
}

function makeFileName(id: string, title: string): string {
  return `${id}-${safeTitle(title)}.md`;
}

function escapeValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function serializeDoc(meta: {
  id: string;
  title: string;
  url: string;
  fetchedAt: string;
  syncedHash?: string;
}, content: string): string {
  const lines = [
    "---",
    `id: ${escapeValue(meta.id)}`,
    `title: ${escapeValue(meta.title)}`,
    `url: ${escapeValue(meta.url)}`,
    `fetchedAt: ${escapeValue(meta.fetchedAt)}`,
  ];
  if (meta.syncedHash) lines.push(`syncedHash: ${escapeValue(meta.syncedHash)}`);
  lines.push("---", "", content.trimEnd(), "");
  return lines.join("\n");
}

interface ParsedDoc {
  fm: Record<string, string>;
  body: string;
}

function parseDoc(raw: string): ParsedDoc {
  const normalized = raw.replace(/\r\n/g, "\n");
  const fm: Record<string, string> = {};
  const match = /^---\n([\s\S]*?)\n---\r?\n?/.exec(normalized);
  if (!match) return { fm, body: normalized };

  for (const line of match[1]!.split("\n")) {
    const kv = /^([a-zA-Z]+):\s?(.*)$/.exec(line);
    if (kv) fm[kv[1]!] = kv[2]!.trim();
  }
  return { fm, body: normalized.slice(match[0].length).replace(/^\n/, "") };
}

function resolveSafe(dir: string, name: string): string {
  if (
    !name ||
    !name.endsWith(".md") ||
    name.includes("..") ||
    name.includes("/") ||
    name.includes("\\") ||
    path.basename(name) !== name
  ) {
    throw new DocsError("INVALID_DOC_NAME", `[docs] 非法文件名：${name}`);
  }
  const base = path.resolve(dir);
  const full = path.resolve(base, name);
  if (!full.startsWith(base + path.sep)) {
    throw new DocsError("INVALID_DOC_NAME", `[docs] 非法文件名：${name}`);
  }
  return full;
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp-${randomBytes(3).toString("hex")}`;
  try {
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, file);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // 临时文件可能未创建成功
    }
    throw err;
  }
}

/** 创建 docs 存储；dir 省略时固定解析为项目根下的 data/docs */
export function createDocsStore(options: DocsStoreOptions = {}): DocsStore {
  const dir = options.dir ?? projectPath("data/docs");

  function ensureDir(): void {
    mkdirSync(dir, { recursive: true });
  }

  function toMeta(name: string, indexedIds?: ReadonlySet<string>): DocMeta {
    const file = resolveSafe(dir, name);
    if (!existsSync(file)) throw new DocsError("DOC_NOT_FOUND", `[docs] 文件不存在：${name}`);
    const stat = statSync(file);
    const { fm, body } = parseDoc(readFileSync(file, "utf8"));
    const syncedHash = fm.syncedHash ?? "";
    const id = fm.id || (/^[0-9a-f]{8}-/.test(name) ? name.slice(0, 8) : "");
    const synced = Boolean(syncedHash) && syncedHash === contentHash(body) && (!indexedIds || indexedIds.has(id));
    return {
      name,
      id,
      title: fm.title || name.replace(/\.md$/, ""),
      url: fm.url ?? "",
      fetchedAt: fm.fetchedAt ?? stat.mtime.toISOString(),
      updatedAt: stat.mtime.toISOString(),
      size: stat.size,
      synced,
    };
  }

  function findFileForId(id: string): string | undefined {
    if (!id) return undefined;
    return readdirSync(dir).find((name) => name.startsWith(`${id}-`) && name.endsWith(".md"));
  }

  async function listDocs(indexedIds?: ReadonlySet<string>): Promise<DocMeta[]> {
    ensureDir();
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map((name) => toMeta(name, indexedIds));
  }

  async function readDoc(name: string, indexedIds?: ReadonlySet<string>): Promise<DocDetail> {
    ensureDir();
    const meta = toMeta(name, indexedIds);
    const file = resolveSafe(dir, name);
    const { body } = parseDoc(readFileSync(file, "utf8"));
    return { ...meta, content: body };
  }

  async function writeDoc(input: WriteDocInput): Promise<DocDetail> {
    ensureDir();
    let name = input.name;
    let id: string;
    let title: string;
    let url: string;
    let fetchedAt: string;

    if (name) {
      const prev = toMeta(name);
      id = input.id ?? prev.id;
      title = input.title?.trim() || prev.title;
      url = input.url ?? prev.url;
      fetchedAt = input.fetchedAt ?? prev.fetchedAt;
    } else {
      id = input.id || randomBytes(4).toString("hex");
      title = input.title?.trim() || "未命名文档";
      url = input.url ?? "";
      fetchedAt = input.fetchedAt ?? new Date().toISOString();
      name = makeFileName(id, title);
    }

    const file = resolveSafe(dir, name);
    writeAtomic(file, serializeDoc({ id, title, url, fetchedAt, syncedHash: input.syncedHash }, input.content));
    return { ...toMeta(name), content: parseDoc(readFileSync(file, "utf8")).body };
  }

  async function deleteDoc(name: string): Promise<DocMeta> {
    ensureDir();
    const meta = toMeta(name);
    unlinkSync(resolveSafe(dir, name));
    return { ...meta, synced: false };
  }

  return {
    dir,
    list: listDocs,
    read: readDoc,
    write: writeDoc,
    delete: deleteDoc,

    async saveScraped(doc, markdown) {
      ensureDir();
      const existing = findFileForId(doc.id);
      const detail = await writeDoc({
        ...(existing ? { name: existing } : {}),
        id: doc.id,
        title: doc.title,
        url: doc.url,
        fetchedAt: doc.fetchedAt,
        content: markdown,
        syncedHash: contentHash(markdown),
      });
      // 若同 id 的旧文件名因标题变化而不同，删掉旧文件避免重复
      if (existing && existing !== detail.name) unlinkSync(resolveSafe(dir, existing));
      return detail;
    },

    async markSynced(name) {
      const detail = await readDoc(name);
      return writeDoc({
        name,
        content: detail.content,
        syncedHash: contentHash(detail.content),
      });
    },

    buildDocument(detail) {
      return {
        id: detail.id,
        url: detail.url || `docs://${detail.id}`,
        title: detail.title,
        content: detail.content,
        fetchedAt: detail.fetchedAt,
      };
    },
  };
}
