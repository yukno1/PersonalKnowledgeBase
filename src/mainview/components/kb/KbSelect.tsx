import { Database } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/mainview/components/ui/select";
import { cn } from "@/mainview/lib/utils";
import type { KnowledgeBaseInfo } from "../../../shared/types";

/** 知识库选择器：各页面独立持有选中项，容器负责传入 kbs 与 value */
export default function KbSelect({
  kbs,
  value,
  onChange,
  disabled = false,
  size = "default",
  className,
  prefix,
  connected,
  position = "item-aligned",
  side,
}: {
  kbs: KnowledgeBaseInfo[];
  value: string;
  onChange: (name: string) => void;
  disabled?: boolean;
  size?: "sm" | "default";
  className?: string;
  /** 触发器内的前置文案，如状态栏中的「已连接」 */
  prefix?: string;
  /** 传入时用连接状态圆点替代数据库图标 */
  connected?: boolean;
  /** 下拉层定位方式：状态栏贴近视口底部时用 popper + top 避免遮挡触发器 */
  position?: "item-aligned" | "popper";
  side?: "top" | "bottom";
}) {
  return (
    <Select
      value={value || undefined}
      onValueChange={onChange}
      disabled={disabled || kbs.length === 0}
    >
      <SelectTrigger
        size={size}
        className={cn("w-[180px]", className)}
        aria-label="选择知识库"
      >
        {connected === undefined ? (
          <Database className="size-4 mr-1 shrink-0" />
        ) : (
          <span
            className={cn(
              "size-2 rounded-full shrink-0 mr-1",
              connected ? "bg-emerald-500" : "bg-slate-400",
            )}
          />
        )}
        {prefix && (
          <>
            <span className="text-muted-foreground">{prefix}</span>
            <span className="h-3 w-px bg-border" />
          </>
        )}
        <SelectValue placeholder="无知识库" />
      </SelectTrigger>
      <SelectContent position={position} side={side} align="start">
        {kbs.map((kb) => (
          <SelectItem key={kb.name} value={kb.name}>
            {kb.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
