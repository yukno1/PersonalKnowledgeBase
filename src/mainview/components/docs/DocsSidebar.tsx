import {
  Check,
  ChevronDown,
  CircleAlert,
  EllipsisVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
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
  busy: boolean;
  handleCreate: () => void;
  filter: "all" | "unsynced";
  setFilter: (filter: "all" | "unsynced") => void;
  ordered: DocMeta[];
  list: DocMeta[];
  notes: DocMeta[];
  materials: DocMeta[];
  query: string;
  setQuery: (query: string) => void;
  handleSelect: (name: string) => Promise<void>;
  selected: string | null;
  requestRename: (name: string, title: string) => void;
  requestDelete: (name: string, title: string) => void;
};

export default function DocsSidebar({
  busy,
  handleCreate,
  filter,
  setFilter,
  ordered,
  list,
  notes,
  materials,
  query,
  setQuery,
  handleSelect,
  selected,
  requestRename,
  requestDelete,
}: DocsSidebarProps) {
  function renderDocItem(doc: DocMeta) {
    return (
      <div
        key={doc.name}
        className={cn(
          "flex items-center rounded-lg pr-1 transition-colors",
          selected === doc.name
            ? "bg-[#e4f2ec] text-foreground"
            : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
        )}
      >
        <button
          type="button"
          onClick={() => void handleSelect(doc.name)}
          className="flex-1 min-w-0 pl-3 pr-1 py-2.5 text-left"
          title={doc.title}
        >
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span className="min-w-0 flex-1 text-[13px] font-semibold truncate">
              {doc.title}
            </span>
            <span
              className="shrink-0 inline-flex"
              title={doc.synced ? "已同步" : "未同步"}
            >
              {doc.synced ? (
                <Check
                  className="size-3.5 text-emerald-600"
                  aria-label="已同步"
                />
              ) : (
                <CircleAlert
                  className="size-3.5 text-amber-600"
                  aria-label="未同步"
                />
              )}
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground truncate mt-0.5">
            {formatDate(doc.updatedAt)} ·{" "}
            {doc.folder === "资料" ? "网页抓取" : "本地笔记"} ·{" "}
            {formatSize(doc.size)}
          </div>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${doc.title} 更多操作`}
              className="size-6 shrink-0 flex items-center justify-center rounded-md text-muted-foreground opacity-60 transition-colors hover:bg-foreground/10 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground data-[state=open]:opacity-100"
            >
              <EllipsisVertical className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4}>
            <DropdownMenuItem
              onSelect={() => requestRename(doc.name, doc.title)}
            >
              <Pencil />
              重命名
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => requestDelete(doc.name, doc.title)}
            >
              <Trash2 />
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  const groups = [
    { label: "笔记", items: notes },
    { label: "资料", items: materials },
  ];

  return (
    <div className="h-full flex flex-col">
      <div className="h-11 shrink-0 px-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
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
          {groups.map((group) => (
            <div key={group.label}>
              <div className="text-[11px] font-medium text-muted-foreground px-2 pb-1.5">
                {group.label} {group.items.length}
              </div>
              {group.items.length > 0 && (
                <div className="space-y-1">
                  {group.items.map(renderDocItem)}
                </div>
              )}
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
