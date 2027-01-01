/**
 * 各 provider 的默认 Base URL 与切换归一化规则（前后端共用）。
 *
 * embedding 与 llm 的 baseUrl 字段均由云端与 Ollama 共用，切换 provider 时若只改
 * provider 不改 baseUrl，Ollama 会把请求发到 OpenAI 域名、云端会把请求发到
 * localhost:11434，表现为请求长期挂起。这里统一兜底：未填或仍是对方默认地址时
 * 回退到当前 provider 的默认地址，保留用户自定义地址。
 */
export const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434";
export const DEFAULT_CLOUD_BASE_URL = "https://api.openai.com/v1";

const CLOUD_DEFAULT_URLS = new Set([
  DEFAULT_CLOUD_BASE_URL,
  "https://api.deepseek.com/v1",
  "https://dashscope.aliyuncs.com/compatible-mode/v1",
]);

const OLLAMA_URLS = new Set([
  DEFAULT_OLLAMA_BASE_URL,
  "http://127.0.0.1:11434",
]);

function trimBaseUrl(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "");
}

/** 解析 Ollama 的 baseUrl：空值或云端默认地址回退 localhost:11434，自定义地址保留 */
export function resolveOllamaBaseUrl(baseUrl?: string): string {
  const url = trimBaseUrl(baseUrl);
  if (!url || CLOUD_DEFAULT_URLS.has(url.toLowerCase())) return DEFAULT_OLLAMA_BASE_URL;
  return url;
}

/** 解析 OpenAI 兼容云端的 baseUrl：空值或 Ollama 默认地址回退 api.openai.com/v1 */
export function resolveCloudBaseUrl(baseUrl?: string): string {
  const url = trimBaseUrl(baseUrl);
  if (!url || OLLAMA_URLS.has(url.toLowerCase())) return DEFAULT_CLOUD_BASE_URL;
  return url;
}

/** 切换 provider 时给出应保存的 baseUrl；非 URL 类 provider（extractive/onnx）原样返回 */
export function baseUrlForProvider(provider: string, currentBaseUrl?: string): string | undefined {
  if (provider === "ollama") return resolveOllamaBaseUrl(currentBaseUrl);
  if (provider === "cloud") return resolveCloudBaseUrl(currentBaseUrl);
  return currentBaseUrl;
}
