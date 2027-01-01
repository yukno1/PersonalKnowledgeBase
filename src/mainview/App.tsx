import {
  ChartNoAxesCombined,
  Download,
  ExternalLink,
  Library,
  Settings,
  Sparkle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/mainview/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import { cn } from "@/mainview/lib/utils";
import type {
  AnswerWithSources,
  KnowledgeBaseInfo,
  StoreStats,
} from "../shared/types";
import { api } from "./api";
import Chat from "./components/Chat";
import { formatDate } from "./components/docs/format";
import type { DocStatus } from "./components/docs/useDocsPanel";
import EvalPanel from "./components/EvalPanel";
import KnowledgeBase from "./components/KnowledgeBase";
import type { KbLocation } from "./components/kb/KbSidebar";
import SettingsPanel from "./components/Settings";
import UrlIngest from "./components/UrlIngest";

type Tab = "ingest" | "kb" | "chat" | "eval" | "settings";
type Page = "kb" | "ingest" | "chat";
type Selection = Record<Page, string>;
type LastEval = (AnswerWithSources & { kb?: string }) | null;

const SELECTION_KEY = "minerva.kbSelection";

// 「设置」固定在侧边栏底部，底部状态栏只在知识库页显示（含文档编辑视图）
const TABS: Array<{
  id: Exclude<Tab, "settings">;
  label: string;
  icon: typeof Sparkle;
}> = [
  { id: "chat", label: "问答", icon: Sparkle },
  { id: "kb", label: "知识库", icon: Library },
  { id: "ingest", label: "抓取", icon: Download },
  { id: "eval", label: "评估", icon: ChartNoAxesCombined },
];

const EMPTY_SELECTION: Selection = { kb: "", ingest: "", chat: "" };

function readSelection(): Selection {
  try {
    const raw = localStorage.getItem(SELECTION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Selection>;
      return {
        kb: typeof parsed.kb === "string" ? parsed.kb : "",
        ingest: typeof parsed.ingest === "string" ? parsed.ingest : "",
        chat: typeof parsed.chat === "string" ? parsed.chat : "",
      };
    }
  } catch {
    // 损坏的本地记录直接忽略
  }
  return { ...EMPTY_SELECTION };
}

/** 校正各页面选中项：已删除的库回退到按名称排序的第一个库 */
function reconcile(selection: Selection, names: string[]): Selection {
  const pick = (value: string) =>
    value && names.includes(value) ? value : (names[0] ?? "");
  return {
    kb: pick(selection.kb),
    ingest: pick(selection.ingest),
    chat: pick(selection.chat),
  };
}

export default function App() {
  const [tab, setTab] = useState<Tab>("chat");
  const lastMainTab = useRef<Exclude<Tab, "settings">>("chat");
  const openTab = (next: Tab) => {
    if (next !== "settings") lastMainTab.current = next;
    setTab(next);
  };
  const [kbs, setKbs] = useState<KnowledgeBaseInfo[]>([]);
  const [selection, setSelection] = useState<Selection>(readSelection);
  // 侧边栏层级历史：知识库 → 笔记本 → 文档，左右箭头在层级间后退/前进
  const [nav, setNav] = useState<{
    stack: KbLocation[];
    index: number;
  }>({
    stack: [{ level: "kbs", kb: readSelection().kb, notebook: null }],
    index: 0,
  });
  const location = nav.stack[nav.index] ?? {
    level: "kbs" as const,
    kb: selection.kb,
    notebook: null,
  };
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastEval, setLastEval] = useState<LastEval>(null);
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [connected, setConnected] = useState(false);
  const [docStatus, setDocStatus] = useState<DocStatus | null>(null);
  // 问答引用跳转：待知识库页打开的文档；nonce 区分对同一文档的重复点击
  const [pendingDoc, setPendingDoc] = useState<{
    kb: string;
    name: string;
    nonce: number;
  } | null>(null);

  /** 从问答页跳到知识库页并打开指定文档（定位到其所在笔记本的文档层级） */
  const openDocInKb = (kb: string, name: string, folder: string) => {
    setPendingDoc({ kb, name, nonce: Date.now() });
    navigate({ level: "docs", kb, notebook: folder });
    openTab("kb");
  };

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const onDocStatusChange = useCallback((status: DocStatus) => {
    setDocStatus(status);
  }, []);

  const reloadKbs = useCallback(async () => {
    const items = await api.kbList();
    setKbs(items);
    setSelection((prev) =>
      reconcile(
        prev,
        items.map((i) => i.name),
      ),
    );
    refresh();
  }, [refresh]);

  useEffect(() => {
    reloadKbs().catch(() => setConnected(false));
  }, [reloadKbs]);

  useEffect(() => {
    localStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
  }, [selection]);

  const setPageKb = (page: Page, name: string) =>
    setSelection((prev) => ({ ...prev, [page]: name }));

  const navigate = (next: KbLocation) => {
    if (next.kb) {
      setSelection((prev) =>
        prev.kb === next.kb ? prev : { ...prev, kb: next.kb },
      );
    }
    setNav((prev) => {
      const cur = prev.stack[prev.index];
      if (
        cur &&
        cur.level === next.level &&
        cur.kb === next.kb &&
        cur.notebook === next.notebook
      ) {
        return prev;
      }
      const stack = [...prev.stack.slice(0, prev.index + 1), next];
      return { stack, index: stack.length - 1 };
    });
  };

  const moveNav = (delta: number) => {
    const nextIndex = nav.index + delta;
    const target = nav.stack[nextIndex];
    if (!target) return;
    if (target.kb) {
      setSelection((prev) =>
        prev.kb === target.kb ? prev : { ...prev, kb: target.kb },
      );
    }
    setNav((prev) => ({ ...prev, index: nextIndex }));
  };

  // 知识库列表对账（首次加载/删除）后，若当前层级记录的知识库失效则同步为选中库
  useEffect(() => {
    if (!selection.kb) return;
    setNav((prev) => {
      const cur = prev.stack[prev.index];
      if (!cur || cur.kb === selection.kb) return prev;
      const stack = [...prev.stack];
      stack[prev.index] = { ...cur, kb: selection.kb };
      return { ...prev, stack };
    });
  }, [selection.kb]);

  const handleKbRenamed = async (from: string, to: string) => {
    setSelection((prev) => ({
      kb: prev.kb === from ? to : prev.kb,
      ingest: prev.ingest === from ? to : prev.ingest,
      chat: prev.chat === from ? to : prev.chat,
    }));
    setNav((prev) => ({
      ...prev,
      stack: prev.stack.map((loc) =>
        loc.kb === from ? { ...loc, kb: to } : loc,
      ),
    }));
    await reloadKbs();
  };

  // 知识库页（含文档视图）显示状态栏：进入该页时/数据变更后拉取统计，并低频轮询反映后端连接状态
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey 用于触发数据变更后的重新拉取
  useEffect(() => {
    if (tab !== "kb" || !selection.kb) return;
    let alive = true;
    const load = () => {
      api
        .stats(selection.kb)
        .then((s) => {
          if (!alive) return;
          setStats(s);
          setConnected(true);
        })
        .catch(() => {
          if (alive) setConnected(false);
        });
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [refreshKey, tab, selection.kb]);

  return (
    <TooltipProvider>
      <div className="app-shell h-screen flex flex-col">
        {/* 深色抬头：与侧边栏同色无缝衔接，窗口按钮由 Electron titleBarOverlay 绘制 */}
        <header className="chrome-dark chrome-titlebar h-8 shrink-0 bg-background text-sm text-foreground flex items-center px-3 select-none">
          Minerva
        </header>

        <div className="flex-1 min-h-0 flex">
          {/* 左侧固定窄栏：深色与抬头同色，图标在上、文字在下，设置仅图标固定在底部 */}
          <aside className="chrome-dark w-14 shrink-0 bg-background text-muted-foreground flex flex-col">
            <nav className="flex-1 p-1.5 space-y-2">
              {TABS.map((t) => {
                const Icon = t.icon;
                return (
                  <Tooltip key={t.id}>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        onClick={() => openTab(t.id)}
                        aria-label={t.label}
                        aria-current={tab === t.id ? "page" : undefined}
                        className={`w-full h-auto flex flex-col items-center gap-1 px-1 py-2 rounded-lg ${
                          tab === t.id
                            ? "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary"
                            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                        }`}
                      >
                        <Icon className="size-4.5" />
                        <span className="text-[10px] leading-tight whitespace-nowrap">
                          {t.label}
                        </span>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="right">{t.label}</TooltipContent>
                  </Tooltip>
                );
              })}
            </nav>

            <div className="p-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    onClick={() => openTab("settings")}
                    aria-label="设置"
                    aria-current={tab === "settings" ? "page" : undefined}
                    className={`w-full h-auto flex items-center justify-center px-1 py-2 rounded-lg ${
                      tab === "settings"
                        ? "bg-primary/20 text-primary hover:bg-primary/25 hover:text-primary"
                        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                    }`}
                  >
                    <Settings className="size-4.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">设置</TooltipContent>
              </Tooltip>
            </div>
          </aside>

          {/* 右侧：主内容 + 知识库页统一底部状态栏；左上角倒角露出深色抬头/侧栏底色 */}
          <div className="flex-1 min-w-0 flex flex-col rounded-tl-xl overflow-hidden bg-background">
            {tab === "chat" ? (
              <main className="flex-1 min-h-0 overflow-hidden bg-background">
                <Chat
                  kbs={kbs}
                  kb={selection.chat}
                  onKbChange={(name) => setPageKb("chat", name)}
                  onEval={(e) => setLastEval({ ...e, kb: selection.chat })}
                  onOpenSettings={() => openTab("settings")}
                  onShowEval={() => openTab("eval")}
                  onOpenDocInKb={openDocInKb}
                />
              </main>
            ) : tab === "kb" ? (
              <main className="flex-1 min-h-0 overflow-hidden bg-background">
                <KnowledgeBase
                  key={selection.kb}
                  kbs={kbs}
                  kb={selection.kb}
                  onKbChange={(name) => setPageKb("kb", name)}
                  level={location.level}
                  notebook={location.notebook}
                  canBack={nav.index > 0}
                  canForward={nav.index < nav.stack.length - 1}
                  onBack={() => moveNav(-1)}
                  onForward={() => moveNav(1)}
                  onNavigate={navigate}
                  refreshKey={refreshKey}
                  onChanged={refresh}
                  onKbCreated={reloadKbs}
                  onKbRenamed={handleKbRenamed}
                  onKbDeleted={reloadKbs}
                  onDocStatusChange={onDocStatusChange}
                  initialDoc={
                    pendingDoc && pendingDoc.kb === selection.kb
                      ? { name: pendingDoc.name, nonce: pendingDoc.nonce }
                      : null
                  }
                />
              </main>
            ) : tab === "settings" ? (
              <main className="flex-1 min-h-0 overflow-hidden bg-background">
                <SettingsPanel
                  onConfigChanged={refresh}
                  onBack={() => openTab(lastMainTab.current)}
                />
              </main>
            ) : (
              <main className="flex-1 min-h-0 p-8 overflow-auto bg-background">
                <div className="max-w-4xl mx-auto">
                  {tab === "ingest" && (
                    <UrlIngest
                      kbs={kbs}
                      kb={selection.ingest}
                      onKbChange={(name) => setPageKb("ingest", name)}
                      onIngested={refresh}
                    />
                  )}
                  {tab === "eval" && <EvalPanel lastEval={lastEval} />}
                </div>
              </main>
            )}

            {tab === "kb" && (
              <footer className="h-9 shrink-0 bg-background text-xs text-muted-foreground flex items-center justify-between gap-4 px-4 border-t border-border">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    title={selection.kb}
                    className="inline-flex items-center gap-1.5 min-w-0 max-w-[240px]"
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full shrink-0",
                        connected ? "bg-emerald-500" : "bg-slate-400",
                      )}
                    />
                    <span className="truncate font-semibold text-foreground/80">
                      {selection.kb || "无知识库"}
                    </span>
                  </span>
                  <span className="whitespace-nowrap">
                    文档 {stats?.documents ?? "—"} · 片段 {stats?.chunks ?? "—"}{" "}
                    · 维度 {stats?.dimension ?? "—"}
                  </span>
                </div>
                {location.level === "docs" && docStatus && (
                  <div className="flex items-center gap-3 min-w-0 flex-1 justify-end overflow-hidden">
                    {docStatus.fetchedAt && (
                      <span className="whitespace-nowrap shrink-0">
                        {formatDate(docStatus.fetchedAt)}{" "}
                        {docStatus.folder === "资料" ? "抓取" : "创建"}
                      </span>
                    )}
                    {docStatus.url && (
                      <a
                        href={docStatus.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        title={docStatus.url}
                        className="text-primary hover:underline inline-flex items-center gap-1 min-w-0 max-w-[220px]"
                      >
                        <span className="truncate">{docStatus.url}</span>
                        <ExternalLink className="size-3 shrink-0" />
                      </a>
                    )}
                    {docStatus.syncMode && (
                      <span className="whitespace-nowrap shrink-0">
                        同步：
                        {docStatus.syncMode === "auto"
                          ? "保存即自动入库"
                          : "手动入库"}
                      </span>
                    )}
                    {docStatus.dirty && (
                      <span className="text-amber-600 whitespace-nowrap shrink-0">
                        未保存修改，切换焦点后自动保存
                      </span>
                    )}
                    <span
                      className={cn(
                        "truncate",
                        docStatus.tone === "error"
                          ? "text-destructive"
                          : docStatus.tone === "notice"
                            ? "text-emerald-700"
                            : "text-muted-foreground",
                      )}
                    >
                      {docStatus.message}
                    </span>
                    <span className="text-muted-foreground shrink-0">
                      {docStatus.chars} 个字
                    </span>
                  </div>
                )}
              </footer>
            )}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
