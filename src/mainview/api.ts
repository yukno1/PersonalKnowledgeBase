/**
 * 前端 API 客户端：所有后端调用集中在此。
 * 浏览器与 Electron 桌面壳均通过同源相对路径访问同一套 HTTP API。
 *
 * 知识库范围：所有与索引/文档相关的接口都在末尾接收可选 kb，
 * 传入时附加 URL 编码的 kb 查询参数（中文名称也能安全传输）。
 */
import type {
  AnswerWithSources,
  AppConfig,
  Chunk,
  DocDetail,
  DocMeta,
  KnowledgeBaseInfo,
  NotebookInfo,
  StoreStats,
  TraceStep,
} from "../shared/types";

const BASE = ""; // 同源

function withKb(path: string, kb?: string): string {
  if (!kb) return path;
  return `${path}${path.includes("?") ? "&" : "?"}kb=${encodeURIComponent(kb)}`;
}

async function request<T>(path: string, options?: RequestInit, kb?: string): Promise<T> {
  const res = await fetch(BASE + withKb(path, kb), {
    ...options,
    headers: { "Content-Type": "application/json", ...(options?.headers ?? {}) },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

/** 流式问答回调：实时接收执行轨迹与答案 token */
export interface AskStreamHandlers {
  onStep?: (step: TraceStep) => void;
  onToken?: (token: string) => void;
}

/** 解析 SSE 帧：同时支持 event: / data: 与分片到达的字节流 */
function parseSseFrame(frame: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  return dataLines.length ? { event, data: dataLines.join("\n") } : null;
}

export const api = {
  config: () => request<AppConfig>("/api/config"),
  saveConfig: (config: AppConfig) =>
    request<AppConfig>("/api/config", { method: "POST", body: JSON.stringify(config) }),
  kbList: () => request<KnowledgeBaseInfo[]>("/api/kbs"),
  createKb: (name: string) =>
    request<KnowledgeBaseInfo>("/api/kbs", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  renameKb: (from: string, to: string) =>
    request<KnowledgeBaseInfo>("/api/kbs/rename", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    }),
  deleteKb: (name: string) =>
    request<{ ok: boolean }>(`/api/kbs/${encodeURIComponent(name)}`, { method: "DELETE" }),
  stats: (kb?: string) => request<StoreStats>("/api/stats", undefined, kb),
  chunks: (documentId?: string, kb?: string) =>
    request<Chunk[]>(
      `/api/chunks${documentId ? `?documentId=${encodeURIComponent(documentId)}` : ""}`,
      undefined,
      kb,
    ),
  ingest: (url: string, kb?: string) =>
    request<{ title: string; chunks: number; docFile?: string }>("/api/ingest", {
      method: "POST",
      body: JSON.stringify({ url }),
    }, kb),
  ask: (question: string, kb?: string) =>
    request<AnswerWithSources>("/api/ask", {
      method: "POST",
      body: JSON.stringify({ question }),
    }, kb),
  /** SSE 流式问答：step 事件上报真实工具调用与思维链，token 事件逐字输出 */
  askStream: async (
    question: string,
    kb: string | undefined,
    handlers: AskStreamHandlers = {},
  ): Promise<AnswerWithSources> => {
    const res = await fetch(BASE + withKb("/api/ask/stream", kb), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }
    if (!res.body) throw new Error("流式响应不可用");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let result: AnswerWithSources | null = null;
    let streamError: string | null = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const parsed = parseSseFrame(frame);
        if (!parsed) continue;
        if (parsed.event === "step") handlers.onStep?.(JSON.parse(parsed.data) as TraceStep);
        else if (parsed.event === "token") handlers.onToken?.((JSON.parse(parsed.data) as { token: string }).token);
        else if (parsed.event === "answer") result = JSON.parse(parsed.data) as AnswerWithSources;
        else if (parsed.event === "error") streamError = (JSON.parse(parsed.data) as { error: string }).error;
      }
    }
    // 处理末尾未带空行的帧
    const tail = parseSseFrame(buffer);
    if (tail?.event === "answer") result = JSON.parse(tail.data) as AnswerWithSources;
    else if (tail?.event === "error") streamError = (JSON.parse(tail.data) as { error: string }).error;
    else if (tail?.event === "step") handlers.onStep?.(JSON.parse(tail.data) as TraceStep);
    else if (tail?.event === "token") handlers.onToken?.((JSON.parse(tail.data) as { token: string }).token);

    if (streamError) throw new Error(streamError);
    if (!result) throw new Error("流式问答未返回最终结果");
    return result;
  },
  deleteDocument: (documentId: string, kb?: string) =>
    request<{ ok: boolean }>(`/api/document?documentId=${encodeURIComponent(documentId)}`, {
      method: "DELETE",
    }, kb),
  rebuild: (kb?: string) => request<{ ok: boolean }>("/api/rebuild", { method: "POST" }, kb),
  notebooks: (kb?: string) => request<NotebookInfo[]>("/api/notebooks", undefined, kb),
  createNotebook: (name: string, kb?: string) =>
    request<{ name: string }>("/api/notebooks", {
      method: "POST",
      body: JSON.stringify({ name }),
    }, kb),
  importNotebook: (
    fromKb: string,
    fromNotebook: string,
    name?: string,
    kb?: string,
  ) =>
    request<{ name: string; count: number }>("/api/notebooks/import", {
      method: "POST",
      body: JSON.stringify({
        fromKb,
        fromNotebook,
        ...(name ? { name } : {}),
      }),
    }, kb),
  renameNotebook: (from: string, to: string, kb?: string) =>
    request<{ name: string }>("/api/notebooks/rename", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    }, kb),
  deleteNotebook: (name: string, kb?: string) =>
    request<{ ok: boolean }>(`/api/notebooks/${encodeURIComponent(name)}`, { method: "DELETE" }, kb),
  docs: (kb?: string) => request<DocMeta[]>("/api/docs", undefined, kb),
  doc: (name: string, kb?: string) =>
    request<DocDetail>(`/api/docs/${encodeURIComponent(name)}`, undefined, kb),
  createDoc: (title?: string, kb?: string, folder?: string) =>
    request<DocDetail>("/api/docs", {
      method: "POST",
      body: JSON.stringify({
        title,
        content: "",
        ...(folder !== undefined ? { folder } : {}),
      }),
    }, kb),
  saveDoc: (name: string, content: string, title?: string, kb?: string) =>
    request<DocDetail>(`/api/docs/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify({ content, ...(title !== undefined ? { title } : {}) }),
    }, kb),
  deleteDoc: (name: string, kb?: string) =>
    request<{ ok: boolean }>(`/api/docs/${encodeURIComponent(name)}`, { method: "DELETE" }, kb),
  reingestDoc: (name: string, kb?: string) =>
    request<{ name: string; chunks: number; synced: boolean }>(
      `/api/docs/${encodeURIComponent(name)}/reingest`,
      { method: "POST" },
      kb,
    ),
};
