/**
 * 存储层工厂：按 config.store 选择实现。
 * 这是"未来手写 SQLite 向量库"的切换开关——上游只依赖 VectorStore 接口。
 */
import type { AppConfig, VectorStore } from "../types";
import { createOramaStore } from "./orama-store";
import type { OramaStoreOptions } from "./orama-store";
import { createSqliteStore } from "./sqlite-store";

export function createStore(config: AppConfig, options: OramaStoreOptions = {}): VectorStore {
  switch (config.store) {
    case "sqlite":
      return createSqliteStore(config);
    case "orama":
    default:
      return createOramaStore(config, options);
  }
}

export { createOramaStore, createSqliteStore };
