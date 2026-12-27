/**
 * SQLite 元数据目录缓存测试：全部在临时目录内运行，绝不触碰生产 data/。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCatalog } from "../catalog";
import { createDocsStore } from "../docs";
import { createKnowledgeBaseManager } from "../kb";
import type { DocFolder } from "../types";

let root: string;
let manager: ReturnType<typeof createKnowledgeBaseManager>;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "rag-catalog-"));
  manager = createKnowledgeBaseManager(root);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** 通过 docs.ts 真实写入 md，保证 front matter 与 syncedHash 语义一致 */
async function writeMd(
  kb: string,
  rel: string,
  id: string,
  body: string,
  synced = false,
): Promise<void> {
  const store = createDocsStore({ dir: manager.paths(kb).docsDir });
  const [folder, file] = rel.split("/");
  const created = await store.write({
    folder: folder as DocFolder,
    title: (file ?? rel).replace(/\.md$/, ""),
    id,
    content: body,
  });
  if (synced) await store.markSynced(created.name);
}

describe("SQLite 元数据目录缓存", () => {
  test("启动时对账：知识库与文档元数据与 docs.ts 契约一致", async () => {
    manager.create("默认知识库");
    await writeMd("默认知识库", "笔记/a.md", "aaaa0001", "第一条正文", true);
    await writeMd("默认知识库", "资料/b.md", "bbbb0002", "第二条正文", false);

    const catalog = createCatalog({ root });
    catalog.sync();
    catalog.syncIndex(
      "默认知识库",
      { documents: 1, chunks: 2, dimension: 512 },
      ["aaaa0001"],
    );

    try {
      expect(catalog.listKbs()).toEqual(["默认知识库"]);
      expect(catalog.stats("默认知识库")).toEqual({
        documents: 1,
        chunks: 2,
        dimension: 512,
      });
      expect(catalog.indexedIds("默认知识库")).toEqual(new Set(["aaaa0001"]));
      expect(catalog.hasIndex("默认知识库")).toBe(true);

      const docsList = catalog.listDocs("默认知识库");
      const refList = await createDocsStore({
        dir: manager.paths("默认知识库").docsDir,
      }).list(catalog.indexedIds("默认知识库"));
      expect(docsList).toEqual(refList);
      expect(docsList.find((d) => d.name === "笔记/a.md")?.synced).toBe(true);
      expect(docsList.find((d) => d.name === "资料/b.md")?.synced).toBe(false);

      const detail = catalog.readDoc("默认知识库", "笔记/a.md");
      expect(detail.content).toBe("第一条正文\n");
      expect(detail.title).toBe("a");
      expect(detail.synced).toBe(true);
    } finally {
      catalog.close();
    }
  });

  test("重开 SQLite 文件直接读缓存，无需重新 sync", async () => {
    manager.create("默认知识库");
    await writeMd("默认知识库", "笔记/a.md", "aaaa0001", "持久化正文", true);
    const first = createCatalog({ root });
    first.sync();
    first.syncIndex("默认知识库", { documents: 1, chunks: 1, dimension: 512 }, [
      "aaaa0001",
    ]);
    first.close();

    // 重新打开但不调用 sync()：模拟浏览器刷新后的下一个请求
    const second = createCatalog({ root });
    try {
      expect(second.listKbs()).toEqual(["默认知识库"]);
      expect(second.checkStale()).toEqual([]);
      expect(second.listDocs("默认知识库")[0]?.synced).toBe(true);
      expect(second.readDoc("默认知识库", "笔记/a.md").content).toBe(
        "持久化正文\n",
      );
    } finally {
      second.close();
    }
  });

  test("写穿：知识库增删改名与文档保存、删除、索引同步", async () => {
    const catalog = createCatalog({ root });
    catalog.sync();
    try {
      catalog.addKb("语文");
      await writeMd("语文", "笔记/诗.md", "cccc0003", "静夜思", true);
      catalog.syncDocFile("语文", "笔记/诗.md");
      catalog.syncIndex("语文", { documents: 1, chunks: 3, dimension: 512 }, [
        "cccc0003",
      ]);
      expect(catalog.listDocs("语文")[0]?.synced).toBe(true);

      catalog.renameKb("语文", "数学");
      expect(catalog.listKbs()).toEqual(["数学"]);
      expect(catalog.listDocs("数学")[0]?.name).toBe("笔记/诗.md");
      expect(catalog.stats("数学")).toEqual({
        documents: 1,
        chunks: 3,
        dimension: 512,
      });
      expect(catalog.indexedIds("数学")).toEqual(new Set(["cccc0003"]));

      catalog.removeDocFile("数学", "笔记/诗.md");
      expect(catalog.listDocs("数学")).toEqual([]);
      catalog.syncIndex(
        "数学",
        { documents: 0, chunks: 0, dimension: 512 },
        [],
      );
      expect(catalog.hasIndex("数学")).toBe(true);

      catalog.removeKb("数学");
      expect(catalog.listKbs()).toEqual([]);
      expect(catalog.listDocs("数学")).toEqual([]);
    } finally {
      catalog.close();
    }
  });

  test("外部目录改动通过 mtime 增量检测并标记索引待刷新", async () => {
    manager.create("默认知识库");
    await writeMd("默认知识库", "笔记/a.md", "aaaa0001", "原文", true);
    const catalog = createCatalog({ root });
    catalog.sync();
    catalog.syncIndex(
      "默认知识库",
      { documents: 1, chunks: 1, dimension: 512 },
      ["aaaa0001"],
    );

    try {
      expect(catalog.checkStale()).toEqual([]);
      expect(catalog.hasIndex("默认知识库")).toBe(true);

      // 外部新增 md 文件与更新 kb.orama mtime
      await writeMd(
        "默认知识库",
        "资料/外部.md",
        "dddd0004",
        "外部写入",
        false,
      );
      const indexFile = manager.paths("默认知识库").indexFile;
      writeFileSync(indexFile, "{}", "utf8");
      const future = new Date(Date.now() + 5000);
      utimesSync(indexFile, future, future);

      const dirty = catalog.checkStale();
      expect(dirty).toContain("默认知识库");
      expect(catalog.hasIndex("默认知识库")).toBe(false);
      expect(catalog.listDocs("默认知识库").map((d) => d.name)).toEqual([
        "笔记/a.md",
        "资料/外部.md",
      ]);
      expect(
        catalog.listDocs("默认知识库").find((d) => d.name === "资料/外部.md")
          ?.synced,
      ).toBe(false);
    } finally {
      catalog.close();
    }
  });
});
