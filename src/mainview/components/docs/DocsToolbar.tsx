import {
  Bold,
  Eye,
  Italic,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
} from "lucide-react";
import { Button } from "@/mainview/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import type { DocDetail } from "../../../shared/types";
import type { MarkdownViewMode } from "../MarkdownEditor";
import type {
  ActiveFormat,
  EmphasisKind,
  ToggleHeadingLevel,
} from "./formatting";

type DocsToolbarProps = {
  detail: DocDetail | null;
  viewMode: MarkdownViewMode;
  setViewMode: (mode: MarkdownViewMode) => void;
  activeFormat: ActiveFormat;
  onHeading: (level: ToggleHeadingLevel) => void;
  onEmphasis: (kind: EmphasisKind) => void;
  ingestCollapsed: boolean;
  onToggleIngest: () => void;
};

export default function DocsToolbar({
  detail,
  viewMode,
  setViewMode,
  activeFormat,
  onHeading,
  onEmphasis,
  ingestCollapsed,
  onToggleIngest,
}: DocsToolbarProps) {
  return (
    <div className="shrink-0 border-b border-border">
      <div className="h-11 pl-10 pr-4 flex items-center justify-end gap-2">
        {detail && (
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
        )}

        <div className="shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={onToggleIngest}
                aria-label={ingestCollapsed ? "展开入库侧栏" : "折叠入库侧栏"}
              >
                {ingestCollapsed ? <PanelRightOpen /> : <PanelRightClose />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {ingestCollapsed ? "展开入库侧栏" : "折叠入库侧栏"}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {detail && viewMode === "edit" && (
        <div className="h-9 px-10 flex items-center gap-1 border-t border-border/70">
          {([1, 2, 3] as const).map((level) => (
            <Button
              key={level}
              type="button"
              size="xs"
              variant={activeFormat.heading === level ? "secondary" : "ghost"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onHeading(level)}
              title={`设为 ${level} 级标题，再次点击恢复普通行`}
              className="w-6 px-0 font-mono"
            >
              H{level}
            </Button>
          ))}
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Button
            type="button"
            size="xs"
            variant={activeFormat.bold ? "secondary" : "ghost"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onEmphasis("bold")}
            aria-label="加粗"
            title="加粗：包裹 **选中文字**，再次点击取消"
            className="w-6 px-0"
          >
            <Bold />
          </Button>
          <Button
            type="button"
            size="xs"
            variant={activeFormat.italic ? "secondary" : "ghost"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onEmphasis("italic")}
            aria-label="斜体"
            title="斜体：包裹 *选中文字*，再次点击取消"
            className="w-6 px-0"
          >
            <Italic />
          </Button>
        </div>
      )}
    </div>
  );
}
