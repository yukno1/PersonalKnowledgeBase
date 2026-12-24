/**
 * LlamaIndex NodeParser 适配器：复用项目手写的 chunkDocument，让两条引擎的分块结果一致。
 *
 * LlamaIndex Document → 项目 Document → chunkDocument → TextNode[]。
 * TextNode.id_ 沿用项目 Chunk.id（`${documentId}:${index}`），溯源信息放 metadata，
 * 保证 BaseVectorStore 桥接回 VectorStore 时不会丢失 url/title/documentId/index。
 */
import { MetadataMode, NodeParser, TextNode } from "llamaindex";
import type { AppConfig, Document } from "../types";
import { chunkDocument } from "../chunk/chunker";

export class HandwrittenChunkNodeParser extends NodeParser<TextNode[]> {
  constructor(private readonly chunkConfig: AppConfig["chunk"]) {
    super();
  }

  protected parseNodes(documents: TextNode[]): TextNode[] {
    const nodes: TextNode[] = [];
    for (const doc of documents) {
      const meta = doc.metadata ?? {};
      const projectDoc: Document = {
        id: typeof meta.documentId === "string" ? meta.documentId : doc.id_,
        url: typeof meta.url === "string" ? meta.url : "",
        title: typeof meta.title === "string" ? meta.title : "",
        content: doc.getContent(MetadataMode.NONE),
        fetchedAt: typeof meta.fetchedAt === "string" ? meta.fetchedAt : new Date().toISOString(),
        metadata: meta,
      };
      for (const chunk of chunkDocument(projectDoc, this.chunkConfig)) {
        nodes.push(
          new TextNode({
            id_: chunk.id,
            text: chunk.text,
            metadata: {
              documentId: chunk.documentId,
              index: chunk.index,
              url: chunk.url,
              title: chunk.title,
            },
          }),
        );
      }
    }
    return nodes;
  }
}
