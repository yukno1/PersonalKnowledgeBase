/**
 * 意图路由：先让 LLM 判断问题是否需要检索知识库，再决定走 RAG 还是直接回答。
 *
 * 为什么需要它？
 * 以往「你好」这类问候也会走向量化 + 双路检索 + 引用约束，既浪费开销，
 * 还会逼着模型在无关资料里凑出"资料中没有相关信息"。路由把两类请求分开：
 *   - rag：需要本地资料才能回答 → 向量化 → 混合检索 → RAG prompt → 生成 → grounded 评估
 *   - direct：问候/闲聊/通用请求 → 普通 system prompt → 直接流式生成（无检索、无来源）
 *
 * 路由输出只作为工作流分支依据，且完整记录在 TraceStep 里，便于观察真实链路。
 */
import type { ChatMessage, LLMProvider, RouteDecision } from "./types";
import type { TraceCollector } from "./trace";
import { buildDirectMessages } from "./generate/prompt";

export interface RouteResult {
  decision: RouteDecision;
  reason: string;
}

const ROUTER_SYSTEM_PROMPT = `你是本地知识库问答系统的意图路由器。判断用户的问题是否需要检索知识库资料。
判定标准：只要问题可能涉及知识库中的文档、项目资料、具体技术/业务事实、数据、操作步骤、概念解释、总结或对比，就必须输出 rag——即使你凭常识也能回答，因为答案必须基于资料并可引用。拿不准时一律输出 rag。
只有以下情况才输出 direct：纯问候/寒暄/感谢/告别、闲聊、简单确认、与知识库无关的通用翻译/改写/写作、无需任何资料的简单常识（如算术）。
只输出一个 JSON 对象：{"decision":"rag"|"direct","reason":"不超过15字的简短理由"}，不要输出其他文字。
示例：
"你好" → {"decision":"direct","reason":"问候寒暄"}
"RAG 的 RRF 融合排序是怎么做的？" → {"decision":"rag","reason":"涉及资料中的技术细节"}
"知识库里有哪些核心内容？" → {"decision":"rag","reason":"需要检索本地资料"}
"帮我把这句话翻译成英文" → {"decision":"direct","reason":"通用翻译，无需检索"}`;

/** 明显的寒暄/确认类消息；用于 LLM 输出无法解析时的兜底 */
const CHITCHAT_RE =
  /^(你好|您好|嗨|哈喽|早上好|下午好|晚上好|在吗|谢谢|感谢|多谢|再见|拜拜|好的|收到|明白了|ok|thanks|thank you|hello|hi|hey|bye)[!！。.,，~～\s?？]*$/i;

function heuristicRoute(question: string): RouteResult {
  const text = question.trim();
  return CHITCHAT_RE.test(text)
    ? { decision: "direct", reason: "问候或确认，无需检索" }
    : { decision: "rag", reason: "默认按知识库问题检索" };
}

function parseDecision(raw: string): RouteResult | null {
  // 兼容 thinking 模型在 JSON 前附带 <think>...</think> 或代码块
  const match = raw.match(/"decision"\s*:\s*"(rag|direct)"/i);
  const decision = match?.[1]?.toLowerCase() as RouteDecision | undefined;
  if (!decision) return null;
  const reasonMatch = raw.match(/"reason"\s*:\s*"([^"]{1,60})"/);
  return {
    decision,
    reason: reasonMatch?.[1]?.trim() || (decision === "direct" ? "无需检索" : "需要检索资料"),
  };
}

/** 执行路由并把决策写入执行轨迹 */
export async function routeQuestion(
  question: string,
  llm: LLMProvider,
  tracer: TraceCollector,
): Promise<RouteResult> {
  tracer.start("router", "router", "意图路由", `判断「${question.slice(0, 30)}」是否需要检索知识库`, "llm.chat", {
    provider: llm.name,
  });

  // 抽取式兜底没有真正的 LLM，无法做语义路由，只能默认走检索
  if (llm.name === "extractive") {
    const result: RouteResult = { decision: "rag", reason: "抽取式模式无可用 LLM，默认走检索" };
    tracer.finish("router", `需要检索：${result.reason}`, { decision: result.decision, reason: result.reason });
    return result;
  }

  const messages: ChatMessage[] = [
    { role: "system", content: ROUTER_SYSTEM_PROMPT },
    { role: "user", content: question },
  ];

  try {
    const raw = await llm.chat(messages, { maxTokens: 256 });
    const parsed = parseDecision(raw);
    if (parsed) {
      tracer.finish(
        "router",
        parsed.decision === "rag"
          ? `需要检索：${parsed.reason}`
          : `无需检索，直接回答：${parsed.reason}`,
        { decision: parsed.decision, reason: parsed.reason },
      );
      return parsed;
    }
    const fallback = heuristicRoute(question);
    const result = { ...fallback, reason: `路由响应未能解析，按规则兜底：${fallback.reason}` };
    tracer.finish("router", result.decision === "rag" ? `需要检索：${result.reason}` : `无需检索，直接回答：${result.reason}`, {
      decision: result.decision,
      reason: result.reason,
    });
    return result;
  } catch (err) {
    const fallback = heuristicRoute(question);
    const detail = err instanceof Error ? err.message : String(err);
    const result = { ...fallback, reason: `路由调用失败（${detail}），按规则兜底：${fallback.reason}` };
    tracer.finish("router", result.decision === "rag" ? `需要检索：${result.reason}` : `无需检索，直接回答：${result.reason}`, {
      decision: result.decision,
      reason: result.reason,
      fallback: true,
    });
    return result;
  }
}

/** 直接回答分支：不注入检索上下文，不做 grounded 评估 */
export async function answerDirect(
  question: string,
  llm: LLMProvider,
  onToken: ((token: string) => void) | undefined,
  tracer: TraceCollector,
): Promise<string> {
  const messages = buildDirectMessages(question);
  const tool = onToken ? "llm.chatStream" : "llm.chat";
  tracer.start(
    "generation",
    "generation",
    "生成回答",
    `${llm.name}${onToken ? " · 流式" : ""} · 无需检索`,
    tool,
    { provider: llm.name, streaming: Boolean(onToken), route: "direct" },
  );
  let answer: string;
  try {
    answer = onToken ? await llm.chatStream(messages, onToken) : await llm.chat(messages);
  } catch (err) {
    tracer.fail("generation", err instanceof Error ? err.message : String(err));
    throw err;
  }
  tracer.finish("generation", `生成 ${answer.length} 字`);
  return answer;
}
