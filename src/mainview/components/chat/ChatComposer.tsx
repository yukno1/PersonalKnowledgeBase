import {
  Check,
  Loader2,
  Settings2,
  ArrowUp,
} from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { Button } from "@/mainview/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/mainview/components/ui/dropdown-menu";
import { Input } from "@/mainview/components/ui/input";
import { cn } from "@/mainview/lib/utils";
import { baseUrlForProvider } from "../../../shared/provider-url";
import type { AppConfig, KnowledgeBaseInfo } from "../../../shared/types";
import KbSelect from "../kb/KbSelect";

const LLM_LABEL: Record<AppConfig["llm"]["provider"], string> = {
  extractive: "抽取式",
  cloud: "云端模型",
  ollama: "Ollama",
};

const LLM_PROVIDERS: readonly AppConfig["llm"]["provider"][] = [
  "extractive",
  "cloud",
  "ollama",
];

/** 居中大输入框：知识库选择、生成模型选择（仅生成端，选择持久化到全局配置）与发送按钮 */
export default function ChatComposer({
  value,
  onChange,
  onSend,
  busy,
  kb,
  kbs,
  onKbChange,
  config,
  onLlmChange,
  onOpenSettings,
  variant = "docked",
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  kb: string;
  kbs: KnowledgeBaseInfo[];
  onKbChange: (name: string) => void;
  config: AppConfig | null;
  /** 变更生成模型（provider + model）；由父组件写回 /api/config 持久化 */
  onLlmChange?: (llm: AppConfig["llm"]) => void;
  onOpenSettings: () => void;
  variant?: "hero" | "docked";
}) {
  // 模型名草稿：输入过程不打断菜单，Enter 或失焦时才提交
  const [modelDraft, setModelDraft] = useState(config?.llm.model ?? "");
  useEffect(() => setModelDraft(config?.llm.model ?? ""), [config?.llm.model]);

  function commitModel() {
    if (!config || !onLlmChange) return;
    const model = modelDraft.trim();
    if (model === config.llm.model) return;
    onLlmChange({ ...config.llm, model });
  }
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy && value.trim()) onSend();
    }
  }

  return (
    <div
      className={cn(
        "w-full rounded-2xl border border-border bg-background transition-shadow focus-within:border-ring/60 focus-within:shadow-[0_6px_28px_rgba(15,23,42,0.08)]",
        variant === "hero"
          ? "shadow-[0_10px_40px_rgba(15,23,42,0.08)]"
          : "shadow-[0_4px_20px_rgba(15,23,42,0.05)]",
      )}
    >
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        placeholder={kb ? "有问题尽管问，基于知识库检索回答…" : "请先在「知识库」页新建知识库"}
        disabled={!kb}
        aria-label="输入问题"
        className="block w-full resize-none field-sizing-content min-h-12 max-h-44 overflow-y-auto bg-transparent px-4 pt-3.5 pb-1 text-[14px] leading-6 outline-none placeholder:text-muted-foreground/75 disabled:opacity-60"
      />
      <div className="flex items-center gap-1.5 px-2.5 pb-2.5 pt-1">
        <KbSelect
          kbs={kbs}
          value={kb}
          onChange={onKbChange}
          size="sm"
          className="h-7 w-auto max-w-[180px] rounded-full border-transparent bg-muted/70 px-2.5 text-xs hover:bg-muted"
        />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ml-auto inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground hover:bg-muted transition-colors outline-none focus-visible:outline-none"
            >
              <span className="max-w-[130px] truncate">
                {config
                  ? `${LLM_LABEL[config.llm.provider]}${config.llm.provider !== "extractive" && config.llm.model ? ` · ${config.llm.model}` : ""}`
                  : "加载中…"}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-60">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              生成模型
            </DropdownMenuLabel>
            {config &&
              onLlmChange &&
              LLM_PROVIDERS.map((p) => (
                <DropdownMenuItem
                  key={p}
                  onSelect={() =>
                    onLlmChange({
                      ...config.llm,
                      provider: p,
                      baseUrl: baseUrlForProvider(p, config.llm.baseUrl),
                    })
                  }
                >
                  <Check
                    className={cn(
                      "size-3.5",
                      config.llm.provider === p ? "opacity-100" : "opacity-0",
                    )}
                  />
                  {LLM_LABEL[p]}
                </DropdownMenuItem>
              ))}
            {config && onLlmChange && config.llm.provider !== "extractive" && (
              // 阻止按键冒泡，避免 Radix 把输入当成菜单导航、Escape 关闭菜单
              <div
                className="px-2 pb-1.5 pt-1"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <Input
                  value={modelDraft}
                  onChange={(e) => setModelDraft(e.target.value)}
                  onBlur={commitModel}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitModel();
                    }
                  }}
                  placeholder={config.llm.provider === "ollama" ? "例如 qwen3:0.6b" : "模型名称"}
                  className="h-7 rounded-full bg-muted/60 text-xs"
                />
              </div>
            )}
            {config && config.llm.provider === "extractive" && (
              <p className="px-2 pb-1.5 pt-0.5 text-[11px] text-muted-foreground">
                抽取式为内置兜底，无需模型名
              </p>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onOpenSettings}>
              <Settings2 />
              前往设置调整
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          type="button"
          size="icon"
          onClick={onSend}
          disabled={!kb || busy || !value.trim()}
          aria-label={busy ? "正在回答" : "发送"}
          className="size-8 shrink-0 rounded-full"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
        </Button>
      </div>
    </div>
  );
}
