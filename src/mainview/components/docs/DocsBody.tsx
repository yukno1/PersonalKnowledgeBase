import { FilePlus2 } from "lucide-react";
import type { RefObject } from "react";
import { Button } from "@/mainview/components/ui/button";
import { Input } from "@/mainview/components/ui/input";
import type { DocDetail } from "../../../shared/types";
import MarkdownEditor, { type MarkdownViewMode } from "../MarkdownEditor";

type DocsBodyProps = {
  detail: DocDetail | null;
  viewMode: MarkdownViewMode;
  titleDraft: string;
  setTitleDraft: (title: string) => void;
  setDraft: (content: string) => void;
  previewBody: string;
  draft: string;
  onBlurSave: () => Promise<void>;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  onSelectionChange?: (start: number, end: number) => void;
  onTitleEnter?: () => void;
  handleCreate: () => void;
  busy: boolean;
};

export default function DocsBody({
  detail,
  viewMode,
  titleDraft,
  setTitleDraft,
  setDraft,
  previewBody,
  draft,
  onBlurSave,
  textareaRef,
  onSelectionChange,
  onTitleEnter,
  handleCreate,
  busy,
}: DocsBodyProps) {
  return (
    <div className="flex-1 min-h-0 overflow-auto">
      {detail ? (
        <div className="max-w-[760px] mx-auto px-10 py-8">
          {viewMode === "preview" ? (
            <h1 className="text-[28px] font-bold text-foreground leading-tight">
              {titleDraft}
            </h1>
          ) : (
            <Input
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  onTitleEnter?.();
                }
              }}
              onBlur={() => void onBlurSave()}
              className="h-auto rounded-none border-0 border-b border-border px-0 pb-2 text-2xl font-bold shadow-none focus-visible:border-primary focus-visible:ring-0"
              placeholder="文档标题"
            />
          )}
          <div className="mt-6">
            <MarkdownEditor
              mode={viewMode}
              content={viewMode === "preview" ? previewBody : draft}
              onChange={setDraft}
              onBlur={() => void onBlurSave()}
              onSave={() => void onBlurSave()}
              onSelectionChange={onSelectionChange}
              textareaRef={textareaRef}
            />
          </div>
        </div>
      ) : (
        <div className="h-full flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          <span>暂无笔记，点击「＋」新建，或抓取网页自动生成。</span>
          <Button size="sm" onClick={handleCreate} disabled={busy}>
            <FilePlus2 />
            添加笔记
          </Button>
        </div>
      )}
    </div>
  );
}
