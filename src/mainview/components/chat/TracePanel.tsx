import {
  BrainCircuit,
  Check,
  ChevronDown,
  CircleAlert,
  Loader2,
  Wrench,
} from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/mainview/lib/utils";
import type { TraceStep } from "../../../shared/types";

type TraceTab = "thinking" | "tools";

/** 折叠同一 id 的 running/done 事件，保留首次顺序 */
function mergeSteps(steps: TraceStep[]): TraceStep[] {
  const map = new Map<string, TraceStep>();
  for (const step of steps) map.set(step.id, step);
  return [...map.values()];
}

function StatusIcon({ status }: { status: TraceStep["status"] }) {
  if (status === "running") return <Loader2 className="size-3.5 animate-spin text-primary" />;
  if (status === "error") return <CircleAlert className="size-3.5 text-destructive" />;
  return <Check className="size-3.5 text-emerald-600" />;
}

/**
 * RAG 执行轨迹面板：以「思维链」与「工具调用」两个视角展示真实链路步骤。
 * 所有内容来自后端 SSE 的 step 事件，不伪造模型内部推理文本。
 */
export default function TracePanel({
  steps,
  status = "done",
  error,
}: {
  steps: TraceStep[];
  status?: "streaming" | "done" | "error";
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<TraceTab>("thinking");

  const merged = useMemo(() => mergeSteps(steps), [steps]);
  const tools = useMemo(() => merged.filter((s) => Boolean(s.tool)), [merged]);
  const active = merged.find((s) => s.status === "running");
  const running = status === "streaming" || Boolean(active);
  const totalMs = merged.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
  const list = tab === "tools" ? tools : merged;

  const summary = error
    ? "执行中断"
    : running
      ? (active?.title ?? "正在准备检索…")
      : `已调用 ${tools.length} 个工具 · ${merged.length} 个步骤 · 累计 ${(totalMs / 1000).toFixed(1)}s`;

  return (
    <div className="rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex max-w-full items-center gap-2 px-3 py-2 rounded-lg text-left text-xs hover:bg-muted/60 transition-colors"
      >
        {running ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        ) : error ? (
          <CircleAlert className="size-3.5 shrink-0 text-destructive" />
        ) : (
          <BrainCircuit className="size-3.5 shrink-0 text-primary" />
        )}
        <span className="font-medium text-foreground">思考过程</span>
        <span className="text-muted-foreground truncate">{summary}</span>
        <span className="shrink-0 text-muted-foreground">
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform duration-200",
              open ? "" : "-rotate-90",
            )}
          />
        </span>
      </button>

      {/* grid-rows 0fr/1fr 折叠技巧：内容高度可变也能平滑过渡 */}
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="overflow-hidden">
          <div className="bg-background/70 px-3 pt-2 pb-2.5">
          <div className="flex items-center gap-1 mb-2">
            <button
              type="button"
              onClick={() => setTab("thinking")}
              className={cn(
                "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                tab === "thinking"
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              思维链 · {merged.length}
            </button>
            <button
              type="button"
              onClick={() => setTab("tools")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                tab === "tools"
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Wrench className="size-3" />
              工具调用 · {tools.length}
            </button>
          </div>

          {list.length === 0 ? (
            <p className="text-[11px] text-muted-foreground py-1">
              {running ? "等待后端返回第一步…" : "暂无记录"}
            </p>
          ) : (
            <ol className="space-y-1.5">
              {list.map((step, i) => (
                <li key={step.id} className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0">
                    <StatusIcon status={step.status} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] tabular-nums text-muted-foreground/70">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="text-xs font-medium text-foreground">{step.title}</span>
                      {step.tool && (
                        <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {step.tool}
                        </code>
                      )}
                      {step.durationMs !== undefined && (
                        <span className="text-[10px] tabular-nums text-muted-foreground">
                          {step.durationMs}ms
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] leading-relaxed text-muted-foreground break-words">
                      {step.detail}
                    </div>
                    {step.meta && Object.keys(step.meta).length > 0 && tab === "tools" && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {Object.entries(step.meta).map(([key, value]) => (
                          <span
                            key={key}
                            className="rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                          >
                            {key}={String(value)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {error && (
            <p className="mt-2 rounded-md bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
              {error}
            </p>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
