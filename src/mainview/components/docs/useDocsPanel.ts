import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import type { DocDetail, DocMeta, DocsSyncMode } from "../../../shared/types";
import { api } from "../../api";
import type { MarkdownViewMode } from "../MarkdownEditor";
import {
  type ActiveFormat,
  type EmphasisKind,
  firstNonEmptyLineEnd,
  type MarkdownSelectionEdit,
  selectionFormat,
  type ToggleHeadingLevel,
  toggleEmphasis,
  toggleHeading,
} from "./formatting";
import { readStaged, reconcileStaged, writeStaged } from "./staging";
import { docsInteractionReducer, initialInteractionState } from "./state";

const EMPTY_FORMAT: ActiveFormat = { heading: 0, bold: false, italic: false };
const INGEST_COLLAPSED_KEY = "dailyapp.docs.ingestCollapsed";

function readIngestCollapsed(): boolean {
  try {
    return localStorage.getItem(INGEST_COLLAPSED_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeIngestCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(INGEST_COLLAPSED_KEY, String(collapsed));
  } catch {
    // 本地存储不可用时仅丢失折叠状态，不影响当次操作
  }
}

/** 文档状态栏展示内容，由 useDocsPanel 上报给外层统一状态栏 */
export type DocStatus = {
  message: string;
  tone: "error" | "notice" | "normal";
  chars: number;
  fetchedAt?: string;
  folder?: DocMeta["folder"];
  url?: string;
  syncMode?: DocsSyncMode;
  dirty?: boolean;
};

/** 文档列表与编辑器的状态与操作，供统一侧边栏与主区域复用 */
export function useDocsPanel({
  kb,
  notebook,
  refreshKey,
  onChanged,
  onStatusChange,
  onOpenDoc,
  initialDoc,
}: {
  kb: string;
  /** 当前所在笔记本；仅文档层级传入，用于限定侧边栏与本层选中文档 */
  notebook: string | null;
  refreshKey: number;
  onChanged: () => void;
  onStatusChange?: (status: DocStatus) => void;
  onOpenDoc?: () => void;
  /** 外部请求打开的文档（如问答引用跳转）；nonce 区分同名的重复请求 */
  initialDoc?: { name: string; nonce: number } | null;
}) {
  const [list, setList] = useState<DocMeta[]>([]);
  const listRef = useRef<DocMeta[]>([]);
  const notebookRef = useRef(notebook);
  notebookRef.current = notebook;
  function updateList(items: DocMeta[]) {
    listRef.current = items;
    setList(items);
  }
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
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(
    null,
  );
  const [activeFormat, setActiveFormat] = useState<ActiveFormat>(EMPTY_FORMAT);
  // 暂存区按知识库持久化，像 Git index 一样记住待入库文件
  const [staged, setStaged] = useState<string[]>(() => readStaged(kb));
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [ingestCollapsed, setIngestCollapsed] = useState(readIngestCollapsed);

  // 外部打开请求：nonce 已消费过的不再重复打开；列表未加载时等 list 更新后重试
  const pendingOpenRef = useRef<{ name: string; nonce: number } | null>(null);
  pendingOpenRef.current = initialDoc ?? null;
  const consumedOpenRef = useRef<number | null>(null);

  async function openPendingDoc() {
    const pending = pendingOpenRef.current;
    if (!pending || consumedOpenRef.current === pending.nonce) return;
    if (!listRef.current.some((d) => d.name === pending.name)) return;
    consumedOpenRef.current = pending.nonce;
    await flushSaveRef.current();
    try {
      await loadDetail(pending.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: nonce 变化代表新的打开请求，列表更新后可消费未处理的请求
  useEffect(() => {
    void openPendingDoc();
  }, [initialDoc?.nonce, list.length]);

  function toggleIngestCollapsed() {
    setIngestCollapsed((prev) => {
      writeIngestCollapsed(!prev);
      return !prev;
    });
  }

  useEffect(() => {
    writeStaged(kb, staged);
  }, [kb, staged]);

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
  const requestDelete = (name: string, title: string) =>
    dispatch({ type: "requestDelete", name, title });
  const requestRename = (name: string, title: string) =>
    dispatch({ type: "requestRename", name, title });

  function choose(name: string | null) {
    selectedRef.current = name;
    setSelected(name);
  }

  function clearDetail() {
    detailRef.current = null;
    setDetail(null);
    draftRef.current = "";
    setDraft("");
    titleRef.current = "";
    setTitleDraft("");
    setActiveFormat(EMPTY_FORMAT);
    markCleanNow();
    choose(null);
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

  const handleSelectionChange = useCallback((start: number, end: number) => {
    setActiveFormat(selectionFormat(draftRef.current, start, end));
  }, []);

  // 在 React 提交新 value 之后、绘制之前恢复选区，避免 rAF 与受控更新竞态导致光标跳到末尾
  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    const target = textareaRef.current;
    if (!target || target.value !== draft) return;
    pendingSelectionRef.current = null;
    target.focus();
    target.setSelectionRange(pending.start, pending.end);
  }, [draft]);

  /** 写入格式化结果并恢复选区，避免受控 textarea 更新后光标丢失 */
  function applySelectionEdit(next: MarkdownSelectionEdit) {
    if (next.content === draftRef.current) return;
    pendingSelectionRef.current = { start: next.start, end: next.end };
    updateDraft(next.content);
    setActiveFormat(selectionFormat(next.content, next.start, next.end));
  }

  function currentSelection() {
    const el = textareaRef.current;
    return { start: el?.selectionStart ?? 0, end: el?.selectionEnd ?? 0 };
  }

  /** 工具栏标题按钮：作用于光标所在行（或选区覆盖的各行） */
  function handleHeading(level: ToggleHeadingLevel) {
    const { start, end } = currentSelection();
    applySelectionEdit(toggleHeading(draftRef.current, start, end, level));
  }

  /** 工具栏加粗/斜体按钮：包裹或取消包裹选中文字 */
  function handleEmphasis(kind: EmphasisKind) {
    const { start, end } = currentSelection();
    applySelectionEdit(toggleEmphasis(draftRef.current, start, end, kind));
  }

  /** 标题按回车：焦点移到正文第一个非空行末尾，并同步工具栏高亮 */
  function handleTitleEnter() {
    const pos = firstNonEmptyLineEnd(draftRef.current);
    handleSelectionChange(pos, pos);
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(pos, pos);
    });
  }

  async function loadList(keepSelection = true) {
    const items = await api.docs(kb);
    updateList(items);
    setStaged((prev) => reconcileStaged(prev, items));
    if (
      !keepSelection ||
      !selectedRef.current ||
      !items.some((d) => d.name === selectedRef.current)
    ) {
      const pool = notebookRef.current
        ? items.filter((d) => d.folder === notebookRef.current)
        : items;
      choose(pool[0]?.name ?? null);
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
        if (detailRef.current) return;
        const pool = notebookRef.current
          ? items.filter((d) => d.folder === notebookRef.current)
          : items;
        const target =
          selectedRef.current &&
          pool.some((d) => d.name === selectedRef.current)
            ? selectedRef.current
            : pool[0]?.name;
        if (target) return loadDetail(target);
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
    setError(null);
    try {
      const saved = await api.saveDoc(
        snapshot.name,
        snapshot.content,
        snapshot.title,
        kb,
      );
      // 标题即文件名：改名后更新选中项与暂存区，后续读取/删除/入库都用新文件名
      if (saved.name !== snapshot.name) {
        choose(saved.name);
        setStaged((prev) =>
          prev.map((n) => (n === snapshot.name ? saved.name : n)),
        );
      }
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

  // 切换笔记本时校正当前选中项：优先保留该笔记本内已选文档，否则打开其中第一篇；空笔记本清空编辑区
  // biome-ignore lint/correctness/useExhaustiveDependencies: 仅在 notebook 变化时触发，避免列表刷新重置编辑态
  useEffect(() => {
    if (!notebook) return;
    const current = detailRef.current;
    if (current && current.folder === notebook) return;
    const inNotebook = listRef.current.filter((d) => d.folder === notebook);
    if (inNotebook.length === 0) {
      if (!current) return;
      void flushSaveRef
        .current()
        .then(() => {
          if (notebookRef.current !== notebook) return;
          clearDetail();
        })
        .catch(() => {});
      return;
    }
    const target = inNotebook[0]!.name;
    void (async () => {
      await flushSaveRef.current();
      if (notebookRef.current !== notebook) return;
      try {
        await loadDetail(target);
        onOpenDoc?.();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [notebook]);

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
    setActiveFormat(selectionFormat(doc.content, 0, 0));
    markCleanNow();
    // 资料（抓取）默认预览，笔记（用户添加）默认编辑
    setViewMode(doc.folder === "资料" ? "preview" : "edit");
    choose(name);
    setNotice(null);
    setError(null);
  }

  async function handleSelect(name: string) {
    if (name === selected) {
      onOpenDoc?.();
      return;
    }
    await flushSave();
    try {
      await loadDetail(name);
      onOpenDoc?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleViewModeChange(mode: MarkdownViewMode) {
    setViewMode(mode);
    if (mode === "edit") {
      setActiveFormat(selectionFormat(draftRef.current, 0, 0));
    }
    void flushSave();
  }

  function stageDoc(name: string) {
    setStaged((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setCommitError(null);
  }

  function unstageDoc(name: string) {
    setStaged((prev) => prev.filter((n) => n !== name));
  }

  function stageAll() {
    setStaged(list.filter((d) => !d.synced).map((d) => d.name));
    setCommitError(null);
  }

  function clearStaged() {
    setStaged([]);
  }

  /** 入库暂存区全部文件：先落盘草稿，再逐个重新分块/向量化并回写 syncedHash */
  async function handleCommit() {
    if (committing || busy) return;
    setCommitting(true);
    setCommitError(null);
    try {
      await flushSave();
      if (dirtyRef.current) {
        setCommitError("当前文档保存失败，入库已取消");
        setError("当前文档保存失败，入库已取消");
        return;
      }
      // 以服务端最新状态为准，避免暂存已同步或已删除的文件
      const latest = await api.docs(kb);
      updateList(latest);
      const targets = reconcileStaged(staged, latest);
      setStaged(targets);
      let chunks = 0;
      let done = 0;
      for (const name of targets) {
        try {
          const res = await api.reingestDoc(name, kb);
          chunks += res.chunks;
          done += 1;
          setStaged((prev) => prev.filter((n) => n !== name));
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          setCommitError(`《${name}》入库失败：${message}`);
          setError(message);
          break;
        }
      }
      await loadList();
      onChanged();
      if (done > 0) setNotice(`已入库 ${done} 个文件，共 ${chunks} 个片段`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setCommitError(message);
      setError(message);
    } finally {
      setCommitting(false);
    }
  }

  async function createDoc() {
    beginOperation();
    setError(null);
    try {
      const created = await api.createDoc(
        undefined,
        kb,
        notebookRef.current ?? undefined,
      );
      await loadList(false);
      choose(created.name);
      detailRef.current = created;
      setDetail(created);
      draftRef.current = created.content;
      setDraft(created.content);
      titleRef.current = created.title;
      setTitleDraft(created.title);
      setActiveFormat(selectionFormat(created.content, 0, 0));
      markCleanNow();
      setViewMode("edit");
      setNotice("已新建笔记，切换焦点后自动保存");
      onOpenDoc?.();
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

  async function deleteConfirmed(name: string) {
    if (busy) return;
    await flushSave();
    dismissDialog();
    beginOperation();
    setError(null);
    try {
      await api.deleteDoc(name, kb);
      if (selectedRef.current === name) {
        detailRef.current = null;
        setDetail(null);
        draftRef.current = "";
        setDraft("");
        titleRef.current = "";
        setTitleDraft("");
        setActiveFormat(EMPTY_FORMAT);
        markCleanNow();
      }
      setNotice("已删除");
      const items = await loadList(false);
      const pool = notebookRef.current
        ? items.filter((d) => d.folder === notebookRef.current)
        : items;
      if (!detailRef.current && pool[0]) await loadDetail(pool[0].name);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      endOperation();
    }
  }

  /** 重命名：标题即文件名，复用保存链路以复用原子落盘与自动同步 */
  async function renameConfirmed(
    name: string,
    title: string,
  ): Promise<string | null> {
    if (busy) return "正在处理其他操作";
    await flushSave();
    beginOperation();
    setError(null);
    try {
      const doc = await api.doc(name, kb);
      const saved = await api.saveDoc(name, doc.content, title, kb);
      setStaged((prev) =>
        prev.map((n) => (n === name ? saved.name : n)),
      );
      if (selectedRef.current === name) {
        choose(saved.name);
        detailRef.current = saved;
        setDetail(saved);
        draftRef.current = saved.content;
        setDraft(saved.content);
        titleRef.current = saved.title;
        setTitleDraft(saved.title);
        setActiveFormat(selectionFormat(saved.content, 0, 0));
        markCleanNow();
      }
      setNotice(`已重命名为《${saved.title}》`);
      await loadList();
      onChanged();
      return null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      return message;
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
  const scopedList = notebook
    ? list.filter((d) => d.folder === notebook)
    : list;
  const visibleOrdered = notebook
    ? ordered.filter((d) => d.folder === notebook)
    : ordered;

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
    : (notice ?? (detail?.folder === "资料" ? "网页抓取" : "本地笔记"));
  const tone = error ? "error" : notice ? "notice" : "normal";
  const chars = draft.trim().length;

  useEffect(() => {
    onStatusChange?.({
      message,
      tone,
      chars,
      fetchedAt: detail?.fetchedAt,
      folder: detail?.folder,
      url: detail?.url,
      syncMode,
      dirty,
    });
  }, [
    message,
    tone,
    chars,
    detail?.fetchedAt,
    detail?.folder,
    detail?.url,
    syncMode,
    dirty,
    onStatusChange,
  ]);

  return {
    sidebar: {
      busy,
      handleCreate: () => void handleCreate(),
      filter,
      setFilter,
      ordered: visibleOrdered,
      list: scopedList,
      query,
      setQuery,
      handleSelect,
      selected,
      requestRename,
      requestDelete,
    },
    editor: {
      detail,
      viewMode,
      setViewMode: handleViewModeChange,
      titleDraft,
      setTitleDraft: updateTitle,
      setDraft: updateDraft,
      syncMode,
      dirty,
      previewBody,
      draft,
      onBlurSave: flushSave,
      textareaRef,
      onSelectionChange: handleSelectionChange,
      onTitleEnter: handleTitleEnter,
      activeFormat,
      onHeading: handleHeading,
      onEmphasis: handleEmphasis,
      handleCreate: () => void handleCreate(),
      busy,
    },
    ingest: {
      list,
      staged,
      committing,
      error: commitError,
      onStage: stageDoc,
      onUnstage: unstageDoc,
      onStageAll: stageAll,
      onClearStaged: clearStaged,
      onCommit: handleCommit,
      collapsed: ingestCollapsed,
      onToggleCollapsed: toggleIngestCollapsed,
    },
    dialogs: {
      dialog: ui.dialog,
      dismissDialog,
      deleteConfirmed,
      renameConfirmed,
    },
  };
}
