import { describe, expect, it } from "bun:test";
import type { ChatMessage, LLMProvider } from "../types";
import { createTracer } from "../trace";
import { answerDirect, routeQuestion } from "../router";
import type { LayaRoutePrediction, LayaRouter } from "../router-laya";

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

function fakeLayaRouter(
  predict: (question: string) => LayaRoutePrediction | Promise<LayaRoutePrediction>,
): { router: LayaRouter; questions: string[] } {
  const questions: string[] = [];
  return {
    questions,
    router: {
      name: "onnx:onnx-community/laya-onnx",
      async predict(question) {
        questions.push(question);
        return predict(question);
      },
    },
  };
}

describe("意图路由", () => {
  it("laya 判定需要检索时走 rag，并记录概率与轨迹", async () => {
    const { router, questions } = fakeLayaRouter(() => ({
      decision: "rag",
      probabilities: { rag: 0.93, direct: 0.07 },
    }));
    const tracer = createTracer();
    const result = await routeQuestion("RRF 融合排序是怎么做的？", tracer, router);

    expect(result.decision).toBe("rag");
    expect(result.reason).toContain("需要检索");
    expect(result.reason).toContain("0.93");
    expect(questions).toEqual(["RRF 融合排序是怎么做的？"]);
    expect(tracer.steps.map((s) => s.id)).toEqual(["router", "router"]);
    expect(tracer.steps.map((s) => s.status)).toEqual(["running", "done"]);
    expect(tracer.steps[0]?.tool).toBe("laya.decide");
    expect(tracer.steps.at(-1)?.meta?.decision).toBe("rag");
    expect(tracer.steps.at(-1)?.meta?.provider).toBe("onnx:onnx-community/laya-onnx");
  });

  it("laya 判定无需检索时走 direct", async () => {
    const { router } = fakeLayaRouter(() => ({
      decision: "direct",
      probabilities: { rag: 0.12, direct: 0.88 },
    }));
    const tracer = createTracer();
    const result = await routeQuestion("你好", tracer, router);

    expect(result.decision).toBe("direct");
    expect(result.reason).toContain("无需检索");
    expect(result.reason).toContain("0.88");
    expect(tracer.steps.at(-1)?.meta?.decision).toBe("direct");
  });

  it("模型不可用时按规则兜底且不中断问答", async () => {
    const { router } = fakeLayaRouter(() => {
      throw new Error("model missing");
    });
    const tracer = createTracer();
    const hello = await routeQuestion("你好", tracer, router);
    const kb = await routeQuestion("如何配置分块大小？", tracer, router);

    expect(hello.decision).toBe("direct");
    expect(hello.reason).toContain("model missing");
    expect(kb.decision).toBe("rag");
    expect(tracer.steps.at(-1)?.status).toBe("done");
    expect(tracer.steps.at(-1)?.meta?.fallback).toBe(true);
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
