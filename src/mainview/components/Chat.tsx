import { Send } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/mainview/components/ui/alert";
import { Badge } from "@/mainview/components/ui/badge";
import { Button } from "@/mainview/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/mainview/components/ui/card";
import { Input } from "@/mainview/components/ui/input";
import type { AnswerWithSources, KnowledgeBaseInfo } from "../../shared/types";
import { api } from "../api";
import KbSelect from "./kb/KbSelect";

const SUGGESTIONS = [
  "RAG 相比只用一个大模型有什么优势？",
  "向量检索和关键词检索各有什么特点？",
];

export default function Chat({
  kbs,
  kb,
  onKbChange,
  onEval,
}: {
  kbs: KnowledgeBaseInfo[];
  kb: string;
  onKbChange: (name: string) => void;
  onEval: (e: AnswerWithSources, kb: string) => void;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AnswerWithSources | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAsk(q?: string) {
    const text = (q ?? question).trim();
    if (!text || !kb) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.ask(text, kb);
      setResult(res);
      onEval(res, kb);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>知识问答</CardTitle>
          <CardDescription>
            基于知识库检索相关内容，再交给大模型生成带来源的答案
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex items-center gap-2">
            <span className="text-xs text-muted-foreground">检索知识库</span>
            <KbSelect kbs={kbs} value={kb} onChange={onKbChange} />
          </div>
          <div className="flex gap-2">
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleAsk()}
              placeholder={kb ? "输入你的问题…" : "请先在「知识库」页新建知识库"}
              disabled={!kb}
              className="flex-1"
            />
            <Button
              onClick={() => void handleAsk()}
              disabled={!kb || busy || !question.trim()}
            >
              <Send />
              {busy ? "思考中…" : "提问"}
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <Button
                key={s}
                variant="secondary"
                size="sm"
                disabled={!kb}
                onClick={() => {
                  setQuestion(s);
                  void handleAsk(s);
                }}
                className="rounded-full text-xs font-normal"
              >
                {s}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && (
        <Card>
          <CardHeader>
            <CardTitle>回答</CardTitle>
            <CardDescription>
              共召回 {result.retrieved.length} 个片段 · grounded=
              {result.evaluation?.grounded ?? "—"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="whitespace-pre-wrap text-sm leading-relaxed rounded-lg bg-muted p-4">
              {result.answer}
            </div>
            <div className="mt-5">
              <h3 className="text-sm font-semibold mb-2">引用来源</h3>
              <ul className="space-y-2">
                {result.sources.map((s) => (
                  <li
                    key={s.chunkId}
                    className="border border-border rounded-lg p-3 text-sm"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="font-bold">
                        [{s.index}]
                      </Badge>
                      <span className="font-medium">{s.title}</span>
                    </div>
                    <p className="text-muted-foreground text-xs mt-2 line-clamp-2">
                      {s.text}
                    </p>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-primary hover:underline mt-1 inline-block"
                    >
                      {s.url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
