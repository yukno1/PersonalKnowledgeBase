import {
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/mainview/components/ui/button";
import { ScrollArea } from "@/mainview/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import { cn } from "@/mainview/lib/utils";
import { formatRelativeTime, groupSessions } from "./state";
import type { ChatSession } from "./types";

/** 聊天页左侧会话栏：新建对话、搜索与按时间分组的历史会话 */
export default function ChatSidebar({
  sessions,
  activeId,
  collapsed,
  onToggleCollapse,
  onNew,
  onSelect,
  onDelete,
}: {
  sessions: ChatSession[];
  activeId: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? sessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.kb.toLowerCase().includes(q) ||
            s.messages.some((m) => m.content.toLowerCase().includes(q)),
        )
      : sessions;
    return groupSessions(filtered);
  }, [sessions, query]);

  return (
    <aside
      className={cn(
        "shrink-0 overflow-hidden border-r border-border bg-[var(--sidebar-bg)] transition-[width] duration-200 ease-out",
        collapsed ? "w-12" : "w-56",
      )}
    >
      {collapsed ? (
        <TooltipProvider>
          <div className="w-12 h-full flex flex-col items-center py-3 gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={onToggleCollapse}
                  aria-label="展开侧边栏"
                >
                  <PanelLeftOpen />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">展开侧边栏</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  onClick={onNew}
                  aria-label="新建对话"
                >
                  <MessageSquarePlus />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">新建对话</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      ) : (
        <div className="w-56 h-full flex flex-col">
          <div className="h-12 shrink-0 px-2.5 flex items-center justify-between">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onToggleCollapse}
              aria-label="折叠侧边栏"
              className="text-muted-foreground"
            >
              <PanelLeftClose />
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  onClick={onNew}
                  aria-label="新建对话"
                >
                  <MessageSquarePlus />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">新建对话</TooltipContent>
            </Tooltip>
          </div>

          <div className="px-3 pb-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
                会话历史
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="搜索历史"
                onClick={() => setSearchOpen((v) => !v)}
                className="text-muted-foreground"
              >
                <Search />
              </Button>
            </div>
            {searchOpen && (
              <div className="mt-1.5">
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索会话…"
                  className="h-7 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
                />
              </div>
            )}
          </div>

          <ScrollArea className="flex-1 min-h-0">
            <div className="px-2 pb-4">
              {groups.length === 0 && (
                <p className="px-2 py-6 text-center text-xs leading-relaxed text-muted-foreground">
                  {query ? "没有匹配的会话" : "暂无历史会话，开始提问吧"}
                </p>
              )}
              {groups.map((group) => (
                <div key={group.label} className="mb-3">
                  <div className="px-2 py-1.5 text-[11px] font-medium text-muted-foreground/80">
                    {group.label}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((s) => (
                      <div
                        key={s.id}
                        className={cn(
                          "group flex items-center rounded-lg transition-colors",
                          s.id === activeId
                            ? "bg-[#e4f2ec] text-foreground"
                            : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onSelect(s.id)}
                          title={s.title}
                          className="min-w-0 flex-1 px-2.5 py-2 text-left"
                        >
                          <div className="truncate text-[13px] font-medium leading-snug">
                            {s.title}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                            <span className="truncate">
                              {s.kb || "未指定知识库"}
                            </span>
                            <span>·</span>
                            <span className="shrink-0">
                              {formatRelativeTime(s.updatedAt)}
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`删除会话 ${s.title}`}
                          onClick={() => onDelete(s.id)}
                          className="mr-1.5 size-6 shrink-0 flex items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-foreground/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
          <div className="border-t border-border px-3 py-2 text-[10px] text-muted-foreground">
            对话记录保存在本机浏览器
          </div>
        </div>
      )}
    </aside>
  );
}
