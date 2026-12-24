/**
 * 前端 API 客户端：所有后端调用集中在此。
 * 将来套 Electrobun 桌面壳时，只需把这里的 fetch 换成 RPC 调用，
 * 组件代码无需改动。
 */
import type { AnswerWithSources, AppConfig, Chunk, DocDetail, DocMeta, StoreStats } from "../shared/types";

const BASE = ""; // 同源

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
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
  stats: () => request<StoreStats>("/api/stats"),
  chunks: (documentId?: string) =>
    request<Chunk[]>(`/api/chunks${documentId ? `?documentId=${encodeURIComponent(documentId)}` : ""}`),
  ingest: (url: string) =>
    request<{ title: string; chunks: number; docFile?: string }>("/api/ingest", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  ask: (question: string) =>
    request<AnswerWithSources>("/api/ask", {
      method: "POST",
      body: JSON.stringify({ question }),
    }),
  deleteDocument: (documentId: string) =>
    request<{ ok: boolean }>(`/api/document?documentId=${encodeURIComponent(documentId)}`, {
      method: "DELETE",
    }),
  rebuild: () => request<{ ok: boolean }>("/api/rebuild", { method: "POST" }),
  docs: () => request<DocMeta[]>("/api/docs"),
  doc: (name: string) => request<DocDetail>(`/api/docs/${encodeURIComponent(name)}`),
  createDoc: (title?: string) =>
    request<DocDetail>("/api/docs", {
      method: "POST",
      body: JSON.stringify({ title, content: "" }),
    }),
  saveDoc: (name: string, content: string, title?: string) =>
    request<DocDetail>(`/api/docs/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify({ content, ...(title !== undefined ? { title } : {}) }),
    }),
  deleteDoc: (name: string) =>
    request<{ ok: boolean }>(`/api/docs/${encodeURIComponent(name)}`, { method: "DELETE" }),
  reingestDoc: (name: string) =>
    request<{ name: string; chunks: number; synced: boolean }>(
      `/api/docs/${encodeURIComponent(name)}/reingest`,
      { method: "POST" },
    ),
};
