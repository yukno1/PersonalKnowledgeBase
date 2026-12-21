/**
 * 抓取：fetch + 超时 + 重试 + 礼貌限速 + robots.txt 检查。
 * 只处理静态 HTML（服务端渲染页面），JS 动态渲染不在本学习项目范围。
 *
 * 安全：对公网抓取做 SSRF 防护——只允许 http/https，拒绝内网/回环/链路本地地址，
 * 且重定向逐跳校验（防止公网 URL 302 到内网）。
 */
import type { Document } from "../types";

/** 生成稳定文档 id：URL 的简单 hash（FNV-1a） */
export function documentId(url: string): string {
  let h = 2166136261;
  const normalized = url.trim().toLowerCase();
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const USER_AGENT = "RAGLearningBot/1.0 (+educational project; polite crawler)";

/** 全局限速：记录上次请求时间，保证请求间隔 */
let lastRequestAt = 0;
async function politeDelay(minIntervalMs: number): Promise<void> {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < minIntervalMs) {
    await new Promise((r) => setTimeout(r, minIntervalMs - elapsed));
  }
  lastRequestAt = Date.now();
}

/**
 * SSRF 防护：判断一个 IPv4 地址是否属于内网/保留网段。
 * 覆盖回环、私有、链路本地、CGNAT、组播与保留段。
 */
function isPrivateIPv4(host: string): boolean {
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts as [number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;                 // 链路本地
  if (a === 172 && b >= 16 && b <= 31) return true;         // 私有
  if (a === 192 && b === 168) return true;                  // 私有
  if (a === 100 && b >= 64 && b <= 127) return true;        // CGNAT
  if (a >= 224) return true;                                // 组播 + 保留
  return false;
}

/** SSRF 防护：判断主机名是否为内网/非公网地址（含 IPv6 与 file:// 等协议由调用方拦截） */
function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, ""); // 去 IPv6 方括号
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  // IPv4 或 IPv4-mapped IPv6（::ffff:a.b.c.d）
  const mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]!);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return isPrivateIPv4(h);
  if (h.includes(":")) {
    // IPv6 回环 / 唯一本地 / 链路本地 / 未指定
    if (h === "::" || h === "::1") return true;
    const first = parseInt(h.split(":")[0] ?? "0", 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 唯一本地
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 链路本地
  }
  return false;
}

/** 校验目标 URL 是否允许抓取；非法则抛错。协议与地址双重白名单。 */
export function assertPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`[fetcher] 非法 URL：${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`[fetcher] 只允许 http/https 协议，拒绝 ${url.protocol}`);
  }
  if (isPrivateHost(url.hostname)) {
    throw new Error(`[fetcher] 拒绝抓取内网/本地地址：${url.hostname}`);
  }
  return url;
}

/** 检查 robots.txt 是否允许抓取该路径（失败时保守地允许） */
async function robotsAllowed(url: URL): Promise<boolean> {
  try {
    const res = await fetch(`${url.origin}/robots.txt`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return true;
    const txt = await res.text();
    // 极简解析：只看 User-agent: * 段里的 Disallow
    let inWildcard = false;
    for (const rawLine of txt.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (/^User-agent:/i.test(line)) {
        inWildcard = /\*/.test(line);
      } else if (inWildcard && /^Disallow:/i.test(line)) {
        const rule = line.replace(/^Disallow:\s*/i, "").trim();
        if (rule && url.pathname.startsWith(rule)) return false;
      }
    }
    return true;
  } catch {
    return true; // 拿不到 robots.txt 时不过度阻塞学习流程
  }
}

export interface FetchOptions {
  timeoutMs?: number;
  retries?: number;
  minIntervalMs?: number;
  maxRedirects?: number;
}

/** 抓取单个 URL，返回原始 HTML 与最终 URL（重定向逐跳做 SSRF 校验） */
export async function fetchHtml(url: string, options: FetchOptions = {}): Promise<{ html: string; finalUrl: string }> {
  const { timeoutMs = 15000, retries = 2, minIntervalMs = 800, maxRedirects = 5 } = options;

  let current = assertPublicUrl(url);
  if (!(await robotsAllowed(current))) {
    throw new Error(`[fetcher] robots.txt 禁止抓取：${current.href}`);
  }

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let lastError: unknown;
    let redirected = false;
    for (let attempt = 0; attempt <= retries; attempt++) {
      await politeDelay(minIntervalMs);
      try {
        const res = await fetch(current.href, {
          headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "manual", // 自己跟随重定向，逐跳校验目标
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location) throw new Error(`HTTP ${res.status} 缺少 Location`);
          if (hop >= maxRedirects) throw new Error(`重定向超过 ${maxRedirects} 次`);
          current = assertPublicUrl(new URL(location, current.href).href);
          redirected = true;
          lastError = undefined;
          break; // 进入下一跳
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        return { html, finalUrl: current.href };
      } catch (err) {
        lastError = err;
        if (attempt < retries) {
          const backoff = 500 * (attempt + 1);
          console.warn(`[fetcher] 第 ${attempt + 1} 次失败（${err}），${backoff}ms 后重试…`);
          await new Promise((r) => setTimeout(r, backoff));
        }
      }
    }
    if (redirected) continue; // 逐跳校验后的重定向，进入下一跳
    throw new Error(`[fetcher] 抓取失败：${current.href} — ${lastError}`);
  }
  throw new Error(`[fetcher] 抓取失败：重定向次数过多`);
}

/** 抓取 + 提取的便捷封装：URL → Document（正文在 extract 阶段填充） */
export function makeDocumentStub(url: string, title: string, content: string): Document {
  return {
    id: documentId(url),
    url,
    title,
    content,
    fetchedAt: new Date().toISOString(),
  };
}
