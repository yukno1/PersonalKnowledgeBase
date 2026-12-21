/**
 * Embedding 提供者工厂：按配置选择具体实现的统一入口。
 * 上游只拿到 EmbeddingProvider 接口，不关心向量怎么算出来的。
 */
import type { AppConfig, EmbeddingProvider } from "../types";
import { createLocalProvider } from "./local";
import { createCloudProvider } from "./cloud";
import { createOllamaProvider } from "./ollama";
import { createOnnxProvider } from "./onnx";

export function createEmbeddingProvider(config: AppConfig): EmbeddingProvider {
  switch (config.embedding.provider) {
    case "cloud":
      return createCloudProvider(config.embedding);
    case "ollama":
      return createOllamaProvider(config.embedding);
    case "onnx":
      return createOnnxProvider(config.embedding);
    case "local":
    default:
      return createLocalProvider(config.embedding.dimension);
  }
}

export { createLocalProvider, createCloudProvider, createOllamaProvider, createOnnxProvider };
