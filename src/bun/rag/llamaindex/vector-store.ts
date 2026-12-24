/**
 * LlamaIndex BaseVectorStore 桥接：让 LlamaIndex 的索引读写落到项目唯一可插拔的 VectorStore。
 *
 * 这样 Orama（及未来手写 bun:sqlite）仍是单份事实来源，切换 engine 不需要重建索引。
 * storesText=true 表示节点正文由底层 VectorStore 保存，LlamaIndex 不必另存 docStore。
 */
import {
  BaseVectorStore,
  MetadataMode,
  TextNode,
  VectorStoreQueryMode,
} from "llamaindex";
import type { BaseEmbedding, BaseNode, VectorStoreQuery, VectorStoreQueryResult } from "llamaindex";
import type { SearchHit, StoredChunk, VectorStore } from "../types";

export class LlamaIndexVectorStoreBridge extends BaseVectorStore<VectorStore> {
  storesText = true;

  constructor(
    private readonly store: VectorStore,
    embedModel: BaseEmbedding,
  ) {
    super({ embedModel });
  }

  client(): VectorStore {
    return this.store;
  }

  async add(nodes: BaseNode[]): Promise<string[]> {
    const chunks: StoredChunk[] = [];
    for (const node of nodes) {
      if (!(node instanceof TextNode)) {
        throw new Error(`[llamaindex] 不支持的节点类型：${node.constructor.name}`);
      }
      const embedding = node.embedding;
      if (!embedding || embedding.length === 0) {
        throw new Error(`[llamaindex] 节点 ${node.id_} 缺少 embedding，无法入库`);
      }
      const meta = node.metadata ?? {};
      chunks.push({
        id: node.id_,
        documentId: typeof meta.documentId === "string" ? meta.documentId : node.id_,
        index: typeof meta.index === "number" ? meta.index : 0,
        text: node.getContent(MetadataMode.NONE),
        url: typeof meta.url === "string" ? meta.url : "",
        title: typeof meta.title === "string" ? meta.title : "",
        embedding,
      });
    }
    await this.store.upsert(chunks);
    return chunks.map((c) => c.id);
  }

  async delete(refDocId: string): Promise<void> {
    await this.store.deleteByDocument(refDocId);
  }

  async query(query: VectorStoreQuery): Promise<VectorStoreQueryResult> {
    // 混合检索走项目手写 RRF（retrieve/hybrid.ts），不在这里静默降级
    if (query.mode === VectorStoreQueryMode.HYBRID || query.mode === VectorStoreQueryMode.SEMANTIC_HYBRID) {
      throw new Error("[llamaindex] HYBRID 模式未实现：本项目混合检索由 retrieve/hybrid.ts 的手写 RRF 负责");
    }
    const k = Math.max(1, query.similarityTopK);
    const hits: SearchHit[] = query.queryEmbedding
      ? await this.store.vectorSearch(query.queryEmbedding, k)
      : await this.store.fullTextSearch(query.queryStr ?? "", k);

    return {
      nodes: hits.map(
        (hit) =>
          new TextNode({
            id_: hit.chunkId,
            text: hit.text,
            metadata: {
              documentId: hit.documentId,
              index: hit.index,
              url: hit.url,
              title: hit.title,
            },
          }),
      ),
      similarities: hits.map((hit) => hit.score),
      ids: hits.map((hit) => hit.chunkId),
    };
  }
}
