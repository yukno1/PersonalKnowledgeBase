import { useEffect, useState } from "react";
import Card from "./Card";
import { api } from "../api";
import type { AppConfig } from "../../shared/types";

type EmbeddingProvider = AppConfig["embedding"]["provider"];
type LlmProvider = AppConfig["llm"]["provider"];
type Store = AppConfig["store"];
type ChunkStrategy = AppConfig["chunk"]["strategy"];

const EMBEDDING_PROVIDERS: readonly EmbeddingProvider[] = ["local", "cloud", "ollama"];
const LLM_PROVIDERS: readonly LlmProvider[] = ["extractive", "cloud", "ollama"];
const STORES: readonly Store[] = ["orama", "sqlite"];
const STRATEGIES: readonly ChunkStrategy[] = ["paragraph", "fixed", "overlap"];

export default function Settings({ onConfigChanged }: { onConfigChanged: () => void }) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.config().then(setConfig).catch((e) => setError(e.message));
  }, []);

  function patch(partial: Partial<AppConfig>) {
    setConfig((c) => (c ? { ...c, ...partial } : c));
    setSaved(false);
  }

  async function handleSave() {
    if (!config) return;
    try {
      await api.saveConfig(config);
      setSaved(true);
      setError(null);
      onConfigChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!config) return <Card title="设置"><p className="text-sm text-slate-400">加载中…</p></Card>;

  const dimChanged = config.embedding.provider !== "local";

  return (
    <div className="space-y-6">
      <Card title="设置" subtitle="切换模型与存储实现（切换后需重建索引）">
        <div className="space-y-5">
          <Field label="Embedding 提供者">
            <Select
              value={config.embedding.provider}
              onChange={(v) => patch({ embedding: { ...config.embedding, provider: v } })}
              options={EMBEDDING_PROVIDERS}
            />
          </Field>
          <Field label="Embedding 模型">
            <input
              value={config.embedding.model}
              onChange={(e) => patch({ embedding: { ...config.embedding, model: e.target.value } })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </Field>
          <Field label="向量维度">
            <input
              type="number"
              min={1}
              value={config.embedding.dimension}
              onChange={(e) =>
                patch({ embedding: { ...config.embedding, dimension: Math.max(1, Math.floor(Number(e.target.value) || 1)) } })
              }
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </Field>
          <Field label="LLM 提供者">
            <Select
              value={config.llm.provider}
              onChange={(v) => patch({ llm: { ...config.llm, provider: v } })}
              options={LLM_PROVIDERS}
            />
          </Field>
          <Field label="存储实现">
            <Select value={config.store} onChange={(v) => patch({ store: v })} options={STORES} />
          </Field>
          <Field label="分块策略">
            <Select
              value={config.chunk.strategy}
              onChange={(v) => patch({ chunk: { ...config.chunk, strategy: v } })}
              options={STRATEGIES}
            />
          </Field>
          <Field label="分块大小（字符）">
            <input
              type="number"
              min={1}
              value={config.chunk.size}
              onChange={(e) =>
                patch({ chunk: { ...config.chunk, size: Math.max(1, Math.floor(Number(e.target.value) || 1)) } })
              }
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </Field>
        </div>

        {dimChanged && (
          <p className="mt-5 text-sm text-amber-700 bg-amber-50 rounded-lg px-4 py-3">
            切换到非本地 embedding 后，向量维度会变化，请删除 data/kb.orama 并重新抓取入库。
          </p>
        )}
        {config.store === "sqlite" && (
          <p className="mt-3 text-sm text-amber-700 bg-amber-50 rounded-lg px-4 py-3">
            sqlite 存储目前是预留骨架（未实现）。请先用 orama，或到 src/bun/rag/store/sqlite-store.ts 手写实现。
          </p>
        )}

        <button
          onClick={handleSave}
          className="mt-6 bg-indigo-600 text-white px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-indigo-700"
        >
          保存设置
        </button>
        {saved && <span className="ml-3 text-sm text-green-600">已保存 ✓</span>}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-slate-700 mb-1.5">{label}</span>
      {children}
    </label>
  );
}

function Select<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly T[];
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
    >
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}
