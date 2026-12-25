import { Eye, PanelLeftOpen, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/mainview/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import type { DocDetail } from "../../../shared/types";
import type { MarkdownViewMode } from "../MarkdownEditor";

type DocsToolbarProps = {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  detail: DocDetail | null;
  busy: boolean;
  saving: boolean;
  dirty: boolean;
  requestDelete: () => void;
  viewMode: MarkdownViewMode;
  setViewMode: (mode: MarkdownViewMode) => void;
  handleReingest: () => Promise<void>;
};

export default function DocsToolbar({
  sidebarOpen,
  setSidebarOpen,
  detail,
  busy,
  saving,
  dirty,
  requestDelete,
  viewMode,
  setViewMode,
  handleReingest,
}: DocsToolbarProps) {
  return (
    <div className="h-11 shrink-0 px-4 flex items-center justify-between border-b border-border">
      <div className="flex items-center gap-2 min-w-0">
        {!sidebarOpen && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setSidebarOpen(true)}
                aria-label="展开侧边栏"
              >
                <PanelLeftOpen />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">展开侧边栏</TooltipContent>
          </Tooltip>
        )}
        {detail && (
          <Button
            variant="ghost"
            size="sm"
            onClick={requestDelete}
            disabled={busy}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 />
            删除
          </Button>
        )}
      </div>

      {detail && (
        <div className="flex items-center gap-2 shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() =>
                  setViewMode(viewMode === "preview" ? "edit" : "preview")
                }
                aria-label={
                  viewMode === "preview" ? "切换到编辑" : "切换到预览"
                }
              >
                {viewMode === "preview" ? <Eye /> : <Pencil />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {viewMode === "preview" ? "切换到编辑" : "切换到预览"}
            </TooltipContent>
          </Tooltip>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleReingest()}
            disabled={busy || saving || dirty}
            title={
              dirty || saving
                ? "请先完成自动保存"
                : "按当前正文重新分块、向量化并更新索引"
            }
          >
            <RefreshCw />
            重新入库
          </Button>
        </div>
      )}
    </div>
  );
}
