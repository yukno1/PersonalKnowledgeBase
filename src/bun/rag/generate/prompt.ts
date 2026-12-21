/**
 * Prompt 组装：手写上下文拼接，带引用编号和防幻觉约束。
 * 这是"检索结果 → LLM 输入"的桥梁，写好它能显著降低幻觉。
 */
import type { RetrievedResult, SourceRef } from "../types";

const SYSTEM_PROMPT = `你是一个基于给定资料回答问题的助手。规则：
1. 只使用下面【参考资料】中的内容回答，不要编造资料里没有的信息。
2. 每个关键事实都要用 [编号] 标注来源，例如：根据资料[1]，……
3. 如果资料不足以回答，就明确说"资料中没有相关信息"，不要猜测。
4. 回答用简洁的中文。`;

/** 把检索结果组装成带编号的参考上下文 */
export function buildContext(items: RetrievedResult[]): { context: string; sources: SourceRef[] } {
  const lines: string[] = [];
  const sources: SourceRef[] = [];

  items.forEach((item, i) => {
    const n = i + 1;
    lines.push(`[${n}] ${item.chunk.title}\n来源：${item.chunk.url}\n${item.chunk.text}`);
    sources.push({
      index: n,
      chunkId: item.chunk.id,
      documentId: item.chunk.documentId,
      url: item.chunk.url,
      title: item.chunk.title,
      text: item.chunk.text,
    });
  });

  return { context: lines.join("\n\n"), sources };
}

/** 生成完整消息数组（system + user） */
export function buildMessages(question: string, items: RetrievedResult[]): Array<{ role: "system" | "user"; content: string }> {
  const { context } = buildContext(items);
  const userContent = context
    ? `【参考资料】\n${context}\n\n【问题】\n${question}\n\n请根据上述资料回答，并用 [编号] 标注来源。`
    : `【问题】\n${question}\n\n资料库为空或未检索到相关内容，请如实说明无法回答。`;
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];
}

/** 从回答文本里抽出引用编号，如 [1] [3] */
export function extractCitations(answer: string): number[] {
  const nums = answer.match(/\[(\d+)\]/g) ?? [];
  return [...new Set(nums.map((n) => Number(n.slice(1, -1))))].sort((a, b) => a - b);
}
