/**
 * 路径工具：所有相对路径都基于项目根目录解析，避免 cwd 变化导致找不到数据文件。
 *
 * 两种运行形态：
 *  - 源码运行（bun run server / electron）：根目录 = 源码文件向上三级。
 *  - 单文件编译（bun build --compile）：import.meta.dir 位于虚拟文件系统
 *    （macOS/Linux 的 /$bunfs/…，Windows 的 B:\~BUN\…），无法定位磁盘上的
 *    data/、dist/、data/models。此时根目录取可执行文件所在目录，
 *    也可用 APP_ROOT 环境变量显式覆盖。
 */
import path from "node:path";
import { existsSync } from "node:fs";

/** import.meta.dir 是否落在 bun --compile 的虚拟文件系统内 */
function isCompiledDir(dir: string): boolean {
  return dir.startsWith("/$bunfs") || /[\\/]~BUN([\\/]|$)/i.test(dir);
}

function resolveProjectRoot(): string {
  const override = process.env.APP_ROOT?.trim();
  if (override) return path.resolve(override);
  if (isCompiledDir(import.meta.dir)) return path.dirname(process.execPath);
  return path.resolve(import.meta.dir, "..", "..", "..");
}

/** 项目根目录：源码运行向上三级；编译产物取可执行文件目录（或 APP_ROOT） */
export const PROJECT_ROOT = resolveProjectRoot();

/** 是否运行在单文件编译产物中 */
export const IS_COMPILED = isCompiledDir(import.meta.dir);

/** 解析项目内相对路径为绝对路径 */
export function projectPath(relative: string): string {
  return path.join(PROJECT_ROOT, relative);
}

/** 文件是否存在 */
export function fileExists(absolute: string): boolean {
  return existsSync(absolute);
}
