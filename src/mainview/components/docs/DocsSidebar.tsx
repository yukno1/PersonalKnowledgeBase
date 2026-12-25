import {
  Check,
  ChevronDown,
  CircleAlert,
  PanelLeftClose,
  Plus,
  Search,
} from "lucide-react";
import { Button } from "@/mainview/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/mainview/components/ui/dropdown-menu";
import { Input } from "@/mainview/components/ui/input";
import { ScrollArea } from "@/mainview/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import { cn } from "@/mainview/lib/utils";
import type { DocMeta } from "../../../shared/types";
import { formatDate, formatSize } from "./format";

type DocsSidebarProps = {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  busy: boolean;
  handleCreate: () => void;
  filter: "all" | "unsynced";
  setFilter: (filter: "all" | "unsynced") => void;
  ordered: DocMeta[];
  list: DocMeta[];
  recent: DocMeta[];
  older: DocMeta[];
  query: string;
  setQuery: (query: string) => void;
  handleSelect: (name: string) => Promise<void>;
  selected: string | null;
};

export default function DocsSidebar({
  sidebarOpen,
  setSidebarOpen,
  busy,
  handleCreate,
  filter,
  setFilter,
  ordered,
  list,
  recent,
  older,
  query,
  setQuery,
  handleSelect,
  selected,
}: DocsSidebarProps) {
  function renderDocItem(doc: DocMeta) {
    return (
      <button
        key={doc.name}
        onClick={() => void handleSelect(doc.name)}
        className={cn(
          "w-full text-left rounded-lg px-3 py-2.5 transition-colors",
          selected === doc.name
            ? "bg-[#e4f2ec] text-foreground"
            : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
        )}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="text-[13px] font-semibold truncate">
            {doc.title}
          </span>
          {!doc.synced && (
            <span
              className="shrink-0 size-1.5 rounded-full bg-amber-500"
              title="未同步到知识库"
            />
          )}
        </div>
        <div className="text-[11px] text-muted-foreground truncate mt-0.5">
          {formatDate(doc.updatedAt)} · {doc.url ? "网页抓取" : "本地笔记"} ·{" "}
          {formatSize(doc.size)}
        </div>
        <div className="flex items-center gap-1 text-[10px] text-muted-foreground mt-1">
          {doc.synced ? (
            <Check className="size-3" />
          ) : (
            <CircleAlert className="size-3 text-amber-600" />
          )}
          <span>{doc.synced ? "已同步" : "未同步"}</span>
        </div>
      </button>
    );
  }

  return (
    <>
      {/* 左侧笔记目录：可折叠 */}
      <div
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        className={cn(
          "shrink-0 overflow-hidden transition-[width] duration-200",
          sidebarOpen ? "w-60 border-r border-border" : "w-0",
        )}
      >
        <div className="w-60 h-full flex flex-col bg-muted/40">
          <div className="h-11 shrink-0 px-2.5 flex items-center justify-between">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="折叠侧边栏"
                >
                  <PanelLeftClose />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">折叠侧边栏</TooltipContent>
            </Tooltip>
            <div className="flex items-center gap-1">
              <span className="text-xs font-medium text-muted-foreground mr-1">
                笔记
              </span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={handleCreate}
                    disabled={busy}
                    className="text-primary hover:text-primary"
                    aria-label="添加笔记"
                  >
                    <Plus />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="left">添加笔记</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div className="px-3 pt-1 pb-2 flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1 px-1.5 font-semibold"
                >
                  {filter === "all" ? "全部" : "未同步"}
                  <ChevronDown className="size-3 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => setFilter("all")}>
                  全部
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setFilter("unsynced")}>
                  仅未同步
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="text-[11px] text-muted-foreground">
              {ordered.length} 篇
            </span>
          </div>

          <div className="px-3 pb-2 relative">
            <Search className="size-3.5 absolute left-5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索笔记…"
              className="h-8 pl-8 text-xs bg-background"
            />
          </div>

          <ScrollArea className="flex-1 min-h-0">
            <div className="px-2 pb-4 space-y-3">
              {ordered.length === 0 && (
                <p className="text-xs text-muted-foreground px-2 py-4">
                  {list.length === 0
                    ? "暂无笔记，可抓取网页或点「＋」新建。"
                    : "没有匹配的笔记。"}
                </p>
              )}
              {recent.length > 0 && (
                <div>
                  <div className="text-[11px] text-muted-foreground px-2 pb-1.5">
                    过去 30 天
                  </div>
                  <div className="space-y-1">{recent.map(renderDocItem)}</div>
                </div>
              )}
              {older.length > 0 && (
                <div>
                  <div className="text-[11px] text-muted-foreground px-2 pb-1.5">
                    更早
                  </div>
                  <div className="space-y-1">{older.map(renderDocItem)}</div>
                </div>
              )}
            </div>
          </ScrollArea>
        </div>
      </div>
    </>
  );
}
