import { describe, expect, test } from "bun:test";
import { cosineSimilarity } from "../retrieve/hybrid";

describe("cosineSimilarity 手写余弦相似度", () => {
  test("相同向量相似度为 1", () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
  });

  test("正交向量相似度为 0", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
  });

  test("相反向量相似度为 -1", () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  test("零向量安全返回 0", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });

  test("维度不一致抛错", () => {
    expect(() => cosineSimilarity([1, 2], [1])).toThrow();
  });
});
