import { useEffect, useReducer, useRef, useState } from "react";
import type { DocDetail, DocMeta, DocsSyncMode } from "../../shared/types";
import { api } from "../api";
import DocsBody from "./docs/DocsBody";
import DocsDialogs from "./docs/DocsDialogs";
import DocsSidebar from "./docs/DocsSidebar";
import DocsToolbar from "./docs/DocsToolbar";
import { docsInteractionReducer, initialInteractionState } from "./docs/state";
import type { MarkdownViewMode } from "./MarkdownEditor";

/** 文档状态栏展示内容，由 DocsPanel 上报给外层统一状态栏 */
export type DocStatus = {
  message: string;
  tone: "error" | "notice" | "normal";
  chars: number;
};

export default function DocsPanel({
  kb,
  refreshKey,
  onChanged,
  onStatusChange,
}: {
  kb: string;
  refreshKey: number;
  onChanged: () => void;
  onStatusChange?: (status: DocStatus) => void;
}) {
  const [list, setList] = useState<DocMeta[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [detail, setDetail] = useState<DocDetail | null>(null);
  const detailRef = useRef<DocDetail | null>(null);
  const [draft, setDraft] = useState("");
  const draftRef = useRef("");
  const [titleDraft, setTitleDraft] = useState("");
  const titleRef = useRef("");
  const [syncMode, setSyncMode] = useState<DocsSyncMode>("manual");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewMode, setViewMode] = useState<MarkdownViewMode>("preview");
  const [filter, setFilter] = useState<"all" | "unsynced">("all");
  const [query, setQuery] = useState("");
  const [ui, dispatch] = useReducer(
    docsInteractionReducer,
    initialInteractionState,
  );
  const busy = ui.operation === "working";
  const dirty = ui.dirty;
  const dirtyRef = useRef(false);
  const sidebarOpen = ui.sidebarOpen;
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const setSidebarOpen = (open: boolean) =>
    dispatch({ type: "setSidebarOpen", open });
  const beginOperation = () => dispatch({ type: "beginOperation" });
  const endOperation = () => dispatch({ type: "endOperation" });
  const markDirtyNow = () => {
    dirtyRef.current = true;
    dispatch({ type: "markDirty" });
  };
  const markCleanNow = () => {
    dirtyRef.current = false;
    dispatch({ type: "markClean" });
  };
  const dismissDialog = () => dispatch({ type: "dismissDialog" });
  const requestDelete = () => dispatch({ type: "requestDelete" });

  function choose(name: string | null) {
    selectedRef.current = name;
    setSelected(name);
  }

  function updateDraft(value: string) {
    draftRef.current = value;
    setDraft(value);
    markDirtyNow();
  }

  function updateTitle(value: string) {
    titleRef.current = value;
    setTitleDraft(value);
    markDirtyNow();
  }

  async function loadList(keepSelection = true) {
    const items = await api.docs(kb);
    setList(items);
    if (
      !keepSelection ||
      !selectedRef.current ||
      !items.some((d) => d.name === selectedRef.current)
    ) {
      choose(items[0]?.name ?? null);
    }
    return items;
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在 refreshKey 变化时刷新列表，保留当前选中文档与草稿
  useEffect(() => {
    api
      .config()
      .then((c) => setSyncMode(c.docs?.syncMode ?? "manual"))
      .catch(() => {});
    loadList()
      .then((items) => {
        if (detailRef.current || items.length === 0) return;
        const target =
          selectedRef.current &&
          items.some((d) => d.name === selectedRef.current)
            ? selectedRef.current
            : items[0]!.name;
        return loadDetail(target);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    // refreshKey 变化时仅刷新列表，保留当前选中文档与草稿
  }, [refreshKey]);

  async function saveOnce() {
    const target = detailRef.current;
    if (!target || !dirtyRef.current) return;
    const snapshot = {
      name: target.name,
      content: draftRef.current,
      title: titleRef.current,
    };
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveDoc(
        snapshot.name,
        snapshot.content,
        snapshot.title,
        kb,
      );
      // 标题即文件名：改名后更新选中项，后续读取/删除/重新入库都用新文件名
      if (saved.name !== snapshot.name) choose(saved.name);
      // 保存期间用户继续输入时保留最新草稿与 dirty 状态，等待下一次自动保存
      const unchanged =
        detailRef.current?.name === snapshot.name &&
        draftRef.current === snapshot.content &&
        titleRef.current === snapshot.title;
      detailRef.current = saved;
      setDetail(saved);
      if (unchanged) {
        draftRef.current = saved.content;
        setDraft(saved.content);
        titleRef.current = saved.title;
        setTitleDraft(saved.title);
        markCleanNow();
        setNotice(null);
      }
      await loadList();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  /** 串行保存队列；切换文档/模式/页面时等待队列完成 */
  function flushSave(): Promise<void> {
    const next = saveQueueRef.current.then(() => saveOnce());
    saveQueueRef.current = next.catch(() => {});
    return next;
  }

  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;

  useEffect(() => {
    const onBeforeUnload = () => {
      void flushSaveRef.current();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      void flushSaveRef.current();
    };
  }, []);

  async function loadDetail(name: string) {
    const doc = await api.doc(name, kb);
    detailRef.current = doc;
    setDetail(doc);
    draftRef.current = doc.content;
    setDraft(doc.content);
    titleRef.current = doc.title;
    setTitleDraft(doc.title);
    markCleanNow();
    // 资料（抓取）默认预览，笔记（用户添加）默认编辑
    setViewMode(doc.folder === "资料" ? "preview" : "edit");
    choose(name);
    setNotice(null);
    setError(null);
  }

  async function handleSelect(name: string) {
    if (name === selected) return;
    await flushSave();
    try {
      await loadDetail(name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleViewModeChange(mode: MarkdownViewMode) {
    setViewMode(mode);
    void flushSave();
  }

  async function handleReingest() {
    if (!detail || busy || saving || dirtyRef.current) return;
    beginOperation();
    setError(null);
    try {
      const res = await api.reingestDoc(detail.name, kb);
      setNotice(`已重新入库：${res.chunks} 个片段`);
      const updated = await api.doc(detail.name, kb);
      detailRef.current = updated;
      setDetail(updated);
      await loadList();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      endOperation();
    }
  }

  async function createDoc() {
    beginOperation();
    setError(null);
    try {
      const created = await api.createDoc(undefined, kb);
      await loadList(false);
      choose(created.name);
      detailRef.current = created;
      setDetail(created);
      draftRef.current = created.content;
      setDraft(created.content);
      titleRef.current = created.title;
      setTitleDraft(created.title);
      markCleanNow();
      setViewMode("edit");
      setNotice("已新建笔记，切换焦点后自动保存");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      endOperation();
    }
  }

  async function handleCreate() {
    await flushSave();
    await createDoc();
  }

  async function deleteConfirmed() {
    if (!detail || busy) return;
    await flushSave();
    dismissDialog();
    beginOperation();
    setError(null);
    try {
      await api.deleteDoc(detail.name, kb);
      detailRef.current = null;
      setDetail(null);
      draftRef.current = "";
      setDraft("");
      titleRef.current = "";
      setTitleDraft("");
      markCleanNow();
      setNotice("已删除");
      const items = await loadList(false);
      if (items[0]) await loadDetail(items[0].name);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      endOperation();
    }
  }

  const keyword = query.trim().toLowerCase();
  const ordered = [...list]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter((d) => {
      if (filter === "unsynced" && d.synced) return false;
      if (!keyword) return true;
      return (
        d.title.toLowerCase().includes(keyword) ||
        d.name.toLowerCase().includes(keyword)
      );
    });
  const notes = ordered.filter((d) => d.folder === "笔记");
  const materials = ordered.filter((d) => d.folder === "资料");

  // 抓取落盘的正文以 `# 标题` 开头，预览时标题单独展示，避免重复
  const previewBody =
    detail &&
    detail.folder === "资料" &&
    titleDraft &&
    draft.startsWith(`# ${titleDraft}\n`)
      ? draft.slice(`# ${titleDraft}\n`.length).trimStart()
      : draft;

  const message = error
    ? `错误：${error}`
    : (notice ?? (detail?.url || "本地笔记"));
  const tone = error ? "error" : notice ? "notice" : "normal";
  const chars = draft.trim().length;

  useEffect(() => {
    onStatusChange?.({ message, tone, chars });
  }, [message, tone, chars, onStatusChange]);

  return (
    <div className="h-full flex bg-background text-foreground">
      <DocsSidebar
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        busy={busy}
        handleCreate={() => void handleCreate()}
        filter={filter}
        setFilter={setFilter}
        ordered={ordered}
        list={list}
        notes={notes}
        materials={materials}
        query={query}
        setQuery={setQuery}
        handleSelect={handleSelect}
        selected={selected}
      />

      {/* 右侧文档编辑区 */}
      <div className="flex-1 min-w-0 flex flex-col">
        <DocsToolbar
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          detail={detail}
          busy={busy}
          saving={saving}
          dirty={dirty}
          requestDelete={requestDelete}
          viewMode={viewMode}
          setViewMode={handleViewModeChange}
          handleReingest={handleReingest}
        />
        <DocsBody
          detail={detail}
          viewMode={viewMode}
          titleDraft={titleDraft}
          setTitleDraft={updateTitle}
          setDraft={updateDraft}
          syncMode={syncMode}
          dirty={dirty}
          previewBody={previewBody}
          draft={draft}
          onBlurSave={flushSave}
          handleCreate={() => void handleCreate()}
          busy={busy}
        />
      </div>

      <DocsDialogs
        dialog={ui.dialog}
        dismissDialog={dismissDialog}
        detail={detail}
        deleteConfirmed={deleteConfirmed}
      />
    </div>
  );
}
