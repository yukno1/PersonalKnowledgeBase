/**
 * Markdown 文档存储：默认知识库 data/kbs/<默认知识库>/docs/{默认笔记本,资料}/*.md 与历史根目录 *.md 的唯一入口。
 *
 * - 新文档按来源分目录：用户笔记写入 `默认笔记本/`（旧库沿用 `笔记/`），网页抓取写入 `资料/`，文件名 `<安全标题>.md`，
 *   同名冲突在扩展名前追加 1、2、3…，不再附加 documentId 前缀；
 * - 历史根目录 `<8位id>-<标题>.md` 仍可读写删，不自动迁移；
 * - 文件头用逐行 key/value（不引 YAML 解析器）保存 id/title/url/fetchedAt/syncedHash；
 * - syncedHash 是正文的 FNV-1a 哈希：与当前正文一致且索引中存在该文档时，界面显示「已同步」。
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  DEFAULT_KB_PATHS,
  DEFAULT_NOTEBOOK,
  LEGACY_NOTEBOOK,
  SCRAPED_NOTEBOOK,
} from "./kb";
import type { DocDetail, DocFolder, DocMeta, Document } from "./types";

/** 默认笔记本排序优先级：资料置顶，其后是默认笔记本与旧库遗留的「笔记」 */
const PRIORITY_NOTEBOOKS: readonly string[] = [
  SCRAPED_NOTEBOOK,
  DEFAULT_NOTEBOOK,
  LEGACY_NOTEBOOK,
];

export type DocsErrorCode =
  | "INVALID_DOC_NAME"
  | "DOC_NOT_FOUND"
  | "INVALID_NOTEBOOK_NAME"
  | "NOTEBOOK_NOT_FOUND"
  | "NOTEBOOK_EXISTS"
  | "NOTEBOOK_NOT_EMPTY";

export class DocsError extends Error {
  constructor(
    public readonly code: DocsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DocsError";
  }
}

const ILLEGAL_NOTEBOOK_CHARS = /[\\/:*?"<>|]/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** 校验笔记本名称（即 docs/ 下的子文件夹名），返回去首尾空白后的合法名称 */
export function validateNotebookName(raw: unknown): string {
  if (typeof raw !== "string")
    throw new DocsError("INVALID_NOTEBOOK_NAME", "笔记本名称必须为文本");
  const name = raw.trim();
  if (!name || name === "." || name === ".." || name.length > 64) {
    throw new DocsError(
      "INVALID_NOTEBOOK_NAME",
      "笔记本名称需为 1~64 个字符，且不能为 . 或 ..",
    );
  }
  const hasControlChar = [...name].some((ch) => ch.charCodeAt(0) < 32);
  if (
    hasControlChar ||
    ILLEGAL_NOTEBOOK_CHARS.test(name) ||
    /^[. ]|[. ]$/.test(name)
  ) {
    throw new DocsError(
      "INVALID_NOTEBOOK_NAME",
      '笔记本名称不能包含控制字符或 \\ / : * ? " < > |，也不能以空格或点开头/结尾',
    );
  }
  const stem = name.split(".")[0] ?? "";
  if (WINDOWS_RESERVED.test(stem)) {
    throw new DocsError(
      "INVALID_NOTEBOOK_NAME",
      "笔记本名称不能使用系统保留名称（CON、PRN、AUX、NUL、COM1~9、LPT1~9）",
    );
  }
  return name;
}

function isValidNotebookName(raw: string): boolean {
  try {
    validateNotebookName(raw);
    return true;
  } catch {
    return false;
  }
}

/** 列出 docs/ 下的合法笔记本文件夹（默认笔记本排在最前，其余按中文排序） */
export function listNotebooks(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isValidNotebookName(entry.name))
    .map((entry) => entry.name);
  return names.sort((a, b) => {
    const ai = PRIORITY_NOTEBOOKS.indexOf(a);
    const bi = PRIORITY_NOTEBOOKS.indexOf(b);
    if (ai !== -1 || bi !== -1) {
      return (
        (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) -
        (bi === -1 ? Number.MAX_SAFE_INTEGER : bi)
      );
    }
    return a.localeCompare(b, "zh-CN");
  });
}

