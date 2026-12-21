import { useState } from "react";
import Card from "./Card";
import { api } from "../api";
import type { CompareResult, CompareSide } from "../../shared/types";

const EXAMPLES = [
  "RAG 相比只用一个大模型有什么优势？",
  "向量检索和关键词检索有什么区别？",
];

export default function Compare() {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<CompareResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(q: string) {
    if (!q.trim()) return;
    setQuestion(q);
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.compare(q, 10));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card
        title="检索对比实验"
        subtitle="同一问题、同一批片段：local 哈希向量 vs onnx 语义向量，看两路召回差异（内存重算，不动知识库索引）"
      >
        <div className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run(question)}
            placeholder="输入一个问题，比较两路召回…"
            className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
          <button
            onClick={() => run(question)}
            disabled={loading || !question.trim()}
            className="bg-indigo-600 text-white px-5 py-2 rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? "计算中…" : "对比"}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((q) => (
            <button
              key={q}
              onClick={() => run(q)}
              disabled={loading}
              className="text-xs text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-3 py-1 rounded-full disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        {result && result.chunkCount === 0 && (
          <p className="mt-4 text-sm text-amber-700 bg-amber-50 rounded-lg px-4 py-3">
            知识库还没有片段。请先在「抓取入库」添加文档，再来做对比实验。
          </p>
        )}
      </Card>

      {result && result.chunkCount > 0 && (
        <div className="grid grid-cols-2 gap-4">
          <SidePanel side={result.local} accent="indigo" label="local · 哈希向量" />
          <SidePanel side={result.onnx} accent="emerald" label="onnx · 语义向量" />
        </div>
      )}
    </div>
  );
}

function SidePanel({ side, accent, label }: { side: CompareSide; accent: string; label: string }) {
  const border = accent === "emerald" ? "border-emerald-200" : "border-indigo-200";
  const badge = accent === "emerald" ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700";
  return (
    <section className={`bg-white rounded-xl shadow-sm border ${border} p-5`}>
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-800">{label}</h3>
        <span className={`text-xs px-2 py-0.5 rounded ${badge}`}>{side.dimension} 维</span>
      </div>

      {!side.ok ? (
        <div className="mt-4 text-sm text-amber-700 bg-amber-50 rounded-lg px-4 py-3 whitespace-pre-wrap">
          {side.error}
        </div>
      ) : side.hits.length === 0 ? (
        <p className="mt-4 text-sm text-slate-400">该路无召回结果。</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {side.hits.map((h, i) => (
            <li key={h.chunkId} className="border border-slate-100 rounded-lg p-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  #{i + 1} · {h.title}
                  {h.inBoth && <span className="ml-2 text-purple-600 font-medium">两路都命中</span>}
                </span>
                <span className="font-mono">{h.score.toFixed(4)}</span>
              </div>
              <p className="mt-1 text-sm text-slate-700 line-clamp-3">{h.text}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
