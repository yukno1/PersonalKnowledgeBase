/**
 * ONNX Execution Provider 基准脚本（一次性验证，不接入服务端与 UI）。
 *
 * 对比当前应用使用的 onnxruntime-web WASM 后端与 onnxruntime-node 的 CoreML EP：
 *   bun scripts/bench-onnx-ep.ts
 *
 * 各模式在独立子进程中运行：globalThis[Symbol.for("onnxruntime")] 与 transformers.js
 * 模块级 ONNX / wasmInitPromise 在同进程内缓存，无法在同进程切换后端。
 * 对 data/models/ 只读，临时输出仅落在系统临时目录，跑完即清理。
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/bun/rag/config";
import { checkModelFiles, injectWasmBackend } from "../src/bun/rag/embed/onnx";
import { projectPath } from "../src/bun/rag/paths";

type Mode = "wasm" | "node-cpu" | "coreml" | "coreml-ane" | "coreml-static";

const MODES: Mode[] = ["wasm", "node-cpu", "coreml", "coreml-ane", "coreml-static"];
const BATCHES = [1, 8, 32] as const;
/** coreml-static 需要为每种固定形状单独建 session，这里只测 batch=1 的诊断基线 */
const MODE_BATCHES: Record<Mode, readonly number[]> = {
  wasm: BATCHES,
  "node-cpu": BATCHES,
  coreml: BATCHES,
  "coreml-ane": BATCHES,
  "coreml-static": [1],
};
const WARMUP = 3;
const SAMPLES: Record<number, number> = { 1: 12, 8: 12, 32: 8 };
/** COREML_FLAG_ONLY_ENABLE_DEVICE_WITH_ANE | COREML_FLAG_CREATE_MLPROGRAM */
const ANE_FLAGS = 0x004 | 0x010;
/** COREML_FLAG_ONLY_ALLOW_STATIC_INPUT_SHAPES */
const STATIC_SHAPES_FLAG = 0x008;

interface BatchStats {
  batch: number;
  p50Ms: number;
  p90Ms: number;
  samples: number;
}

interface ModeResult {
  mode: Mode;
  sessionMs: number;
  firstMs: number;
  batches: BatchStats[];
  /** batch=32 的 CLS + L2 归一化输出，用于跨模式一致性校验 */
  vectors: number[][];
}

