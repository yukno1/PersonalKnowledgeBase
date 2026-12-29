import { describe, expect, it } from "bun:test";
import type { ChatMessage, LLMProvider } from "../types";
import { createTracer } from "../trace";
import { answerDirect, routeQuestion } from "../router";

function fakeLLM(reply: string | (() => string), name = "ollama:test"): {
  llm: LLMProvider;
  calls: Array<{ messages: ChatMessage[]; maxTokens?: number }>;
} {
  const calls: Array<{ messages: ChatMessage[]; maxTokens?: number }> = [];
  return {
    calls,
    llm: {
      name,
      async chat(messages, options) {
        calls.push({ messages, maxTokens: options?.maxTokens });
        return typeof reply === "function" ? reply() : reply;
      },
      async chatStream(messages, onToken) {
        calls.push({ messages });
        const text = typeof reply === "function" ? reply() : reply;
        onToken(text);
        return text;
      },
    },
  };
}

describe("意图路由", () => {
  it("问候类问题判定为 direct，且限制路由 token 开销", async () => {
    const { llm, calls } = fakeLLM('{"decision":"direct","reason":"问候寒暄"}');
    const tracer = createTracer();
    const result = await routeQuestion("你好", llm, tracer);

    expect(result.decision).toBe("direct");
    expect(result.reason).toBe("问候寒暄");
    expect(calls[0]?.maxTokens).toBe(256);
    expect(calls[0]?.messages[1]?.content).toBe("你好");
    expect(tracer.steps.map((s) => s.id)).toEqual(["router", "router"]);
    expect(tracer.steps.map((s) => s.status)).toEqual(["running", "done"]);
    expect(tracer.steps.at(-1)?.meta?.decision).toBe("direct");
  });

  it("知识库问题判定为 rag", async () => {
    const { llm } = fakeLLM('<think>需要查资料</think>\n{"decision":"rag","reason":"涉及文档内容"}');
    const tracer = createTracer();
    const result = await routeQuestion("RRF 融合排序是怎么做的？", llm, tracer);

    expect(result.decision).toBe("rag");
    expect(result.reason).toBe("涉及文档内容");
    expect(tracer.steps.at(-1)?.status).toBe("done");
  });

  it("输出无法解析时按规则兜底", async () => {
    const { llm } = fakeLLM("我觉得应该可以吧");
    const tracer = createTracer();
    expect((await routeQuestion("你好", llm, tracer)).decision).toBe("direct");
    expect((await routeQuestion("如何配置分块大小？", llm, tracer)).decision).toBe("rag");
  });

  it("路由调用失败时兜底且不中断问答", async () => {
    const { llm } = fakeLLM(() => {
      throw new Error("network down");
    });
    const tracer = createTracer();
    const result = await routeQuestion("hi", llm, tracer);

    expect(result.decision).toBe("direct");
    expect(result.reason).toContain("network down");
    expect(tracer.steps.at(-1)?.status).toBe("done");
  });

  it("抽取式兜底无真实 LLM 时默认走检索", async () => {
    const { llm, calls } = fakeLLM("", "extractive");
    const tracer = createTracer();
    const result = await routeQuestion("你好", llm, tracer);

    expect(result.decision).toBe("rag");
    expect(calls).toHaveLength(0);
    expect(tracer.steps.at(-1)?.meta?.decision).toBe("rag");
  });

  it("direct 分支直接用普通 system prompt 生成，不注入参考资料", async () => {
    const { llm, calls } = fakeLLM("你好！有什么可以帮你？");
    const tracer = createTracer();
    const tokens: string[] = [];
    const answer = await answerDirect("你好", llm, (t) => tokens.push(t), tracer);

    expect(answer).toBe("你好！有什么可以帮你？");
    expect(tokens.join("")).toBe(answer);
    expect(calls[0]?.messages[0]?.content).not.toContain("参考资料");
    expect(calls[0]?.messages[1]?.content).toBe("你好");
    expect(tracer.steps.map((s) => s.id)).toEqual(["generation", "generation"]);
    expect(tracer.steps.at(-1)?.meta?.route).toBe("direct");
  });
});
