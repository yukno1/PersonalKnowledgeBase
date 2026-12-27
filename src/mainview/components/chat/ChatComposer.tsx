import {
  ChevronDown,
  Cpu,
  Database,
  Loader2,
  Settings2,
  ArrowUp,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { Button } from "@/mainview/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/mainview/components/ui/dropdown-menu";
import { cn } from "@/mainview/lib/utils";
import type { AppConfig, KnowledgeBaseInfo } from "../../../shared/types";
import KbSelect from "../kb/KbSelect";

const ENGINE_LABEL: Record<AppConfig["engine"], string> = {
  llamaindex: "LlamaIndex",
  handwritten: "手写主线",
};

const LLM_LABEL: Record<AppConfig["llm"]["provider"], string> = {
  extractive: "抽取式",
  cloud: "云端模型",
  ollama: "Ollama",
};

/** 居中大输入框：知识库选择、当前引擎/模型信息与发送按钮 */
export default function ChatComposer({
  value,
  onChange,
  onSend,
  busy,
  kb,
  kbs,
  onKbChange,
  config,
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
  onOpenSettings: () => void;
  variant?: "hero" | "docked";
}) {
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
              className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground hover:bg-muted transition-colors"
            >
              <Cpu className="size-3.5" />
              <span className="max-w-[130px] truncate">
                {config ? `${ENGINE_LABEL[config.engine]} · ${LLM_LABEL[config.llm.provider]}` : "加载中…"}
              </span>
              <ChevronDown className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-56">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              当前 RAG 链路配置
            </DropdownMenuLabel>
            {config && (
              <div className="px-2 pb-1.5 text-[11px] text-muted-foreground space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <Database className="size-3" />
                  编排引擎：{ENGINE_LABEL[config.engine]}
                </div>
                <div>嵌入：{config.embedding.provider} · {config.embedding.dimension} 维</div>
                <div>生成：{config.llm.provider} · {config.llm.model || "—"}</div>
              </div>
            )}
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
          className="ml-auto size-8 shrink-0 rounded-full"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
        </Button>
      </div>
    </div>
  );
}
