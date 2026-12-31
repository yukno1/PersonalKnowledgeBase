/**
 * 意图路由：先让本地 ONNX 决策模型（laya-onnx）判断问题是否需要检索知识库，再决定走 RAG 还是直接回答。
 *
 * 为什么需要它？
 * 以往「你好」这类问候也会走向量化 + 双路检索 + 引用约束，既浪费开销，
 * 还会逼着模型在无关资料里凑出"资料中没有相关信息"。路由把两类请求分开：
 *   - rag：需要本地资料才能回答 → 向量化 → 混合检索 → RAG prompt → 生成 → grounded 评估
 *   - direct：问候/闲聊/通用请求 → 普通 system prompt → 直接流式生成（无检索、无来源）
 *
 * 路由模型是本地 onnx-community/laya-onnx（见 router-laya.ts），不占用生成 LLM；
 * 模型缺失或推理失败时退回关键词规则，保证问答链路不中断。
 * 路由输出只作为工作流分支依据，且完整记录在 TraceStep 里，便于观察真实链路。
 */
import type { ChatMessage, LLMProvider, RouteDecision } from "./types";
import type { TraceCollector } from "./trace";
import { buildDirectMessages } from "./generate/prompt";
import { createLayaRouter, type LayaRouter } from "./router-laya";

export interface RouteResult {
	decision: RouteDecision;
	reason: string;
}

/** 明显的寒暄/确认类消息；用于路由模型不可用时的规则兜底 */
const CHITCHAT_RE =
	/^(你好|您好|嗨|哈喽|早上好|下午好|晚上好|在吗|谢谢|感谢|多谢|再见|拜拜|好的|收到|明白了|ok|thanks|thank you|hello|hi|hey|bye)[!！。.,，~～\s?？]*$/i;

function heuristicRoute(question: string): RouteResult {
	const text = question.trim();
	return CHITCHAT_RE.test(text)
		? { decision: "direct", reason: "问候或确认，无需检索" }
		: { decision: "rag", reason: "默认按知识库问题检索" };
}

let sharedRouter: LayaRouter | null = null;

/** 默认路由模型进程内单例（懒加载；模型加载失败后下次可重试） */
function getDefaultRouter(): LayaRouter {
	return (sharedRouter ??= createLayaRouter());
}

function formatProbability(value: number): string {
	return value.toFixed(2);
}

/** 执行路由并把决策写入执行轨迹 */
export async function routeQuestion(
	question: string,
	tracer: TraceCollector,
	router: LayaRouter = getDefaultRouter(),
): Promise<RouteResult> {
	tracer.start(
		"router",
		"router",
		"意图路由",
		`判断「${question.slice(0, 30)}」是否需要检索知识库`,
		"laya.decide",
		{ provider: router.name },
	);

	try {
		const prediction = await router.predict(question);
		const { decision, probabilities } = prediction;
		const confidence =
			decision === "rag" ? probabilities.rag : probabilities.direct;
		const reason =
			decision === "rag"
				? `laya 判定需要检索（p=${formatProbability(confidence)}）`
				: `laya 判定无需检索（p=${formatProbability(confidence)}）`;
		tracer.finish(
			"router",
			decision === "rag"
				? `需要检索：${reason}`
				: `无需检索，直接回答：${reason}`,
			{
				decision,
				reason,
				provider: router.name,
				ragProbability: probabilities.rag,
				directProbability: probabilities.direct,
			},
		);
		return { decision, reason };
	} catch (err) {
		const fallback = heuristicRoute(question);
		const detail = err instanceof Error ? err.message : String(err);
		const reason = `laya 路由失败（${detail}），按规则兜底：${fallback.reason}`;
		console.warn(`[router] ${reason}`);
		tracer.finish(
			"router",
			fallback.decision === "rag"
				? `需要检索：${reason}`
				: `无需检索，直接回答：${reason}`,
			{
				decision: fallback.decision,
				reason,
				provider: router.name,
				fallback: true,
			},
		);
		return { ...fallback, reason };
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
		answer = onToken
			? await llm.chatStream(messages, onToken)
			: await llm.chat(messages);
	} catch (err) {
		tracer.fail("generation", err instanceof Error ? err.message : String(err));
		throw err;
	}
	tracer.finish("generation", `生成 ${answer.length} 字`);
	return answer;
}
