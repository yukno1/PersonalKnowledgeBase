/**
 * 前端 API 客户端：所有后端调用集中在此。
 * 将来套 Electrobun 桌面壳时，只需把这里的 fetch 换成 RPC 调用，
 * 组件代码无需改动。
 */
import type { AnswerWithSources, AppConfig, Chunk, StoreStats, CompareResult } from "../shared/types";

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
    request<{ title: string; chunks: number }>("/api/ingest", {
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
  compare: (question: string, k?: number) =>
    request<CompareResult>("/api/compare", {
      method: "POST",
      body: JSON.stringify({ question, k }),
    }),
};
