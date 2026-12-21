/**
 * HTTP API：把 RAG pipeline 暴露给前端 UI。
 *
 * 现在通过 Bun.serve 跑在浏览器里；将来套 Electrobun 桌面壳时，
 * 渲染进程可改成通过 RPC 调用同一套 pipeline 方法，UI 组件无需改动。
 *
 * 安全：只绑定回环地址、不开通配符 CORS、API key 永不出现在响应里。
 */
import { loadConfig, saveConfig, readConfigFile } from "./rag/config";
import { createPipeline, type Pipeline } from "./rag/pipeline";
import { compareRetrieval } from "./rag/compare";
import type { AppConfig } from "./rag/types";
import { projectPath } from "./rag/paths";

let config: AppConfig = loadConfig();
let pipeline: Pipeline = createPipeline(config);

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1"; // 仅本机，避免局域网暴露

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function error(err: unknown): Response {
  const message = err instanceof Error ? err.message : String(err);
  console.error("[server] 错误：", err);
  return json({ error: message }, 500);
}

/** 返回给前端的配置副本：apiKey 一律掩码，绝不泄露明文 */
function publicConfig(c: AppConfig): Record<string, unknown> {
  return {
    ...c,
    embedding: { ...c.embedding, apiKey: c.embedding.apiKey ? "***" : "" },
    llm: { ...c.llm, apiKey: c.llm.apiKey ? "***" : "" },
  };
}

/** 重建 pipeline（切换 provider/store 配置后调用） */
function rebuildPipeline(): void {
  config = loadConfig();
  pipeline = createPipeline(config);
}

/** 静态文件服务：优先 dist/，找不到返回 index.html（SPA） */
async function serveStatic(pathname: string): Promise<Response> {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  // 防目录穿越
  if (rel.includes("..")) return new Response("Forbidden", { status: 403 });
  const file = Bun.file(projectPath(`dist/${rel}`));
  if (await file.exists()) {
    return new Response(file, {
      headers: { "Content-Type": guessContentType(rel) },
    });
  }
  const index = Bun.file(projectPath("dist/index.html"));
  if (await index.exists()) return new Response(index, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  return new Response("前端未构建，请先运行 `bun run build`", { status: 404 });
}

function guessContentType(path: string): string {
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  async fetch(req) {
    const started = performance.now();
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      const res = await route(req, path, url);
      const ms = Math.round(performance.now() - started);
      if (path.startsWith("/api/")) console.log(`[server] ${req.method} ${path} → ${res.status} (${ms}ms)`);
      return res;
    } catch (err) {
      const ms = Math.round(performance.now() - started);
      console.error(`[server] ${req.method} ${path} → 500 (${ms}ms)`, err);
      return error(err);
    }
  },
});

async function route(req: Request, path: string, url: URL): Promise<Response> {
  // GET /api/config —— 脱敏，绝不返回 key 明文
  if (path === "/api/config" && req.method === "GET") return json(publicConfig(config));

  // POST /api/config —— 保存配置并重建 pipeline
  // 关键：忽略前端传来的 apiKey，沿用磁盘文件中的 key（env 注入的 key 不落盘，见 saveConfig）
  if (path === "/api/config" && req.method === "POST") {
    const incoming = (await req.json()) as AppConfig;
    const fileCfg = readConfigFile();
    const next: AppConfig = {
      ...incoming,
      embedding: { ...incoming.embedding, apiKey: fileCfg.embedding?.apiKey ?? "" },
      llm: { ...incoming.llm, apiKey: fileCfg.llm?.apiKey ?? "" },
    };
    saveConfig(next);
    await pipeline.close();
    rebuildPipeline();
    return json(publicConfig(config));
  }

  // GET /api/stats
  if (path === "/api/stats" && req.method === "GET") return json(await pipeline.stats());

  // GET /api/chunks?documentId=
  if (path === "/api/chunks" && req.method === "GET") {
    const documentId = url.searchParams.get("documentId") ?? undefined;
    return json(await pipeline.listChunks(documentId));
  }

  // POST /api/ingest —— { url }
  if (path === "/api/ingest" && req.method === "POST") {
    const { url: target } = (await req.json()) as { url: string };
    if (!target) return json({ error: "缺少 url" }, 400);
    return json(await pipeline.ingestUrl(target));
  }

  // POST /api/ask —— { question }
  if (path === "/api/ask" && req.method === "POST") {
    const { question } = (await req.json()) as { question: string };
    if (!question) return json({ error: "缺少 question" }, 400);
    return json(await pipeline.ask(question));
  }

  // DELETE /api/document?documentId=
  if (path === "/api/document" && req.method === "DELETE") {
    const documentId = url.searchParams.get("documentId");
    if (!documentId) return json({ error: "缺少 documentId" }, 400);
    await pipeline.deleteDocument(documentId);
    return json({ ok: true });
  }

  // POST /api/compare —— 对比 local 与 onnx 两路召回（内存重算，不动生产索引）
  if (path === "/api/compare" && req.method === "POST") {
    const { question, k } = (await req.json()) as { question: string; k?: number };
    if (!question) return json({ error: "缺少 question" }, 400);
    const chunks = await pipeline.listChunks();
    return json(await compareRetrieval(config, question, chunks, { k }));
  }

  // POST /api/rebuild —— 清空索引
  if (path === "/api/rebuild" && req.method === "POST") {
    await pipeline.rebuild();
    return json({ ok: true });
  }

  // 非 API 路径走静态文件
  if (!path.startsWith("/api/")) return await serveStatic(path);

  return json({ error: "Not found" }, 404);
}

console.log(`[server] RAG API 已启动：http://${HOST}:${server.port}`);
