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
  confirmNav: () => Promise<void>;
  detail: DocDetail | null;
  deleteConfirmed: () => Promise<void>;
};

export default function DocsDialogs({
  dialog,
  dismissDialog,
  confirmNav,
  detail,
  deleteConfirmed,
}: DocsDialogsProps) {
  const pendingNav = dialog.kind === "unsavedNav" ? dialog.action : null;
  return (
    <>
      {/* 未保存时的切换/新建确认 */}
      <AlertDialog
        open={pendingNav !== null}
        onOpenChange={(o) => !o && dismissDialog()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>当前文档有未保存修改</AlertDialogTitle>
            <AlertDialogDescription>
              确定放弃修改并
              {pendingNav?.type === "create" ? "新建笔记" : "切换文档"}吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmNav()}>
              放弃修改
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 删除确认 */}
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
    </>
  );
}
