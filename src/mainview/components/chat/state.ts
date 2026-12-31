import type { SourceRef, TraceStep } from "../../../shared/types";
import type { ChatMessageItem, ChatSession } from "./types";

const STORAGE_KEY = "dailyapp.chatSessions";
const MAX_SESSIONS = 30;

export function makeId(): string {
  return globalThis.crypto.randomUUID();
}

/** 以第一条问题生成会话标题（过长截断） */
export function makeTitle(question: string): string {
  const clean = question.replace(/\s+/g, " ").trim();
  return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean || "新对话";
}

export function createSession(kb: string): ChatSession {
  const now = Date.now();
  return { id: makeId(), title: "新对话", kb, createdAt: now, updatedAt: now, messages: [] };
}

/**
 * 按 id 合并轨迹步骤：后端对同一步会先发 running、再发 done/error，
 * 这里原地更新而保持首次出现的顺序，避免列表重复或跳动。
 */
export function upsertStep(steps: TraceStep[], step: TraceStep): TraceStep[] {
  const index = steps.findIndex((s) => s.id === step.id);
  if (index < 0) return [...steps, step];
  const next = [...steps];
  next[index] = step;
  return next;
}

/** 从答案正文抽出引用编号（跳过代码块，与正文高亮规则一致） */
export function extractCitedNumbers(content: string): number[] {
  const nums = new Set<number>();
  content.replace(/(```[\s\S]*?```|`[^`]*`)|\[(\d+)\]/g, (_match, code: string | undefined, num: string | undefined) => {
    if (!code && num) nums.add(Number(num));
    return "";
  });
  return [...nums];
}

/**
 * 只展示答案真正引用到的来源。
 * 后端 sources 是本次召回的候选片段，答案未引用（grounded=false）时把它们挂成
 * "引用来源"会看起来像上一轮残留的引用，因此这里按 citedSources 过滤。
 */
export function visibleSources(message: ChatMessageItem): SourceRef[] {
  const sources = message.sources ?? [];
  if (sources.length === 0) return [];
  const cited = message.evaluation
    ? message.evaluation.citedSources
    : extractCitedNumbers(message.content);
  const citedSet = new Set(cited);
  return sources.filter((s) => citedSet.has(s.index));
}

/** 按更新时间倒序分组，供侧边栏展示 */
export function groupSessions(sessions: ChatSession[]): Array<{ label: string; items: ChatSession[] }> {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
  const groups: Array<{ label: string; items: ChatSession[] }> = [
    { label: "今天", items: [] },
    { label: "最近 7 天", items: [] },
    { label: "更早", items: [] },
  ];
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (s.updatedAt >= startOfToday) groups[0]!.items.push(s);
    else if (s.updatedAt >= weekAgo) groups[1]!.items.push(s);
    else groups[2]!.items.push(s);
  }
  return groups.filter((g) => g.items.length > 0);
}

export function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const date = new Date(ts);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is ChatSession =>
        typeof s === "object" &&
        s !== null &&
        typeof (s as ChatSession).id === "string" &&
        Array.isArray((s as ChatSession).messages),
    );
  } catch {
    return [];
  }
}

export function saveSessions(sessions: ChatSession[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
  } catch {
    // 超出存储配额时忽略：不影响当前会话继续使用
  }
}

/** 更新指定消息并同步会话标题/时间 */
export function patchMessage(
  sessions: ChatSession[],
  sessionId: string,
  messageId: string,
  patch: Partial<ChatMessageItem>,
): ChatSession[] {
  return sessions.map((s) => {
    if (s.id !== sessionId) return s;
    return {
      ...s,
      updatedAt: Date.now(),
      messages: s.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
    };
  });
}
