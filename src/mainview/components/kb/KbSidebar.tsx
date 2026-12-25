import type { ReactNode } from "react";
import { Database, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/mainview/components/ui/button";
import { ScrollArea } from "@/mainview/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import { cn } from "@/mainview/lib/utils";
import type { KnowledgeBaseInfo } from "../../../shared/types";

export type KbView = "overview" | "docs";

/** 知识库页统一侧边栏：承载知识库的新建/重命名/删除与文档列表 */
export default function KbSidebar({
  kbs,
  kb,
  onKbSelect,
  view,
  onKbCreate,
  onKbRename,
  onKbDelete,
  docsSidebar,
}: {
  kbs: KnowledgeBaseInfo[];
  kb: string;
  onKbSelect: (name: string) => void;
  view: KbView;
  onKbCreate: () => void;
  onKbRename: () => void;
  onKbDelete: () => void;
  docsSidebar: ReactNode;
}) {
  return (
    <div className="w-60 shrink-0 border-t border-r border-border bg-muted/40 flex flex-col">
      {view === "overview" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="h-11 shrink-0 px-2.5 flex items-center justify-end">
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
          </div>

          <ScrollArea className="flex-1 min-h-0">
            <div className="px-2 pb-3 space-y-1">
              {kbs.length === 0 && (
                <p className="text-xs text-muted-foreground px-2 py-4">
                  还没有知识库
                </p>
              )}
              {kbs.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => onKbSelect(item.name)}
                  title={item.name}
                  className={cn(
                    "w-full flex items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold transition-colors",
                    item.name === kb
                      ? "bg-[#e4f2ec] text-foreground"
                      : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <Database className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                </button>
              ))}
            </div>
          </ScrollArea>

          <div className="p-2 border-t border-border flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 px-2"
              disabled={!kb}
              onClick={onKbRename}
            >
              <Pencil />
              重命名
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="flex-1 px-2 text-destructive hover:text-destructive"
              disabled={!kb}
              onClick={onKbDelete}
            >
              <Trash2 />
              删除
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0">{docsSidebar}</div>
      )}
    </div>
  );
}
