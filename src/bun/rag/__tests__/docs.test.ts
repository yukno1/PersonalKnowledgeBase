/**
 * Markdown 文档存储与 HTML→Markdown 提取测试。
 * 隔离：所有文件读写都在临时目录，绝不碰生产 data/docs 与 data/kb.orama。
 */
import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDocsStore, contentHash, DocsError } from "../docs";
import { extractContent, extractWithMarkdown } from "../ingest/extract";
import { DEFAULT_CONFIG } from "../config";
import { chunkDocument } from "../chunk/chunker";
import type { Document } from "../types";

let tempDir: string;
let docsDir: string;

beforeAll(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), "rag-docs-"));
  docsDir = path.join(tempDir, "docs");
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

  test("write/read/list 保留中英文与特殊字符元数据", async () => {
    const store = createDocsStore({ dir: docsDir });
    const doc = makeDoc();
    const saved = await store.saveScraped(doc, "# 标题\n\n正文内容\n");
    expect(saved.name).toBe("a1b2c3d4-示例：文章 _ 标题.md");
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

  test("同 id 重复抓取复用同一文件并更新标题与正文，不产生重复", async () => {
    const store = createDocsStore({ dir: docsDir });
    const first = await store.saveScraped(makeDoc({ id: "11223344", title: "旧标题" }), "# 旧标题\n\n旧内容\n");
    const second = await store.saveScraped(makeDoc({ id: "11223344", title: "新标题" }), "# 新标题\n\n新内容\n");
    expect(second.name).toBe(first.name);
    const loaded = await store.read(first.name);
    expect(loaded.title).toBe("新标题");
    expect(loaded.content).toBe("# 新标题\n\n新内容\n");
    expect((await store.list()).filter((d) => d.id === "11223344").length).toBe(1);
  });

  test("编辑后未同步，markSynced 恢复已同步", async () => {
    const store = createDocsStore({ dir: docsDir });
    const meta = (await store.list())[0]!;
    const name = meta.name;
    const indexed = new Set([meta.id]);
    await store.write({ name, content: "# 新标题\n\n用户编辑后的内容\n" });
    expect((await store.read(name, indexed)).synced).toBe(false);
    await store.markSynced(name);
    expect((await store.read(name, indexed)).synced).toBe(true);
  });

  test("拒绝路径穿越与非法文件名", async () => {
    const store = createDocsStore({ dir: docsDir });
    for (const bad of ["../config.json", "sub/a.md", "a..b.md", "no-md.txt"]) {
      await expect(store.read(bad)).rejects.toBeInstanceOf(DocsError);
      await expect(store.delete(bad)).rejects.toBeInstanceOf(DocsError);
    }
    await expect(store.read("missing.md")).rejects.toMatchObject({ code: "DOC_NOT_FOUND" });
  });

  test("新建与删除文档，buildDocument 用 front matter 的 id 构造 Document", async () => {
    const store = createDocsStore({ dir: docsDir });
    const created = await store.write({ title: "本地笔记", content: "# 本地笔记\n\n自行编写\n" });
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

  test("按行解析 front matter，不把正文里的 --- 当作分隔符", async () => {
    const store = createDocsStore({ dir: docsDir });
    const file = path.join(docsDir, "manual.md");
    writeFileSync(file, "---\nid: ff00aa11\ntitle: 手写\nurl: \nfetchedAt: 2026-01-01T00:00:00.000Z\nsyncedHash: deadbeef\n---\n\n第一段\n\n---\n\n第二段\n", "utf8");
    const doc = await store.read("manual.md", new Set(["ff00aa11"]));
    expect(doc.title).toBe("手写");
    expect(doc.content).toContain("第一段\n\n---\n\n第二段");
    expect(doc.synced).toBe(false); // 哈希与正文不一致
  });
});
