import {
  ChartNoAxesCombined,
  Database,
  Quote,
  Search,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/mainview/components/ui/alert";
import { Button } from "@/mainview/components/ui/button";
import type {
  AnswerWithSources,
  AppConfig,
  KnowledgeBaseInfo,
} from "../../shared/types";
import { api } from "../api";
import ChatComposer from "./chat/ChatComposer";
import ChatMessageView from "./chat/ChatMessageView";
import ChatSidebar from "./chat/ChatSidebar";
import {
  createSession,
  loadSessions,
  makeId,
  makeTitle,
  patchMessage,
  saveSessions,
  upsertStep,
} from "./chat/state";
import { QUICK_ACTIONS, type ChatMessageItem, type ChatSession } from "./chat/types";

const ACTION_ICONS = {
  sparkles: Sparkles,
  search: Search,
  quote: Quote,
  chart: ChartNoAxesCombined,
};

/** 现代聊天式问答页：会话历史、流式回答、真实思维链与工具调用轨迹、引用溯源 */
export default function Chat({
  kbs,
  kb,
  onKbChange,
  onEval,
  onOpenSettings,
  onShowEval,
  onOpenDocInKb,
}: {
  kbs: KnowledgeBaseInfo[];
  kb: string;
  onKbChange: (name: string) => void;
  onEval: (e: AnswerWithSources, kb: string) => void;
  onOpenSettings: () => void;
  onShowEval: () => void;
  /** 引用预览弹窗里的"在知识库中打开"：切到知识库页并定位该文档 */
  onOpenDocInKb?: (kb: string, docName: string, folder: string) => void;
}) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const configRef = useRef<AppConfig | null>(null);
  const [sessions, setSessions] = useState<ChatSession[]>(loadSessions);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const active = sessions.find((s) => s.id === activeId) ?? null;
  const messages = active?.messages ?? [];

  useEffect(() => {
    api.config().then(setConfig).catch(() => setConfig(null));
  }, []);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  // 问答页仅允许切换生成模型：写回 /api/config 全局持久化（掩码 key 由服务端沿用磁盘值），
  // 配置落盘后新开对话自动沿用上次选择；llm 变更无需重建索引
  const handleLlmChange = useCallback((llm: AppConfig["llm"]) => {
    const prev = configRef.current;
    if (!prev) return;
    const next = { ...prev, llm };
    configRef.current = next;
    setConfig(next);
    api
      .saveConfig(next)
      .then(setConfig)
      .catch((e) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
  }, []);

  useEffect(() => saveSessions(sessions), [sessions]);

  // 流式输出时跟随底部；用户主动向上翻阅历史时暂停跟随
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && (stickRef.current || busy)) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const handleSend = useCallback(
    async (preset?: string) => {
      const text = (preset ?? question).trim();
      if (!text || !kb || busy) return;
      setQuestion("");
      setError(null);
      stickRef.current = true;
      const sid = activeId ?? makeId();
      const assistantId = makeId();
      const userMsg: ChatMessageItem = {
        id: makeId(),
        role: "user",
        content: text,
        createdAt: Date.now(),
      };
      const assistantMsg: ChatMessageItem = {
        id: assistantId,
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        status: "streaming",
        trace: [],
        sources: [],
        retrieved: [],
      };
      setSessions((prev) => {
        const found = prev.find((s) => s.id === sid);
        if (found) {
          return prev.map((s) =>
            s.id === sid
              ? {
                  ...s,
                  title: s.title === "新对话" ? makeTitle(text) : s.title,
                  updatedAt: Date.now(),
                  messages: [...s.messages, userMsg, assistantMsg],
                }
              : s,
          );
        }
        const session = createSession(kb);
        return [
          {
            ...session,
            id: sid,
            title: makeTitle(text),
            messages: [userMsg, assistantMsg],
          },
          ...prev,
        ];
      });
      setActiveId(sid);
      setBusy(true);

      const updateAssistant = (patch: (m: ChatMessageItem) => Partial<ChatMessageItem>) => {
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== sid
              ? s
              : {
                  ...s,
                  updatedAt: Date.now(),
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, ...patch(m) } : m,
                  ),
                },
          ),
        );
      };

      try {
        const result = await api.askStream(text, kb, {
          onStep: (step) =>
            updateAssistant((m) => ({ trace: upsertStep(m.trace ?? [], step) })),
          onToken: (token) =>
            updateAssistant((m) => ({ content: m.content + token })),
        });
        updateAssistant(() => ({
          content: result.answer,
          trace: result.trace ?? [],
          sources: result.sources,
          retrieved: result.retrieved,
          evaluation: result.evaluation,
          status: "done",
          error: undefined,
        }));
        onEval(result, kb);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        updateAssistant(() => ({ status: "error", error: message }));
        setError(message);
      } finally {
        setBusy(false);
      }
    },
    [activeId, busy, kb, onEval, question],
  );

  function handleNew() {
    setActiveId(null);
    setQuestion("");
    setError(null);
  }

  function handleKbChange(name: string) {
    onKbChange(name);
    // 切换知识库后另起新话题，避免旧会话的来源与当前库不一致
    if (active && active.messages.length > 0) setActiveId(null);
  }

  function handleDelete(id: string) {
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeId === id) setActiveId(null);
  }

  const composer = (
    <ChatComposer
      value={question}
      onChange={setQuestion}
      onSend={() => void handleSend()}
      busy={busy}
      kb={kb}
      kbs={kbs}
      onKbChange={handleKbChange}
      config={config}
      onLlmChange={handleLlmChange}
      onOpenSettings={onOpenSettings}
      variant={messages.length > 0 ? "docked" : "hero"}
    />
  );

  return (
    <div className="h-full min-h-0 flex bg-background">
      <ChatSidebar
        sessions={sessions}
        activeId={activeId ?? ""}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((v) => !v)}
        onNew={handleNew}
        onSelect={setActiveId}
        onDelete={handleDelete}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {messages.length === 0 ? (
          <div className="flex-1 min-h-0 overflow-auto flex flex-col items-center justify-center px-6 py-10">
            <div className="w-full max-w-[680px] flex flex-col items-center">
              <span className="mb-3 rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] font-medium text-emerald-700">
                RAG 学习工作台
              </span>
              <div className="text-[44px] font-black tracking-tight leading-none text-foreground select-none">
                rag<span className="text-primary">copilot</span>
              </div>
              <div className="mt-2 mb-9 text-[11px] tracking-[0.28em] uppercase text-muted-foreground">
                knowledge base assistant
              </div>

              {error && (
                <Alert variant="destructive" className="mb-4 w-full">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {composer}

              <div className="mt-8 grid grid-cols-2 sm:grid-cols-4 gap-3 w-full max-w-[540px]">
                {QUICK_ACTIONS.map((action) => {
                  const Icon = ACTION_ICONS[action.icon];
                  return (
                    <button
                      key={action.label}
                      type="button"
                      disabled={!kb || busy}
                      onClick={() => void handleSend(action.prompt)}
                      className="flex flex-col items-center gap-2 group disabled:opacity-50"
                    >
                      <span className="size-11 rounded-full bg-muted flex items-center justify-center text-foreground/80 transition-colors group-hover:bg-primary/10 group-hover:text-primary">
                        <Icon className="size-4.5" />
                      </span>
                      <span className="text-[11px] text-muted-foreground group-hover:text-foreground">
                        {action.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-6 text-[11px] text-muted-foreground/80 text-center">
                回答基于当前知识库检索，展示完整的 RAG 执行轨迹与引用来源
              </p>
            </div>
          </div>
        ) : (
          <>
            <header className="h-12 shrink-0 px-5 border-b border-border flex items-center gap-2">
              <h1 className="text-sm font-semibold truncate max-w-[45%]">
                {active?.title ?? "新对话"}
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground max-w-[180px]">
                <Database className="size-3 shrink-0" />
                <span className="truncate">{active?.kb || kb}</span>
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <Button variant="ghost" size="sm" onClick={onShowEval} className="h-7 gap-1.5 text-xs">
                  <ChartNoAxesCombined className="size-3.5" />
                  查看评估
                </Button>
              </div>
            </header>

            <div
              ref={scrollRef}
              onScroll={() => {
                const el = scrollRef.current;
                if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
              }}
              className="flex-1 min-h-0 overflow-y-auto"
            >
              <div className="max-w-[780px] mx-auto px-6 py-6 space-y-7">
                {messages.map((m, i) => (
                  <ChatMessageView
                    key={m.id}
                    message={m}
                    kb={active?.kb ?? kb}
                    onOpenDocInKb={onOpenDocInKb}
                    onRetry={
                      m.role === "assistant" && m.status === "error" && i > 0 && messages[i - 1]?.role === "user"
                        ? () => void handleSend(messages[i - 1]!.content)
                        : undefined
                    }
                  />
                ))}
                {error && messages.at(-1)?.status !== "error" && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
              </div>
            </div>

            <div className="shrink-0 px-6 pt-2 pb-4">
              <div className="max-w-[780px] mx-auto space-y-2">
                {composer}
                <p className="text-center text-[10px] text-muted-foreground/80">
                  Enter 发送 · Shift+Enter 换行 · 所有检索与生成步骤均可在回答中展开查看
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
