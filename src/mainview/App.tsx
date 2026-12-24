import { useEffect, useState } from "react";
import UrlIngest from "./components/UrlIngest";
import KnowledgeBase from "./components/KnowledgeBase";
import DocsPanel from "./components/DocsPanel";
import Chat from "./components/Chat";
import EvalPanel from "./components/EvalPanel";
import Settings from "./components/Settings";
import { api } from "./api";
import type { AnswerWithSources, StoreStats } from "../shared/types";

type Tab = "ingest" | "kb" | "docs" | "chat" | "eval" | "settings";

// 「设置」固定在侧边栏底部，底部状态栏只属于右侧主区域
const TABS: Array<{
  id: Exclude<Tab, "settings">;
  label: string;
  icon: string;
}> = [
  { id: "ingest", label: "抓取入库", icon: "⬇" },
  { id: "kb", label: "知识库", icon: "▤" },
  { id: "docs", label: "文档", icon: "✎" },
  { id: "chat", label: "问答", icon: "✦" },
  { id: "eval", label: "评估", icon: "◎" },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("chat");
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastEval, setLastEval] = useState<AnswerWithSources | null>(null);
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [connected, setConnected] = useState(false);

  const refresh = () => setRefreshKey((k) => k + 1);

  // 状态栏：挂载时/数据变更后拉取统计，并低频轮询反映后端连接状态
  useEffect(() => {
    let alive = true;
    const load = () => {
      api
        .stats()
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
  }, [refreshKey]);

  return (
    <div className="h-screen flex flex-col">
      {/* 深色抬头：与侧边栏同色无缝衔接，右侧系统窗口按钮由 Electron titleBarOverlay 绘制 */}
      <header className="h-8 shrink-0 bg-[#202020] text-slate-200 flex items-center px-3 text-xs select-none">
        RAG 学习工作台
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* 左侧固定窄栏：深色与抬头同色，图标在上、文字在下，设置仅图标固定在底部 */}
        <aside className="w-14 shrink-0 bg-[#202020] text-slate-400 flex flex-col">
          <nav className="flex-1 p-1.5 space-y-2">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                title={t.label}
                className={`w-full flex flex-col items-center gap-1 px-1 py-2 rounded-lg transition-colors ${
                  tab === t.id
                    ? "bg-indigo-500/25 text-indigo-300"
                    : "text-slate-400 hover:bg-white/10 hover:text-white"
                }`}
              >
                <span className="text-lg leading-none">{t.icon}</span>
                <span className="text-[10px] leading-tight whitespace-nowrap">
                  {t.label}
                </span>
              </button>
            ))}
          </nav>

          <div className="p-1.5">
            <button
              onClick={() => setTab("settings")}
              title="设置"
              className={`w-full flex items-center justify-center px-1 py-2 rounded-lg transition-colors ${
                tab === "settings"
                  ? "bg-indigo-500/25 text-indigo-300"
                  : "text-slate-400 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="text-lg leading-none">⚙</span>
            </button>
          </div>
        </aside>

        {/* 右侧：主内容 + 仅属于主区域底部的状态栏（同白色） */}
        <div className="flex-1 min-w-0 flex flex-col">
          <main className="flex-1 min-h-0 p-8 overflow-auto bg-white">
            <div className="max-w-4xl mx-auto">
              {tab === "ingest" && <UrlIngest onIngested={refresh} />}
              {tab === "kb" && (
                <KnowledgeBase refreshKey={refreshKey} onChanged={refresh} />
              )}
              {tab === "docs" && <DocsPanel refreshKey={refreshKey} onChanged={refresh} />}
              {tab === "chat" && <Chat onEval={(e) => setLastEval(e)} />}
              {tab === "eval" && <EvalPanel lastEval={lastEval} />}
              {tab === "settings" && <Settings onConfigChanged={refresh} />}
            </div>
          </main>

          <footer className="h-9 shrink-0 bg-white text-slate-500 flex items-center justify-between px-4 text-xs border-t border-slate-200">
            <span className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-slate-500"}`}
              />
              {connected ? "已连接" : "未连接"}
            </span>
            <span>
              文档 {stats?.documents ?? "—"} · 片段 {stats?.chunks ?? "—"} · 维度{" "}
              {stats?.dimension ?? "—"}
            </span>
          </footer>
        </div>
      </div>
    </div>
  );
}
