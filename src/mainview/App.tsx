import {
  ChartNoAxesCombined,
  Database,
  Download,
  FileText,
  MessageSquareText,
  Settings,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/mainview/components/ui/badge";
import { Button } from "@/mainview/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/mainview/components/ui/tooltip";
import type { AnswerWithSources, StoreStats } from "../shared/types";
import { api } from "./api";
import Chat from "./components/Chat";
import DocsPanel from "./components/DocsPanel";
import EvalPanel from "./components/EvalPanel";
import KnowledgeBase from "./components/KnowledgeBase";
import SettingsPanel from "./components/Settings";
import UrlIngest from "./components/UrlIngest";

type Tab = "ingest" | "kb" | "docs" | "chat" | "eval" | "settings";

// 「设置」固定在侧边栏底部，底部状态栏只在知识库页显示
const TABS: Array<{
  id: Exclude<Tab, "settings">;
  label: string;
  icon: typeof MessageSquareText;
}> = [
  { id: "chat", label: "问答", icon: MessageSquareText },
  { id: "kb", label: "知识库", icon: Database },
  { id: "docs", label: "文档", icon: FileText },
  { id: "ingest", label: "抓取入库", icon: Download },
  { id: "eval", label: "评估", icon: ChartNoAxesCombined },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("chat");
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastEval, setLastEval] = useState<AnswerWithSources | null>(null);
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [connected, setConnected] = useState(false);

  const refresh = () => setRefreshKey((k) => k + 1);

  // 状态栏只在知识库页显示：进入该页时/数据变更后拉取统计，并低频轮询反映后端连接状态
  useEffect(() => {
    if (tab !== "kb") return;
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
  }, [refreshKey, tab]);

  return (
    <TooltipProvider>
      <div className="app-shell h-screen flex flex-col">
        {/* 深色抬头：与侧边栏同色无缝衔接，右侧系统窗口按钮由 Electron titleBarOverlay 绘制 */}
        <header className="chrome-dark h-8 shrink-0 bg-background text-sm text-foreground flex items-center px-3 select-none">
          RAG 学习工作台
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
                        onClick={() => setTab(t.id)}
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
                    onClick={() => setTab("settings")}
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

          {/* 右侧：主内容 + 知识库页底部状态栏；左上角倒角露出深色抬头/侧栏底色 */}
          <div className="flex-1 min-w-0 flex flex-col rounded-tl-xl overflow-hidden bg-background">
            {tab === "docs" ? (
              <main className="flex-1 min-h-0 overflow-hidden bg-background">
                <DocsPanel refreshKey={refreshKey} onChanged={refresh} />
              </main>
            ) : (
              <main className="flex-1 min-h-0 p-8 overflow-auto bg-background">
                <div className="max-w-4xl mx-auto">
                  {tab === "ingest" && <UrlIngest onIngested={refresh} />}
                  {tab === "kb" && (
                    <KnowledgeBase
                      refreshKey={refreshKey}
                      onChanged={refresh}
                    />
                  )}
                  {tab === "chat" && <Chat onEval={(e) => setLastEval(e)} />}
                  {tab === "eval" && <EvalPanel lastEval={lastEval} />}
                  {tab === "settings" && (
                    <SettingsPanel onConfigChanged={refresh} />
                  )}
                </div>
              </main>
            )}

            {tab === "kb" && (
              <footer className="h-9 shrink-0 bg-background text-xs text-muted-foreground flex items-center justify-between px-4 border-t border-border">
                <Badge
                  variant="outline"
                  className="gap-1.5 font-normal text-muted-foreground"
                >
                  <span
                    className={`size-2 rounded-full ${connected ? "bg-emerald-500" : "bg-slate-400"}`}
                  />
                  {connected ? "已连接" : "未连接"}
                </Badge>
                <span>
                  文档 {stats?.documents ?? "—"} · 片段 {stats?.chunks ?? "—"} ·
                  维度 {stats?.dimension ?? "—"}
                </span>
              </footer>
            )}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
