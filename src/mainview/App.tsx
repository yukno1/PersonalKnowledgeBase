import { useState } from "react";
import UrlIngest from "./components/UrlIngest";
import KnowledgeBase from "./components/KnowledgeBase";
import Chat from "./components/Chat";
import EvalPanel from "./components/EvalPanel";
import Settings from "./components/Settings";
import type { AnswerWithSources } from "../shared/types";

type Tab = "ingest" | "kb" | "chat" | "eval" | "settings";

const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "ingest", label: "抓取入库", icon: "⬇" },
  { id: "kb", label: "知识库", icon: "▤" },
  { id: "chat", label: "问答", icon: "✦" },
  { id: "eval", label: "评估", icon: "◎" },
  { id: "settings", label: "设置", icon: "⚙" },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("chat");
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastEval, setLastEval] = useState<AnswerWithSources | null>(null);

  const refresh = () => setRefreshKey((k) => k + 1);

  return (
    <div className="min-h-screen flex">
      {/* 侧边栏 */}
      <aside className="w-56 shrink-0 bg-slate-900 text-slate-200 flex flex-col">
        <div className="px-5 py-6 border-b border-slate-800">
          <div className="text-lg font-bold text-white">RAG 学习工作台</div>
          <div className="text-xs text-slate-400 mt-1">手写链路 · 原理优先</div>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-left transition-colors ${
                tab === t.id ? "bg-indigo-600 text-white" : "hover:bg-slate-800"
              }`}
            >
              <span className="text-base w-5 text-center">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="px-5 py-4 text-xs text-slate-500 border-t border-slate-800">
          Bun + Orama + React
        </div>
      </aside>

      {/* 主内容 */}
      <main className="flex-1 min-w-0 p-8 overflow-auto">
        <div className="max-w-4xl mx-auto">
          {tab === "ingest" && <UrlIngest onIngested={refresh} />}
          {tab === "kb" && <KnowledgeBase refreshKey={refreshKey} onChanged={refresh} />}
          {tab === "chat" && <Chat onEval={(e) => setLastEval(e)} />}
          {tab === "eval" && <EvalPanel lastEval={lastEval} />}
          {tab === "settings" && <Settings onConfigChanged={refresh} />}
        </div>
      </main>
    </div>
  );
}
