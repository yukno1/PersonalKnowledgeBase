import { useEffect, useRef, useState } from "react";
import Card from "./Card";
import MarkdownEditor from "./MarkdownEditor";
import { api } from "../api";
import type { DocDetail, DocMeta, DocsSyncMode } from "../../shared/types";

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
  const [dirty, setDirty] = useState(false);
  const [syncMode, setSyncMode] = useState<DocsSyncMode>("manual");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function choose(name: string | null) {
    selectedRef.current = name;
    setSelected(name);
  }

  async function loadList(keepSelection = true) {
    const items = await api.docs();
    setList(items);
    if (!keepSelection || !selectedRef.current || !items.some((d) => d.name === selectedRef.current)) {
      choose(items[0]?.name ?? null);
    }
    return items;
  }

  useEffect(() => {
    api.config().then((c) => setSyncMode(c.docs?.syncMode ?? "manual")).catch(() => {});
    loadList()
      .then((items) => {
        if (detailRef.current || items.length === 0) return;
        const target = selectedRef.current && items.some((d) => d.name === selectedRef.current)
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
    setDirty(false);
    choose(name);
    setNotice(null);
    setError(null);
  }

  async function handleSelect(name: string) {
    if (name === selected) return;
    if (dirty && !confirm("当前文档有未保存修改，确定切换吗？")) return;
    try {
      await loadDetail(name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSave() {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveDoc(detail.name, draft, titleDraft);
      detailRef.current = saved;
      setDetail(saved);
      setDraft(saved.content);
      setTitleDraft(saved.title);
      setDirty(false);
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
      setBusy(false);
    }
  }

  async function handleReingest() {
    if (!detail || busy || dirty) return;
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function handleCreate() {
    if (dirty && !confirm("当前文档有未保存修改，确定新建吗？")) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createDoc();
      await loadList(false);
      choose(created.name);
      detailRef.current = created;
      setDetail(created);
      setDraft(created.content);
      setTitleDraft(created.title);
      setDirty(false);
      setNotice("已新建文档，编辑后点「保存」");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!detail || busy) return;
    if (!confirm(`确定删除《${detail.title}》及其知识库片段吗？此操作不可撤销。`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteDoc(detail.name);
      detailRef.current = null;
      setDetail(null);
      setDraft("");
      setTitleDraft("");
      setDirty(false);
      setNotice("已删除");
      const items = await loadList(false);
      if (items[0]) await loadDetail(items[0].name);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Markdown 文档" subtitle="data/docs/ 中的文档：左侧编辑源码，右侧实时预览">
      <div className="flex gap-4 min-h-[460px]">
        {/* 文件列表 */}
        <div className="w-48 shrink-0 border-r border-slate-200 pr-3 flex flex-col gap-2">
          <button
            onClick={handleCreate}
            disabled={busy}
            className="w-full text-sm bg-indigo-600 text-white rounded-lg py-1.5 hover:bg-indigo-700 disabled:opacity-50"
          >
            + 新建文档
          </button>
          <div className="flex-1 overflow-auto space-y-1">
            {list.length === 0 && <p className="text-xs text-slate-400 py-2">暂无文档，可抓取网页或新建。</p>}
            {list.map((doc) => (
              <button
                key={doc.name}
                onClick={() => handleSelect(doc.name)}
                className={`w-full text-left rounded-lg px-2 py-2 text-xs transition-colors ${
                  selected === doc.name
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-medium">{doc.title}</span>
                  <span
                    className={`shrink-0 text-[10px] px-1 rounded ${
                      doc.synced ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {doc.synced ? "已同步" : "未同步"}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 truncate mt-0.5">{doc.name}</div>
              </button>
            ))}
          </div>
        </div>

        {/* 编辑与预览 */}
        <div className="flex-1 min-w-0 flex flex-col gap-3">
          {detail ? (
            <>
              <div className="flex items-center gap-2">
                <input
                  value={titleDraft}
                  onChange={(e) => {
                    setTitleDraft(e.target.value);
                    setDirty(true);
                  }}
                  className="flex-1 min-w-0 border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-medium"
                  placeholder="文档标题"
                />
                <button
                  onClick={handleSave}
                  disabled={busy || !dirty}
                  className="text-sm bg-indigo-600 text-white px-3 py-1.5 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  {busy ? "处理中…" : "保存"}
                </button>
                <button
                  onClick={handleReingest}
                  disabled={busy || dirty}
                  title={dirty ? "请先保存修改" : "按当前正文重新分块、向量化并更新索引"}
                  className="text-sm border border-indigo-300 text-indigo-700 px-3 py-1.5 rounded-lg hover:bg-indigo-50 disabled:opacity-50"
                >
                  重新入库
                </button>
                <button
                  onClick={handleDelete}
                  disabled={busy}
                  className="text-sm border border-red-300 text-red-600 px-3 py-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50"
                >
                  删除
                </button>
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  {detail.url ? (
                    <a href={detail.url} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:underline">
                      来源：{detail.url}
                    </a>
                  ) : (
                    "本地新建文档"
                  )}
                </span>
                <span>
                  同步模式：{syncMode === "auto" ? "保存即自动入库" : "手动入库"} ·{" "}
                  {dirty ? "有未保存修改" : detail.synced ? "已同步" : "未同步"}
                </span>
              </div>
              <MarkdownEditor
                content={draft}
                onChange={(v) => {
                  setDraft(v);
                  setDirty(true);
                }}
                onSave={handleSave}
              />
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
              选择左侧文档以查看和编辑，或新建一篇 Markdown。
            </div>
          )}
          {notice && <p className="text-xs text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">{notice}</p>}
          {error && <p className="text-xs text-red-700 bg-red-50 rounded-lg px-3 py-2">错误：{error}</p>}
        </div>
      </div>
    </Card>
  );
}
