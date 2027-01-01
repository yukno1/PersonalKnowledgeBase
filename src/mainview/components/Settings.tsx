import {
  ArrowLeft,
  Boxes,
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  Info,
  Library,
  PenLine,
  Search,
  Server,
  Settings2,
  Sparkle,
  Sparkles,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/mainview/components/ui/alert";
import { Button } from "@/mainview/components/ui/button";
import { Card, CardContent } from "@/mainview/components/ui/card";
import { Input } from "@/mainview/components/ui/input";
import { Label } from "@/mainview/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/mainview/components/ui/select";
import { baseUrlForProvider } from "../../shared/provider-url";
import type { AppConfig } from "../../shared/types";
import { api } from "../api";

type Engine = AppConfig["engine"];
type EmbeddingProvider = AppConfig["embedding"]["provider"];
type OnnxBackend = NonNullable<AppConfig["embedding"]["onnxBackend"]>;
type LlmProvider = AppConfig["llm"]["provider"];
type Store = AppConfig["store"];
type ChunkStrategy = AppConfig["chunk"]["strategy"];
type DocsSyncMode = AppConfig["docs"]["syncMode"];

type SectionId =
  | "general"
  | "editor"
  | "kb"
  | "qa"
  | "provider"
  | "retrieval"
  | "about";

const ENGINES: readonly Engine[] = ["llamaindex", "handwritten"];
const EMBEDDING_PROVIDERS: readonly EmbeddingProvider[] = [
  "onnx",
  "cloud",
  "ollama",
];
const ONNX_BACKENDS: readonly OnnxBackend[] = ["wasm", "node-cpu"];
const LLM_PROVIDERS: readonly LlmProvider[] = ["extractive", "cloud", "ollama"];
const STORES: readonly Store[] = ["orama", "sqlite"];
const STRATEGIES: readonly ChunkStrategy[] = ["paragraph", "fixed", "overlap"];
const SYNC_MODES: readonly DocsSyncMode[] = ["manual", "auto"];

type ProviderId =
  | "onnx"
  | "extractive"
  | "openai"
  | "deepseek"
  | "qwen"
  | "ollama"
  | "custom";

type ProviderOption = {
  id: ProviderId;
  name: string;
  scope: string;
  description: string;
  icon: typeof Cpu;
  accent: string;
  embeddingProvider?: EmbeddingProvider;
  llmProvider?: LlmProvider;
  defaultBaseUrl?: string;
};

const PROVIDERS: readonly ProviderOption[] = [
  {
    id: "onnx",
    name: "本地 ONNX",
    scope: "仅 Embedding",
    description: "离线语义向量模型 bge-small-zh-v1.5，无需网络与密钥，模型文件放于 data/models/。",
    icon: Cpu,
    accent: "bg-emerald-50 text-emerald-600",
    embeddingProvider: "onnx",
  },
  {
    id: "extractive",
    name: "抽取式兜底",
    scope: "仅问答",
    description: "内置免密钥问答，直接从检索片段抽取答案，适合先跑通链路。",
    icon: Sparkle,
    accent: "bg-slate-100 text-slate-600",
    llmProvider: "extractive",
  },
  {
    id: "openai",
    name: "OpenAI",
    scope: "Embedding · 问答",
    description: "OpenAI 官方接口，兼容其格式的服务商也可通过「更多提供商」接入。",
    icon: Sparkles,
    accent: "bg-emerald-50 text-emerald-600",
    embeddingProvider: "cloud",
    llmProvider: "cloud",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
  {
    id: "deepseek",
    name: "DeepSeek API",
    scope: "Embedding · 问答",
    description: "DeepSeek OpenAI 兼容接口，Base URL 可按实际服务调整。",
    icon: Zap,
    accent: "bg-blue-50 text-blue-600",
    embeddingProvider: "cloud",
    llmProvider: "cloud",
    defaultBaseUrl: "https://api.deepseek.com/v1",
  },
  {
    id: "qwen",
    name: "通义千问",
    scope: "Embedding · 问答",
    description: "阿里云 DashScope OpenAI 兼容模式。",
    icon: Cloud,
    accent: "bg-violet-50 text-violet-600",
    embeddingProvider: "cloud",
    llmProvider: "cloud",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  },
  {
    id: "ollama",
    name: "Ollama",
    scope: "Embedding · 问答",
    description: "本地模型服务，默认监听 http://localhost:11434，无需 API Key。",
    icon: Server,
    accent: "bg-amber-50 text-amber-600",
    embeddingProvider: "ollama",
    llmProvider: "ollama",
    defaultBaseUrl: "http://localhost:11434",
  },
  {
    id: "custom",
    name: "更多提供商",
    scope: "自定义接口",
    description: "任意 OpenAI 兼容服务商，填写 Base URL 与 API Key 即可。",
    icon: Boxes,
    accent: "bg-muted text-muted-foreground",
    embeddingProvider: "cloud",
    llmProvider: "cloud",
  },
];

const KNOWN_BASE_URLS = new Set(
  PROVIDERS.flatMap((p) => (p.defaultBaseUrl ? [normalizeBaseUrl(p.defaultBaseUrl)] : [])),
);

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

function sideMatches(
  option: ProviderOption,
  side: "embedding" | "llm",
  config: AppConfig,
): boolean {
  const current = config[side];
  const target = side === "embedding" ? option.embeddingProvider : option.llmProvider;
  if (!target || current.provider !== target) return false;
  // ollama 由 provider 本身标识，允许自定义地址（如 https://host:port/v1）
  if (option.defaultBaseUrl === undefined || option.id === "ollama") return true;
  const base = normalizeBaseUrl(current.baseUrl ?? "");
  if (option.id === "custom") return !KNOWN_BASE_URLS.has(base);
  return base === "" || base === normalizeBaseUrl(option.defaultBaseUrl);
}

function providerState(
  option: ProviderOption,
  config: AppConfig,
): "当前使用" | "部分使用" | "未启用" {
  const emb = sideMatches(option, "embedding", config);
  const llm = sideMatches(option, "llm", config);
  if (emb && llm) return "当前使用";
  if (emb || llm) {
    // 单侧提供商（本地 ONNX / 抽取式兜底）启用即视为当前使用
    return option.defaultBaseUrl === undefined ? "当前使用" : "部分使用";
  }
  return "未启用";
}

type Section = {
  id: SectionId;
  label: string;
  description: string;
  icon: typeof Settings2;
};

const SECTIONS: readonly [Section, ...Section[]] = [
  {
    id: "general",
    label: "通用",
    description: "引擎与存储的基础运行方式，所有知识库共用",
    icon: Settings2,
  },
  {
    id: "editor",
    label: "编辑器",
    description: "Markdown 编辑、保存与向量索引同步策略",
    icon: PenLine,
  },
  {
    id: "kb",
    label: "知识库",
    description: "文档入库前的分块与 Embedding 规则（修改后需重建各库索引）",
    icon: Library,
  },
  {
    id: "qa",
    label: "问答",
    description: "问答生成所用 LLM 提供者与模型",
    icon: Sparkle,
  },
  {
    id: "provider",
    label: "模型提供商",
    description: "Embedding 与 LLM 的服务商、接口地址与密钥",
    icon: Cloud,
  },
  {
    id: "retrieval",
    label: "检索",
    description: "手写 RRF 混合检索的召回与融合参数",
    icon: Search,
  },
  {
    id: "about",
    label: "关于",
    description: "配置位置与本地数据目录说明",
    icon: Info,
  },
];

export default function Settings({
  onConfigChanged,
  onBack,
}: {
  onConfigChanged: () => void;
  onBack: () => void;
}) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [section, setSection] = useState<SectionId>("general");
  const [expandedProvider, setExpandedProvider] = useState<ProviderId | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  // 服务端只返回密钥掩码 "***"，前端不持有明文；该标记仅用于提示「已配置」
  const [keyConfigured, setKeyConfigured] = useState({
    embedding: false,
    llm: false,
  });
  const configRef = useRef<AppConfig | null>(null);
  const pendingRef = useRef<AppConfig | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);

  // 串行提交，避免连续修改时旧请求覆盖新值；短防抖减少逐字输入触发的重建
  const flush = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      while (pendingRef.current) {
        const next = pendingRef.current;
        pendingRef.current = null;
        setSaveStatus("saving");
        try {
          await api.saveConfig(next);
          // 保存成功后清除前端内存中的明文密钥；若期间已有新输入则保留
          const current = configRef.current;
          if (current) {
            const cleared: AppConfig = {
              ...current,
              embedding: {
                ...current.embedding,
                apiKey:
                  current.embedding.apiKey === next.embedding.apiKey
                    ? ""
                    : current.embedding.apiKey,
              },
              llm: {
                ...current.llm,
                apiKey:
                  current.llm.apiKey === next.llm.apiKey ? "" : current.llm.apiKey,
              },
            };
            configRef.current = cleared;
            setConfig(cleared);
          }
          if (next.embedding.apiKey || next.llm.apiKey) {
            setKeyConfigured((prev) => ({
              embedding: prev.embedding || Boolean(next.embedding.apiKey),
              llm: prev.llm || Boolean(next.llm.apiKey),
            }));
          }
          setError(null);
          setSaveStatus("saved");
          onConfigChanged();
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          setSaveStatus("error");
        }
      }
    } finally {
      savingRef.current = false;
    }
  }, [onConfigChanged]);

  const scheduleSave = useCallback(
    (next: AppConfig) => {
      pendingRef.current = next;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void flush();
      }, 300);
    },
    [flush],
  );

  useEffect(() => {
    api
      .config()
      .then((loaded) => {
        const normalized: AppConfig = {
          ...loaded,
          embedding: { ...loaded.embedding, apiKey: "" },
          llm: { ...loaded.llm, apiKey: "" },
        };
        setKeyConfigured({
          embedding: loaded.embedding.apiKey === "***",
          llm: loaded.llm.apiKey === "***",
        });
        configRef.current = normalized;
        setConfig(normalized);
      })
      .catch((e) => setError(e.message));
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  function patch(partial: Partial<AppConfig>) {
    const current = configRef.current;
    if (!current) return;
    const next = { ...current, ...partial };
    configRef.current = next;
    setConfig(next);
    scheduleSave(next);
  }

  function patchProvider(option: ProviderOption, endpoint?: {
    baseUrl?: string;
    apiKey?: string;
  }) {
    const current = configRef.current;
    if (!current) return;
    const baseUrl = endpoint?.baseUrl ?? option.defaultBaseUrl;
    const apiKey = endpoint?.apiKey;
    patch({
      embedding: option.embeddingProvider
        ? {
            ...current.embedding,
            provider: option.embeddingProvider,
            ...(baseUrl !== undefined ? { baseUrl: baseUrl || undefined } : {}),
            ...(apiKey !== undefined ? { apiKey } : {}),
          }
        : current.embedding,
      llm: option.llmProvider
        ? {
            ...current.llm,
            provider: option.llmProvider,
            ...(baseUrl !== undefined ? { baseUrl: baseUrl || undefined } : {}),
            ...(apiKey !== undefined ? { apiKey } : {}),
          }
        : current.llm,
    });
  }

  const active = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const ActiveIcon = active.icon;

  return (
    <div className="h-full flex flex-col bg-background">
      {/* 顶部返回栏：与参考设置页一致，返回按钮回到进入设置前的页面 */}
      <header className="h-11 shrink-0 flex items-center gap-2 px-4 border-b border-border">
        <Button
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="返回"
          className="size-7"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <span className="text-sm font-medium">设置</span>
        {saveStatus !== "idle" && (
          <span className="ml-auto text-xs text-muted-foreground inline-flex items-center gap-1">
            {saveStatus === "saving" ? (
              "保存中…"
            ) : saveStatus === "saved" ? (
              <>
                <Check className="size-3.5 text-emerald-600" /> 已自动保存
              </>
            ) : (
              "自动保存失败"
            )}
          </span>
        )}
      </header>

      <div className="flex-1 min-h-0 flex">
        <aside className="w-52 shrink-0 border-r border-border bg-muted/20 p-2 space-y-1 overflow-auto">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                aria-current={section === s.id ? "page" : undefined}
                className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-left transition-colors ${
                  section === s.id
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                }`}
              >
                <Icon className="size-4 shrink-0" />
                <span>{s.label}</span>
              </button>
            );
          })}
        </aside>

        <div className="flex-1 min-w-0 overflow-auto">
          <div className="max-w-3xl mx-auto px-8 py-8 space-y-5">
            <div className="flex items-center gap-2.5">
              <ActiveIcon className="size-5 text-muted-foreground" />
              <h1 className="text-xl font-semibold">{active.label}</h1>
            </div>
            <p className="text-sm text-muted-foreground">{active.description}</p>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {!config ? (
              <p className="text-sm text-muted-foreground">加载中…</p>
            ) : (
              <>
                {section === "general" && (
                  <SettingsCard>
                    <SettingRow
                      label="RAG 引擎"
                      hint="切换引擎无需重建索引"
                    >
                      <ConfigSelect
                        value={config.engine}
                        onChange={(v) => patch({ engine: v })}
                        options={ENGINES}
                      />
                    </SettingRow>
                    <SettingRow
                      label="存储实现"
                      hint="切换需重建所有知识库索引"
                    >
                      <ConfigSelect
                        value={config.store}
                        onChange={(v) => patch({ store: v })}
                        options={STORES}
                      />
                    </SettingRow>
                  </SettingsCard>
                )}

                {section === "editor" && (
                  <SettingsCard>
                    <SettingRow
                      label="Markdown 保存同步方式（manual / auto）"
                      hint="manual 手动入库，auto 保存即自动入库"
                    >
                      <ConfigSelect
                        value={config.docs?.syncMode ?? "manual"}
                        onChange={(v) => patch({ docs: { syncMode: v } })}
                        options={SYNC_MODES}
                      />
                    </SettingRow>
                    <SettingRow label="保存快捷键">
                      <span className="text-sm text-muted-foreground">
                        Ctrl+S / 切换焦点自动保存
                      </span>
                    </SettingRow>
                    <SettingRow label="编辑视图">
                      <span className="text-sm text-muted-foreground">
                        Live Preview 实时预览
                      </span>
                    </SettingRow>
                  </SettingsCard>
                )}

                {section === "kb" && (
                  <>
                    <SettingsGroup title="分块">
                      <SettingsCard>
                        <SettingRow label="分块策略">
                          <ConfigSelect
                            value={config.chunk.strategy}
                            onChange={(v) =>
                              patch({ chunk: { ...config.chunk, strategy: v } })
                            }
                            options={STRATEGIES}
                          />
                        </SettingRow>
                        <SettingRow label="分块大小（字符）">
                          <Input
                            type="number"
                            min={1}
                            value={config.chunk.size}
                            onChange={(e) =>
                              patch({
                                chunk: {
                                  ...config.chunk,
                                  size: Math.max(
                                    1,
                                    Math.floor(Number(e.target.value) || 1),
                                  ),
                                },
                              })
                            }
                          />
                        </SettingRow>
                        <SettingRow
                          label="分块重叠（字符）"
                          hint="仅 overlap 策略生效"
                        >
                          <Input
                            type="number"
                            min={0}
                            max={Math.max(0, config.chunk.size - 1)}
                            value={config.chunk.overlap}
                            onChange={(e) =>
                              patch({
                                chunk: {
                                  ...config.chunk,
                                  overlap: Math.min(
                                    Math.max(0, config.chunk.size - 1),
                                    Math.max(
                                      0,
                                      Math.floor(Number(e.target.value) || 0),
                                    ),
                                  ),
                                },
                              })
                            }
                          />
                        </SettingRow>
                      </SettingsCard>
                    </SettingsGroup>

                    <SettingsGroup title="Embedding">
                      <SettingsCard>
                        <SettingRow label="Embedding 提供者">
                          <ConfigSelect
                            value={config.embedding.provider}
                            onChange={(v) =>
                              patch({
                                embedding: {
                                  ...config.embedding,
                                  provider: v,
                                  baseUrl: baseUrlForProvider(v, config.embedding.baseUrl),
                                },
                              })
                            }
                            options={EMBEDDING_PROVIDERS}
                          />
                        </SettingRow>
                        {config.embedding.provider === "onnx" && (
                          <SettingRow
                            label="ONNX 后端"
                            hint="切换后需重启服务并重建所有知识库索引"
                          >
                            <ConfigSelect
                              value={config.embedding.onnxBackend ?? "wasm"}
                              onChange={(v) =>
                                patch({
                                  embedding: { ...config.embedding, onnxBackend: v },
                                })
                              }
                              options={ONNX_BACKENDS}
                            />
                          </SettingRow>
                        )}
                        <SettingRow label="Embedding 模型">
                          <Input
                            value={config.embedding.model}
                            onChange={(e) =>
                              patch({
                                embedding: {
                                  ...config.embedding,
                                  model: e.target.value,
                                },
                              })
                            }
                          />
                        </SettingRow>
                        <SettingRow label="向量维度">
                          <Input
                            type="number"
                            min={1}
                            value={config.embedding.dimension}
                            onChange={(e) =>
                              patch({
                                embedding: {
                                  ...config.embedding,
                                  dimension: Math.max(
                                    1,
                                    Math.floor(Number(e.target.value) || 1),
                                  ),
                                },
                              })
                            }
                          />
                        </SettingRow>
                      </SettingsCard>
                    </SettingsGroup>
                  </>
                )}

                {section === "qa" && (
                  <SettingsCard>
                    <SettingRow label="LLM 提供者">
                      <ConfigSelect
                        value={config.llm.provider}
                        onChange={(v) =>
                          patch({
                            llm: {
                              ...config.llm,
                              provider: v,
                              baseUrl: baseUrlForProvider(v, config.llm.baseUrl),
                            },
                          })
                        }
                        options={LLM_PROVIDERS}
                      />
                    </SettingRow>
                    <SettingRow
                      label="LLM 模型"
                      hint="extractive 为内置抽取式兜底，无需模型名"
                    >
                      <Input
                        value={config.llm.model}
                        onChange={(e) =>
                          patch({
                            llm: { ...config.llm, model: e.target.value },
                          })
                        }
                      />
                    </SettingRow>
                  </SettingsCard>
                )}

                {section === "provider" && (
                  <SettingsCard>
                    {PROVIDERS.map((option) => {
                      const Icon = option.icon;
                      const open = expandedProvider === option.id;
                      const state = providerState(option, config);
                      const configured =
                        (option.embeddingProvider ? keyConfigured.embedding : false) ||
                        (option.llmProvider ? keyConfigured.llm : false);
                      const isCloud =
                        option.embeddingProvider === "cloud" ||
                        option.llmProvider === "cloud";
                      return (
                        <div key={option.id}>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedProvider(open ? null : option.id)
                            }
                            aria-expanded={open}
                            className="w-full flex items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-muted/40"
                          >
                            <span
                              className={`size-8 rounded-lg flex items-center justify-center shrink-0 ${option.accent}`}
                            >
                              <Icon className="size-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium">
                                  {option.name}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {option.scope}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`text-xs shrink-0 ${
                                state === "当前使用"
                                  ? "text-emerald-600 font-medium"
                                  : state === "部分使用"
                                    ? "text-amber-600"
                                    : "text-muted-foreground"
                              }`}
                            >
                              {state}
                            </span>
                            <ChevronDown
                              className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                                open ? "rotate-180" : ""
                              }`}
                            />
                          </button>

                          {open && (
                            <div className="bg-muted/20">
                              <p className="px-5 pt-3 text-xs text-muted-foreground">
                                {option.description}
                              </p>
                              {option.defaultBaseUrl !== undefined && (
                                <SettingRow
                                  label="Base URL"
                                  hint={
                                    option.id === "ollama"
                                      ? "Ollama 使用 http://localhost:11434，无需 /v1 后缀或 HTTPS"
                                      : undefined
                                  }
                                >
                                  <Input
                                    value={
                                      state !== "未启用"
                                        ? (config.llm.baseUrl ??
                                          config.embedding.baseUrl ??
                                          "")
                                        : option.defaultBaseUrl
                                    }
                                    placeholder={option.defaultBaseUrl}
                                    onChange={(e) =>
                                      patchProvider(option, {
                                        baseUrl: e.target.value,
                                      })
                                    }
                                  />
                                </SettingRow>
                              )}
                              {option.id === "custom" && (
                                <SettingRow label="Base URL">
                                  <Input
                                    value={
                                      config.embedding.provider === "cloud" ||
                                      config.llm.provider === "cloud"
                                        ? (config.llm.baseUrl ??
                                          config.embedding.baseUrl ??
                                          "")
                                        : ""
                                    }
                                    placeholder="https://api.example.com/v1"
                                    onChange={(e) =>
                                      patchProvider(option, {
                                        baseUrl: e.target.value,
                                      })
                                    }
                                  />
                                </SettingRow>
                              )}
                              {isCloud && (
                                <SettingRow
                                  label="API Key"
                                  hint={
                                    configured
                                      ? "已配置，输入新值可替换；留空保持不变"
                                      : "留空表示不配置"
                                  }
                                >
                                  <Input
                                    type="password"
                                    autoComplete="off"
                                    value={
                                      config.llm.apiKey ??
                                      config.embedding.apiKey ??
                                      ""
                                    }
                                    placeholder={
                                      configured ? "已配置" : "sk-..."
                                    }
                                    onChange={(e) =>
                                      patchProvider(option, {
                                        apiKey: e.target.value,
                                      })
                                    }
                                  />
                                </SettingRow>
                              )}
                              <div className="px-5 pb-4 pt-1 flex justify-end">
                                <Button
                                  size="sm"
                                  variant={
                                    state === "当前使用" ? "outline" : "default"
                                  }
                                  disabled={state === "当前使用"}
                                  onClick={() => patchProvider(option)}
                                >
                                  {state === "当前使用"
                                    ? "当前使用"
                                    : "使用此提供商"}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </SettingsCard>
                )}

                {section === "retrieval" && (
                  <SettingsCard>
                    <SettingRow
                      label="最终返回片段数（topK）"
                      hint="RRF 融合后交给 LLM 的片段数"
                    >
                      <Input
                        type="number"
                        min={1}
                        value={config.retrieve.topK}
                        onChange={(e) =>
                          patch({
                            retrieve: {
                              ...config.retrieve,
                              topK: Math.max(
                                1,
                                Math.floor(Number(e.target.value) || 1),
                              ),
                            },
                          })
                        }
                      />
                    </SettingRow>
                    <SettingRow
                      label="单路召回候选数（candidateK）"
                      hint="向量与全文每路各召回的候选数"
                    >
                      <Input
                        type="number"
                        min={1}
                        value={config.retrieve.candidateK}
                        onChange={(e) =>
                          patch({
                            retrieve: {
                              ...config.retrieve,
                              candidateK: Math.max(
                                1,
                                Math.floor(Number(e.target.value) || 1),
                              ),
                            },
                          })
                        }
                      />
                    </SettingRow>
                    <SettingRow
                      label="RRF 常数（rrfK）"
                      hint="通常为 60，用于平滑名次倒数"
                    >
                      <Input
                        type="number"
                        min={1}
                        value={config.retrieve.rrfK}
                        onChange={(e) =>
                          patch({
                            retrieve: {
                              ...config.retrieve,
                              rrfK: Math.max(
                                1,
                                Math.floor(Number(e.target.value) || 1),
                              ),
                            },
                          })
                        }
                      />
                    </SettingRow>
                    <SettingRow
                      label="向量相似度下限（minScore）"
                      hint="0 ~ 1，低于该值的向量候选会被过滤"
                    >
                      <Input
                        type="number"
                        min={0}
                        max={1}
                        step={0.05}
                        value={config.retrieve.minScore}
                        onChange={(e) =>
                          patch({
                            retrieve: {
                              ...config.retrieve,
                              minScore: Math.min(
                                1,
                                Math.max(0, Number(e.target.value) || 0),
                              ),
                            },
                          })
                        }
                      />
                    </SettingRow>
                  </SettingsCard>
                )}

                {section === "about" && (
                  <SettingsCard>
                    <SettingRow label="全局配置">
                      <span className="text-sm text-muted-foreground font-mono">
                        data/config.json
                      </span>
                    </SettingRow>
                    <SettingRow label="本地模型目录">
                      <span className="text-sm text-muted-foreground font-mono">
                        data/models/
                      </span>
                    </SettingRow>
                    <SettingRow label="知识库目录">
                      <span className="text-sm text-muted-foreground font-mono">
                        data/kbs/
                      </span>
                    </SettingRow>
                    <SettingRow label="API 密钥">
                      <span className="text-sm text-muted-foreground">
                        仅通过环境变量或 config.json 配置
                      </span>
                    </SettingRow>
                  </SettingsCard>
                )}

                <SectionNotes section={section} config={config} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SectionNotes({
  section,
  config,
}: {
  section: SectionId;
  config: AppConfig;
}) {
  if (section === "general") {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>
          两种 RAG 引擎共用每库各自的向量索引与手写 RRF 混合检索，切换 engine
          无需重建索引；handwritten 为原理学习回退入口。
        </p>
        {config.store === "sqlite" && (
          <Alert className="border-amber-200 bg-amber-50 text-amber-800">
            <AlertDescription>
              sqlite 存储目前是预留骨架（未实现）。请先用 orama，或到
              src/bun/rag/store/sqlite-store.ts 手写实现。
            </AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  if (section === "editor") {
    return (
      <p className="text-sm text-muted-foreground">
        Markdown 同步方式：manual
        只保存文件，需在知识库页「文档」视图右侧入库栏将文件加入暂存区并点「入库」才会更新问答；auto
        在保存时自动重新分块并向量化（本地 ONNX 模型下会稍慢）。
      </p>
    );
  }

  if (section === "kb") {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>
          分块规则与 Embedding 在文档入库时生效，切换 provider / 维度或 store
          必须重建所有知识库索引才能让新规则作用于已有文档。云端与 Ollama 的
          Base URL、API Key 请在 data/config.json 或环境变量中配置，界面不会回显密钥。
        </p>
        {config.embedding.provider === "onnx" && (
          <Alert className="border-emerald-200 bg-emerald-50 text-emerald-800">
            <AlertDescription>
              onnx 使用本地语义模型 bge-small-zh-v1.5（512
              维）。请把模型文件放到
              data/models/Xenova/bge-small-zh-v1.5/（config.json、tokenizer.json、model_qint8.onnx
              或 onnx/model_quantized.onnx）；首次向量化时懒加载，不联网、不自动下载。
              ONNX 后端默认 wasm；可选 node-cpu（原生 CPU EP，macOS 实测约 8 倍快，但 Bun
              下原生 addon 有偶发退出崩溃风险），切换后需重启服务并重建所有知识库索引。
            </AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  if (section === "qa") {
    return (
      <p className="text-sm text-muted-foreground">
        云端与 Ollama 的 Base URL、API Key 可在「模型提供商」中配置，界面不会回显密钥。
      </p>
    );
  }

  if (section === "provider") {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>
          展开提供商可设置接口地址与密钥，点「使用此提供商」即自动保存并生效。云端厂商均走 OpenAI 兼容接口，切换后模型名与维度请到「知识库」「问答」确认；密钥不回显、留空保持不变，若已由环境变量注入则始终以环境变量为准且不落盘。
        </p>
        {config.embedding.provider === "onnx" && (
          <Alert className="border-emerald-200 bg-emerald-50 text-emerald-800">
            <AlertDescription>
              onnx 使用本地语义模型，无需 Base URL 或 API Key；模型文件放置方式见「知识库」。
            </AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  if (section === "retrieval") {
    return (
      <p className="text-sm text-muted-foreground">
        两路召回（向量 + 全文 BM25）按名次做 RRF 融合后取 Top topK；参数无需重建索引，修改后自动保存并立即生效。
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground">
      配置全局共享，service 仅绑定 127.0.0.1；环境变量优先级高于 data/config.json，来自环境变量的密钥不落盘。
    </p>
  );
}

function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function SettingsCard({ children }: { children: React.ReactNode }) {
  return (
    <Card className="gap-0 py-0 border-border shadow-none">
      <CardContent className="px-0 divide-y divide-border">{children}</CardContent>
    </Card>
  );
}

function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1 space-y-0.5">
        <Label className="text-sm font-normal">{label}</Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="w-full sm:w-[220px] lg:w-[280px] shrink-0">
        {children}
      </div>
    </div>
  );
}

function ConfigSelect<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly T[];
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
