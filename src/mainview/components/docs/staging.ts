import type { DocMeta } from "../../../shared/types";

const STAGED_KEY_PREFIX = "dailyapp.stagedDocs.";

/** 暂存区按知识库隔离持久化，切换库或刷新页面后仍能记住已选文件 */
export function stagedStorageKey(kb: string): string {
  return `${STAGED_KEY_PREFIX}${kb}`;
}

/** 只保留仍存在且尚未入库的暂存项；删除、改名或自动同步后自动清理 */
export function reconcileStaged(staged: string[], list: DocMeta[]): string[] {
  const pending = new Set(list.filter((d) => !d.synced).map((d) => d.name));
  return [...new Set(staged)].filter((name) => pending.has(name));
}

export function readStaged(kb: string): string[] {
  try {
    const raw = localStorage.getItem(stagedStorageKey(kb));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((x): x is string => typeof x === "string"))];
  } catch {
    return [];
  }
}

export function writeStaged(kb: string, staged: string[]): void {
  try {
    localStorage.setItem(stagedStorageKey(kb), JSON.stringify(staged));
  } catch {
    // 本地存储不可用时仅丢失持久化，不影响当次入库
  }
}
