/**
 * 多知识库目录管理：知识库名称即 data/kbs/ 下的文件夹名，无独立注册表。
 *
 * 每个知识库文件夹镜像原有单库结构：
 *   data/kbs/<知识库名称>/
 *     ├── kb.orama            该知识库独立的向量索引（相当于一个集合）
 *     └── docs/{默认笔记本,资料}/*.md（旧库保留「笔记」）
 *
 * 安全：所有名称都经过 Windows 文件名校验，路径解析后强制限定在根目录的直接子层。
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { projectPath } from "./paths";

export const DEFAULT_KB_NAME = "默认知识库";
export const DEFAULT_KB_ROOT = projectPath("data/kbs");

/** 默认笔记本名称：资料存网页抓取，默认笔记本存本地新建笔记；旧库沿用「笔记」 */
export const SCRAPED_NOTEBOOK = "资料";
export const DEFAULT_NOTEBOOK = "默认笔记本";
export const LEGACY_NOTEBOOK = "笔记";

/** 默认知识库路径：demo 与 docs/orama-store 的缺省路径都从这里派生（SSOT） */
export const DEFAULT_KB_PATHS: KbPaths = {
  root: path.join(DEFAULT_KB_ROOT, DEFAULT_KB_NAME),
  docsDir: path.join(DEFAULT_KB_ROOT, DEFAULT_KB_NAME, "docs"),
  indexFile: path.join(DEFAULT_KB_ROOT, DEFAULT_KB_NAME, "kb.orama"),
};

export type KbErrorCode = "INVALID_KB_NAME" | "KB_NOT_FOUND" | "KB_EXISTS";

export class KbError extends Error {
  constructor(
    public readonly code: KbErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "KbError";
  }
}

export interface KbPaths {
  /** 知识库文件夹绝对路径 */
  root: string;
  /** 该知识库 Markdown 目录 */
  docsDir: string;
  /** 该知识库 Orama 索引文件 */
  indexFile: string;
}

export interface KnowledgeBaseManager {
  readonly root: string;
  /** 列出所有知识库名称（按中文排序） */
  list(): string[];
  /** 没有知识库时创建默认知识库 */
  ensureDefault(): string[];
  /** 解析并校验某个知识库的磁盘路径 */
  paths(name: unknown): KbPaths;
  /** 新建知识库及其 docs/{默认笔记本,资料} 目录 */
  create(name: unknown): string;
  /** 重命名知识库文件夹 */
  rename(from: unknown, to: unknown): string;
  /** 删除知识库文件夹（含 Markdown 与索引） */
  remove(name: unknown): void;
}

const ILLEGAL_CHARS = /[\\/:*?"<>|]/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** 校验知识库名称（即文件夹名），返回去首尾空白后的合法名称 */
export function validateKbName(raw: unknown): string {
  if (typeof raw !== "string") throw new KbError("INVALID_KB_NAME", "知识库名称必须为文本");
  const name = raw.trim();
  if (!name || name === "." || name === ".." || name.length > 64) {
    throw new KbError("INVALID_KB_NAME", "知识库名称需为 1~64 个字符，且不能为 . 或 ..");
  }
  const hasControlChar = [...name].some((ch) => ch.charCodeAt(0) < 32);
  if (hasControlChar || ILLEGAL_CHARS.test(name) || /^[. ]|[. ]$/.test(name)) {
    throw new KbError("INVALID_KB_NAME", '知识库名称不能包含控制字符或 \\ / : * ? " < > |，也不能以空格或点开头/结尾');
  }
  // Windows 保留设备名（含带扩展名的形式，如 CON.txt）
  const stem = name.split(".")[0] ?? "";
  if (WINDOWS_RESERVED.test(stem)) {
    throw new KbError("INVALID_KB_NAME", "知识库名称不能使用系统保留名称（CON、PRN、AUX、NUL、COM1~9、LPT1~9）");
  }
  return name;
}

/** 是否为合法知识库名称（供目录发现时过滤外部非法目录） */
export function isValidKbName(raw: unknown): boolean {
  try {
    validateKbName(raw);
    return true;
  } catch {
    return false;
  }
}

/** 构造管理器；测试传入临时 root 以隔离生产 data/ */
export function createKnowledgeBaseManager(root = DEFAULT_KB_ROOT): KnowledgeBaseManager {
  const rootAbs = path.resolve(root);

  function list(): string[] {
    if (!existsSync(rootAbs)) return [];
    return readdirSync(rootAbs, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isValidKbName(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, "zh-CN"));
  }

  /** Windows/macOS 文件系统大小写不敏感，按小写匹配已有文件夹 */
  function findExisting(name: string): string | undefined {
    const target = name.toLowerCase();
    return list().find((existing) => existing.toLowerCase() === target);
  }

  function paths(name: unknown): KbPaths {
    const clean = validateKbName(name);
    const dir = path.resolve(rootAbs, clean);
    if (path.dirname(dir) !== rootAbs) {
      throw new KbError("INVALID_KB_NAME", "知识库路径越界");
    }
    return {
      root: dir,
      docsDir: path.join(dir, "docs"),
      indexFile: path.join(dir, "kb.orama"),
    };
  }

  function create(name: unknown): string {
    const clean = validateKbName(name);
    if (findExisting(clean)) throw new KbError("KB_EXISTS", `知识库「${clean}」已存在`);
    const p = paths(clean);
    mkdirSync(p.docsDir, { recursive: true });
    mkdirSync(path.join(p.docsDir, DEFAULT_NOTEBOOK), { recursive: true });
    mkdirSync(path.join(p.docsDir, SCRAPED_NOTEBOOK), { recursive: true });
    return clean;
  }

  function rename(from: unknown, to: unknown): string {
    const oldInput = validateKbName(from);
    const newName = validateKbName(to);
    const oldName = findExisting(oldInput);
    if (!oldName) throw new KbError("KB_NOT_FOUND", `知识库「${oldInput}」不存在`);
    if (newName.toLowerCase() === oldName.toLowerCase()) {
      throw new KbError("KB_EXISTS", "新名称与当前名称相同");
    }
    if (findExisting(newName)) throw new KbError("KB_EXISTS", `知识库「${newName}」已存在`);
    renameSync(paths(oldName).root, paths(newName).root);
    return newName;
  }

  function remove(name: unknown): void {
    const clean = validateKbName(name);
    const existing = findExisting(clean);
    if (!existing) throw new KbError("KB_NOT_FOUND", `知识库「${clean}」不存在`);
    rmSync(paths(existing).root, { recursive: true, force: true });
  }

  function ensureDefault(): string[] {
    const items = list();
    if (items.length === 0) create(DEFAULT_KB_NAME);
    return list();
  }

  return { root: rootAbs, list, ensureDefault, paths, create, rename, remove };
}
