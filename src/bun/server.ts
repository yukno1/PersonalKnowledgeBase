/**
 * HTTP API：把 RAG pipeline 暴露给前端 UI。
 *
 * 通过 Bun.serve 提供 HTTP API，浏览器与 Electron 桌面壳共用同一套接口。
 *
 * 多知识库：data/kbs/<名称>/ 每个目录独立持有一份 Orama 索引与 docs/ Markdown，
 * 服务端按名称惰性缓存 { pipeline, docs }；请求统一通过 URL 编码的 ?kb= 指定库
 * （省略时回退排序首库）。知识库变更与配置重建走独占门控。
 *
 * 安全：只绑定回环地址、不开通配符 CORS、API key 永不出现在响应里。
 */

import type { GateLease } from "./kb-gate";
import { createKbGate } from "./kb-gate";
import { createCatalog, DEFAULT_CATALOG_FILE } from "./rag/catalog";
import { loadConfig, readConfigFile, saveConfig } from "./rag/config";
import { createDocsStore, DocsError } from "./rag/docs";
import { createEnginePipeline } from "./rag/engine";
import { createKnowledgeBaseManager, KbError, validateKbName } from "./rag/kb";
import { projectPath } from "./rag/paths";
import type { Pipeline } from "./rag/pipeline";
import type { AppConfig } from "./rag/types";

type KbContext = {
  pipeline: Pipeline;
  docs: ReturnType<typeof createDocsStore>;
};

const kbManager = createKnowledgeBaseManager();
const kbCache = new Map<string, KbContext>();
const gate = createKbGate();
// SQLite 元数据目录缓存（data/kbs/app.sqlite）：刷新时直接查库，不再扫描目录与 md 文件
const catalog = createCatalog({ file: DEFAULT_CATALOG_FILE });
let config: AppConfig = loadConfig();

// 首次启动且没有任何知识库时创建默认库；运行中删空则保持空列表由 UI 引导新建
kbManager.ensureDefault();
// 启动时与磁盘对账一次；此后读取走缓存，写入写穿，只在外部目录 mtime 变化时增量重扫
catalog.sync();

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

/** 参数类错误返回 400/404/409，其余沿用 500；每类错误只打一次日志 */
function apiError(err: unknown): Response {
  if (err instanceof KbError) {
    const status =
      err.code === "INVALID_KB_NAME"
        ? 400
        : err.code === "KB_NOT_FOUND"
          ? 404
          : 409;
    console.warn(`[server] 请求被拒绝 (${status} ${err.code})：${err.message}`);
    return json({ error: err.message, code: err.code }, status);
  }
  if (err instanceof DocsError && err.code === "INVALID_DOC_NAME") {
    console.warn(`[server] 请求被拒绝 (400 ${err.code})：${err.message}`);
    return json({ error: err.message, code: err.code }, 400);
  }
  if (err instanceof DocsError && err.code === "DOC_NOT_FOUND") {
    console.warn(`[server] 请求被拒绝 (404 ${err.code})：${err.message}`);
    return json({ error: err.message, code: err.code }, 404);
  }
  if (err instanceof DocsError && err.code === "INVALID_NOTEBOOK_NAME") {
    console.warn(`[server] 请求被拒绝 (400 ${err.code})：${err.message}`);
    return json({ error: err.message, code: err.code }, 400);
  }
  if (err instanceof DocsError && err.code === "NOTEBOOK_NOT_FOUND") {
    console.warn(`[server] 请求被拒绝 (404 ${err.code})：${err.message}`);
    return json({ error: err.message, code: err.code }, 404);
  }
  if (
    err instanceof DocsError &&
    (err.code === "NOTEBOOK_EXISTS" || err.code === "NOTEBOOK_NOT_EMPTY")
  ) {
    console.warn(`[server] 请求被拒绝 (409 ${err.code})：${err.message}`);
    return json({ error: err.message, code: err.code }, 409);
  }
  return error(err);
}

/** 返回给前端的配置副本：apiKey 一律掩码，绝不泄露明文 */
function publicConfig(c: AppConfig): Record<string, unknown> {
  return {
    ...c,
    embedding: { ...c.embedding, apiKey: c.embedding.apiKey ? "***" : "" },
    llm: { ...c.llm, apiKey: c.llm.apiKey ? "***" : "" },
  };
}

