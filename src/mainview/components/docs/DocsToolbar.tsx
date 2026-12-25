import {
  Eye,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { Badge } from "@/mainview/components/ui/badge";
import { Button } from "@/mainview/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/mainview/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import { cn } from "@/mainview/lib/utils";
import type { DocDetail } from "../../../shared/types";
import type { MarkdownViewMode } from "../MarkdownEditor";

type DocsToolbarProps = {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  detail: DocDetail | null;
  busy: boolean;
  dirty: boolean;
  handleSave: () => Promise<void>;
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
  dirty,
  handleSave,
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
          <>
            <Button
              size="sm"
              onClick={() => void handleSave()}
              disabled={busy || !dirty}
            >
              <Save />
              {busy ? "处理中…" : "保存"}
            </Button>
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
            <Badge
              variant={dirty || !detail.synced ? "outline" : "secondary"}
              className={cn(
                "text-[11px] font-normal",
                dirty
                  ? "border-amber-300 bg-amber-50 text-amber-700"
                  : detail.synced
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "text-muted-foreground",
              )}
            >
              {dirty ? "未保存" : detail.synced ? "已同步" : "未同步"}
            </Badge>
          </>
        )}
      </div>

      {detail && (
        <div className="flex items-center gap-2 shrink-0">
          <Tabs
            value={viewMode}
            onValueChange={(v) => setViewMode(v as MarkdownViewMode)}
          >
            <TabsList className="h-8">
              <TabsTrigger value="preview" className="gap-1 text-xs px-2.5">
                <Eye />
                预览
              </TabsTrigger>
              <TabsTrigger value="edit" className="gap-1 text-xs px-2.5">
                <Pencil />
                编辑
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleReingest()}
            disabled={busy || dirty}
            title={
              dirty ? "请先保存修改" : "按当前正文重新分块、向量化并更新索引"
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
