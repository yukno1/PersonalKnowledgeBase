import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "@/mainview/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/mainview/components/ui/dialog";
import type { DocDetail } from "../../../shared/types";

/**
 * 知识库文档预览弹窗：按 documentId（与 DocMeta.id 对应）定位文档并渲染正文。
 * 先查文档列表拿文件名，再读详情；文档被删除或未入库时给出明确提示。
 */
export default function DocPreviewDialog({
  documentId,
  kb,
  onClose,
  onOpenDocInKb,
}: {
  documentId: string | null;
  kb?: string;
  onClose: () => void;
  /** "在知识库中打开"：由外层切到知识库页并定位该文档 */
  onOpenDocInKb?: (kb: string, docName: string, folder: string) => void;
}) {
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!documentId) return;
    setDoc(null);
    setError(null);
    let cancelled = false;
    void (async () => {
      try {
        const metas = await api.docs(kb);
        const meta = metas.find((m) => m.id === documentId);
        if (!meta) {
          if (!cancelled) setError("知识库中未找到对应文档，可能已被删除或未同步入库");
          return;
        }
        const detail = await api.doc(meta.name, kb);
        if (!cancelled) setDoc(detail);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "读取文档失败");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, kb]);

  return (
    <Dialog open={documentId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <FileText className="size-4 shrink-0 text-primary" />
            <span className="truncate">{doc?.title ?? "文档预览"}</span>
          </DialogTitle>
          <DialogDescription asChild>
            <div className="flex items-center gap-2 text-[11px]">
              {doc?.folder && <span>{doc.folder}</span>}
              {doc && !doc.synced && <span className="text-amber-600">文档已修改，索引未同步</span>}
              {doc && onOpenDocInKb && kb && (
                <button
                  type="button"
                  onClick={() => onOpenDocInKb(kb, doc.name, doc.folder)}
                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  在知识库中打开 <ExternalLink className="size-2.5" />
                </button>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto -mx-1 px-1">
          {error ? (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>
          ) : doc ? (
            <div className="md-preview text-[13px] leading-6">
              <Markdown remarkPlugins={[remarkGfm]}>{doc.content}</Markdown>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              正在加载文档…
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
