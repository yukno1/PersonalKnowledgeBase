import { CircleAlert, Minus, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/mainview/components/ui/button";
import { ScrollArea } from "@/mainview/components/ui/scroll-area";
import { cn } from "@/mainview/lib/utils";
import type { DocMeta } from "../../../shared/types";

type DocsIngestPanelProps = {
  list: DocMeta[];
  staged: string[];
  committing: boolean;
  error: string | null;
  collapsed: boolean;
  onStage: (name: string) => void;
  onUnstage: (name: string) => void;
  onStageAll: () => void;
  onClearStaged: () => void;
  onCommit: () => void;
};

/** 文档编辑页右侧功能栏：像 Git 一样先暂存未入库文件，再统一入库；折叠时宽度过渡收起到 0 */
export default function DocsIngestPanel({
  list,
  staged,
  committing,
  error,
  collapsed,
  onStage,
  onUnstage,
  onStageAll,
  onClearStaged,
  onCommit,
}: DocsIngestPanelProps) {
  const stagedSet = new Set(staged);
  const unsynced = list.filter((d) => !d.synced);
  // 已暂存的文件从未入库列表中移除，避免两处重复展示
  const pending = unsynced
    .filter((d) => !stagedSet.has(d.name))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const byName = new Map(list.map((d) => [d.name, d]));
  const stagedDocs = staged
    .map((name) => byName.get(name))
    .filter((d): d is DocMeta => Boolean(d && !d.synced));

  return (
    <aside
      aria-hidden={collapsed}
      inert={collapsed}
      className={cn(
        "shrink-0 overflow-hidden bg-background transition-[width] duration-200 ease-out",
        collapsed ? "w-0 border-l-0" : "w-[268px] border-l border-border",
      )}
    >
      <div className="w-[268px] h-full flex flex-col">
        <div className="h-11 shrink-0 px-4 flex items-center gap-2 border-b border-border">
          <span className="text-sm font-semibold">入库</span>
          <span className="text-[11px] text-muted-foreground">
            {unsynced.length} 个未入库
          </span>
        </div>

        <div className="h-10 shrink-0 px-4 flex items-center justify-end border-b border-border">
          <Button
            variant="outline"
            size="xs"
            disabled={committing || stagedDocs.length === 0}
            onClick={onCommit}
            title="将暂存文件入库"
          >
            <RefreshCw className={cn(committing && "animate-spin")} />
            {committing ? "入库中…" : "入库"}
          </Button>
        </div>

        {error && (
          <p className="shrink-0 border-b border-border px-3 py-1.5 text-[11px] text-destructive break-all">
            {error}
          </p>
        )}

        <ScrollArea className="flex-1 min-h-0">
          <div className="px-3 py-3 space-y-4">
            <section className="border-t border-border/70 pt-3">
              <div className="flex items-center justify-between px-1 pb-1.5">
                <span className="text-xs font-medium">
                  暂存区 {stagedDocs.length}
                </span>
                {stagedDocs.length > 0 && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={onClearStaged}
                    disabled={committing}
                  >
                    清空
                  </Button>
                )}
              </div>
              {stagedDocs.length === 0 ? (
                <p className="px-1 py-2 text-xs text-muted-foreground">
                  尚未暂存文件
                </p>
              ) : (
                <div className="space-y-0.5">
                  {stagedDocs.map((doc) => (
                    <div
                      key={doc.name}
                      className="flex items-center gap-1 rounded-md bg-secondary/60 px-1.5 py-1.5"
                    >
                      <span
                        className="min-w-0 flex-1 text-xs truncate"
                        title={doc.title}
                      >
                        {doc.title}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onUnstage(doc.name)}
                        disabled={committing}
                        aria-label={`移出 ${doc.title}`}
                        title="移出暂存区"
                      >
                        <Minus />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="flex items-center justify-between px-1 pb-1.5">
                <span className="text-xs font-medium">
                  待暂存 {pending.length}
                </span>
                {pending.length > 0 && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={onStageAll}
                    disabled={committing}
                  >
                    全部暂存
                  </Button>
                )}
              </div>
              {pending.length === 0 ? (
                <p className="px-1 py-2 text-xs text-muted-foreground">
                  {unsynced.length > 0
                    ? "未入库文件均已暂存"
                    : "所有文件均已入库"}
                </p>
              ) : (
                <div className="space-y-0.5">
                  {pending.map((doc) => (
                    <div
                      key={doc.name}
                      className="flex items-center gap-1 rounded-md px-1.5 py-1.5 hover:bg-accent"
                    >
                      <CircleAlert className="size-3.5 shrink-0 text-amber-600" />
                      <span
                        className="min-w-0 flex-1 text-xs truncate"
                        title={doc.title}
                      >
                        {doc.title}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onStage(doc.name)}
                        disabled={committing}
                        aria-label={`暂存 ${doc.title}`}
                        title="加入暂存区"
                      >
                        <Plus />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </ScrollArea>
      </div>
    </aside>
  );
}
