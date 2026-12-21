import Card from "./Card";
import type { AnswerWithSources, EvaluationResult, RetrievedResult } from "../../shared/types";

export default function EvalPanel({ lastEval }: { lastEval: AnswerWithSources | null }) {
  const ev: EvaluationResult | undefined = lastEval?.evaluation;
  const retrieved: RetrievedResult[] = lastEval?.retrieved ?? [];

  return (
    <div className="space-y-6">
      <Card title="评估面板" subtitle="每次问答自动记录：命中率、引用溯源、检索召回明细">
        {!ev ? (
          <p className="text-sm text-slate-400">还没有评估数据。请先在「问答」标签提问一次。</p>
        ) : (
          <div className="grid grid-cols-4 gap-4">
            <Metric
              label="命中率"
              value={ev.hitRate === null ? "需标注" : `${Math.round(ev.hitRate * 100)}%`}
            />
            <Metric label="Top1 融合分" value={ev.topScore.toFixed(4)} />
            <Metric
              label="引用来源"
              value={ev.citedSources.length ? `[${ev.citedSources.join(",")}]` : "无"}
            />
            <Metric label="Grounded" value={ev.grounded ? "是 ✓" : "否 ✗"} good={ev.grounded} />
          </div>
        )}
      </Card>
      {ev && ev.hitRate === null && (
        <p className="text-xs text-slate-400 -mt-3">
          命中率需要人工标注的相关文档才能计算；当前用 Top1 融合分作为检索强度参考。
        </p>
      )}

      {retrieved.length > 0 && (
        <Card title="召回明细" subtitle="RRF 融合后的片段排序，可对照向量/全文两路的名次">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-2">#</th>
                  <th className="py-2">RRF 分</th>
                  <th className="py-2">向量名次</th>
                  <th className="py-2">全文名次</th>
                  <th className="py-2">来源</th>
                </tr>
              </thead>
              <tbody>
                {retrieved.map((r, i) => (
                  <tr key={r.chunk.id} className="border-b border-slate-100">
                    <td className="py-2 font-medium">{i + 1}</td>
                    <td className="py-2 text-indigo-600">{r.rrfScore.toFixed(4)}</td>
                    <td className="py-2">{r.vectorRank ?? "—"}</td>
                    <td className="py-2">{r.fulltextRank ?? "—"}</td>
                    <td className="py-2 text-slate-600 max-w-xs truncate">{r.chunk.title}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs text-slate-400">
            RRF 公式：score = Σ 1/(k + rank)，k 默认 60。两路都靠前的片段总分更高。
          </p>
        </Card>
      )}
    </div>
  );
}

function Metric({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <div className="bg-slate-50 rounded-lg p-4 text-center">
      <div className={`text-2xl font-bold ${good === undefined ? "text-indigo-600" : good ? "text-green-600" : "text-red-600"}`}>
        {value}
      </div>
      <div className="text-xs text-slate-500 mt-1">{label}</div>
    </div>
  );
}
