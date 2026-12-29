import {
  AlertCircle,
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Quote,
  Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Badge } from "@/mainview/components/ui/badge";
import { Button } from "@/mainview/components/ui/button";
import { cn } from "@/mainview/lib/utils";
import type { ChatMessageItem } from "./types";
import TracePanel from "./TracePanel";

/** 把正文中的 [1] 转成可点击的锚点链接，跳过代码块 */
function annotateCitations(text: string): string {
  return text.replace(
    /(```[\s\S]*?```|`[^`]*`)|\[(\d+)\]/g,
    (_match, code: string | undefined, num: string | undefined) =>
      code ? code : `[${num}](#cite-${num})`,
  );
}

function AnswerMarkdown({
  text,
  onCite,
}: {
  text: string;
  onCite: (index: number) => void;
}) {
  const annotated = useMemo(() => annotateCitations(text), [text]);
  return (
    <div className="md-preview text-[14px] leading-7">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const m = /^#cite-(\d+)$/.exec(href ?? "");
            if (m) {
              const index = Number(m[1]);
              return (
                <button
                  type="button"
                  onClick={() => onCite(index)}
                  title={`跳转到引用 [${index}]`}
                  className="mx-0.5 inline-flex items-center rounded bg-primary/10 px-1 py-0 text-[11px] font-semibold text-primary align-baseline hover:bg-primary/20"
                >
                  [{index}]
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">
                {children}
              </a>
            );
          },
        }}
      >
        {annotated}
      </Markdown>
    </div>
  );
}

/** 单条消息：用户气泡右对齐；助手消息含执行轨迹、Markdown 答案与来源卡片 */
export default function ChatMessageView({
  message,
  onRetry,
}: {
  message: ChatMessageItem;
  onRetry?: () => void;
}) {
  const [sourcesOpen, setSourcesOpen] = useState(true);
  const [highlightedSource, setHighlightedSource] = useState<number | null>(null);
  const sources = message.sources ?? [];

  function handleCite(index: number) {
    setSourcesOpen(true);
    setHighlightedSource(index);
    requestAnimationFrame(() => {
      document.getElementById(`source-${message.id}-${index}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }
  const retrievedByChunkId = useMemo(
    () => new Map((message.retrieved ?? []).map((r) => [r.chunk.id, r])),
    [message.retrieved],
  );

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-2xl rounded-tr-md bg-primary/10 px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words text-foreground">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 size-7 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-xs">
        <Sparkles className="size-3.5" />
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">RAG Copilot</span>
          {message.route === "direct" && (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
              无需检索
            </Badge>
          )}
          {message.evaluation && (
            <Badge
              variant={message.evaluation.grounded ? "secondary" : "outline"}
              className={cn(
                "h-5 gap-1 px-1.5 text-[10px] font-normal",
                message.evaluation.grounded && "bg-emerald-50 text-emerald-700 border-emerald-200",
              )}
            >
              <BadgeCheck className="size-3" />
              grounded={String(message.evaluation.grounded)}
            </Badge>
          )}
        </div>

        {message.trace && message.trace.length > 0 && (
          <TracePanel steps={message.trace} status={message.status} error={message.error} />
        )}

        {message.error ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-xs text-destructive flex items-start gap-2">
            <AlertCircle className="size-4 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">问答失败</div>
              <div className="mt-0.5 break-words">{message.error}</div>
              {onRetry && (
                <Button variant="outline" size="sm" onClick={onRetry} className="mt-2 h-7 text-xs">
                  重试
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            {message.content ? (
              <AnswerMarkdown text={message.content} onCite={handleCite} />
            ) : (
              <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
                <Sparkles className="size-3.5 animate-pulse text-primary" />
                正在生成回答…
              </div>
            )}

            {sources.length > 0 && (
              <div className="rounded-xl border border-border overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSourcesOpen((v) => !v)}
                  className="w-full flex items-center gap-1.5 px-3 py-2 text-xs text-muted-foreground hover:bg-muted/50 transition-colors"
                >
                  <Quote className="size-3.5" />
                  <span className="font-medium text-foreground">引用来源</span>
                  <span>({sources.length})</span>
                  <span className="ml-auto">
                    {sourcesOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                  </span>
                </button>
                {sourcesOpen && (
                  <div className="border-t border-border divide-y divide-border">
                    {sources.map((s) => {
                      const r = retrievedByChunkId.get(s.chunkId);
                      const active = highlightedSource === s.index;
                      return (
                        <div
                          id={`source-${message.id}-${s.index}`}
                          key={s.chunkId}
                          className={cn(
                            "px-3 py-2.5 text-xs transition-colors",
                            active ? "bg-primary/10" : "hover:bg-muted/40",
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex size-5 items-center justify-center rounded bg-primary/10 text-[11px] font-bold text-primary">
                              [{s.index}]
                            </span>
                            <span className="font-medium text-foreground truncate max-w-[280px]">
                              {s.title}
                            </span>
                            {(r?.vectorRank !== undefined || r?.fulltextRank !== undefined) && (
                              <span className="text-[10px] text-muted-foreground">
                                向量 #{r.vectorRank ?? "—"} · 全文 #{r.fulltextRank ?? "—"}
                              </span>
                            )}
                            {s.url && (
                              <a
                                href={s.url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="ml-auto inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline"
                              >
                                原文 <ExternalLink className="size-2.5" />
                              </a>
                            )}
                          </div>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground line-clamp-3 whitespace-pre-wrap break-words">
                            {s.text}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
