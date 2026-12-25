import { Download } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/mainview/components/ui/alert";
import { Button } from "@/mainview/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/mainview/components/ui/card";
import { Input } from "@/mainview/components/ui/input";
import type { KnowledgeBaseInfo } from "../../shared/types";
import { api } from "../api";
import KbSelect from "./kb/KbSelect";

export default function UrlIngest({
  kbs,
  kb,
  onKbChange,
  onIngested,
}: {
  kbs: KnowledgeBaseInfo[];
  kb: string;
  onKbChange: (name: string) => void;
  onIngested: () => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleIngest() {
    if (!url.trim() || !kb) return;
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const res = await api.ingest(url.trim(), kb);
      setResult(
        `入库成功：《${res.title}》— ${res.chunks} 个片段` +
          (res.docFile ? `；Markdown 已保存到 data/kbs/${kb}/docs/${res.docFile}` : ""),
      );
      onIngested();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>抓取入库</CardTitle>
        <CardDescription>
          输入静态网页 URL，抓取正文 → 分块 → 向量化 → 存入知识库
        </CardDescription>
      </CardHeader>
        <CardContent>
          <div className="mb-4 flex items-center gap-2">
            <span className="text-xs text-muted-foreground">目标知识库</span>
            <KbSelect kbs={kbs} value={kb} onChange={onKbChange} />
          </div>
          <div className="flex gap-2">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void handleIngest()}
            placeholder={kb ? "https://example.com/article" : "请先在「知识库」页新建知识库"}
            disabled={!kb}
            className="flex-1"
          />
          <Button
            onClick={() => void handleIngest()}
            disabled={!kb || busy || !url.trim()}
          >
            <Download />
            {busy ? "抓取中…" : "抓取并入库"}
          </Button>
        </div>
        {result && (
          <Alert className="mt-4 border-emerald-200 bg-emerald-50 text-emerald-800">
            <AlertDescription>{result}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive" className="mt-4">
            <AlertDescription>失败：{error}</AlertDescription>
          </Alert>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          仅抓取静态渲染页面；会遵守 robots.txt 并限速。动态 JS 页面暂不支持。
        </p>
      </CardContent>
    </Card>
  );
}
