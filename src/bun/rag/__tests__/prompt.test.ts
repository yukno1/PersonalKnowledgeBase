import { describe, expect, test } from "bun:test";
import { buildContext, buildMessages, extractCitations } from "../generate/prompt";
import type { RetrievedResult } from "../types";

function makeRetrieved(n: number): RetrievedResult[] {
  return Array.from({ length: n }, (_, i) => ({
    chunk: {
      id: `c${i}`,
      documentId: "d1",
      index: i,
      text: `片段内容 ${i}`,
      url: `https://example.com/${i}`,
      title: `标题 ${i}`,
    },
    rrfScore: 0.1 - i * 0.01,
    vectorRank: i + 1,
    fulltextRank: i + 1,
  }));
}

describe("prompt 组装", () => {
  test("buildContext 生成编号来源", () => {
    const { context, sources } = buildContext(makeRetrieved(2));
    expect(context).toContain("[1]");
    expect(context).toContain("[2]");
    expect(sources).toHaveLength(2);
    expect(sources[0]!.index).toBe(1);
    expect(sources[1]!.chunkId).toBe("c1");
  });

  test("buildMessages 含 system 与 user", () => {
    const messages = buildMessages("问题？", makeRetrieved(1));
    expect(messages[0]!.role).toBe("system");
    expect(messages[1]!.role).toBe("user");
    expect(messages[1]!.content).toContain("问题？");
    expect(messages[1]!.content).toContain("参考资料");
  });

  test("空检索结果给出如实说明", () => {
    const messages = buildMessages("问题？", []);
    expect(messages[1]!.content).toContain("无法回答");
  });

  test("extractCitations 去重并排序", () => {
    expect(extractCitations("见[2]和[1]，还有[2]")).toEqual([1, 2]);
    expect(extractCitations("无引用")).toEqual([]);
  });
});