/** 构造 32 条长度接近知识库 chunk 的中文文本 */
function probeTexts(): string[] {
  const topics = [
    "本地知识库的文档同步策略",
    "混合检索中倒排与向量的权重",
    "RRF 融合如何合并多路召回",
    "嵌入模型的维度与余弦相似度",
    "配置变更后的索引重建规则",
    "网页抓取的限速与 robots 校验",
    "Markdown 文件头的哈希一致性",
    "评估集如何衡量召回与答案依据",
  ];
  return Array.from({ length: 32 }, (_, i) => {
    const topic = topics[i % topics.length] ?? "知识库";
    return (
      `第 ${i + 1} 条测试笔记：关于${topic}的实现说明。` +
      "本项目从零手写 RAG 核心链路，包括分块、嵌入、混合检索、RRF 融合与 Prompt 组装，" +
      "所有本地数据保存在用户目录，读取时优先使用元数据目录缓存，写入时同步写穿磁盘与索引。" +
      "这段文本用于让分词器产生接近真实知识库切片的序列长度，便于比较不同执行提供器的稳态耗时。"
    );
  });
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.ceil(p * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

async function runChild(mode: Mode, outFile: string): Promise<void> {
  const config = loadConfig();
  const modelId = config.embedding.model || "Xenova/bge-small-zh-v1.5";
  const baseDir = projectPath("data/models");
  const layout = checkModelFiles(modelId, baseDir);
  const texts = probeTexts();

  if (mode === "wasm") {
    await injectWasmBackend();
  } else {
    const ortNode = (await import("onnxruntime-node")) as {
      listSupportedBackends?: () => unknown[];
    };
    console.log(`[${mode}] onnxruntime-node backends:`, ortNode.listSupportedBackends?.());
  }

  const tf = await import("@huggingface/transformers");
  tf.env.allowRemoteModels = false;
  tf.env.allowLocalModels = true;
  tf.env.localModelPath = baseDir;

  const coreMlFlags = mode === "coreml-ane" ? ANE_FLAGS : mode === "coreml-static" ? STATIC_SHAPES_FLAG : undefined;
  const session_options =
    mode === "wasm"
      ? undefined
      : mode === "node-cpu"
        ? { executionProviders: ["cpu"], logSeverityLevel: 1 as const }
        : {
            executionProviders: [{ name: "coreml" as const, ...(coreMlFlags ? { coreMlFlags } : {}) }, "cpu"],
            logSeverityLevel: 1 as const,
            // 首条探针文本的分词长度为 150；静态形状避免 CoreML 编译动态形状子图失败
            ...(mode === "coreml-static" ? { freeDimensionOverrides: { batch: 1, seq_len: 150 } } : {}),
          };

  console.log(`[${mode}] 创建 session（${layout.descriptor}）…`);
  const t0 = performance.now();
  const extractor = await tf.pipeline("feature-extraction", modelId, {
    dtype: layout.dtype,
    model_file_name: layout.modelFileName,
    subfolder: layout.subfolder,
    device: "auto",
    ...(session_options ? { session_options } : {}),
  });
  const sessionMs = performance.now() - t0;

  async function call(textsBatch: string[]): Promise<number[][]> {
    const output = await extractor(textsBatch, { pooling: "cls", normalize: true });
    const raw = output.tolist();
    return Array.isArray(raw) && raw.length > 0 && typeof raw[0] === "number"
      ? [raw as number[]]
      : (raw as number[][]);
  }

  const firstStart = performance.now();
  await call(texts.slice(0, 1));
  const firstMs = performance.now() - firstStart;

  const batches: BatchStats[] = [];
  let vectors: number[][] = [];
  for (const batch of MODE_BATCHES[mode]) {
    const input = texts.slice(0, batch);
    for (let i = 0; i < WARMUP; i++) await call(input);
    const samples: number[] = [];
    const count = SAMPLES[batch] ?? 8;
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      vectors = await call(input);
      samples.push(performance.now() - start);
    }
    batches.push({ batch, p50Ms: percentile(samples, 0.5), p90Ms: percentile(samples, 0.9), samples: count });
  }

  const result: ModeResult = { mode, sessionMs, firstMs, batches, vectors };
  writeFileSync(outFile, JSON.stringify(result));
  console.log(`[${mode}] 完成，session=${sessionMs.toFixed(1)}ms`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "--child") {
    const mode = argv[1] as Mode | undefined;
    const outFile = argv[2];
    if (!mode || !MODES.includes(mode) || !outFile) {
      throw new Error(
        "用法：bun scripts/bench-onnx-ep.ts --child <wasm|node-cpu|coreml|coreml-ane|coreml-static> <outFile>",
      );
    }
    await runChild(mode, outFile);
    return;
  }

  const config = loadConfig();
  const modelId = config.embedding.model || "Xenova/bge-small-zh-v1.5";
  try {
    checkModelFiles(modelId, projectPath("data/models"));
  } catch (err) {
    console.log((err as Error).message);
    return;
  }

  console.log(`平台：${process.platform}/${process.arch}，Bun ${process.versions.bun ?? "unknown"}`);
  console.log(`模型：${modelId}，维度配置：${config.embedding.dimension}\n`);

  const scriptPath = fileURLToPath(import.meta.url);
  const tmp = mkdtempSync(path.join(tmpdir(), "bench-onnx-ep-"));
  try {
    const results = new Map<Mode, ModeResult>();
    const logs = new Map<Mode, string>();

    for (const mode of MODES) {
      const outFile = path.join(tmp, `${mode}.json`);
      console.log(`=== ${mode} ===`);
      const proc = spawnSync(process.execPath, [scriptPath, "--child", mode, outFile], {
        encoding: "utf8",
        cwd: projectPath("."),
        stdio: "pipe",
        timeout: 300_000,
        maxBuffer: 10 * 1024 * 1024,
      });
      const combined = [proc.stdout ?? "", proc.stderr ?? ""].join("").trim();
      logs.set(mode, combined);
      // 保留 CoreML 分区/能力日志与错误行，便于判断算子下沉比例
      const interesting = combined
        .split("\n")
        .filter((line) => /coreml|partition|not assigned|error|panic|bus error|FATAL/i.test(line));
      if (interesting.length > 0) console.log(interesting.join("\n"));
      if (proc.error || proc.status !== 0) {
        console.log(`[${mode}] 失败：status=${proc.status} signal=${proc.signal} ${proc.error?.message ?? ""}`);
        console.log(combined.slice(-1500));
        continue;
      }
      results.set(mode, JSON.parse(readFileSync(outFile, "utf8")) as ModeResult);
    }

    const baseline = results.get("wasm");
    if (!baseline) {
      console.log("\nWASM 基线未成功，无法比较。");
      return;
    }

    console.log("\n=== 汇总（耗时 ms，越小越好） ===");
    console.log("mode        session      first     b1 p50/p90     b8 p50/p90    b32 p50/p90     cos vs wasm");
    for (const [mode, r] of results) {
      const cells = BATCHES.map((b) => {
        const s = r.batches.find((x) => x.batch === b);
        return `${s ? `${s.p50Ms.toFixed(2)}/${s.p90Ms.toFixed(2)}` : "-"}`;
      });
      let cosText = mode === "wasm" ? "1.000000" : "-";
      if (mode !== "wasm") {
        const sims = r.vectors.map((v, i) => cosine(v, baseline.vectors[i] ?? []));
        cosText = `${Math.min(...sims).toFixed(6)}~${Math.max(...sims).toFixed(6)}`;
      }
      console.log(
        `${mode.padEnd(11)} ${r.sessionMs.toFixed(1).padStart(8)} ${r.firstMs.toFixed(2).padStart(9)} ` +
          `${cells.map((c) => c.padStart(14)).join(" ")}   ${cosText}`,
      );
    }

    const adopted = [...results.entries()]
      .filter(([mode, r]) => mode !== "wasm")
      .filter(([, r]) => {
        const sims = r.vectors.map((v, i) => cosine(v, baseline.vectors[i] ?? []));
        return sims.length > 0 && Math.min(...sims) >= 0.999;
      })
      .flatMap(([, r]) =>
        r.batches.map((s) => {
          const base = baseline.batches.find((x) => x.batch === s.batch);
          return base ? { mode: r.mode, batch: s.batch, speedup: (base.p50Ms - s.p50Ms) / base.p50Ms } : null;
        }),
      )
      .filter((x): x is { mode: Mode; batch: number; speedup: number } => x !== null && x.speedup >= 0.2);

    console.log(
      adopted.length > 0
        ? `\n达到 ≥20% 加速的项：${adopted.map((x) => `${x.mode}@b${x.batch} +${(x.speedup * 100).toFixed(0)}%`).join(", ")}`
        : "\n无任何 CoreML 模式达到 ≥20% 稳态加速（或相似度/稳定性不达标），建议维持现有 WASM 方案。",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

await main();
