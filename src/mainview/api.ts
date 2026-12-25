/**
 * 前端 API 客户端：所有后端调用集中在此。
 * 将来套 Electrobun 桌面壳时，只需把这里的 fetch 换成 RPC 调用，
 * 组件代码无需改动。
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
  StoreStats,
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
  deleteDocument: (documentId: string, kb?: string) =>
    request<{ ok: boolean }>(`/api/document?documentId=${encodeURIComponent(documentId)}`, {
      method: "DELETE",
    }, kb),
  rebuild: (kb?: string) => request<{ ok: boolean }>("/api/rebuild", { method: "POST" }, kb),
  docs: (kb?: string) => request<DocMeta[]>("/api/docs", undefined, kb),
  doc: (name: string, kb?: string) =>
    request<DocDetail>(`/api/docs/${encodeURIComponent(name)}`, undefined, kb),
  createDoc: (title?: string, kb?: string) =>
    request<DocDetail>("/api/docs", {
      method: "POST",
      body: JSON.stringify({ title, content: "" }),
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
