import { Trash2 } from "lucide-react";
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/mainview/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/mainview/components/ui/dialog";
import { Input } from "@/mainview/components/ui/input";
import type {
  Chunk,
  KnowledgeBaseInfo,
  NotebookInfo,
  StoreStats,
} from "../../shared/types";
import { api } from "../api";
import DocsBody from "./docs/DocsBody";
import DocsDialogs from "./docs/DocsDialogs";
import DocsIngestPanel from "./docs/DocsIngestPanel";
import DocsSidebar from "./docs/DocsSidebar";
import DocsToolbar from "./docs/DocsToolbar";
import { type DocStatus, useDocsPanel } from "./docs/useDocsPanel";
import KbSidebar, {
  type KbLevel,
  type KbLocation,
} from "./kb/KbSidebar";

export default function KnowledgeBase({
  kbs,
  kb,
  onKbChange,
  level,
  notebook,
  canBack,
  canForward,
  onBack,
  onForward,
  onNavigate,
  refreshKey,
  onChanged,
  onKbCreated,
  onKbRenamed,
  onKbDeleted,
  onDocStatusChange,
}: {
  kbs: KnowledgeBaseInfo[];
  kb: string;
  onKbChange: (name: string) => void;
  level: KbLevel;
  notebook: string | null;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onNavigate: (location: KbLocation) => void;
  refreshKey: number;
  onChanged: () => void;
  onKbCreated: (name: string) => Promise<void>;
  onKbRenamed: (from: string, to: string) => Promise<void>;
  onKbDeleted: (name: string) => Promise<void>;
  onDocStatusChange?: (status: DocStatus) => void;
}) {
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [rebuildOpen, setRebuildOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [actionKb, setActionKb] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notebooks, setNotebooks] = useState<NotebookInfo[]>([]);
  const [nbCreateOpen, setNbCreateOpen] = useState(false);
  const [nbCreateName, setNbCreateName] = useState("");
  const [nbCreateError, setNbCreateError] = useState<string | null>(null);
  const [nbCreating, setNbCreating] = useState(false);
  const [nbAction, setNbAction] = useState("");
  const [nbRenameOpen, setNbRenameOpen] = useState(false);
  const [nbRenameName, setNbRenameName] = useState("");
  const [nbRenameError, setNbRenameError] = useState<string | null>(null);
  const [nbRenaming, setNbRenaming] = useState(false);
  const [nbDeleteOpen, setNbDeleteOpen] = useState(false);
  const [nbDeleting, setNbDeleting] = useState(false);
  const [nbDeleteError, setNbDeleteError] = useState<string | null>(null);

  const docs = useDocsPanel({
    kb,
    notebook: level === "docs" ? notebook : null,
    refreshKey,
    onChanged,
    onStatusChange: onDocStatusChange,
  });

  async function fetchNotebooks() {
    if (!kb) {
      setNotebooks([]);
      return;
    }
    setNotebooks(await api.notebooks(kb));
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey 用于触发笔记本列表重新拉取
  useEffect(() => {
    fetchNotebooks().catch((e) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  }, [refreshKey, kb]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey 用于触发统计与片段列表重新拉取
  useEffect(() => {
    if (!kb) {
      setStats(null);
      setChunks([]);
      setError(null);
      return;
    }
    setError(null);
    api
      .stats(kb)
      .then(setStats)
      .catch((e) => setError(e.message));
    api
      .chunks(undefined, kb)
      .then(setChunks)
      .catch((e) => setError(e.message));
  }, [refreshKey, kb]);

  async function handleRebuild() {
    await api.rebuild(kb);
    onChanged();
  }

  async function handleCreate() {
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.createKb(createName);
      setCreateOpen(false);
      setCreateName("");
      onKbChange(created.name);
      await onKbCreated(created.name);
      onNavigate({ level: "notebooks", kb: created.name, notebook: null });
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  }

  async function handleRename() {
    setRenaming(true);
    setRenameError(null);
    try {
      const renamed = await api.renameKb(actionKb, renameName);
      setRenameOpen(false);
      setRenameName("");
      await onKbRenamed(actionKb, renamed.name);
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : String(e));
    } finally {
      setRenaming(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteKb(actionKb);
      setDeleteOpen(false);
      await onKbDeleted(actionKb);
      onNavigate({ level: "kbs", kb: "", notebook: null });
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  }

  async function handleNotebookCreate() {
    setNbCreating(true);
    setNbCreateError(null);
    try {
      const created = await api.createNotebook(nbCreateName, kb);
      setNbCreateOpen(false);
      setNbCreateName("");
      await fetchNotebooks();
      onNavigate({ level: "docs", kb, notebook: created.name });
    } catch (e) {
      setNbCreateError(e instanceof Error ? e.message : String(e));
    } finally {
      setNbCreating(false);
    }
  }

  async function handleNotebookRename() {
    setNbRenaming(true);
    setNbRenameError(null);
    try {
      const renamed = await api.renameNotebook(nbAction, nbRenameName, kb);
      setNbRenameOpen(false);
      setNbRenameName("");
      await fetchNotebooks();
      if (notebook === nbAction) {
        onNavigate({ level: "docs", kb, notebook: renamed.name });
      }
      onChanged();
    } catch (e) {
      setNbRenameError(e instanceof Error ? e.message : String(e));
    } finally {
      setNbRenaming(false);
    }
  }

  async function handleNotebookDelete() {
    setNbDeleting(true);
    setNbDeleteError(null);
    try {
      await api.deleteNotebook(nbAction, kb);
      setNbDeleteOpen(false);
      await fetchNotebooks();
      if (notebook === nbAction) {
        onNavigate({ level: "notebooks", kb, notebook: null });
      }
      onChanged();
    } catch (e) {
      setNbDeleteError(e instanceof Error ? e.message : String(e));
    } finally {
      setNbDeleting(false);
    }
  }

  return (
    <div className="h-full flex">
      <KbSidebar
        kbs={kbs}
        kb={kb}
        level={level}
        notebook={notebook}
        notebooks={notebooks}
        canBack={canBack}
        canForward={canForward}
        onBack={onBack}
        onForward={onForward}
        onKbSelect={(name) =>
          onNavigate({ level: "notebooks", kb: name, notebook: null })
        }
        onKbCreate={() => {
          setCreateName("");
          setCreateError(null);
          setCreateOpen(true);
        }}
        onKbRename={(name) => {
          setActionKb(name);
          setRenameName(name);
          setRenameError(null);
          setRenameOpen(true);
        }}
        onKbDelete={(name) => {
          setActionKb(name);
          setDeleteError(null);
          setDeleteOpen(true);
        }}
        onNotebookSelect={(name) =>
          onNavigate({ level: "docs", kb, notebook: name })
        }
        onNotebookCreate={() => {
          setNbCreateName("");
          setNbCreateError(null);
          setNbCreateOpen(true);
        }}
        onNotebookRename={(name) => {
          setNbAction(name);
          setNbRenameName(name);
          setNbRenameError(null);
          setNbRenameOpen(true);
        }}
        onNotebookDelete={(name) => {
          setNbAction(name);
          setNbDeleteError(null);
          setNbDeleteOpen(true);
        }}
        onJumpKbs={() =>
          onNavigate({ level: "kbs", kb, notebook: null })
        }
        onJumpDocs={() => {
          if (level === "docs") return;
          const target = notebook ?? notebooks[0]?.name ?? null;
          onNavigate(
            target
              ? { level: "docs", kb, notebook: target }
              : { level: "notebooks", kb, notebook: null },
          );
        }}
        docsSidebar={<DocsSidebar {...docs.sidebar} />}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {level === "docs" ? (
          <div className="flex-1 min-h-0 flex">
            <div className="flex-1 min-w-0 flex flex-col">
              <DocsToolbar
                detail={docs.editor.detail}
                viewMode={docs.editor.viewMode}
                setViewMode={docs.editor.setViewMode}
                activeFormat={docs.editor.activeFormat}
                onHeading={docs.editor.onHeading}
                onEmphasis={docs.editor.onEmphasis}
                ingestCollapsed={docs.ingest.collapsed}
                onToggleIngest={docs.ingest.onToggleCollapsed}
              />
              <DocsBody
                detail={docs.editor.detail}
                viewMode={docs.editor.viewMode}
                titleDraft={docs.editor.titleDraft}
                setTitleDraft={docs.editor.setTitleDraft}
                setDraft={docs.editor.setDraft}
                previewBody={docs.editor.previewBody}
                draft={docs.editor.draft}
                onBlurSave={docs.editor.onBlurSave}
                textareaRef={docs.editor.textareaRef}
                onSelectionChange={docs.editor.onSelectionChange}
                onTitleEnter={docs.editor.onTitleEnter}
                handleCreate={docs.editor.handleCreate}
                busy={docs.editor.busy}
              />
            </div>
            <DocsIngestPanel {...docs.ingest} />
            <DocsDialogs {...docs.dialogs} />
          </div>
        ) : (
          <div className="flex-1 min-w-0 py-8 pr-8 pl-10 overflow-auto">
            <div className="max-w-4xl mx-auto space-y-6">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {kbs.length === 0 ? (
                <Card>
                  <CardHeader>
                    <CardTitle>还没有知识库</CardTitle>
                    <CardDescription>
                      点击左侧「新建知识库」创建第一个知识库，每个知识库对应
                      data/kbs/ 下的一个独立文件夹。
                    </CardDescription>
                  </CardHeader>
                </Card>
              ) : (
                <>
                  <Card>
                    <CardHeader>
                      <CardTitle>知识库概览</CardTitle>
                      <CardDescription>
                        当前知识库「{kb}」的索引统计信息（data/kbs/{kb}
                        /kb.orama）
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-3 gap-4">
                        <Stat label="文档数" value={stats?.documents ?? "—"} />
                        <Stat label="片段数" value={stats?.chunks ?? "—"} />
                        <Stat
                          label="向量维度"
                          value={stats?.dimension ?? "—"}
                        />
                      </div>
                      <Button
                        variant="outline"
                        onClick={() => setRebuildOpen(true)}
                        className="mt-5 text-destructive hover:text-destructive"
                      >
                        <Trash2 />
                        清空索引
                      </Button>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>已入库片段</CardTitle>
                      <CardDescription>
                        浏览分块结果，理解文本是怎么被切分的
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {chunks.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          知识库为空，请先在「抓取」或左侧「文档」中添加内容。
                        </p>
                      ) : (
                        <ul className="space-y-3">
                          {chunks.map((c) => (
                            <li
                              key={c.id}
                              className="border border-border rounded-lg p-4"
                            >
                              <div className="flex justify-between items-center text-xs text-muted-foreground mb-2">
                                <span className="font-medium text-foreground">
                                  {c.title}
                                </span>
                                <span>
                                  #{c.index} · {c.text.length} 字
                                </span>
                              </div>
                              <p className="text-sm text-foreground/80 whitespace-pre-wrap line-clamp-3">
                                {c.text}
                              </p>
                              <a
                                href={c.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-primary hover:underline mt-2 inline-block"
                              >
                                {c.url}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建知识库</DialogTitle>
            <DialogDescription>
              名称即磁盘文件夹名，将在 data/kbs/ 下创建独立目录，内含 kb.orama
              索引与 docs/ Markdown 目录。
            </DialogDescription>
          </DialogHeader>
          <Input
            value={createName}
            onChange={(e) => setCreateName(e.target.value)}
            onKeyDown={(e) =>
              e.key === "Enter" && !creating && void handleCreate()
            }
            placeholder="例如：Java 学习资料"
            maxLength={64}
          />
          {createError && (
            <Alert variant="destructive">
              <AlertDescription>{createError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button
              disabled={creating || !createName.trim()}
              onClick={() => void handleCreate()}
            >
              {creating ? "创建中…" : "创建"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名知识库</DialogTitle>
            <DialogDescription>
              将磁盘文件夹 data/kbs/{actionKb}/ 改名为新名称，索引与 Markdown
              内容保持不变。
            </DialogDescription>
          </DialogHeader>
          <Input
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            onKeyDown={(e) =>
              e.key === "Enter" && !renaming && void handleRename()
            }
            maxLength={64}
          />
          {renameError && (
            <Alert variant="destructive">
              <AlertDescription>{renameError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              取消
            </Button>
            <Button
              disabled={renaming || !renameName.trim()}
              onClick={() => void handleRename()}
            >
              {renaming ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除知识库「{actionKb}」？</AlertDialogTitle>
            <AlertDialogDescription>
              此操作不可撤销，将删除 data/kbs/{actionKb}/
              整个文件夹，包括其中所有 Markdown 文档与向量索引。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <Alert variant="destructive">
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              {deleting ? "删除中…" : "删除知识库"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={rebuildOpen} onOpenChange={setRebuildOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清空「{kb}」的索引？</AlertDialogTitle>
            <AlertDialogDescription>
              此操作不可撤销，该知识库的所有已入库片段与向量索引都会被删除；data/kbs/
              {kb}/docs/ 中的 Markdown 文件不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void handleRebuild()}
            >
              清空索引
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={nbCreateOpen} onOpenChange={setNbCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建笔记本</DialogTitle>
            <DialogDescription>
              名称即文件夹名，将在 data/kbs/{kb}/docs/ 下创建笔记本目录，用于归类笔记。
            </DialogDescription>
          </DialogHeader>
          <Input
            value={nbCreateName}
            onChange={(e) => setNbCreateName(e.target.value)}
            onKeyDown={(e) =>
              e.key === "Enter" && !nbCreating && void handleNotebookCreate()
            }
            placeholder="例如：Java 基础"
            maxLength={64}
          />
          {nbCreateError && (
            <Alert variant="destructive">
              <AlertDescription>{nbCreateError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setNbCreateOpen(false)}>
              取消
            </Button>
            <Button
              disabled={nbCreating || !nbCreateName.trim()}
              onClick={() => void handleNotebookCreate()}
            >
              {nbCreating ? "创建中…" : "创建"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={nbRenameOpen} onOpenChange={setNbRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名笔记本</DialogTitle>
            <DialogDescription>
              将磁盘文件夹 docs/{nbAction} 改名为新名称，其中笔记一并保留。
            </DialogDescription>
          </DialogHeader>
          <Input
            value={nbRenameName}
            onChange={(e) => setNbRenameName(e.target.value)}
            onKeyDown={(e) =>
              e.key === "Enter" && !nbRenaming && void handleNotebookRename()
            }
            maxLength={64}
          />
          {nbRenameError && (
            <Alert variant="destructive">
              <AlertDescription>{nbRenameError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setNbRenameOpen(false)}>
              取消
            </Button>
            <Button
              disabled={nbRenaming || !nbRenameName.trim()}
              onClick={() => void handleNotebookRename()}
            >
              {nbRenaming ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={nbDeleteOpen} onOpenChange={setNbDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除笔记本「{nbAction}」？</AlertDialogTitle>
            <AlertDialogDescription>
              仅空笔记本可直接删除；如果其中还有笔记，请先清空后再试。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {nbDeleteError && (
            <Alert variant="destructive">
              <AlertDescription>{nbDeleteError}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={nbDeleting}
              onClick={(e) => {
                e.preventDefault();
                void handleNotebookDelete();
              }}
            >
              {nbDeleting ? "删除中…" : "删除笔记本"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-muted rounded-lg p-4 text-center">
      <div className="text-2xl font-bold text-primary">{value}</div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