/** 按知识库名称查找已存在目录（先校验名称合法性，再大小写不敏感匹配） */
function findKb(raw: string): string {
  const clean = validateKbName(raw);
  const target = clean.toLowerCase();
  const found = kbManager.list().find((name) => name.toLowerCase() === target);
  if (!found) throw new KbError("KB_NOT_FOUND", `知识库「${clean}」不存在`);
  return found;
}

/** 关闭某个知识库的缓存实例（重命名/删除前必须先关闭，避免持有旧路径） */
async function closeKb(name: string): Promise<void> {
  const canonical = findKb(name);
  const ctx = kbCache.get(canonical);
  if (ctx) {
    await ctx.pipeline.close();
    kbCache.delete(canonical);
  }
}

/** 关闭所有知识库实例并重载配置（切换 provider/store 后调用） */
async function rebuildPipeline(): Promise<void> {
  for (const ctx of kbCache.values()) await ctx.pipeline.close();
  kbCache.clear();
  config = loadConfig();
  catalog.sync();
}

/** 从 pipeline 刷新某个知识库的索引统计与已入库文档 ID 缓存 */
async function syncIndexCache(name: string, ctx: KbContext): Promise<void> {
  const chunks = await ctx.pipeline.listChunks();
  catalog.syncIndex(
    name,
    await ctx.pipeline.stats(),
    chunks.map((c) => c.documentId),
  );
}

/** 轻量探测外部文件变动；只做目录 stat，必要时增量重扫并刷新索引缓存 */
async function refreshCatalog(): Promise<void> {
  const dirty = new Set(catalog.checkStale());
  for (const name of catalog.listKbs()) {
    const ctx = kbCache.get(name);
    if (ctx && (dirty.has(name) || !catalog.hasIndex(name)))
      await syncIndexCache(name, ctx);
  }
}

/** 获取指定知识库的 pipeline 与 docs 实例（惰性创建） */
async function getKb(raw: string): Promise<{ name: string; ctx: KbContext }> {
  const name = findKb(raw);
  let ctx = kbCache.get(name);
  if (!ctx) {
    const p = kbManager.paths(name);
    ctx = {
      pipeline: createEnginePipeline(config, {
        docsDir: p.docsDir,
        indexFile: p.indexFile,
      }),
      docs: createDocsStore({ dir: p.docsDir }),
    };
    kbCache.set(name, ctx);
  }
  if (!catalog.hasIndex(name)) await syncIndexCache(name, ctx);
  return { name, ctx };
}

/** 从 URL 查询参数解析目标知识库；省略时回退排序首库（与前端 reconcile 一致） */
async function resolveKb(url: URL): Promise<{ name: string; ctx: KbContext }> {
  const raw = url.searchParams.get("kb");
  if (raw) return getKb(raw);
  const names = catalog.listKbs();
  const first = names[0];
  if (!first)
    throw new KbError("KB_NOT_FOUND", "暂无知识库，请先在「知识库」页新建");
  return getKb(first);
}