/** 新建本地笔记的默认目录：新库用「默认笔记本」，旧库若只有「笔记」则继续写入「笔记」 */
function defaultNoteFolder(dir: string): string {
  const existing = listNotebooks(dir);
  const hasLegacy = existing.some(
    (name) => name.toLowerCase() === LEGACY_NOTEBOOK.toLowerCase(),
  );
  const hasDefault = existing.some(
    (name) => name.toLowerCase() === DEFAULT_NOTEBOOK.toLowerCase(),
  );
  return hasLegacy && !hasDefault ? LEGACY_NOTEBOOK : DEFAULT_NOTEBOOK;
}

export interface DocsStoreOptions {
  /** 文档目录，默认指向默认知识库的 docs/；测试可注入临时目录 */
  dir?: string;
}

export interface WriteDocInput {
  /** 更新已有文档时传入文件名；省略则按 id/title 新建 */
  name?: string;
  /** 新建时指定目录；省略则按 url 有无推断为 资料 / 笔记 */
  folder?: DocFolder;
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
  /** 列出笔记本（docs/ 下的子文件夹） */
  listNotebooks(): Promise<string[]>;
  /** 新建空笔记本 */
  createNotebook(name: unknown): Promise<string>;
  /**
   * 从另一个知识库的 docs 目录导入笔记本（复制其中的 Markdown 文档）。
   * 目标库已有同名笔记本时合并进该笔记本；同名文档在文件名末尾追加 1、2、3…
   * 导入的文档会分配新的 id 且标记为未同步，避免与目标库已有索引冲突。
   */
  importNotebook(
    sourceDir: string,
    sourceNotebook: unknown,
    targetName?: unknown,
  ): Promise<{ name: string; docs: string[] }>;
  /** 重命名笔记本文件夹（其中文档随文件夹一起移动） */
  renameNotebook(from: unknown, to: unknown): Promise<string>;
  /** 删除空笔记本；非空时拒绝 */
  deleteNotebook(name: unknown): Promise<void>;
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

function splitDocName(
  name: string,
): { folder: DocFolder | null; file: string } | null {
  if (!name) return null;
  const parts = name.split("/");
  const file = parts.at(-1);
  if (!file) return null;
  const safeFile =
    file.endsWith(".md") &&
    !file.includes("..") &&
    !file.includes("\\") &&
    path.basename(file) === file;
  if (!safeFile) return null;
  if (parts.length === 1) return { folder: null, file };
  const folder = parts[0];
  if (parts.length === 2 && folder && isValidNotebookName(folder)) {
    return { folder, file };
  }
  return null;
}

export function docFolderOf(name: string, url: string): DocFolder {
  return splitDocName(name)?.folder ?? (url ? "资料" : "笔记");
}

/** `<安全标题>.md`，冲突时在扩展名前依次追加 1、2、3… */
function makeFileName(
  folder: DocFolder,
  title: string,
  used: ReadonlySet<string>,
): string {
  const base = safeTitle(title);
  // Windows 文件系统大小写不敏感，冲突判断统一转小写
  const taken = new Set([...used].map((name) => name.toLowerCase()));
  let file = `${base}.md`;
  let suffix = 1;
  while (taken.has(`${folder}/${file}`.toLowerCase())) {
    file = `${base}${suffix}.md`;
    suffix += 1;
  }
  return `${folder}/${file}`;
}

function escapeValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function serializeDoc(
  meta: {
    id: string;
    title: string;
    url: string;
    fetchedAt: string;
    syncedHash?: string;
  },
  content: string,
): string {
  const lines = [
    "---",
    `id: ${escapeValue(meta.id)}`,
    `title: ${escapeValue(meta.title)}`,
    `url: ${escapeValue(meta.url)}`,
    `fetchedAt: ${escapeValue(meta.fetchedAt)}`,
  ];
  if (meta.syncedHash)
    lines.push(`syncedHash: ${escapeValue(meta.syncedHash)}`);
  lines.push("---", "", content.trimEnd(), "");
  return lines.join("\n");
}

export interface ParsedDoc {
  fm: Record<string, string>;
  body: string;
}

export function parseDoc(raw: string): ParsedDoc {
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

export function resolveSafe(dir: string, name: string): string {
  const split = splitDocName(name);
  if (!split)
    throw new DocsError("INVALID_DOC_NAME", `[docs] 非法文件名：${name}`);
  const base = path.resolve(split.folder ? path.join(dir, split.folder) : dir);
  const full = path.resolve(base, split.file);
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

/** 列出根目录旧文件与各笔记本目录中的 .md（各层非递归） */
export function listDocFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const names: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      names.push(entry.name);
    } else if (
      entry.isDirectory() &&
      isValidNotebookName(entry.name)
    ) {
      for (const sub of readdirSync(path.join(dir, entry.name), {
        withFileTypes: true,
      })) {
        if (sub.isFile() && sub.name.endsWith(".md")) {
          names.push(`${entry.name}/${sub.name}`);
        }
      }
    }
  }
  return names.sort();
}

