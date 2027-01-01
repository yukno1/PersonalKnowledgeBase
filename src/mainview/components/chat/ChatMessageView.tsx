import { AlertCircle, BookOpen, ChevronDown, ExternalLink, FileText, Link2, Search, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/mainview/components/ui/button";
import { cn } from "@/mainview/lib/utils";
import { visibleSources } from "./state";
import type { ChatMessageItem } from "./types";
import type { RetrievedResult, SourceRef } from "../../../shared/types";
import DocPreviewDialog from "./DocPreviewDialog";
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

/** 引用详情卡片：编号、标题、双路召回排名、原文链接、文档预览与片段文本 */
function SourceCard({
  message,
  source,
  rank,
  active,
  onPreview,
}: {
  message: ChatMessageItem;
  source: SourceRef;
  rank?: RetrievedResult;
  active: boolean;
  onPreview: (documentId: string) => void;
}) {
  return (
    <div
      id={`source-${message.id}-${source.index}`}
      className={cn(
        "rounded-xl border px-3 py-2.5 text-xs transition-colors",
        active ? "border-primary/40 bg-primary/10" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex size-5 items-center justify-center rounded bg-primary/10 text-[11px] font-bold text-primary">
          [{source.index}]
        </span>
        <span className="font-medium text-foreground truncate max-w-[280px]">{source.title}</span>
        {(rank?.vectorRank !== undefined || rank?.fulltextRank !== undefined) && (
          <span className="text-[10px] text-muted-foreground">
            向量 #{rank.vectorRank ?? "—"} · 全文 #{rank.fulltextRank ?? "—"}
          </span>
        )}
        {source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer noopener"
            className="ml-auto inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline"
          >
            原文 <ExternalLink className="size-2.5" />
          </a>
        )}
        <button
          type="button"
          onClick={() => onPreview(source.documentId)}
          title="预览知识库中的原文档"
          className="inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline"
        >
          <BookOpen className="size-2.5" /> 预览
        </button>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground line-clamp-3 whitespace-pre-wrap break-words">
        {source.text}
      </p>
    </div>
  );
}

/** 单条消息：用户气泡右对齐；助手消息含执行轨迹、Markdown 答案与来源卡片 */
export default function ChatMessageView({
  message,
  kb,
  onRetry,
  onOpenDocInKb,
}: {
  message: ChatMessageItem;
  /** 所属知识库名称；来源预览按它查询文档，缺省用默认知识库 */
  kb?: string;
  onRetry?: () => void;
  /** 预览弹窗中"在知识库中打开"：切到知识库页并定位该文档 */
  onOpenDocInKb?: (kb: string, docName: string, folder: string) => void;
}) {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [activeSource, setActiveSource] = useState<number | null>(null);
  const [showAllSources, setShowAllSources] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const sources = useMemo(() => visibleSources(message), [message]);

  function handleCite(index: number) {
    setSourcesOpen(true);
    setActiveSource(index);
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
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setSourcesOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Search className="size-3.5" />
                  <span className="font-medium text-foreground">
                    {sourcesOpen
                      ? `引用 ${sources.length} 篇资料`
                      : `已完成分析，参考了 ${sources.length} 篇资料`}
                  </span>
                  <ChevronDown
                    className={cn("size-3.5 transition-transform duration-200", !sourcesOpen && "-rotate-90")}
                  />
                </button>

                {sourcesOpen && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {sources.map((s) => {
                        const active = activeSource === s.index;
                        return (
                          <button
                            key={s.chunkId}
                            type="button"
                            onClick={() => setActiveSource(active ? null : s.index)}
                            className={cn(
                              "inline-flex max-w-[280px] items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs transition-colors",
                              active
                                ? "border-primary/40 bg-primary/10 text-primary"
                                : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                          >
                            {s.url ? (
                              <Link2 className="size-3 shrink-0" />
                            ) : (
                              <FileText className="size-3 shrink-0" />
                            )}
                            <span className="truncate">{s.title}</span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setShowAllSources((v) => !v)}
                        className={cn(
                          "inline-flex items-center rounded-full px-2.5 py-1 text-xs transition-colors",
                          showAllSources
                            ? "bg-primary/10 text-primary"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {showAllSources ? "收起全部" : "查看全部"}
                      </button>
                    </div>

                    {showAllSources
                      ? sources.map((s) => (
                          <SourceCard
                            key={s.chunkId}
                            message={message}
                            source={s}
                            rank={retrievedByChunkId.get(s.chunkId)}
                            active={activeSource === s.index}
                            onPreview={setPreviewDoc}
                          />
                        ))
                      : sources
                          .filter((s) => s.index === activeSource)
                          .map((s) => (
                            <SourceCard
                              key={s.chunkId}
                              message={message}
                              source={s}
                              rank={retrievedByChunkId.get(s.chunkId)}
                              active
                              onPreview={setPreviewDoc}
                            />
                          ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        <DocPreviewDialog
          documentId={previewDoc}
          kb={kb}
          onClose={() => setPreviewDoc(null)}
          onOpenDocInKb={onOpenDocInKb}
        />
      </div>
    </div>
  );
}
