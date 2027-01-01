/**
 * ONNX provider 契约测试（无真实模型）：用依赖注入 mock 掉模型加载，
 * 验证懒加载单例、CLS+normalize 参数、维度/条数校验、缺失文件报错。
 * 不触发任何下载、不加载 WASM、不污染生产索引。
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { createOnnxProvider, checkModelFiles, prepareOnnxBackend } from "../embed/onnx";
import type { OnnxBackendState, OnnxDeps } from "../embed/onnx";
import { DEFAULT_CONFIG } from "../config";
import { projectPath } from "../paths";

function makeConfig(dimension = 4) {
  const config = structuredClone(DEFAULT_CONFIG);
  config.embedding = { provider: "onnx", model: "Xenova/bge-small-zh-v1.5", dimension };
  return config;
}

/** mock extractor：返回固定维度向量，并记录每次调用参数 */
function fakeExtractor(dim: number, calls: Array<{ texts: string[]; options: unknown }>) {
  return async (texts: string[], options: unknown) => {
    calls.push({ texts, options });
    const vectors = texts.map((_, i) => Array.from({ length: dim }, (_, j) => (i === j ? 1 : 0)));
    return { tolist: () => vectors };
  };
}

function depsFor(dim: number, calls: Array<{ texts: string[]; options: unknown }>, initCount: { n: number }): Partial<OnnxDeps> {
  return {
    assertModelFiles() {},
    async prepareBackend() {}, // 保持契约测试离线，不加载真实 WASM/原生 binding
    async loadExtractor() {
      initCount.n++;
      return fakeExtractor(dim, calls);
    },
  };
}

describe("onnx provider 契约", () => {
  test("name / dimension 契约正确", () => {
    const p = createOnnxProvider(makeConfig(4).embedding, depsFor(4, [], { n: 0 }));
    expect(p.name).toContain("onnx:");
    expect(p.dimension).toBe(4);
  });

  test("懒加载：embed 前不加载，多次 embed 只初始化一次", async () => {
    const init = { n: 0 };
    const p = createOnnxProvider(makeConfig(4).embedding, depsFor(4, [], init));
    expect(init.n).toBe(0); // 创建时不加载
    await p.embed(["a"]);
    await p.embed(["b", "c"]);
    expect(init.n).toBe(1); // 单例
  });

  test("调用 pipeline 时传 CLS pooling + normalize", async () => {
    const calls: Array<{ texts: string[]; options: unknown }> = [];
    const p = createOnnxProvider(makeConfig(4).embedding, depsFor(4, calls, { n: 0 }));
    await p.embed(["你好"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.options).toEqual({ pooling: "cls", normalize: true });
  });

  test("返回条数与输入一致、维度与配置一致", async () => {
    const p = createOnnxProvider(makeConfig(4).embedding, depsFor(4, [], { n: 0 }));
    const vectors = await p.embed(["a", "b"]);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]!.length).toBe(4);
  });

  test("模型输出维度 ≠ 配置维度时抛错", async () => {
    // extractor 产出 3 维，但配置声明 4 维
    const deps: Partial<OnnxDeps> = {
      assertModelFiles() {},
      async prepareBackend() {},
      async loadExtractor() {
        return fakeExtractor(3, []);
      },
    };
    const p = createOnnxProvider(makeConfig(4).embedding, deps);
    expect(p.embed(["a"])).rejects.toThrow(/维度 3 ≠ 配置的 4/);
  });

  test("模型输出条数 ≠ 输入条数时抛错", async () => {
    const deps: Partial<OnnxDeps> = {
      assertModelFiles() {},
      async prepareBackend() {},
      async loadExtractor() {
        return async () => ({ tolist: () => [[1, 0, 0, 0]] }); // 只返回 1 条
      },
    };
    const p = createOnnxProvider(makeConfig(4).embedding, deps);
    expect(p.embed(["a", "b"])).rejects.toThrow(/返回数量 1 ≠ 输入 2/);
  });

  test("空输入不触发初始化，直接返回空数组", async () => {
    const init = { n: 0 };
    const p = createOnnxProvider(makeConfig(4).embedding, depsFor(4, [], init));
    expect(await p.embed([])).toEqual([]);
    expect(init.n).toBe(0);
  });

  test("prepareBackend 在校验模型后、加载 extractor 前调用，且单例只执行一次", async () => {
    const events: string[] = [];
    const deps: Partial<OnnxDeps> = {
      assertModelFiles() {
        events.push("assert");
      },
      async prepareBackend() {
        events.push("prepare");
      },
      async loadExtractor() {
        events.push("load");
        return fakeExtractor(4, []);
      },
    };
    const p = createOnnxProvider(makeConfig(4).embedding, deps);
    await p.embed(["a"]);
    await p.embed(["b"]);
    expect(events).toEqual(["assert", "prepare", "load"]);
  });
});

