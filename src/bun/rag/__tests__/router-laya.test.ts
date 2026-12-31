/**
 * laya-onnx 意图路由的契约测试（不加载真实模型）：
 * 覆盖 logits→概率、序列拼接预算、模型文件校验与懒加载单例。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import {
  buildLayaSequence,
  checkLayaModelFiles,
  createLayaRouter,
  interpretRouteLogits,
  type LayaConfigSection,
  type LayaRuntime,
  type LayaSequence,
  type LayaSpecialTokens,
} from "../router-laya";

const SPECIAL: LayaSpecialTokens = { cls: 100, sep: 101, mask: 102, pad: 0, maskText: "[MASK]", space: 9 };

function charEncode(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

describe("interpretRouteLogits", () => {
  it("logits[0]=rag 更大时判为 rag，且概率归一", () => {
    const result = interpretRouteLogits([2, 0], 1);
    expect(result.decision).toBe("rag");
    expect(result.probabilities.rag).toBeGreaterThan(0.8);
    expect(result.probabilities.rag + result.probabilities.direct).toBeCloseTo(1, 6);
  });

  it("logits[1]=direct 更大时判为 direct", () => {
    const result = interpretRouteLogits([0, 3], 1);
    expect(result.decision).toBe("direct");
    expect(result.probabilities.direct).toBeGreaterThan(0.9);
  });

  it("温度缩放会改变分布陡峭程度，但概率仍归一", () => {
    const sharp = interpretRouteLogits([2, 0], 0.5);
    const soft = interpretRouteLogits([2, 0], 5);
    expect(sharp.probabilities.rag).toBeGreaterThan(soft.probabilities.rag);
    expect(soft.probabilities.rag + soft.probabilities.direct).toBeCloseTo(1, 6);
  });

  it("输出缺失或非有限值时抛错（由 router 兜底）", () => {
    expect(() => interpretRouteLogits([1], 1)).toThrow(/logits/);
    expect(() => interpretRouteLogits([Number.NaN, 0], 1)).toThrow(/logits/);
  });
});

describe("buildLayaSequence", () => {
  const config = { headMaxLen: 192, maxLen: 128 };

  it("按 [CLS] question [SEP] [MASK] opt ... [SEP] state [SEP] 拼接并标记位置", () => {
    const question = {
      type: "choice" as const,
      instructions: "Q",
      options: ["rag", "direct"],
      descriptions: { rag: "R", direct: "D" },
    };
    const stateIds = [7, 8];
    const seq = buildLayaSequence({
      question,
      stateIds,
      encode: charEncode,
      special: SPECIAL,
      config,
    });

    expect(seq.qtype).toBe(0);
    expect(seq.stateTokens).toBe(2);
    expect(seq.stateTruncated).toBe(false);
    expect(seq.markerPositions).toHaveLength(2);
    expect(seq.inputIds[0]).toBe(SPECIAL.cls);
    expect(seq.inputIds.at(-1)).toBe(SPECIAL.sep);
    // 每个 marker 位置都指向 [MASK] token
    for (const pos of seq.markerPositions) {
      expect(seq.inputIds[pos]).toBe(SPECIAL.mask);
    }
    // state 出现在两个选项之后
    expect(seq.inputIds.slice(-3)).toEqual([7, 8, SPECIAL.sep]);
    // 选项文本带描述：rag: R / direct: D
    const tokens = seq.inputIds.map((id) => String.fromCharCode(id)).join("");
    expect(tokens).toContain("rag: R");
    expect(tokens).toContain("direct: D");
  });

  it("state 超长时按 maxLen 截断并标记 stateTruncated", () => {
    const question = {
      type: "choice" as const,
      instructions: "Q",
      options: ["rag", "direct"],
    };
    const stateIds = Array.from({ length: 200 }, (_, i) => 500 + i);
    const seq = buildLayaSequence({
      question,
      stateIds,
      encode: charEncode,
      special: SPECIAL,
      config: { headMaxLen: 192, maxLen: 64 },
    });

    expect(seq.inputIds.length).toBeLessThanOrEqual(64);
    expect(seq.stateTruncated).toBe(true);
    expect(seq.markerPositions).toHaveLength(2);
    expect(seq.inputIds.at(-1)).toBe(SPECIAL.sep);
  });
});

describe("checkLayaModelFiles", () => {
  it("缺失模型目录时抛出带路径与文件名的错误", () => {
    const root = mkdtempSync(path.join(tmpdir(), "laya-missing-"));
    try {
      expect(() => checkLayaModelFiles(root)).toThrow(/模型文件缺失/);
      try {
        checkLayaModelFiles(root);
      } catch (err) {
        const msg = (err as Error).message;
        expect(msg).toContain("config.json");
        expect(msg).toContain("tokenizer.json");
        expect(msg).toContain("model_fp16.onnx");
        expect(msg).toContain("hf-mirror.com");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("检测声明了外部权重但缺少 model_fp16.onnx_data 的情况", () => {
    const root = mkdtempSync(path.join(tmpdir(), "laya-layout-"));
    const dir = path.join(root, "onnx-community/laya-onnx");
    try {
      mkdirSync(path.join(dir, "onnx"), { recursive: true });
      writeFileSync(
        path.join(dir, "config.json"),
        JSON.stringify({
          "transformers.js_config": { dtype: "fp16", use_external_data_format: { "model_fp16.onnx": 1 } },
          laya: { head_max_len: 192, max_len: 512, temperature: [1, 1, 1], temperature_by_options: { "choice:2": 1.5 } },
        }),
      );
      writeFileSync(path.join(dir, "tokenizer.json"), "{}");
      writeFileSync(path.join(dir, "onnx/model_fp16.onnx"), "graph");

      expect(() => checkLayaModelFiles(root)).toThrow(/model_fp16.onnx_data/);

      writeFileSync(path.join(dir, "onnx/model_fp16.onnx_data"), "weights");
      const layout = checkLayaModelFiles(root);
      expect(layout.dtype).toBe("fp16");
      expect(layout.descriptor).toBe("onnx/model_fp16.onnx");
      expect(layout.externalData).toEqual([
        { path: "model_fp16.onnx_data", file: "onnx/model_fp16.onnx_data" },
      ]);
      expect(layout.config.temperatureByOptions["choice:2"]).toBe(1.5);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("createLayaRouter", () => {
  const runtimeConfig: LayaConfigSection = {
    headMaxLen: 192,
    maxLen: 512,
    splitWords: false,
    temperature: [1, 1, 1],
    temperatureByOptions: { "choice:2": 1 },
  };

  function fakeRuntime(logits: number[]): LayaRuntime {
    return {
      config: runtimeConfig,
      special: SPECIAL,
      encode: charEncode,
      async run(_seq: LayaSequence) {
        return logits;
      },
    };
  }

  it("懒加载单例：多次 predict 只加载一次模型", async () => {
    let loadCount = 0;
    const router = createLayaRouter({
      assertModelFiles: () => ({
        baseDir: "/fake",
        dir: "/fake/onnx-community/laya-onnx",
        dtype: "fp16",
        descriptor: "onnx/model_fp16.onnx",
        externalData: [],
        config: runtimeConfig,
      }),
      loadModel: async () => {
        loadCount++;
        return fakeRuntime([3, 0]);
      },
    });

    expect(loadCount).toBe(0);
    const first = await router.predict("如何配置分块大小？");
    const second = await router.predict("RRF 融合排序怎么做？");
    expect(loadCount).toBe(1);
    expect(first.decision).toBe("rag");
    expect(second.decision).toBe("rag");
  });

  it("加载失败抛出错误，下次调用可重试", async () => {
    let attempts = 0;
    const router = createLayaRouter({
      assertModelFiles: () => ({
        baseDir: "/fake",
        dir: "/fake/onnx-community/laya-onnx",
        dtype: "fp16",
        descriptor: "onnx/model_fp16.onnx",
        externalData: [],
        config: runtimeConfig,
      }),
      loadModel: async () => {
        attempts++;
        if (attempts === 1) throw new Error("模型加载失败");
        return fakeRuntime([0, 3]);
      },
    });
    await expect(router.predict("你好")).rejects.toThrow(/模型加载失败/);
    const result = await router.predict("你好");
    expect(attempts).toBe(2);
    expect(result.decision).toBe("direct");
  });
});
