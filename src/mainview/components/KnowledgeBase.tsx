import { useEffect, useState } from "react";
import Card from "./Card";
import { api } from "../api";
import type { Chunk, StoreStats } from "../../shared/types";

export default function KnowledgeBase({
  refreshKey,
  onChanged,
}: {
  refreshKey: number;
  onChanged: () => void;
}) {
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.stats()
      .then(setStats)
      .catch((e) => setError(e.message));
    api.chunks()
      .then(setChunks)
      .catch((e) => setError(e.message));
  }, [refreshKey]);

  async function handleRebuild() {
    if (!confirm("确定清空整个知识库索引吗？此操作不可撤销。")) return;
    await api.rebuild();
    onChanged();
  }

  return (
    <div className="space-y-6">
      <Card title="知识库概览" subtitle="当前索引的统计信息">
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="grid grid-cols-3 gap-4">
          <Stat label="文档数" value={stats?.documents ?? "—"} />
          <Stat label="片段数" value={stats?.chunks ?? "—"} />
          <Stat label="向量维度" value={stats?.dimension ?? "—"} />
        </div>
        <button
          onClick={handleRebuild}
          className="mt-5 text-sm text-red-600 border border-red-300 rounded-lg px-4 py-2 hover:bg-red-50"
        >
          清空索引
        </button>
      </Card>

      <Card title="已入库片段" subtitle="浏览分块结果，理解文本是怎么被切分的">
        {chunks.length === 0 ? (
          <p className="text-sm text-slate-400">知识库为空，请先在「抓取入库」添加内容。</p>
        ) : (
          <ul className="space-y-3">
            {chunks.map((c) => (
              <li key={c.id} className="border border-slate-200 rounded-lg p-4">
                <div className="flex justify-between items-center text-xs text-slate-500 mb-2">
                  <span className="font-medium text-slate-700">{c.title}</span>
                  <span>#{c.index} · {c.text.length} 字</span>
                </div>
                <p className="text-sm text-slate-600 whitespace-pre-wrap line-clamp-3">{c.text}</p>
                <a href={c.url} target="_blank" rel="noreferrer" className="text-xs text-indigo-600 hover:underline mt-2 inline-block">
                  {c.url}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-slate-50 rounded-lg p-4 text-center">
      <div className="text-2xl font-bold text-indigo-600">{value}</div>
      <div className="text-xs text-slate-500 mt-1">{label}</div>
    </div>
  );
}
