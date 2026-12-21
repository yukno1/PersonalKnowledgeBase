/**
 * 路径工具：所有相对路径都基于项目根目录解析，避免 cwd 变化导致找不到数据文件。
 */
import path from "node:path";
import { existsSync } from "node:fs";

/** 项目根目录：本文件位于 src/bun/rag/，向上三级即为项目根 */
export const PROJECT_ROOT = path.resolve(import.meta.dir, "..", "..", "..");

/** 解析项目内相对路径为绝对路径 */
export function projectPath(relative: string): string {
  return path.join(PROJECT_ROOT, relative);
}

/** 文件是否存在 */
export function fileExists(absolute: string): boolean {
  return existsSync(absolute);
}
