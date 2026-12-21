import { useState } from "react";
import Card from "./Card";
import { api } from "../api";
import type { AnswerWithSources } from "../../shared/types";

const SUGGESTIONS = [
  "RAG 相比只用一个大模型有什么优势？",
  "向量检索和关键词检索各有什么特点？",
];

export default function Chat({ onEval }: { onEval: (e: AnswerWithSources) => void }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AnswerWithSources | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAsk(q?: string) {
    const text = (q ?? question).trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.ask(text);
      setResult(res);
      onEval(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card title="知识问答" subtitle="基于知识库检索相关内容，再交给大模型生成带来源的答案">
        <div className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAsk()}
            placeholder="输入你的问题…"
            className="flex-1 border border-slate-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
          <button
            onClick={() => handleAsk()}
            disabled={busy || !question.trim()}
            className="bg-indigo-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy ? "思考中…" : "提问"}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              onClick={() => { setQuestion(s); handleAsk(s); }}
              className="text-xs text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-full px-3 py-1"
            >
              {s}
            </button>
          ))}
        </div>
      </Card>

      {error && <div className="text-sm text-red-700 bg-red-50 rounded-lg px-4 py-3">{error}</div>}

      {result && (
        <Card title="回答" subtitle={`共召回 ${result.retrieved.length} 个片段 · grounded=${result.evaluation?.grounded ?? "—"}`}>
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700 bg-slate-50 rounded-lg p-4">
            {result.answer}
          </div>
          <div className="mt-5">
            <h3 className="text-sm font-semibold text-slate-700 mb-2">引用来源</h3>
            <ul className="space-y-2">
              {result.sources.map((s) => (
                <li key={s.chunkId} className="border border-slate-200 rounded-lg p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="bg-indigo-100 text-indigo-700 text-xs font-bold rounded px-2 py-0.5">[{s.index}]</span>
                    <span className="font-medium text-slate-700">{s.title}</span>
                  </div>
                  <p className="text-slate-500 text-xs mt-2 line-clamp-2">{s.text}</p>
                  <a href={s.url} target="_blank" rel="noreferrer" className="text-xs text-indigo-600 hover:underline mt-1 inline-block">
                    {s.url}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}
    </div>
  );
}
