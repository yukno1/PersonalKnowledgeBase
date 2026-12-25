/**
 * 引擎分派：应用默认走 LlamaIndex 编排，handwritten 保留原理学习与回退入口。
 *
 * 两条引擎共用同一份 VectorStore（config.store）与同一组共享环节
 * （createHybridRetriever / buildMessages / createLLMProvider / evaluateAnswer），
 * 因此切换 engine 不需要重建索引。
 */
import type { AppConfig } from "./types";
import type { Pipeline, PipelineDeps } from "./pipeline";
import { createPipeline } from "./pipeline";
import { createLlamaIndexPipeline } from "./llamaindex/pipeline";

export function createEnginePipeline(config: AppConfig, deps: PipelineDeps = {}): Pipeline {
  return config.engine === "handwritten" ? createPipeline(config, deps) : createLlamaIndexPipeline(config, deps);
}
