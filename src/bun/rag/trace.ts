/**
 * RAG 执行轨迹收集器：把一次问答里真实发生的每个环节按时间顺序记录下来，
 * 同时通过回调实时推给前端（SSE），用于展示"思维链"与"工具调用情况"。
 *
 * 为什么叫执行轨迹而不是"模型思维链"？
 * 本项目目前默认抽取式 / 可配置云端 LLM，并没有真实暴露模型内部推理 token；
 * 因此只展示可验证的链路事实（向量化、检索、RRF 融合、Prompt 组装、生成、评估），
 * 不编造模型的思考文案，保持学习项目的诚实性。
 */
import type { TraceStep, TraceStepKind } from "./types";

export type TraceCallback = (step: TraceStep) => void;

export interface TraceCollector {
  readonly steps: TraceStep[];
  /** 收集外部模块（如 hybrid.ts）产生的步骤 */
  collect(step: TraceStep): void;
  start(
    id: string,
    kind: TraceStepKind,
    title: string,
    detail: string,
    tool?: string,
    meta?: TraceStep["meta"],
  ): void;
  finish(id: string, detail?: string, meta?: TraceStep["meta"]): void;
  fail(id: string, detail: string): void;
}

export function createTracer(onStep?: TraceCallback): TraceCollector {
  const steps: TraceStep[] = [];
  const started = new Map<string, number>();

  function collect(step: TraceStep) {
    steps.push(step);
    onStep?.(step);
  }

  return {
    steps,
    collect,
    start(id, kind, title, detail, tool, meta) {
      started.set(id, performance.now());
      collect({ id, kind, title, detail, status: "running", tool, meta });
    },
    finish(id, detail, meta) {
      const start = started.get(id) ?? performance.now();
      const durationMs = Math.max(0, Math.round(performance.now() - start));
      // 找到最近一条同 id 的 running 步骤，继承其元信息
      let prev: TraceStep | undefined;
      for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i]?.id === id && steps[i]?.status === "running") {
          prev = steps[i];
          break;
        }
      }
      collect({
        id,
        kind: prev?.kind ?? "tool",
        title: prev?.title ?? id,
        detail: detail ?? prev?.detail ?? "",
        status: "done",
        tool: prev?.tool,
        durationMs,
        meta: meta ?? prev?.meta,
      });
    },
    fail(id, detail) {
      const start = started.get(id) ?? performance.now();
      const durationMs = Math.max(0, Math.round(performance.now() - start));
      let prev: TraceStep | undefined;
      for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i]?.id === id && steps[i]?.status === "running") {
          prev = steps[i];
          break;
        }
      }
      collect({
        id,
        kind: prev?.kind ?? "tool",
        title: prev?.title ?? id,
        detail,
        status: "error",
        tool: prev?.tool,
        durationMs,
        meta: prev?.meta,
      });
    },
  };
}
