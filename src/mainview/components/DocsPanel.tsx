import { useEffect, useReducer, useRef, useState } from "react";
import type { DocDetail, DocMeta, DocsSyncMode } from "../../shared/types";
import { api } from "../api";
import DocsBody from "./docs/DocsBody";
import DocsDialogs from "./docs/DocsDialogs";
import DocsSidebar from "./docs/DocsSidebar";
import DocsToolbar from "./docs/DocsToolbar";
import { withinDays } from "./docs/format";
import { docsInteractionReducer, initialInteractionState } from "./docs/state";
import type { MarkdownViewMode } from "./MarkdownEditor";

export default function DocsPanel({
  refreshKey,
  onChanged,
}: {
  refreshKey: number;
  onChanged: () => void;
}) {
  const [list, setList] = useState<DocMeta[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [detail, setDetail] = useState<DocDetail | null>(null);
  const detailRef = useRef<DocDetail | null>(null);
  const [draft, setDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [syncMode, setSyncMode] = useState<DocsSyncMode>("manual");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<MarkdownViewMode>("preview");
  const [filter, setFilter] = useState<"all" | "unsynced">("all");
  const [query, setQuery] = useState("");
  const [ui, dispatch] = useReducer(
    docsInteractionReducer,
    initialInteractionState,
  );
  const busy = ui.operation === "working";
  const dirty = ui.dirty;
  const sidebarOpen = ui.sidebarOpen;

  const setSidebarOpen = (open: boolean) =>
    dispatch({ type: "setSidebarOpen", open });
  const beginOperation = () => dispatch({ type: "beginOperation" });
  const endOperation = () => dispatch({ type: "endOperation" });
  const markDirty = () => dispatch({ type: "markDirty" });
  const markClean = () => dispatch({ type: "markClean" });
  const dismissDialog = () => dispatch({ type: "dismissDialog" });
  const requestDelete = () => dispatch({ type: "requestDelete" });

  function choose(name: string | null) {
    selectedRef.current = name;
    setSelected(name);
  }

  async function loadList(keepSelection = true) {
    const items = await api.docs();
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
    // refreshKey 变化时仅刷新列表，保留当前选中文档与未保存草稿
  }, [refreshKey]);

  async function loadDetail(name: string) {
    const doc = await api.doc(name);
    detailRef.current = doc;
    setDetail(doc);
    setDraft(doc.content);
    setTitleDraft(doc.title);
    markClean();
    setViewMode("preview");
    choose(name);
    setNotice(null);
    setError(null);
  }

  async function handleSelect(name: string) {
    if (name === selected) return;
    if (dirty) {
      dispatch({ type: "requestNav", action: { type: "select", name } });
      return;
    }
    try {
      await loadDetail(name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSave() {
    if (!detail || busy) return;
    beginOperation();
    setError(null);
    try {
      const saved = await api.saveDoc(detail.name, draft, titleDraft);
      detailRef.current = saved;
      setDetail(saved);
      setDraft(saved.content);
      setTitleDraft(saved.title);
      markClean();
      setNotice(
        syncMode === "auto" && saved.synced
          ? "已保存并同步到知识库"
          : "已保存；尚未同步到问答，请点「重新入库」",
      );
      await loadList();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      endOperation();
    }
  }

  async function handleReingest() {
    if (!detail || busy || dirty) return;
    beginOperation();
    setError(null);
    try {
      const res = await api.reingestDoc(detail.name);
      setNotice(`已重新入库：${res.chunks} 个片段`);
      const updated = await api.doc(detail.name);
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
      const created = await api.createDoc();
      await loadList(false);
      choose(created.name);
      detailRef.current = created;
      setDetail(created);
      setDraft(created.content);
      setTitleDraft(created.title);
      markClean();
      setViewMode("edit");
      setNotice("已新建笔记，编辑后点「保存」");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      endOperation();
    }
  }

  function handleCreate() {
    if (dirty) {
      dispatch({ type: "requestNav", action: { type: "create" } });
      return;
    }
    void createDoc();
  }

  async function confirmNav() {
    const action = ui.dialog.kind === "unsavedNav" ? ui.dialog.action : null;
    dismissDialog();
    if (!action) return;
    if (action.type === "select") {
      try {
        await loadDetail(action.name);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } else {
      await createDoc();
    }
  }

  async function deleteConfirmed() {
    if (!detail || busy) return;
    beginOperation();
    setError(null);
    try {
      await api.deleteDoc(detail.name);
      detailRef.current = null;
      setDetail(null);
      setDraft("");
      setTitleDraft("");
      markClean();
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
  const recent = ordered.filter((d) => withinDays(d.updatedAt, 30));
  const older = ordered.filter((d) => !withinDays(d.updatedAt, 30));

  // 抓取落盘的正文以 `# 标题` 开头，预览时标题单独展示，避免重复
  const previewBody =
    detail && titleDraft && draft.startsWith(`# ${titleDraft}\n`)
      ? draft.slice(`# ${titleDraft}\n`.length).trimStart()
      : draft;

  return (
    <div className="h-full flex bg-background text-foreground">
      <DocsSidebar
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        busy={busy}
        handleCreate={handleCreate}
        filter={filter}
        setFilter={setFilter}
        ordered={ordered}
        list={list}
        recent={recent}
        older={older}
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
          dirty={dirty}
          handleSave={handleSave}
          requestDelete={requestDelete}
          viewMode={viewMode}
          setViewMode={setViewMode}
          handleReingest={handleReingest}
        />
        <DocsBody
          detail={detail}
          viewMode={viewMode}
          titleDraft={titleDraft}
          setTitleDraft={setTitleDraft}
          setDraft={setDraft}
          markDirty={markDirty}
          syncMode={syncMode}
          dirty={dirty}
          previewBody={previewBody}
          draft={draft}
          handleSave={handleSave}
          handleCreate={handleCreate}
          busy={busy}
          notice={notice}
          error={error}
        />
      </div>

      <DocsDialogs
        dialog={ui.dialog}
        dismissDialog={dismissDialog}
        confirmNav={confirmNav}
        detail={detail}
        deleteConfirmed={deleteConfirmed}
      />
    </div>
  );
}
