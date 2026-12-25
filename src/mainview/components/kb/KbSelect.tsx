import { Database } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/mainview/components/ui/select";
import type { KnowledgeBaseInfo } from "../../../shared/types";

/** 知识库选择器：各页面独立持有选中项，容器负责传入 kbs 与 value */
export default function KbSelect({
  kbs,
  value,
  onChange,
  disabled = false,
}: {
  kbs: KnowledgeBaseInfo[];
  value: string;
  onChange: (name: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      value={value || undefined}
      onValueChange={onChange}
      disabled={disabled || kbs.length === 0}
    >
      <SelectTrigger className="w-[180px]" aria-label="选择知识库">
        <Database className="size-4 mr-1 shrink-0" />
        <SelectValue placeholder="无知识库" />
      </SelectTrigger>
      <SelectContent>
        {kbs.map((kb) => (
          <SelectItem key={kb.name} value={kb.name}>
            {kb.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