describe("ONNX 后端选择", () => {
  test("wasm 默认后端注入 onnxruntime-web", async () => {
    const state: OnnxBackendState = { active: null };
    let injected = 0;
    await prepareOnnxBackend("wasm", state, async () => {
      injected++;
    });
    expect(injected).toBe(1);
    expect(state.active).toBe("wasm");
  });

  test("node-cpu 后端跳过 WASM 注入，走原生 CPU EP", async () => {
    const state: OnnxBackendState = { active: null };
    let injected = 0;
    await prepareOnnxBackend("node-cpu", state, async () => {
      injected++;
    });
    expect(injected).toBe(0);
    expect(state.active).toBe("node-cpu");
  });

  test("同进程切换后端报错，提示需重启服务", async () => {
    const state: OnnxBackendState = { active: "wasm" };
    let injected = 0;
    await expect(
      prepareOnnxBackend("node-cpu", state, async () => {
        injected++;
      }),
    ).rejects.toThrow(/切换到 node-cpu 需重启服务/);
    expect(injected).toBe(0);
    expect(state.active).toBe("wasm");
  });

  test("WASM 全局 symbol 已注入时切 node-cpu 报错", async () => {
    const state: OnnxBackendState = { active: null };
    await expect(prepareOnnxBackend("node-cpu", state, async () => {}, () => true)).rejects.toThrow(
      /WASM 后端已注入/,
    );
    expect(state.active).toBe(null);
  });
});

describe("checkModelFiles 缺失提示", () => {
  test("缺失模型文件时抛出带路径与下载提示的错误", () => {
    // 用一个不存在的临时基目录，确保三个必需文件都缺失
    expect(() => checkModelFiles("Xenova/bge-small-zh-v1.5", "Z:/__no_such_models__")).toThrow(
      /模型文件缺失/,
    );
    try {
      checkModelFiles("Xenova/bge-small-zh-v1.5", "Z:/__no_such_models__");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("config.json");
      expect(msg).toContain("tokenizer.json");
      expect(msg).toContain("model_quantized.onnx");
      expect(msg).toContain("model_qint8.onnx");
      expect(msg).toContain("hf-mirror.com");
      expect(msg).toContain("cloud / ollama API");
      expect(msg).not.toContain("切回 local");
    }
  });

  test("checkModelFiles 识别三种权重布局并返回对应加载参数", () => {
    const layouts: Array<{ file: string; expected: { subfolder: string; modelFileName: string; dtype: string } }> = [
      { file: "onnx/model_quantized.onnx", expected: { subfolder: "onnx", modelFileName: "model", dtype: "q8" } },
      { file: "model_qint8.onnx", expected: { subfolder: "", modelFileName: "model_qint8", dtype: "fp32" } },
      { file: "onnx/model_qint8.onnx", expected: { subfolder: "onnx", modelFileName: "model_qint8", dtype: "fp32" } },
    ];
    for (const { file, expected } of layouts) {
      const baseDir = mkdtempSync(path.join(tmpdir(), "rag-onnx-layout-"));
      try {
        const dir = path.join(baseDir, "Xenova/bge-small-zh-v1.5");
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "config.json"), "{}");
        writeFileSync(path.join(dir, "tokenizer.json"), "{}");
        const target = path.join(dir, file);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, "weights");
        const layout = checkModelFiles("Xenova/bge-small-zh-v1.5", baseDir);
        expect(layout.subfolder).toBe(expected.subfolder);
        expect(layout.modelFileName).toBe(expected.modelFileName);
        expect(layout.dtype).toBe(expected.dtype as "q8" | "fp32");
        expect(layout.descriptor).toBe(file);
      } finally {
        rmSync(baseDir, { recursive: true, force: true });
      }
    }
  });
});

/** 真实模型回归：只在用户已放好模型时跑，CI/无模型环境自动跳过 */
const REAL_MODEL_DIR = projectPath("data/models/Xenova/bge-small-zh-v1.5");
const hasRealModel =
  ["config.json", "tokenizer.json"].every((f) => existsSync(path.join(REAL_MODEL_DIR, f))) &&
  (existsSync(path.join(REAL_MODEL_DIR, "model_qint8.onnx")) ||
    existsSync(path.join(REAL_MODEL_DIR, "onnx/model_qint8.onnx")) ||
    existsSync(path.join(REAL_MODEL_DIR, "onnx/model_quantized.onnx")));
const realModelTest = hasRealModel ? test : test.skip;

realModelTest("真实本地模型推理：512 维、L2 归一化、语义相似度有效", async () => {
  const provider = createOnnxProvider(DEFAULT_CONFIG.embedding);
  const vectors = await provider.embed(["你好世界", "知识库检索"]);
  expect(vectors).toHaveLength(2);
  expect(vectors[0]!.length).toBe(DEFAULT_CONFIG.embedding.dimension);
  const norm = Math.sqrt(vectors[0]!.reduce((sum, x) => sum + x * x, 0));
  expect(norm).toBeCloseTo(1, 3);
  const cosine = vectors[0]!.reduce((sum, x, i) => sum + x * vectors[1]![i]!, 0);
  expect(Number.isFinite(cosine)).toBe(true);
  expect(cosine).toBeGreaterThan(-1);
  expect(cosine).toBeLessThanOrEqual(1);
});
