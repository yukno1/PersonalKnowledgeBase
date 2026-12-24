import { useState } from "react";
import Card from "./Card";
import { api } from "../api";

export default function UrlIngest({ onIngested }: { onIngested: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleIngest() {
    if (!url.trim()) return;
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const res = await api.ingest(url.trim());
      setResult(
        `入库成功：《${res.title}》— ${res.chunks} 个片段` +
          (res.docFile ? `；Markdown 已保存到 data/docs/${res.docFile}` : ""),
      );
      onIngested();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="抓取入库" subtitle="输入静态网页 URL，抓取正文 → 分块 → 向量化 → 存入知识库">
      <div className="flex gap-2">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleIngest()}
          placeholder="https://example.com/article"
          className="flex-1 border border-slate-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
        />
        <button
          onClick={handleIngest}
          disabled={busy || !url.trim()}
          className="bg-indigo-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy ? "抓取中…" : "抓取并入库"}
        </button>
      </div>
      {result && <p className="mt-4 text-sm text-green-700 bg-green-50 rounded-lg px-4 py-3">{result}</p>}
      {error && <p className="mt-4 text-sm text-red-700 bg-red-50 rounded-lg px-4 py-3">失败：{error}</p>}
      <p className="mt-4 text-xs text-slate-400">
        仅抓取静态渲染页面；会遵守 robots.txt 并限速。动态 JS 页面暂不支持。
      </p>
    </Card>
  );
}
