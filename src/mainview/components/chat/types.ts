import type {
  EvaluationResult,
  RetrievedResult,
  RouteDecision,
  SourceRef,
  TraceStep,
} from "../../../shared/types";

/** 一条会话消息：assistant 消息同时保存真实执行轨迹、引用与评估，便于回看 */
export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  status?: "streaming" | "done" | "error";
  trace?: TraceStep[];
  sources?: SourceRef[];
  retrieved?: RetrievedResult[];
  evaluation?: EvaluationResult;
  route?: RouteDecision;
  error?: string;
}

/** 一次对话会话，持久保存在浏览器 localStorage */
export interface ChatSession {
  id: string;
  title: string;
  kb: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessageItem[];
}

export const QUICK_ACTIONS = [
  {
    label: "知识库问答",
    prompt: "知识库里有哪些核心内容？请结合引用简要概括。",
    icon: "sparkles",
  },
  {
    label: "检索原理",
    prompt: "向量检索和 BM25 全文检索各有什么特点，RRF 为什么能融合它们？",
    icon: "search",
  },
  {
    label: "来源溯源",
    prompt: "回答时如何保证每个结论都能追溯到知识库中的原始片段？",
    icon: "quote",
  },
  {
    label: "评估解读",
    prompt: "grounded 和引用编号是如何判定的？怎样评估检索质量？",
    icon: "chart",
  },
] as const;
