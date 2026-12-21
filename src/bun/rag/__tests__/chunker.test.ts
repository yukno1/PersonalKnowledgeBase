import { describe, expect, test } from "bun:test";
import { chunkDocument } from "../chunk/chunker";
import type { Document } from "../types";

function makeDoc(content: string): Document {
  return {
    id: "doc1",
    url: "https://example.com/a",
    title: "测试文档",
    content,
    fetchedAt: "2026-01-01T00:00:00Z",
  };
}

describe("chunker 分块策略", () => {
  test("空文本返回 0 块", () => {
    expect(chunkDocument(makeDoc(""), { strategy: "fixed", size: 10, overlap: 2 })).toHaveLength(0);
  });

  test("固定长度切分正确", () => {
    const chunks = chunkDocument(makeDoc("abcdefghij"), { strategy: "fixed", size: 4, overlap: 0 });
    expect(chunks.map((c) => c.text)).toEqual(["abcd", "efgh", "ij"]);
    expect(chunks[0]!.id).toBe("doc1:0");
  });

  test("重叠窗口推进步长正确", () => {
    const chunks = chunkDocument(makeDoc("abcdefghij"), { strategy: "overlap", size: 4, overlap: 2 });
    // step = 2 → [0:4] abcd, [2:6] cdef, [4:8] efgh, [6:10] ghij, [8:12] ij
    expect(chunks[0]!.text).toBe("abcd");
    expect(chunks[1]!.text).toBe("cdef");
    expect(chunks.length).toBeGreaterThanOrEqual(4);
  });

  test("按段落切分保留段落边界", () => {
    const doc = makeDoc("第一段内容在这里。\n\n第二段内容在这里。\n\n第三段。");
    const chunks = chunkDocument(doc, { strategy: "paragraph", size: 100, overlap: 0 });
    expect(chunks.length).toBe(1); // 短段落合并到一块
    expect(chunks[0]!.text).toContain("第一段");
    expect(chunks[0]!.text).toContain("第三段");
  });

  test("chunk 继承溯源信息", () => {
    const chunks = chunkDocument(makeDoc("hello world"), { strategy: "fixed", size: 5, overlap: 0 });
    expect(chunks[0]!.url).toBe("https://example.com/a");
    expect(chunks[0]!.title).toBe("测试文档");
  });
});
