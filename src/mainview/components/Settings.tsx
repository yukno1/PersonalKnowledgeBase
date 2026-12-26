import { Check } from "lucide-react";
import { useEffect, useState } from "react";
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
import { Label } from "@/mainview/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/mainview/components/ui/select";
import { Separator } from "@/mainview/components/ui/separator";
import type { AppConfig } from "../../shared/types";
import { api } from "../api";

type Engine = AppConfig["engine"];
type EmbeddingProvider = AppConfig["embedding"]["provider"];
type LlmProvider = AppConfig["llm"]["provider"];
type Store = AppConfig["store"];
type ChunkStrategy = AppConfig["chunk"]["strategy"];
type DocsSyncMode = AppConfig["docs"]["syncMode"];

const ENGINES: readonly Engine[] = ["llamaindex", "handwritten"];
const EMBEDDING_PROVIDERS: readonly EmbeddingProvider[] = [
  "onnx",
  "cloud",
  "ollama",
];
const LLM_PROVIDERS: readonly LlmProvider[] = ["extractive", "cloud", "ollama"];
const STORES: readonly Store[] = ["orama", "sqlite"];
const STRATEGIES: readonly ChunkStrategy[] = ["paragraph", "fixed", "overlap"];
const SYNC_MODES: readonly DocsSyncMode[] = ["manual", "auto"];

export default function Settings({
  onConfigChanged,
}: {
  onConfigChanged: () => void;
}) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .config()
      .then(setConfig)
      .catch((e) => setError(e.message));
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

  if (!config) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>设置</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">加载中…</p>
        </CardContent>
      </Card>
    );
  }

  // 切换 provider 会改变向量空间，须重建索引
  const onnxHint = config.embedding.provider === "onnx";

  return (
    <Card>
      <CardHeader>
        <CardTitle>设置</CardTitle>
        <CardDescription>
          切换引擎、模型与存储实现（所有知识库共用，切换模型/维度需重建各库索引）
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-5">
          <Field label="RAG 引擎">
            <ConfigSelect
              value={config.engine}
              onChange={(v) => patch({ engine: v })}
              options={ENGINES}
            />
          </Field>
          <Field label="Embedding 提供者">
            <ConfigSelect
              value={config.embedding.provider}
              onChange={(v) =>
                patch({ embedding: { ...config.embedding, provider: v } })
              }
              options={EMBEDDING_PROVIDERS}
            />
          </Field>
          <Field label="Embedding 模型">
            <Input
              value={config.embedding.model}
              onChange={(e) =>
                patch({
                  embedding: { ...config.embedding, model: e.target.value },
                })
              }
            />
          </Field>
          <Field label="向量维度">
            <Input
              type="number"
              min={1}
              value={config.embedding.dimension}
              onChange={(e) =>
                patch({
                  embedding: {
                    ...config.embedding,
                    dimension: Math.max(
                      1,
                      Math.floor(Number(e.target.value) || 1),
                    ),
                  },
                })
              }
            />
          </Field>
          <Field label="LLM 提供者">
            <ConfigSelect
              value={config.llm.provider}
              onChange={(v) => patch({ llm: { ...config.llm, provider: v } })}
              options={LLM_PROVIDERS}
            />
          </Field>
          <Field label="存储实现">
            <ConfigSelect
              value={config.store}
              onChange={(v) => patch({ store: v })}
              options={STORES}
            />
          </Field>
          <Field label="分块策略">
            <ConfigSelect
              value={config.chunk.strategy}
              onChange={(v) =>
                patch({ chunk: { ...config.chunk, strategy: v } })
              }
              options={STRATEGIES}
            />
          </Field>
          <Field label="分块大小（字符）">
            <Input
              type="number"
              min={1}
              value={config.chunk.size}
              onChange={(e) =>
                patch({
                  chunk: {
                    ...config.chunk,
                    size: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                  },
                })
              }
            />
          </Field>
          <Field label="Markdown 保存同步方式（manual / auto）">
            <ConfigSelect
              value={config.docs?.syncMode ?? "manual"}
              onChange={(v) => patch({ docs: { syncMode: v } })}
              options={SYNC_MODES}
            />
          </Field>
        </div>

        <Separator className="my-6" />
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>
            两种 RAG 引擎共用每库各自的向量索引与手写 RRF 混合检索，切换 engine
            无需重建索引；handwritten 为原理学习回退入口。
          </p>
          <p>
            Markdown 同步方式：manual
            只保存文件，需在知识库页「文档」视图右侧入库栏将文件加入暂存区并点「入库」才会更新问答；auto
            在保存时自动重新分块并向量化（本地 ONNX 模型下会稍慢）。
          </p>
          {onnxHint && (
            <Alert className="border-emerald-200 bg-emerald-50 text-emerald-800">
              <AlertDescription>
                onnx 使用本地语义模型 bge-small-zh-v1.5（512
                维）。请把模型文件放到
                data/models/Xenova/bge-small-zh-v1.5/（config.json、tokenizer.json、model_qint8.onnx
                或
                onnx/model_quantized.onnx）；首次向量化时懒加载，不联网、不自动下载。
              </AlertDescription>
            </Alert>
          )}
          {config.store === "sqlite" && (
            <Alert className="border-amber-200 bg-amber-50 text-amber-800">
              <AlertDescription>
                sqlite 存储目前是预留骨架（未实现）。请先用 orama，或到
                src/bun/rag/store/sqlite-store.ts 手写实现。
              </AlertDescription>
            </Alert>
          )}
        </div>

        <div className="mt-6 flex items-center gap-3">
          <Button onClick={() => void handleSave()}>保存设置</Button>
          {saved && (
            <span className="text-sm text-emerald-600 inline-flex items-center gap-1">
              <Check className="size-4" /> 已保存
            </span>
          )}
        </div>
        {error && (
          <Alert variant="destructive" className="mt-3">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function ConfigSelect<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly T[];
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
