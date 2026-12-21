import { useEffect, useState } from "react";
import UrlIngest from "./components/UrlIngest";
import KnowledgeBase from "./components/KnowledgeBase";
import Chat from "./components/Chat";
import EvalPanel from "./components/EvalPanel";
import Compare from "./components/Compare";
import Settings from "./components/Settings";
import { api } from "./api";
import type { AnswerWithSources, StoreStats } from "../shared/types";

type Tab = "ingest" | "kb" | "chat" | "eval" | "compare" | "settings";

// 「设置」入口已移到底部状态栏，侧边栏只保留功能导航
const TABS: Array<{ id: Exclude<Tab, "settings">; label: string; icon: string }> = [
  { id: "ingest", label: "抓取入库", icon: "⬇" },
  { id: "kb", label: "知识库", icon: "▤" },
  { id: "chat", label: "问答", icon: "✦" },
  { id: "eval", label: "评估", icon: "◎" },
  { id: "compare", label: "对比实验", icon: "⇄" },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("chat");
  const [collapsed, setCollapsed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastEval, setLastEval] = useState<AnswerWithSources | null>(null);
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [connected, setConnected] = useState(false);

  const refresh = () => setRefreshKey((k) => k + 1);

  // 状态栏：挂载时/数据变更后拉取统计，并低频轮询反映后端连接状态
  useEffect(() => {
    let alive = true;
    const load = () => {
      api.stats()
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
      {/* 上部：侧边栏 + 主内容（原生标题栏由 Electron 提供，不属于页面） */}
      <div className="flex-1 flex min-h-0">
        {/* 侧边栏：可折叠切换宽度 */}
        <aside
          className={`${
            collapsed ? "w-16" : "w-56"
          } shrink-0 bg-slate-900 text-slate-200 flex flex-col transition-[width] duration-200`}
        >
          <div
            className={`${
              collapsed ? "px-2 py-5 justify-center" : "px-5 py-6 justify-between"
            } border-b border-slate-800 flex items-center`}
          >
            {collapsed ? (
              <button
                onClick={() => setCollapsed((c) => !c)}
                title="展开侧边栏"
                className="text-slate-300 hover:text-white hover:bg-slate-800 rounded px-2 py-1 text-lg"
              >
                »
              </button>
            ) : (
              <>
                <div>
                  <div className="text-lg font-bold text-white">RAG 学习工作台</div>
                  <div className="text-xs text-slate-400 mt-1">手写链路 · 原理优先</div>
                </div>
                <button
                  onClick={() => setCollapsed((c) => !c)}
                  title="折叠侧边栏"
                  className="text-slate-400 hover:text-white hover:bg-slate-800 rounded px-2 py-1 text-sm"
                >
                  «
                </button>
              </>
            )}
          </div>
          <nav className="flex-1 p-3 space-y-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                title={collapsed ? t.label : undefined}
                className={`w-full flex items-center ${
                  collapsed ? "justify-center" : "gap-3"
                } px-3 py-2.5 rounded-lg text-sm text-left transition-colors ${
                  tab === t.id ? "bg-indigo-600 text-white" : "hover:bg-slate-800"
                }`}
              >
                <span className="text-base w-5 text-center">{t.icon}</span>
                {!collapsed && t.label}
              </button>
            ))}
          </nav>
        </aside>

        {/* 主内容 */}
        <main className="flex-1 min-w-0 p-8 overflow-auto">
          <div className="max-w-4xl mx-auto">
            {tab === "ingest" && <UrlIngest onIngested={refresh} />}
            {tab === "kb" && <KnowledgeBase refreshKey={refreshKey} onChanged={refresh} />}
            {tab === "chat" && <Chat onEval={(e) => setLastEval(e)} />}
            {tab === "eval" && <EvalPanel lastEval={lastEval} />}
            {tab === "compare" && <Compare />}
            {tab === "settings" && <Settings onConfigChanged={refresh} />}
          </div>
        </main>
      </div>

      {/* 底部状态栏：设置入口 + 连接状态 + 知识库统计 */}
      <footer className="h-9 shrink-0 bg-slate-900 text-slate-400 flex items-center justify-between px-3 text-xs border-t border-slate-800">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setTab("settings")}
            title="设置"
            className={`flex items-center gap-1 rounded px-2 py-1 transition-colors ${
              tab === "settings" ? "bg-indigo-600 text-white" : "hover:bg-slate-800 hover:text-white"
            }`}
          >
            <span className="text-sm">⚙</span>
            设置
          </button>
          <span className="flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-slate-500"}`} />
            {connected ? "已连接" : "未连接"}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span>
            文档 {stats?.documents ?? "—"} · 片段 {stats?.chunks ?? "—"} · 维度 {stats?.dimension ?? "—"}
          </span>
        </div>
      </footer>
    </div>
  );
}