/** 把 md 正文重新分块、向量化并更新索引，成功后回写 syncedHash 与 SQLite 缓存 */
async function reingestDoc(
  kb: string,
  name: string,
  ctx: KbContext,
): Promise<{ name: string; chunks: number; synced: boolean }> {
  const detail = await ctx.docs.read(name);
  const result = await ctx.pipeline.ingestDocument(
    ctx.docs.buildDocument(detail),
  );
  const updated = await ctx.docs.markSynced(name);
  catalog.syncDocFile(kb, updated.name);
  await syncIndexCache(kb, ctx);
  console.log(`[server] Markdown 重新入库：${name} → ${result.chunks} 块`);
  return { name: updated.name, chunks: result.chunks, synced: updated.synced };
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
  if (await index.exists())
    return new Response(index, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  return new Response("前端未构建，请先运行 `bun run build`", { status: 404 });
}

function guessContentType(path: string): string {
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

/** 会改变知识库目录或全局配置的操作必须独占执行 */
function isExclusive(req: Request, path: string): boolean {
  return (
    (path === "/api/config" && req.method === "POST") ||
    (path === "/api/notebooks" && req.method === "POST") ||
    (path === "/api/notebooks/import" && req.method === "POST") ||
    (path === "/api/notebooks/rename" && req.method === "POST") ||
    (path.startsWith("/api/notebooks/") && req.method === "DELETE") ||
    (path === "/api/kbs" && req.method === "POST") ||
    (path === "/api/kbs/rename" && req.method === "POST") ||
    (path.startsWith("/api/kbs/") && req.method === "DELETE")
  );
}

async function runApi(req: Request, path: string, url: URL): Promise<Response> {
  if (isExclusive(req, path))
    return await gate.runExclusive(() => route(req, path, url));
  const lease = await gate.acquire();
  try {
    return await route(req, path, url);
  } finally {
    lease.release();
  }
}

/**
 * POST /api/ask/stream —— SSE 流式问答：实时推送执行轨迹(step)、答案增量(token)与最终结果(answer)。
 * 租约须持有到流真正结束（而非 Response 返回时），否则删除/重命名知识库可打断在途流式问答。
 */
async function handleAskStream(
  req: Request,
  url: URL,
  lease: GateLease,
): Promise<Response> {
  const { question } = (await req.json()) as { question: string };
  if (!question) throw new Error("缺少 question");
  const { ctx } = await resolveKb(url);
  const encoder = new TextEncoder();
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    lease.release();
  };
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          );
        } catch {
          // 客户端已断开，pipeline 继续执行但不重复抛错
        }
      };
      try {
        const result = await ctx.pipeline.ask(
          question,
          (token) => send("token", { token }),
          (step) => send("step", step),
        );
        send("answer", result);
      } catch (err) {
        console.error("[server] 流式问答错误：", err);
        send("error", {
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        release();
        try {
          controller.close();
        } catch {
          // 已关闭
        }
      }
    },
    cancel() {
      release();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  // 流式问答等待 LLM 首 token（本地模型冷启动可能超过默认 10s），禁用空闲超时
  idleTimeout: 0,
  async fetch(req) {
    const started = performance.now();
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith("/api/")) {
      try {
        return await serveStatic(path);
      } catch (err) {
        return error(err);
      }
    }
    // 流式问答自己管理租约生命周期：必须等到 SSE 流结束才释放
    if (path === "/api/ask/stream" && req.method === "POST") {
      const lease = await gate.acquire();
      try {
        const res = await handleAskStream(req, url, lease);
        console.log(
          `[server] ${req.method} ${path} → ${res.status} (${Math.round(performance.now() - started)}ms)`,
        );
        return res;
      } catch (err) {
        lease.release();
        const res =
          err instanceof Error && err.message === "缺少 question"
            ? json({ error: err.message }, 400)
            : apiError(err);
        console.log(
          `[server] ${req.method} ${path} → ${res.status} (${Math.round(performance.now() - started)}ms)`,
        );
        return res;
      }
    }
    try {
      const res = await runApi(req, path, url);
      console.log(
        `[server] ${req.method} ${path} → ${res.status} (${Math.round(performance.now() - started)}ms)`,
      );
      return res;
    } catch (err) {
      const res = apiError(err);
      console.log(
        `[server] ${req.method} ${path} → ${res.status} (${Math.round(performance.now() - started)}ms)`,
      );
      return res;
    }
  },
});

