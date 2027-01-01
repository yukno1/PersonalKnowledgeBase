import type { ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Database,
  EllipsisVertical,
  FileText,
  Folder,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/mainview/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/mainview/components/ui/dropdown-menu";
import { ScrollArea } from "@/mainview/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import { cn } from "@/mainview/lib/utils";
import type { KnowledgeBaseInfo, NotebookInfo } from "../../../shared/types";

/** 侧边栏层级：知识库列表 → 知识库内笔记本 → 笔记本内文档 */
export type KbLevel = "kbs" | "notebooks" | "docs";

/** 一次层级导航的位置快照，用于左右箭头后退/前进 */
export type KbLocation = {
  level: KbLevel;
  kb: string;
  notebook: string | null;
};

/** 知识库页统一侧边栏：左上角左右箭头按层级后退/前进，各层级展示对应列表 */
export default function KbSidebar({
  kbs,
  kb,
  level,
  notebook,
  notebooks,
  canBack,
  canForward,
  onBack,
  onForward,
  onKbSelect,
  onKbCreate,
  onKbRename,
  onKbDelete,
  onNotebookSelect,
  onNotebookCreate,
  onNotebookRename,
  onNotebookDelete,
  onJumpKbs,
  onJumpDocs,
  docsSidebar,
}: {
  kbs: KnowledgeBaseInfo[];
  kb: string;
  level: KbLevel;
  notebook: string | null;
  notebooks: NotebookInfo[];
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onKbSelect: (name: string) => void;
  onKbCreate: () => void;
  onKbRename: (name: string) => void;
  onKbDelete: (name: string) => void;
  onNotebookSelect: (name: string) => void;
  onNotebookCreate: () => void;
  onNotebookRename: (name: string) => void;
  onNotebookDelete: (name: string) => void;
  onJumpKbs: () => void;
  onJumpDocs: () => void;
  docsSidebar: ReactNode;
}) {
  const title =
    level === "kbs" ? "知识库" : level === "docs" ? (notebook ?? kb) : kb;

  function renderKbList() {
    return (
      <ScrollArea className="flex-1 min-h-0">
        <div className="px-2 pb-3 space-y-1">
          {kbs.length === 0 && (
            <p className="text-xs text-muted-foreground px-2 py-4">
              还没有知识库
            </p>
          )}
          {kbs.map((item) => (
            <div
              key={item.name}
              className={cn(
                "flex items-center rounded-lg pr-1.5 transition-colors",
                item.name === kb
                  ? "bg-[#e4f2ec] text-foreground"
                  : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
              )}
            >
              <button
                type="button"
                onClick={() => onKbSelect(item.name)}
                title={item.name}
                className="min-w-0 flex-1 flex items-center gap-2 pl-3 py-2.5 text-left text-[13px] font-semibold"
              >
                <Database className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${item.name} 更多操作`}
                    className="size-6 shrink-0 flex items-center justify-center rounded-md text-muted-foreground opacity-60 transition-colors hover:bg-foreground/10 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground data-[state=open]:opacity-100"
                  >
                    <EllipsisVertical className="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={4}>
                  <DropdownMenuItem onSelect={() => onKbRename(item.name)}>
                    <Pencil />
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onKbDelete(item.name)}
                  >
                    <Trash2 />
                    删除
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>
      </ScrollArea>
    );
  }

  function renderNotebookList() {
    return (
      <ScrollArea className="flex-1 min-h-0">
        <div className="px-2 pb-3 space-y-1">
          {notebooks.length === 0 && (
            <p className="text-xs text-muted-foreground px-2 py-4">
              还没有笔记本，点击右上角「＋」新建
            </p>
          )}
          {notebooks.map((item) => (
            <div
              key={item.name}
              className={cn(
                "flex items-center rounded-lg pr-1.5 transition-colors",
                item.name === notebook
                  ? "bg-[#e4f2ec] text-foreground"
                  : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
              )}
            >
              <button
                type="button"
                onClick={() => onNotebookSelect(item.name)}
                title={item.name}
                className="min-w-0 flex-1 flex items-center gap-2 pl-3 py-2.5 text-left text-[13px] font-semibold"
              >
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                  {item.count}
                </span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${item.name} 更多操作`}
                    className="size-6 shrink-0 flex items-center justify-center rounded-md text-muted-foreground opacity-60 transition-colors hover:bg-foreground/10 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground data-[state=open]:opacity-100"
                  >
                    <EllipsisVertical className="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={4}>
                  <DropdownMenuItem
                    onSelect={() => onNotebookRename(item.name)}
                  >
                    <Pencil />
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onNotebookDelete(item.name)}
                  >
                    <Trash2 />
                    删除
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>
      </ScrollArea>
    );
  }

  return (
    <div className="relative w-60 shrink-0 bg-[var(--sidebar-bg)] border-r border-border flex flex-col">
      <div className="h-11 shrink-0 px-1.5 flex items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onBack}
              disabled={!canBack}
              aria-label="返回上一级"
              className="text-muted-foreground"
            >
              <ArrowLeft />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">返回上一级</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onForward}
              disabled={!canForward}
              aria-label="进入下一级"
              className="text-muted-foreground"
            >
              <ArrowRight />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">进入下一级</TooltipContent>
        </Tooltip>
        <span className="min-w-0 flex-1 truncate px-1 text-xs font-semibold text-foreground">
          {title}
        </span>
        {level === "kbs" && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onKbCreate}
                className="text-primary hover:text-primary"
                aria-label="新建知识库"
              >
                <Plus />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">新建知识库</TooltipContent>
          </Tooltip>
        )}
        {level === "notebooks" && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onNotebookCreate}
                className="text-primary hover:text-primary"
                aria-label="新建笔记本"
              >
                <Plus />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">新建笔记本</TooltipContent>
          </Tooltip>
        )}
      </div>

      {level === "kbs" ? (
        renderKbList()
      ) : level === "notebooks" ? (
        renderNotebookList()
      ) : (
        <div className="flex-1 min-h-0">{docsSidebar}</div>
      )}

      {/* 贴着侧边栏右缘的纵向书签条：左侧无边框与侧边栏连成一体，选中项更宽更亮 */}
      <div className="absolute left-full top-3 z-20 flex flex-col items-start">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="知识库"
              onClick={onJumpKbs}
              className={cn(
                "-ml-px h-9 flex items-center justify-center rounded-r-[7px] border-y border-r border-l-0 border-border transition-colors",
                level !== "docs"
                  ? "w-8 bg-[var(--sidebar-bg)] text-foreground"
                  : "w-6 bg-muted text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <Database className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">知识库</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="文档"
              disabled={!kb}
              onClick={onJumpDocs}
              className={cn(
                "-ml-px -mt-px h-9 flex items-center justify-center rounded-r-[7px] border-y border-r border-l-0 border-border transition-colors",
                level === "docs"
                  ? "w-8 bg-[var(--sidebar-bg)] text-foreground"
                  : "w-6 bg-muted text-muted-foreground hover:bg-muted/60 hover:text-foreground disabled:opacity-50",
              )}
            >
              <FileText className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">文档</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
