import { Badge } from "@/mainview/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/mainview/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/mainview/components/ui/table";
import type {
  AnswerWithSources,
  EvaluationResult,
  RetrievedResult,
} from "../../shared/types";

export default function EvalPanel({
  lastEval,
}: {
  lastEval: (AnswerWithSources & { kb?: string }) | null;
}) {
  const ev: EvaluationResult | undefined = lastEval?.evaluation;
  const retrieved: RetrievedResult[] = lastEval?.retrieved ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>评估面板</CardTitle>
          <CardDescription>
            每次问答自动记录：命中率、引用溯源、检索召回明细
            {lastEval?.kb ? `（来自知识库「${lastEval.kb}」）` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!ev ? (
            <p className="text-sm text-muted-foreground">
              还没有评估数据。请先在「问答」标签提问一次。
            </p>
          ) : (
            <div className="grid grid-cols-4 gap-4">
              <Metric
                label="命中率"
                value={
                  ev.hitRate === null
                    ? "需标注"
                    : `${Math.round(ev.hitRate * 100)}%`
                }
              />
              <Metric label="Top1 融合分" value={ev.topScore.toFixed(4)} />
              <Metric
                label="引用来源"
                value={
                  ev.citedSources.length
                    ? `[${ev.citedSources.join(",")}]`
                    : "无"
                }
              />
              <Metric
                label="Grounded"
                value={ev.grounded ? "是" : "否"}
                good={ev.grounded}
              />
            </div>
          )}
        </CardContent>
      </Card>
      {ev && ev.hitRate === null && (
        <p className="text-xs text-muted-foreground -mt-3">
          命中率需要人工标注的相关文档才能计算；当前用 Top1
          融合分作为检索强度参考。
        </p>
      )}

      {retrieved.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>召回明细</CardTitle>
            <CardDescription>
              RRF 融合后的片段排序，可对照向量/全文两路的名次
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>RRF 分</TableHead>
                  <TableHead>向量名次</TableHead>
                  <TableHead>全文名次</TableHead>
                  <TableHead>来源</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {retrieved.map((r, i) => (
                  <TableRow key={r.chunk.id}>
                    <TableCell className="font-medium">{i + 1}</TableCell>
                    <TableCell className="text-primary">
                      {r.rrfScore.toFixed(4)}
                    </TableCell>
                    <TableCell>{r.vectorRank ?? "—"}</TableCell>
                    <TableCell>{r.fulltextRank ?? "—"}</TableCell>
                    <TableCell className="text-muted-foreground max-w-xs truncate">
                      {r.chunk.title}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-4 text-xs text-muted-foreground">
              RRF 公式：score = Σ 1/(k + rank)，k 默认
              60。两路都靠前的片段总分更高。
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  good,
}: {
  label: string;
  value: string;
  good?: boolean;
}) {
  return (
    <div className="bg-muted rounded-lg p-4 text-center">
      <div className="grid place-items-center">
        <Badge
          variant="outline"
          className={
            good === undefined
              ? "border-0 bg-transparent text-xl font-bold text-primary px-0"
              : good
                ? "border-0 bg-transparent text-xl font-bold text-emerald-600 px-0"
                : "border-0 bg-transparent text-xl font-bold text-destructive px-0"
          }
        >
          {value}
        </Badge>
      </div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