/** 创建 docs 存储；dir 省略时固定解析为默认知识库目录 */
export function createDocsStore(options: DocsStoreOptions = {}): DocsStore {
  const dir = options.dir ?? DEFAULT_KB_PATHS.docsDir;

  function ensureDir(): void {
    mkdirSync(dir, { recursive: true });
  }

  /** 大小写不敏感地查找已有笔记本文件夹，返回磁盘上的真实名称 */
  function findExistingNotebook(raw: string): string | undefined {
    const target = raw.toLowerCase();
    return listNotebooks(dir).find((name) => name.toLowerCase() === target);
  }

  function toMeta(name: string, indexedIds?: ReadonlySet<string>): DocMeta {
    const file = resolveSafe(dir, name);
    if (!existsSync(file))
      throw new DocsError("DOC_NOT_FOUND", `[docs] 文件不存在：${name}`);
    const stat = statSync(file);
    const { fm, body } = parseDoc(readFileSync(file, "utf8"));
    const syncedHash = fm.syncedHash ?? "";
    const basename = name.split("/").at(-1) ?? "";
    const id =
      fm.id || (/^[0-9a-f]{8}-/.test(basename) ? basename.slice(0, 8) : "");
    const url = fm.url ?? "";
    const synced =
      Boolean(syncedHash) &&
      syncedHash === contentHash(body) &&
      (!indexedIds || indexedIds.has(id));
    return {
      name,
      folder: docFolderOf(name, url),
      id,
      title: fm.title || basename.replace(/\.md$/, ""),
      url,
      fetchedAt: fm.fetchedAt ?? stat.mtime.toISOString(),
      updatedAt: stat.mtime.toISOString(),
      size: stat.size,
      synced,
    };
  }

  /** 按 front matter 的 id 查找文件；传入 folder 时只查该子目录 */
  function findFileForId(id: string, folder?: DocFolder): string | undefined {
    if (!id) return undefined;
    return listDocFiles(dir)
      .filter((name) => !folder || name.startsWith(`${folder}/`))
      .find(
        (name) =>
          parseDoc(readFileSync(resolveSafe(dir, name), "utf8")).fm.id === id,
      );
  }

  async function listDocs(
    indexedIds?: ReadonlySet<string>,
  ): Promise<DocMeta[]> {
    ensureDir();
    return listDocFiles(dir).map((name) => toMeta(name, indexedIds));
  }

  async function readDoc(
    name: string,
    indexedIds?: ReadonlySet<string>,
  ): Promise<DocDetail> {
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
      // 编辑器保存时以标题作为文件名；排除自身避免同名标题自冲突
      if (input.title !== undefined) {
        const used = new Set(listDocFiles(dir).filter((n) => n !== name));
        name = makeFileName(docFolderOf(name, url), title, used);
      }
    } else {
      const folder =
        input.folder === undefined
          ? input.url
            ? SCRAPED_NOTEBOOK
            : defaultNoteFolder(dir)
          : validateNotebookName(input.folder);
      // 允许向尚不存在的自定义笔记本直接写入（自动创建目录）
      mkdirSync(path.join(dir, folder), { recursive: true });
      id = input.id || randomBytes(4).toString("hex");
      title = input.title?.trim() || "未命名文档";
      url = input.url ?? "";
      fetchedAt = input.fetchedAt ?? new Date().toISOString();
      name = makeFileName(folder, title, new Set(listDocFiles(dir)));
    }

    const file = resolveSafe(dir, name);
    writeAtomic(
      file,
      serializeDoc(
        { id, title, url, fetchedAt, syncedHash: input.syncedHash },
        input.content,
      ),
    );
    // 落盘成功后删除旧文件，确保同一文档在磁盘上只有一份
    if (input.name && input.name !== name)
      unlinkSync(resolveSafe(dir, input.name));
    return {
      ...toMeta(name),
      content: parseDoc(readFileSync(file, "utf8")).body,
    };
  }

  async function deleteDoc(name: string): Promise<DocMeta> {
    ensureDir();
    const meta = toMeta(name);
    unlinkSync(resolveSafe(dir, name));
    return { ...meta, synced: false };
  }

  async function notebookList(): Promise<string[]> {
    ensureDir();
    return listNotebooks(dir);
  }

  async function createNotebook(name: unknown): Promise<string> {
    ensureDir();
    const clean = validateNotebookName(name);
    if (findExistingNotebook(clean)) {
      throw new DocsError("NOTEBOOK_EXISTS", `笔记本「${clean}」已存在`);
    }
    mkdirSync(path.join(dir, clean), { recursive: true });
    return clean;
  }

  async function importNotebook(
    sourceDir: string,
    sourceNotebook: unknown,
    targetName?: unknown,
  ): Promise<{ name: string; docs: string[] }> {
    ensureDir();
    const sourceInput = validateNotebookName(sourceNotebook);
    const sourceRoot = path.resolve(sourceDir);
    const sourceExisting = listNotebooks(sourceRoot).find(
      (item) => item.toLowerCase() === sourceInput.toLowerCase(),
    );
    if (!sourceExisting) {
      throw new DocsError(
        "NOTEBOOK_NOT_FOUND",
        `来源笔记本「${sourceInput}」不存在`,
      );
    }
    const requested = validateNotebookName(targetName ?? sourceExisting);
    // 同名笔记本不冲突：直接合并进已有笔记本目录
    const existingNotebook = findExistingNotebook(requested);
    const name = existingNotebook ?? requested;

    const srcFolder = path.join(sourceRoot, sourceExisting);
    const dstFolder = path.join(dir, name);
    const usedIds = new Set<string>();
    const usedFiles = new Set<string>();
    const usedTitles = new Set<string>();
    for (const existing of listDocFiles(dir)) {
      usedFiles.add(existing.toLowerCase());
      const { fm } = parseDoc(readFileSync(resolveSafe(dir, existing), "utf8"));
      if (fm.id) usedIds.add(fm.id);
      const folder = existing.includes("/") ? existing.split("/")[0] : null;
      if (folder?.toLowerCase() === name.toLowerCase() && fm.title) {
        usedTitles.add(fm.title.toLowerCase());
      }
    }

    /** 目标文件夹内标题重名时在末尾追加 1、2、3…；返回唯一标题与对应文件名 */
    function uniqueTarget(
      file: string,
      rawTitle: string,
    ): { title: string; file: string } {
      const baseTitle = rawTitle.trim() || file.replace(/\.md$/, "");
      let title = baseTitle;
      let titleSuffix = 1;
      const titleChanged = () => title !== baseTitle;
      while (usedTitles.has(title.toLowerCase())) {
        title = `${baseTitle}${titleSuffix}`;
        titleSuffix += 1;
      }
      usedTitles.add(title.toLowerCase());

      // 标题因重名改名时文件名跟随新标题，保证编辑页显示与文件名一致
      const stem = titleChanged()
        ? safeTitle(title)
        : file.replace(/\.md$/, "");
      let candidate = `${stem}.md`;
      let fileSuffix = 1;
      while (usedFiles.has(`${name}/${candidate}`.toLowerCase())) {
        candidate = `${stem}${fileSuffix}.md`;
        fileSuffix += 1;
      }
      return { title, file: candidate };
    }

    const imports = readdirSync(srcFolder, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith(".md") &&
          path.basename(entry.name) === entry.name,
      )
      .map((entry) => entry.name)
      .sort();
    const createdFolder = !existsSync(dstFolder);
    mkdirSync(dstFolder, { recursive: true });
    if (imports.length === 0) return { name, docs: [] };

    const docs: string[] = [];
    const written: string[] = [];
    try {
      for (const file of imports) {
        const srcFile = resolveSafe(
          sourceRoot,
          `${sourceExisting}/${file}`,
        );
        const stat = statSync(srcFile);
        const { fm, body } = parseDoc(readFileSync(srcFile, "utf8"));
        let id = "";
        do {
          id = randomBytes(4).toString("hex");
        } while (usedIds.has(id));
        usedIds.add(id);
        const target = uniqueTarget(
          file,
          fm.title || file.replace(/\.md$/, ""),
        );
        usedFiles.add(`${name}/${target.file}`.toLowerCase());
        const targetPath = path.join(dstFolder, target.file);
        // 不带 syncedHash：导入文档在目标知识库尚未入库，需由用户显式同步
        writeAtomic(
          targetPath,
          serializeDoc(
            {
              id,
              title: target.title,
              url: fm.url ?? "",
              fetchedAt: fm.fetchedAt ?? stat.mtime.toISOString(),
            },
            body,
          ),
        );
        written.push(targetPath);
        docs.push(`${name}/${target.file}`);
      }
    } catch (err) {
      for (const file of written) {
        try {
          unlinkSync(file);
        } catch {
          // 已回滚或未落盘
        }
      }
      if (createdFolder) rmSync(dstFolder, { recursive: true, force: true });
      throw err;
    }
    return { name, docs };
  }

  async function renameNotebook(from: unknown, to: unknown): Promise<string> {
    ensureDir();
    const oldInput = validateNotebookName(from);
    const newName = validateNotebookName(to);
    const existing = findExistingNotebook(oldInput);
    if (!existing) {
      throw new DocsError(
        "NOTEBOOK_NOT_FOUND",
        `笔记本「${oldInput}」不存在`,
      );
    }
    if (newName.toLowerCase() === existing.toLowerCase()) {
      throw new DocsError("NOTEBOOK_EXISTS", "新名称与当前名称相同");
    }
    if (findExistingNotebook(newName)) {
      throw new DocsError("NOTEBOOK_EXISTS", `笔记本「${newName}」已存在`);
    }
    renameSync(path.join(dir, existing), path.join(dir, newName));
    return newName;
  }

  async function deleteNotebook(name: unknown): Promise<void> {
    ensureDir();
    const clean = validateNotebookName(name);
    const existing = findExistingNotebook(clean);
    if (!existing) {
      throw new DocsError(
        "NOTEBOOK_NOT_FOUND",
        `笔记本「${clean}」不存在`,
      );
    }
    const folder = path.join(dir, existing);
    if (readdirSync(folder).length > 0) {
      throw new DocsError(
        "NOTEBOOK_NOT_EMPTY",
        `笔记本「${existing}」中还有内容，请先清空或转移其中文档`,
      );
    }
    rmSync(folder, { recursive: true, force: true });
  }

  return {
    dir,
    list: listDocs,
    read: readDoc,
    write: writeDoc,
    delete: deleteDoc,
    listNotebooks: notebookList,
    createNotebook,
    importNotebook,
    renameNotebook,
    deleteNotebook,

    async saveScraped(doc, markdown) {
      ensureDir();
      const existing = findFileForId(doc.id, SCRAPED_NOTEBOOK);
      const detail = await writeDoc({
        ...(existing ? { name: existing } : {}),
        folder: SCRAPED_NOTEBOOK,
        id: doc.id,
        title: doc.title,
        url: doc.url,
        fetchedAt: doc.fetchedAt,
        content: markdown,
        syncedHash: contentHash(markdown),
      });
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
