import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/mainview/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/mainview/components/ui/alert-dialog";
import { Button } from "@/mainview/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/mainview/components/ui/dialog";
import { Input } from "@/mainview/components/ui/input";
import type { DocsDialog } from "./state";

type DocsDialogsProps = {
  dialog: DocsDialog;
  dismissDialog: () => void;
  deleteConfirmed: (name: string) => Promise<void>;
  renameConfirmed: (name: string, title: string) => Promise<string | null>;
};

export default function DocsDialogs({
  dialog,
  dismissDialog,
  deleteConfirmed,
  renameConfirmed,
}: DocsDialogsProps) {
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const renameOpen = dialog.kind === "rename";

  useEffect(() => {
    if (dialog.kind === "rename") {
      setRenameDraft(dialog.title);
      setRenameError(null);
    }
  }, [dialog]);

  async function submitRename(name: string) {
    const title = renameDraft.trim();
    if (!title || renaming) return;
    setRenaming(true);
    setRenameError(null);
    try {
      const error = await renameConfirmed(name, title);
      if (error) setRenameError(error);
      else dismissDialog();
    } finally {
      setRenaming(false);
    }
  }

  return (
    <>
      <Dialog
        open={renameOpen}
        onOpenChange={(o) => !o && dismissDialog()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名文档</DialogTitle>
            <DialogDescription>
              标题即文件名，重命名会同步更新磁盘文件；如开启了自动同步，将重新入库。
            </DialogDescription>
          </DialogHeader>
          {dialog.kind === "rename" && (
            <>
              <Input
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) =>
                  e.key === "Enter" && !renaming && void submitRename(dialog.name)
                }
                maxLength={60}
                autoFocus
              />
              {renameError && (
                <Alert variant="destructive">
                  <AlertDescription>{renameError}</AlertDescription>
                </Alert>
              )}
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={renaming}
                  onClick={dismissDialog}
                >
                  取消
                </Button>
                <Button
                  disabled={renaming || !renameDraft.trim()}
                  onClick={() => void submitRename(dialog.name)}
                >
                  {renaming ? "保存中…" : "保存"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={dialog.kind === "delete"}
        onOpenChange={(o) => !o && dismissDialog()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除《{dialog.kind === "delete" ? dialog.title : ""}》？
            </AlertDialogTitle>
            <AlertDialogDescription>
              将同时清理该文档在知识库中的片段，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                dialog.kind === "delete" && void deleteConfirmed(dialog.name)
              }
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
