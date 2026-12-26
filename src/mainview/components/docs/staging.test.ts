import { describe, expect, test } from "bun:test";
import type { DocMeta } from "../../../shared/types";
import { reconcileStaged, stagedStorageKey } from "./staging";

function doc(name: string, synced: boolean): DocMeta {
  return {
    name,
    id: name,
    title: name,
    folder: "笔记",
    url: "",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    size: 10,
    synced,
  };
}

describe("入库暂存区（纯函数）", () => {
  test("按知识库隔离存储键", () => {
    expect(stagedStorageKey("默认知识库")).toBe(
      "dailyapp.stagedDocs.默认知识库",
    );
  });

  test("只保留仍存在且未入库的文件，并去重", () => {
    const list = [
      doc("a.md", false),
      doc("b.md", true),
      doc("c.md", false),
    ];
    expect(reconcileStaged(["a.md", "b.md", "gone.md", "a.md", "c.md"], list))
      .toEqual(["a.md", "c.md"]);
  });

  test("全部已同步或暂存为空时清空", () => {
    expect(reconcileStaged(["a.md"], [doc("a.md", true)])).toEqual([]);
    expect(reconcileStaged([], [doc("a.md", false)])).toEqual([]);
  });
});
