import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/mainview/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/mainview/components/ui/alert-dialog";
import { Button } from "@/mainview/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/mainview/components/ui/card";
import type { Chunk, StoreStats } from "../../shared/types";
import { api } from "../api";

export default function KnowledgeBase({
  refreshKey,
  onChanged,
}: {
  refreshKey: number;
  onChanged: () => void;
}) {
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [rebuildOpen, setRebuildOpen] = useState(false);

  useEffect(() => {
    api
      .stats()
      .then(setStats)
      .catch((e) => setError(e.message));
    api
      .chunks()
      .then(setChunks)
      .catch((e) => setError(e.message));
  }, [refreshKey]);

  async function handleRebuild() {
    await api.rebuild();
    onChanged();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>知识库概览</CardTitle>
          <CardDescription>当前索引的统计信息</CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="grid grid-cols-3 gap-4">
            <Stat label="文档数" value={stats?.documents ?? "—"} />
            <Stat label="片段数" value={stats?.chunks ?? "—"} />
            <Stat label="向量维度" value={stats?.dimension ?? "—"} />
          </div>
          <Button
            variant="outline"
            onClick={() => setRebuildOpen(true)}
            className="mt-5 text-destructive hover:text-destructive"
          >
            <Trash2 />
            清空索引
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>已入库片段</CardTitle>
          <CardDescription>
            浏览分块结果，理解文本是怎么被切分的
          </CardDescription>
        </CardHeader>
        <CardContent>
          {chunks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              知识库为空，请先在「抓取入库」添加内容。
            </p>
          ) : (
            <ul className="space-y-3">
              {chunks.map((c) => (
                <li key={c.id} className="border border-border rounded-lg p-4">
                  <div className="flex justify-between items-center text-xs text-muted-foreground mb-2">
                    <span className="font-medium text-foreground">
                      {c.title}
                    </span>
                    <span>
                      #{c.index} · {c.text.length} 字
                    </span>
                  </div>
                  <p className="text-sm text-foreground/80 whitespace-pre-wrap line-clamp-3">
                    {c.text}
                  </p>
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-primary hover:underline mt-2 inline-block"
                  >
                    {c.url}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={rebuildOpen} onOpenChange={setRebuildOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清空整个知识库索引？</AlertDialogTitle>
            <AlertDialogDescription>
              此操作不可撤销，所有已入库片段与向量索引都会被删除；data/docs 中的
              Markdown 文件不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void handleRebuild()}
            >
              清空索引
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-muted rounded-lg p-4 text-center">
      <div className="text-2xl font-bold text-primary">{value}</div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
