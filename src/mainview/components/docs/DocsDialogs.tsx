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
import type { DocDetail } from "../../../shared/types";
import type { DocsDialog } from "./state";

type DocsDialogsProps = {
  dialog: DocsDialog;
  dismissDialog: () => void;
  detail: DocDetail | null;
  deleteConfirmed: () => Promise<void>;
};

export default function DocsDialogs({
  dialog,
  dismissDialog,
  detail,
  deleteConfirmed,
}: DocsDialogsProps) {
  return (
    <AlertDialog
      open={dialog.kind === "delete"}
      onOpenChange={(o) => !o && dismissDialog()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除《{detail?.title}》？</AlertDialogTitle>
          <AlertDialogDescription>
            将同时清理该文档在知识库中的片段，此操作不可撤销。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => void deleteConfirmed()}
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
