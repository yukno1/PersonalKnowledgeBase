/**
 * Markdown 文档存储与 HTML→Markdown 提取测试。
 * 隔离：所有文件读写都在临时目录，绝不碰生产 data/docs 与 data/kb.orama。
 */
import { describe, expect, test, beforeAll, beforeEach, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDocsStore, contentHash, DocsError } from "../docs";
import { extractContent, extractWithMarkdown } from "../ingest/extract";
import { DEFAULT_CONFIG } from "../config";
import { chunkDocument } from "../chunk/chunker";
import type { Document } from "../types";

let tempDir: string;
let docsDir: string;
let caseNo = 0;

beforeAll(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), "rag-docs-"));
});

beforeEach(() => {
  docsDir = path.join(tempDir, `case-${++caseNo}`);
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function makeDoc(overrides: Partial<Document> = {}): Document {
  return {
    id: "a1b2c3d4",
    url: "https://example.com/post",
    title: "示例：文章 / 标题",
    content: "plain body",
    fetchedAt: "2026-12-24T00:00:00.000Z",
    ...overrides,
  };
}

describe("HTML → Markdown 提取", () => {
  const html = `<html><head><title>标题 | 站点</title></head><body>
    <nav>导航噪声</nav><script>alert(1)</script>
    <article>
      <h1>正文大标题</h1>
      <p>第一段包含 <a href="https://example.com/a">链接</a> 和 <strong>加粗</strong>。</p>
      <ul><li>条目一</li><li>条目二</li></ul>
      <pre><code>const x = 1;</code></pre>
    </article>
    <footer>页脚噪声</footer>
  </body></html>`;

  test("保留标题/链接/列表/代码块并去掉脚本与导航", () => {
    const { title, markdown } = extractWithMarkdown(html, "https://example.com/post");
    expect(title).toBe("标题 | 站点");
    expect(markdown).toContain("# 标题 | 站点");
    expect(markdown).toContain("[链接](https://example.com/a)");
    expect(markdown).toContain("**加粗**");
    expect(markdown).toContain("- 条目一");
    expect(markdown).toContain("```");
    expect(markdown).not.toContain("alert(1)");
    expect(markdown).not.toContain("导航噪声");
    expect(markdown).not.toContain("页脚噪声");
    // 正文标题不与 front matter 标题重复
    expect(markdown.match(/^# 标题 \| 站点$/gm)?.length).toBe(1);
  });

  test("纯文本提取行为与重构前一致", () => {
    const plain = extractContent(html, "https://example.com/post");
    const withMd = extractWithMarkdown(html, "https://example.com/post");
    expect(withMd.title).toBe(plain.title);
    expect(withMd.content).toBe(plain.content);
    expect(plain.content).toContain("第一段包含 链接 和 加粗");
  });
});

describe("docs 存储", () => {
  test("contentHash 稳定，正文变化后改变", () => {
    expect(contentHash("hello 中文")).toBe(contentHash("hello 中文"));
    expect(contentHash("hello 中文")).not.toBe(contentHash("hello 中文!"));
  });

  test("write/read/list 保留中英文与特殊字符元数据，抓取写入资料目录且无 hash 前缀", async () => {
    const store = createDocsStore({ dir: docsDir });
    const doc = makeDoc();
    const saved = await store.saveScraped(doc, "# 标题\n\n正文内容\n");
    expect(saved.name).toBe("资料/示例：文章 _ 标题.md");
    expect(saved.folder).toBe("资料");
    expect(saved.title).toBe(doc.title);
    expect(saved.url).toBe(doc.url);
    expect(saved.fetchedAt).toBe(doc.fetchedAt);
    expect(saved.synced).toBe(true);

    const loaded = await store.read(saved.name, new Set([doc.id]));
    expect(loaded.content).toBe("# 标题\n\n正文内容\n");
    expect(loaded.synced).toBe(true);
    expect((await store.list(new Set([doc.id]))).length).toBe(1);
    // 索引里没有该文档时，同步状态为 false
    expect((await store.list(new Set()))[0]!.synced).toBe(false);
  });

  test("同 id 重复抓取通过 front matter 命中同一文件，标题变化则重命名且不产生重复", async () => {
    const store = createDocsStore({ dir: docsDir });
    const first = await store.saveScraped(makeDoc({ id: "11223344", title: "旧标题" }), "# 旧标题\n\n旧内容\n");
    const second = await store.saveScraped(makeDoc({ id: "11223344", title: "新标题" }), "# 新标题\n\n新内容\n");
    expect(first.name).toBe("资料/旧标题.md");
    expect(second.name).toBe("资料/新标题.md");
    expect(existsSync(path.join(docsDir, first.name))).toBe(false);
    const loaded = await store.read(second.name);
    expect(loaded.title).toBe("新标题");
    expect(loaded.content).toBe("# 新标题\n\n新内容\n");
    expect((await store.list()).filter((d) => d.id === "11223344").length).toBe(1);
  });

  test("编辑后未同步，markSynced 恢复已同步", async () => {
    const store = createDocsStore({ dir: docsDir });
    const saved = await store.saveScraped(makeDoc({ id: "aabbccdd" }), "# 标题\n\n正文\n");
    const indexed = new Set([saved.id]);
    await store.write({ name: saved.name, content: "# 新标题\n\n用户编辑后的内容\n" });
    expect((await store.read(saved.name, indexed)).synced).toBe(false);
    await store.markSynced(saved.name);
    expect((await store.read(saved.name, indexed)).synced).toBe(true);
  });

  test("笔记本：新建/重命名/删除与自定义笔记本写入", async () => {
    const store = createDocsStore({ dir: docsDir });
    expect(await store.createNotebook("  Java 基础 ")).toBe("Java 基础");
    expect(await store.createNotebook("资料")).toBe("资料");
    expect(await store.listNotebooks()).toEqual(["资料", "Java 基础"]);
    await expect(store.createNotebook("java 基础")).rejects.toMatchObject({
      code: "NOTEBOOK_EXISTS",
    });
    await expect(store.createNotebook("a/b")).rejects.toMatchObject({
      code: "INVALID_NOTEBOOK_NAME",
    });

    const doc = await store.write({
      folder: "Java 基础",
      title: "集合",
      content: "正文",
    });
    expect(doc.name).toBe("Java 基础/集合.md");
    expect(doc.folder).toBe("Java 基础");
    await expect(store.deleteNotebook("Java 基础")).rejects.toMatchObject({
      code: "NOTEBOOK_NOT_EMPTY",
    });

    expect(await store.renameNotebook("Java 基础", "Java 进阶")).toBe(
      "Java 进阶",
    );
    const renamed = (await store.list()).find((d) => d.id === doc.id);
    expect(renamed?.name).toBe("Java 进阶/集合.md");
    expect(renamed?.folder).toBe("Java 进阶");
    await expect(store.read("Java 基础/集合.md")).rejects.toMatchObject({
      code: "DOC_NOT_FOUND",
    });

    await store.delete("Java 进阶/集合.md");
    await store.deleteNotebook("Java 进阶");
    expect(await store.listNotebooks()).not.toContain("Java 进阶");
    await expect(store.deleteNotebook("不存在")).rejects.toMatchObject({
      code: "NOTEBOOK_NOT_FOUND",
    });
  });

  test("笔记本导入：复制其他知识库的文档，分配新 id 且标记未同步", async () => {
    const sourceDir = path.join(tempDir, `source-${++caseNo}`);
    const targetDir = path.join(tempDir, `target-${++caseNo}`);
    const source = createDocsStore({ dir: sourceDir });
    const target = createDocsStore({ dir: targetDir });
    const saved = await source.saveScraped(
      makeDoc({ id: "1234abcd", title: "文章" }),
      "# 文章\n\n正文\n",
    );
    await source.createNotebook("Java 基础");
    await source.write({
      folder: "Java 基础",
      title: "集合",
      content: "集合正文",
    });

    const first = await target.importNotebook(sourceDir, "Java 基础");
    expect(first.name).toBe("Java 基础");
    expect(first.docs).toEqual(["Java 基础/集合.md"]);
    const imported = (await target.list())[0]!;
    expect(imported.name).toBe("Java 基础/集合.md");
    expect(imported.title).toBe("集合");
    expect(imported.synced).toBe(false);
    const raw = readFileSync(path.join(targetDir, imported.name), "utf8");
    expect(raw).not.toContain("syncedHash:");
    expect((await target.read(imported.name)).content).toBe("集合正文\n");

    // 目标库已有同名笔记本时合并进去，同名文档在末尾追加数字
    const merged = await target.importNotebook(sourceDir, "Java 基础");
    expect(merged.name).toBe("Java 基础");
    expect(merged.docs).toEqual(["Java 基础/集合1.md"]);
    const copies = (await target.list()).filter(
      (d) => d.folder === "Java 基础",
    );
    expect(copies.map((d) => d.name).sort()).toEqual([
      "Java 基础/集合.md",
      "Java 基础/集合1.md",
    ]);
    const copy = copies.find((d) => d.name === "Java 基础/集合1.md")!;
    expect(copy.id).not.toBe(imported.id);
    expect(copy.title).toBe("集合1");
    expect(copy.synced).toBe(false);
    const mergedDoc = await target.read("Java 基础/集合1.md");
    expect(mergedDoc.title).toBe("集合1");
    expect(mergedDoc.content).toBe("集合正文\n");

    // 再次导入继续递增编号，不覆盖已有文件
    const third = await target.importNotebook(sourceDir, "Java 基础", "Java 副本");
    expect(third.name).toBe("Java 副本");
    const fourth = await target.importNotebook(sourceDir, "Java 基础");
    expect(fourth.docs).toEqual(["Java 基础/集合2.md"]);
    expect((await target.read("Java 基础/集合2.md")).title).toBe("集合2");

    await expect(
      target.importNotebook(sourceDir, "不存在"),
    ).rejects.toMatchObject({ code: "NOTEBOOK_NOT_FOUND" });
    await expect(
      target.importNotebook(sourceDir, "../x"),
    ).rejects.toMatchObject({ code: "INVALID_NOTEBOOK_NAME" });
    await expect(
      target.importNotebook(sourceDir, "Java 基础", "../y"),
    ).rejects.toMatchObject({ code: "INVALID_NOTEBOOK_NAME" });

    // 资料笔记本连同抓取文档一起导入
    const scraped = await target.importNotebook(sourceDir, "资料");
    expect(scraped.docs).toEqual(["资料/文章.md"]);
    const copied = await target.read("资料/文章.md");
    expect(copied.id).not.toBe(saved.id);
    expect(copied.synced).toBe(false);
    expect(copied.content).toBe(saved.content);
  });

  test("旧库沿用「笔记」目录，且「资料」始终排在最前", async () => {
    const store = createDocsStore({ dir: docsDir });
    await store.createNotebook("笔记");
    await store.createNotebook("资料");
    await store.createNotebook("测试1");
    expect(await store.listNotebooks()).toEqual(["资料", "笔记", "测试1"]);

    const created = await store.write({ title: "旧库笔记", content: "正文" });
    expect(created.name).toBe("笔记/旧库笔记.md");
    expect(await store.listNotebooks()).toEqual(["资料", "笔记", "测试1"]);
  });

  test("拒绝路径穿越与非法文件名", async () => {
    const store = createDocsStore({ dir: docsDir });
    for (const bad of [
      "../config.json",
      "sub/a.md",
      "a..b.md",
      "no-md.txt",
      "其他/非法.md",
      "笔记/../坏.md",
      "资料/sub/a.md",
      "/etc/passwd",
    ]) {
      await expect(store.read(bad)).rejects.toBeInstanceOf(DocsError);
      await expect(store.delete(bad)).rejects.toBeInstanceOf(DocsError);
    }
    await expect(store.read("missing.md")).rejects.toMatchObject({ code: "DOC_NOT_FOUND" });
  });

  test("新建笔记写入默认笔记本目录，资料排在最前，buildDocument 用 front matter 的 id 构造 Document", async () => {
    const store = createDocsStore({ dir: docsDir });
    await store.createNotebook("资料");
    await store.createNotebook("自定义");
    const created = await store.write({ title: "本地笔记", content: "# 本地笔记\n\n自行编写\n" });
    expect(created.name).toBe("默认笔记本/本地笔记.md");
    expect(created.folder).toBe("默认笔记本");
    expect(await store.listNotebooks()).toEqual(["资料", "默认笔记本", "自定义"]);
    expect(created.id).toMatch(/^[0-9a-f]{8}$/);
    expect(created.url).toBe("");
    expect(created.synced).toBe(false);

    const built = store.buildDocument(created);
    expect(built.id).toBe(created.id);
    expect(built.url).toBe(`docs://${created.id}`);
    expect(built.content).toBe("# 本地笔记\n\n自行编写\n");
    expect(chunkDocument(built, DEFAULT_CONFIG.chunk).length).toBeGreaterThan(0);

    await store.delete(created.name);
    expect(existsSync(path.join(docsDir, created.name))).toBe(false);
  });

  test("多个未命名文档按 1、2、3 递增编号，同名标题冲突同样编号", async () => {
    const store = createDocsStore({ dir: docsDir });
    const names: string[] = [];
    for (let i = 0; i < 3; i++) {
      names.push((await store.write({ content: "" })).name);
    }
    expect(names).toEqual([
      "默认笔记本/未命名文档.md",
      "默认笔记本/未命名文档1.md",
      "默认笔记本/未命名文档2.md",
    ]);

    const a = await store.write({ title: "重复标题", content: "A" });
    const b = await store.write({ title: "重复标题", content: "B" });
    expect(a.name).toBe("默认笔记本/重复标题.md");
    expect(b.name).toBe("默认笔记本/重复标题1.md");
    expect((await store.list()).length).toBe(5);
  });

  test("编辑器保存时按标题重命名磁盘文件，冲突编号且保留 id", async () => {
    const store = createDocsStore({ dir: docsDir });
    const created = await store.write({ title: "原始标题", content: "正文 A" });
    expect(created.name).toBe("默认笔记本/原始标题.md");
    const other = await store.write({ title: "目标标题", content: "正文 B" });

    // 标题改为已存在的文件名时自动追加编号
    const renamed = await store.write({
      name: created.name,
      title: "目标标题",
      content: "正文 A 已编辑",
    });
    expect(renamed.name).toBe("默认笔记本/目标标题1.md");
    expect(renamed.id).toBe(created.id);
    expect(renamed.title).toBe("目标标题");
    expect(renamed.content).toBe("正文 A 已编辑\n");
    expect(existsSync(path.join(docsDir, created.name))).toBe(false);
    expect(existsSync(path.join(docsDir, renamed.name))).toBe(true);
    expect((await store.read(other.name)).content).toBe("正文 B\n");

    // 标题未变时沿用原文件名
    const same = await store.write({ name: renamed.name, title: "目标标题", content: "再次编辑" });
    expect(same.name).toBe(renamed.name);
    expect((await store.list()).length).toBe(2);

    // markSynced 不传标题，不应触发改名
    await store.markSynced(renamed.name);
    expect((await store.list()).map((d) => d.name).sort()).toEqual([
      "默认笔记本/目标标题.md",
      "默认笔记本/目标标题1.md",
    ]);
  });

  test("按行解析 front matter，旧根目录文件按 url 归入笔记或资料", async () => {
    const store = createDocsStore({ dir: docsDir });
    await store.list(); // 确保测试目录已创建
    const file = path.join(docsDir, "manual.md");
    writeFileSync(file, "---\nid: ff00aa11\ntitle: 手写\nurl: \nfetchedAt: 2026-01-01T00:00:00.000Z\nsyncedHash: deadbeef\n---\n\n第一段\n\n---\n\n第二段\n", "utf8");
    const doc = await store.read("manual.md", new Set(["ff00aa11"]));
    expect(doc.folder).toBe("笔记");
    expect(doc.title).toBe("手写");
    expect(doc.content).toContain("第一段\n\n---\n\n第二段");
    expect(doc.synced).toBe(false); // 哈希与正文不一致

    const legacyScraped = path.join(docsDir, "788c41d0-旧抓取.md");
    writeFileSync(legacyScraped, "---\nid: 788c41d0\ntitle: 旧抓取\nurl: https://example.com/old\nfetchedAt: 2026-01-01T00:00:00.000Z\n---\n\n旧正文\n", "utf8");
    const legacy = await store.read("788c41d0-旧抓取.md");
    expect(legacy.folder).toBe("资料");
    expect(legacy.id).toBe("788c41d0");

    const notes = await store.list();
    expect(notes.map((d) => [d.name, d.folder])).toEqual([
      ["788c41d0-旧抓取.md", "资料"],
      ["manual.md", "笔记"],
    ]);
  });
});
