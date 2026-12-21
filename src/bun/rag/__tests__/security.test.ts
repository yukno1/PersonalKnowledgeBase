/**
 * 安全修复的回归测试：
 *  - SSRF：assertPublicUrl 必须拒绝 file:// 与内网/回环地址，只放行公网 http(s)
 *  - 评估：无标注时 hitRate 必须是 null，而不是伪造的 100%
 */
import { describe, expect, test } from "bun:test";
import { assertPublicUrl } from "../ingest/fetcher";
import { evaluateAnswer } from "../evaluate/evaluate";
import type { RetrievedResult } from "../types";

describe("SSRF 防护 · assertPublicUrl", () => {
  test("拒绝非 http/https 协议", () => {
    expect(() => assertPublicUrl("file:///C:/Windows/System32/drivers/etc/hosts")).toThrow();
    expect(() => assertPublicUrl("data:text/html,hello")).toThrow();
  });

  test("拒绝回环与内网地址", () => {
    for (const u of [
      "http://127.0.0.1:3000/",
      "http://localhost/",
      "http://10.0.0.1/",
      "http://192.168.1.1/",
      "http://172.16.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
    ]) {
      expect(() => assertPublicUrl(u), u).toThrow();
    }
  });

  test("放行公网 http/https", () => {
    expect(assertPublicUrl("https://example.com/a").hostname).toBe("example.com");
    expect(assertPublicUrl("http://8.8.8.8/").hostname).toBe("8.8.8.8");
  });
});

describe("评估 · 无标注不伪造命中率", () => {
  const retrieved: RetrievedResult[] = [
    {
      chunk: { id: "c1", documentId: "d1", index: 0, text: "t", url: "u", title: "T" },
      rrfScore: 0.0164,
      vectorRank: 1,
      fulltextRank: 2,
    },
  ];

  test("无标注时 hitRate 为 null、topScore 有值", () => {
    const ev = evaluateAnswer({ question: "q", answer: "见 [1]", retrieved });
    expect(ev.hitRate).toBeNull();
    expect(ev.topScore).toBe(0.016);
    expect(ev.grounded).toBe(true);
  });

  test("有标注时按命中比例计算", () => {
    const ev = evaluateAnswer({ question: "q", answer: "见 [1]", retrieved, relevantChunkIds: ["c2"] });
    expect(ev.hitRate).toBe(0);
    const ev2 = evaluateAnswer({ question: "q", answer: "见 [1]", retrieved, relevantChunkIds: ["c1"] });
    expect(ev2.hitRate).toBe(1);
  });
});
