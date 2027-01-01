/**
 * 多知识库目录管理与隔离测试：全部在临时目录内运行，绝不触碰生产 data/。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_CONFIG } from "../config";
import { createDocsStore } from "../docs";
import {
  createKnowledgeBaseManager,
  DEFAULT_KB_NAME,
  DEFAULT_KB_PATHS,
  isValidKbName,
  KbError,
  validateKbName,
} from "../kb";
import { createStore } from "../store/provider";
import type { StoredChunk } from "../types";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "rag-kb-manager-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("知识库名称校验", () => {
  test("允许中文、字母数字、空格与 -_，并去除首尾空白", () => {
    expect(validateKbName("  Java 学习资料 ")).toBe("Java 学习资料");
    expect(validateKbName("笔记_2026-v1")).toBe("笔记_2026-v1");
  });

  test("拒绝空名、超长、路径穿越与 Windows 非法字符/保留名", () => {
    for (const bad of [
      "",
      "   ",
      ".",
      "..",
      "../escape",
      "a/b",
      "a\\b",
      "a:b",
      'a?b*c',
      "a<b>c|d",
      "CON",
      "nul.txt",
      "com1",
      ".hidden",
      "trailing.",
      "x".repeat(65),
      123,
    ]) {
      expect(() => validateKbName(bad)).toThrow(KbError);
      expect(isValidKbName(bad)).toBe(false);
    }
  });

  test("默认路径常量与管理器解析结果一致（demo/docs/store 单一来源）", () => {
    const manager = createKnowledgeBaseManager();
    expect(DEFAULT_KB_PATHS).toEqual(manager.paths(DEFAULT_KB_NAME));
  });
});

describe("知识库目录生命周期", () => {
  test("ensureDefault 在空目录创建默认库，list 按名称排序", () => {
    const manager = createKnowledgeBaseManager(root);
    expect(manager.list()).toEqual([]);
    expect(manager.ensureDefault()).toEqual([DEFAULT_KB_NAME]);
    expect(existsSync(path.join(root, DEFAULT_KB_NAME, "docs", "默认笔记本"))).toBe(true);
    expect(existsSync(path.join(root, DEFAULT_KB_NAME, "docs", "资料"))).toBe(true);
    const p = manager.paths(DEFAULT_KB_NAME);
    expect(p.indexFile).toBe(path.join(root, DEFAULT_KB_NAME, "kb.orama"));
    expect(p.docsDir).toBe(path.join(root, DEFAULT_KB_NAME, "docs"));
  });

  test("新建、大小写不敏感重名校验、重命名与删除", () => {
    const manager = createKnowledgeBaseManager(root);
    expect(manager.create("AI")).toBe("AI");
    expect(() => manager.create("ai")).toThrow("已存在");
    expect(() => manager.create("../evil")).toThrow(KbError);
    expect(manager.list()).toEqual(["AI"]);
    expect(manager.rename("ai", "机器学习")).toBe("机器学习");
    expect(manager.list()).toEqual(["机器学习"]);
    expect(() => manager.rename("机器学习", "机器学习")).toThrow(KbError);
    manager.remove("机器学习");
    expect(manager.list()).toEqual([]);
    expect(() => manager.remove("机器学习")).toThrow("不存在");
  });

  test("paths 拒绝越界名称", () => {
    const manager = createKnowledgeBaseManager(root);
    expect(() => manager.paths("../outside")).toThrow(KbError);
    expect(() => manager.paths("a/b")).toThrow(KbError);
  });

  test("目录发现忽略隐藏目录与不合法名称目录", () => {
    const manager = createKnowledgeBaseManager(root);
    manager.create("正常库");
    mkdirSync(path.join(root, ".hidden"));
    // Windows 不允许用非法文件名建目录，这里只验证隐藏目录过滤与合法名判定
    expect(manager.list()).toEqual(["正常库"]);
  });
});

describe("两库存储隔离", () => {
  test("各自的 Orama 索引与 docs 目录互不串数据", async () => {
    const manager = createKnowledgeBaseManager(root);
    const a = manager.paths(manager.create("库A"));
    const b = manager.paths(manager.create("库B"));

    const config = structuredClone(DEFAULT_CONFIG);
    config.embedding.dimension = 4;
    const makeChunk = (id: string, text: string): StoredChunk => ({
      id,
      documentId: id,
      index: 0,
      text,
      title: id,
      url: `https://example.com/${id}`,
      embedding: [1, 0, 0, 0],
    });

    const storeA = createStore(config, { indexFile: a.indexFile });
    const storeB = createStore(config, { indexFile: b.indexFile });
    await storeA.upsert([makeChunk("da", "只属于库A的内容")]);
    await storeB.upsert([makeChunk("db", "只属于库B的内容")]);

    expect((await storeA.stats()).chunks).toBe(1);
    expect((await storeB.stats()).chunks).toBe(1);
    expect((await storeA.listChunks()).map((c) => c.id)).toEqual(["da"]);
    expect((await storeB.listChunks()).map((c) => c.id)).toEqual(["db"]);

    const docsA = createDocsStore({ dir: a.docsDir });
    const docsB = createDocsStore({ dir: b.docsDir });
    const written = await docsA.write({ title: "笔记A", content: "正文A" });
    expect((await docsA.list()).map((d) => d.name)).toEqual([written.name]);
    expect(await docsB.list()).toEqual([]);
    await storeA.close();
    await storeB.close();
  });
});