async function route(req: Request, path: string, url: URL): Promise<Response> {
  // 读取请求前轻量校验目录缓存新鲜度（仅少量 stat，无目录遍历）
  await refreshCatalog();

  // GET /api/config —— 脱敏，绝不返回 key 明文
  if (path === "/api/config" && req.method === "GET")
    return json(publicConfig(config));

  // POST /api/config —— 保存配置并清空全部知识库实例缓存
  // 关键：空值或掩码 "***" 表示未修改，沿用磁盘 key；仅显式新密钥才写入（env 注入的 key 不落盘，见 saveConfig）
  if (path === "/api/config" && req.method === "POST") {
    const incoming = (await req.json()) as AppConfig;
    const fileCfg = readConfigFile();
    const resolveKey = (submitted: string | undefined, disk: string | undefined) =>
      submitted && submitted !== "***" ? submitted : (disk ?? "");
    const next: AppConfig = {
      ...incoming,
      embedding: {
        ...incoming.embedding,
        apiKey: resolveKey(incoming.embedding?.apiKey, fileCfg.embedding?.apiKey),
      },
      llm: {
        ...incoming.llm,
        apiKey: resolveKey(incoming.llm?.apiKey, fileCfg.llm?.apiKey),
      },
    };
    saveConfig(next);
    await rebuildPipeline();
    return json(publicConfig(config));
  }

  // /api/kbs —— 知识库列表、新建、重命名、删除（列表直接读 SQLite 缓存）
  if (path === "/api/kbs" && req.method === "GET") {
    return json(catalog.listKbs().map((name) => ({ name })));
  }
  if (path === "/api/kbs" && req.method === "POST") {
    const body = (await req.json()) as { name?: string };
    const name = kbManager.create(body.name);
    catalog.addKb(name);
    return json({ name });
  }
  if (path === "/api/kbs/rename" && req.method === "POST") {
    const body = (await req.json()) as { from?: string; to?: string };
    if (!body.from || !body.to) return json({ error: "缺少 from 或 to" }, 400);
    const oldName = findKb(body.from);
    await closeKb(body.from);
    const name = kbManager.rename(body.from, body.to);
    catalog.renameKb(oldName, name);
    return json({ name });
  }
  if (path.startsWith("/api/kbs/") && req.method === "DELETE") {
    let name: string;
    try {
      name = decodeURIComponent(path.slice("/api/kbs/".length));
    } catch {
      return json({ error: "非法知识库名称", code: "INVALID_KB_NAME" }, 400);
    }
    const canonical = findKb(name);
    await closeKb(name);
    kbManager.remove(name);
    catalog.removeKb(canonical);
    return json({ ok: true });
  }

  // 非 API 路径走静态文件（不经过知识库解析）
  if (!path.startsWith("/api/")) return await serveStatic(path);

  // 以下接口均作用于请求指定的知识库
  const { name, ctx } = await resolveKb(url);

  // GET /api/stats
  if (path === "/api/stats" && req.method === "GET")
    return json(catalog.stats(name) ?? (await ctx.pipeline.stats()));

  // GET /api/chunks?documentId=
  if (path === "/api/chunks" && req.method === "GET") {
    const documentId = url.searchParams.get("documentId") ?? undefined;
    return json(await ctx.pipeline.listChunks(documentId));
  }

  // POST /api/ingest —— { url }
  if (path === "/api/ingest" && req.method === "POST") {
    const { url: target } = (await req.json()) as { url: string };
    if (!target) return json({ error: "缺少 url" }, 400);
    const result = await ctx.pipeline.ingestUrl(target);
    if (result.docFile) catalog.syncDocFile(name, result.docFile);
    await syncIndexCache(name, ctx);
    return json(result);
  }

  // POST /api/ask —— { question }
  if (path === "/api/ask" && req.method === "POST") {
    const { question } = (await req.json()) as { question: string };
    if (!question) return json({ error: "缺少 question" }, 400);
    return json(await ctx.pipeline.ask(question));
  }

  // DELETE /api/document?documentId=
  if (path === "/api/document" && req.method === "DELETE") {
    const documentId = url.searchParams.get("documentId");
    if (!documentId) return json({ error: "缺少 documentId" }, 400);
    await ctx.pipeline.deleteDocument(documentId);
    await syncIndexCache(name, ctx);
    return json({ ok: true });
  }

  // POST /api/rebuild —— 清空当前知识库索引
  if (path === "/api/rebuild" && req.method === "POST") {
    await ctx.pipeline.rebuild();
    await syncIndexCache(name, ctx);
    return json({ ok: true });
  }

  // /api/notebooks —— 知识库内笔记本列表与新建/重命名/删除
  if (path === "/api/notebooks" || path.startsWith("/api/notebooks/")) {
    try {
      if (path === "/api/notebooks" && req.method === "GET") {
        const names = await ctx.docs.listNotebooks();
        const counts = new Map<string, number>();
        for (const doc of catalog.listDocs(name)) {
          counts.set(doc.folder, (counts.get(doc.folder) ?? 0) + 1);
        }
        return json(
          names.map((notebook) => ({
            name: notebook,
            count: counts.get(notebook) ?? 0,
          })),
        );
      }

      if (path === "/api/notebooks" && req.method === "POST") {
        const body = (await req.json()) as { name?: string };
        const created = await ctx.docs.createNotebook(body.name);
        catalog.resyncDocs(name);
        return json({ name: created });
      }

      if (path === "/api/notebooks/import" && req.method === "POST") {
        const body = (await req.json()) as {
          fromKb?: string;
          fromNotebook?: string;
          name?: string;
        };
        if (!body.fromKb || !body.fromNotebook) {
          return json({ error: "缺少来源知识库或来源笔记本" }, 400);
        }
        const sourceName = findKb(body.fromKb);
        const imported = await ctx.docs.importNotebook(
          kbManager.paths(sourceName).docsDir,
          body.fromNotebook,
          body.name,
        );
        catalog.resyncDocs(name);
        // 与新建文档一致：自动同步模式下导入后立即入库
        if (config.docs.syncMode === "auto") {
          for (const docName of imported.docs) {
            await reingestDoc(name, docName, ctx);
          }
        }
        return json({ name: imported.name, count: imported.docs.length });
      }

      if (path === "/api/notebooks/rename" && req.method === "POST") {
        const body = (await req.json()) as { from?: string; to?: string };
        const renamed = await ctx.docs.renameNotebook(body.from, body.to);
        catalog.resyncDocs(name);
        return json({ name: renamed });
      }

      if (path.startsWith("/api/notebooks/") && req.method === "DELETE") {
        let notebook: string;
        try {
          notebook = decodeURIComponent(path.slice("/api/notebooks/".length));
        } catch {
          return json(
            { error: "非法笔记本名称", code: "INVALID_NOTEBOOK_NAME" },
            400,
          );
        }
        await ctx.docs.deleteNotebook(notebook);
        catalog.resyncDocs(name);
        return json({ ok: true });
      }
    } catch (err) {
      return apiError(err);
    }
  }

  // /api/docs —— Markdown 文档列表、读取、保存、新建、删除、重新入库（元数据读 SQLite 缓存）
  if (path === "/api/docs" || path.startsWith("/api/docs/")) {
    try {
      if (path === "/api/docs" && req.method === "GET") {
        return json(catalog.listDocs(name));
      }

      if (path === "/api/docs" && req.method === "POST") {
        const body = (await req.json()) as {
          title?: string;
          content?: string;
          folder?: string;
        };
        const content = typeof body.content === "string" ? body.content : "";
        const created = await ctx.docs.write({
          title: body.title,
          content,
          ...(body.folder !== undefined ? { folder: body.folder } : {}),
        });
        if (config.docs.syncMode === "auto" && content.trim()) {
          await reingestDoc(name, created.name, ctx);
        }
        catalog.syncDocFile(name, created.name);
        return json(catalog.readDoc(name, created.name));
      }

      if (path.startsWith("/api/docs/")) {
        let parts: string[];
        try {
          parts = path
            .slice("/api/docs/".length)
            .split("/")
            .map(decodeURIComponent);
        } catch {
          return json({ error: "非法文件名", code: "INVALID_DOC_NAME" }, 400);
        }
        const docName = parts[0];
        if (!docName)
          return json({ error: "缺少文件名", code: "INVALID_DOC_NAME" }, 400);

        if (
          parts.length === 2 &&
          parts[1] === "reingest" &&
          req.method === "POST"
        ) {
          return json(await reingestDoc(name, docName, ctx));
        }

        if (parts.length === 1 && req.method === "GET") {
          return json(catalog.readDoc(name, docName));
        }

        if (parts.length === 1 && req.method === "PUT") {
          const body = (await req.json()) as {
            title?: string;
            content?: string;
          };
          if (typeof body.content !== "string")
            return json({ error: "缺少正文 content" }, 400);
          const saved = await ctx.docs.write({
            name: docName,
            title: body.title,
            content: body.content,
          });
          if (config.docs.syncMode === "auto") {
            // 保存已落盘；标题改名后按新文件名同步，失败时保留文件并明确告知
            try {
              await reingestDoc(name, saved.name, ctx);
            } catch (syncErr) {
              catalog.syncDocFile(name, saved.name);
              console.error(`[server] 自动同步失败：${saved.name}`, syncErr);
              return json(
                {
                  error: `文件已保存，但自动同步索引失败：${syncErr instanceof Error ? syncErr.message : String(syncErr)}`,
                  saved: true,
                },
                500,
              );
            }
          }
          catalog.syncDocFile(name, saved.name);
          return json(catalog.readDoc(name, saved.name));
        }

        if (parts.length === 1 && req.method === "DELETE") {
          const meta = await ctx.docs.delete(docName);
          await ctx.pipeline.deleteDocument(meta.id);
          catalog.removeDocFile(name, docName);
          await syncIndexCache(name, ctx);
          return json({ ok: true });
        }
      }
    } catch (err) {
      return apiError(err);
    }
  }

  return json({ error: "Not found" }, 404);
}

console.log(`[server] RAG API 已启动：http://${HOST}:${server.port}`);
