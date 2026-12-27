import { describe, expect, test } from "bun:test";
import type { TraceStep } from "../../../shared/types";
import { groupSessions, makeTitle, patchMessage, upsertStep } from "./state";
import type { ChatSession } from "./types";

const step = (id: string, status: TraceStep["status"]): TraceStep => ({
  id,
  kind: "tool",
  title: id,
  detail: status,
  status,
});

describe("聊天会话交互状态", () => {
  test("upsertStep 按 id 合并并保留首次顺序", () => {
    const first = upsertStep([], step("a", "running"));
    const second = upsertStep(first, step("b", "running"));
    const third = upsertStep(second, { ...step("a", "done"), durationMs: 12 });
    expect(third.map((s) => s.id)).toEqual(["a", "b"]);
    expect(third[0]!.status).toBe("done");
    expect(third[0]!.durationMs).toBe(12);
  });

  test("makeTitle 截断过长问题并压缩空白", () => {
    expect(makeTitle("  向量检索\n和 BM25   ")).toBe("向量检索 和 BM25");
    expect(makeTitle("一".repeat(40)).length).toBe(25);
  });

  test("groupSessions 按今天/近 7 天/更早分组且倒序", () => {
    const now = Date.now();
    const day = 86_400_000;
    const mk = (id: string, updatedAt: number): ChatSession => ({
      id, title: id, kb: "默认知识库", createdAt: updatedAt, updatedAt, messages: [],
    });
    const groups = groupSessions([
      mk("old", now - 30 * day),
      mk("week", now - 3 * day),
      mk("today2", now - 1000),
      mk("today1", now - 10_000),
    ]);
    expect(groups.map((g) => g.label)).toEqual(["今天", "最近 7 天", "更早"]);
    expect(groups[0]!.items.map((s) => s.id)).toEqual(["today2", "today1"]);
    expect(groups[1]!.items[0]!.id).toBe("week");
    expect(groups[2]!.items[0]!.id).toBe("old");
  });

  test("patchMessage 只更新指定会话的消息", () => {
    const s1: ChatSession = {
      id: "s1", title: "t1", kb: "kb", createdAt: 1, updatedAt: 1,
      messages: [
        { id: "m1", role: "assistant", content: "", createdAt: 1 },
        { id: "m2", role: "user", content: "hi", createdAt: 2 },
      ],
    };
    const s2: ChatSession = { ...s1, id: "s2", messages: [] };
    const next = patchMessage([s1, s2], "s1", "m1", { content: "答" });
    expect(next[0]!.messages[0]!.content).toBe("答");
    expect(next[0]!.messages[1]!.content).toBe("hi");
    expect(next[1]!.messages.length).toBe(0);
  });
});
