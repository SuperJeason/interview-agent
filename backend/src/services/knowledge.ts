// 知识库服务(设计 4.4):上传 → 分块 → 嵌入 → pgvector 检索
// 检索链路:query 合成 → 两路 embedding → pgvector cosine → 元数据过滤 → 阈值过滤 → build_context
// provider 抽象:内置 pgvector;嵌入不可用时自动降级关键词检索(不阻塞)。
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { knowledgeChunks, knowledgeDocs, type KnowledgeChunkRow } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import { splitText } from './splitter.js';
import { getEmbedder } from './embedder.js';
import { estimateTokens } from '../streaming.js';

export type DocSourceType = 'company' | 'jd' | 'tech' | 'notes';

export interface RetrievedChunk {
  docId: string;
  docName: string;
  chunkIndex: number;
  text: string;
  sourceType: string;
  distance: number; // cosine 距离(越小越近)
}

export interface SearchOptions {
  userId: string;
  query: string;
  topK?: number;
  sourceTypes?: DocSourceType[];
  threshold?: number; // cosine 距离阈值,默认 0.65(≈0.35 相似度,4.4)
}

export interface AddDocumentResult {
  docId: string;
  chunkCount: number;
  embedded: boolean; // false = 降级(未嵌入,关键词检索仍可用)
}

export class KnowledgeBase {
  constructor(private cfg: AppConfig) {}

  // ============ 写入 ============

  async addDocument(input: { userId: string; title: string; sourceType: DocSourceType; rawText: string }): Promise<AddDocumentResult> {
    const pieces = splitText(input.rawText);
    if (pieces.length === 0) throw new Error('文档内容为空');

    const [doc] = await getDb()
      .insert(knowledgeDocs)
      .values({ userId: input.userId, title: input.title, sourceType: input.sourceType, rawText: input.rawText })
      .returning();
    if (!doc) throw new Error('文档写入失败');

    const embedder = await getEmbedder(this.cfg);
    let vectors: number[][] | null = null;
    if (embedder) {
      try {
        vectors = await embedder.embed(pieces.map((p) => p.text));
      } catch (e) {
        console.warn(`[knowledge] 嵌入失败,降级: ${e instanceof Error ? e.message : e}`);
        vectors = null;
      }
    }

    const rows = pieces.map((p, i) => ({
      docId: doc.id,
      chunkIndex: i,
      text: p.text,
      metadataJson: { docName: input.title, chunkIndex: i, title: p.title ?? null },
      embedding: vectors?.[i] ?? null,
    }));
    await getDb().insert(knowledgeChunks).values(rows);
    return { docId: doc.id, chunkCount: rows.length, embedded: vectors !== null };
  }

  async deleteDocument(docId: string, userId: string): Promise<boolean> {
    // 级联删除 chunks(外键 onDelete cascade)
    const [deleted] = await getDb()
      .delete(knowledgeDocs)
      .where(and(eq(knowledgeDocs.id, docId), eq(knowledgeDocs.userId, userId)))
      .returning();
    return deleted !== undefined;
  }

  // ============ 检索 ============

  async search(opts: SearchOptions): Promise<RetrievedChunk[]> {
    const topK = opts.topK ?? 4;
    const threshold = opts.threshold ?? 0.65;
    const embedder = await getEmbedder(this.cfg);

    if (embedder) {
      try {
        const [vec] = await embedder.embed([opts.query.slice(0, 500)]);
        return await this.vectorSearch(opts.userId, vec!, topK, threshold, opts.sourceTypes);
      } catch (e) {
        console.warn(`[knowledge] 向量检索失败,降级关键词: ${e instanceof Error ? e.message : e}`);
      }
    }
    return this.keywordSearch(opts);
  }

  // 双路检索(设计 4.4 ②):query1 与 query2 分别嵌入、合并去重(轮级检索用)
  async searchDual(
    opts: Omit<SearchOptions, 'query'> & { queries: [string, string] },
  ): Promise<RetrievedChunk[]> {
    const topK = opts.topK ?? 4;
    const threshold = opts.threshold ?? 0.65;
    const embedder = await getEmbedder(this.cfg);
    if (!embedder) {
      // 关键词降级:两路结果合并
      const a = await this.keywordSearch({ ...opts, query: opts.queries[0], topK: topK * 2 });
      const b = await this.keywordSearch({ ...opts, query: opts.queries[1], topK: topK * 2 });
      return dedupe([...a, ...b]).slice(0, topK);
    }
    try {
      const [v1, v2] = await embedder.embed([opts.queries[0].slice(0, 500), opts.queries[1].slice(0, 500)]);
      const [r1, r2] = await Promise.all([
        this.vectorSearch(opts.userId, v1!, topK * 2, threshold, opts.sourceTypes),
        this.vectorSearch(opts.userId, v2!, topK * 2, threshold, opts.sourceTypes),
      ]);
      return dedupe([...r1, ...r2]).slice(0, topK);
    } catch (e) {
      console.warn(`[knowledge] 双路检索失败,降级: ${e instanceof Error ? e.message : e}`);
      return this.keywordSearch({ ...opts, query: opts.queries[0], topK });
    }
  }

  private async vectorSearch(
    userId: string,
    vec: number[],
    topK: number,
    threshold: number,
    sourceTypes?: DocSourceType[],
  ): Promise<RetrievedChunk[]> {
    const vecLit = `[${vec.join(',')}]`;
    const typeFilter = sourceTypes?.length
      ? sql`AND d.source_type IN (${sql.raw(sourceTypes.map((t) => `'${t}'`).join(','))})`
      : sql``;
    const rows = await getDb().execute(sql`
      SELECT c.id, c.doc_id, c.chunk_index, c.text, c.metadata_json, d.title, d.source_type,
             c.embedding <=> ${vecLit}::vector AS distance
      FROM knowledge_chunks c
      JOIN knowledge_docs d ON d.id = c.doc_id
      WHERE d.user_id = ${userId}
        AND c.embedding IS NOT NULL
        ${typeFilter}
        AND c.embedding <=> ${vecLit}::vector < ${threshold}
      ORDER BY c.embedding <=> ${vecLit}::vector
      LIMIT ${topK}
    `);
    return (rows as any[]).map((r) => ({
      docId: String(r.doc_id),
      docName: String(r.title),
      chunkIndex: Number(r.chunk_index),
      text: String(r.text),
      sourceType: String(r.source_type),
      distance: Number(r.distance),
    }));
  }

  // 关键词降级(4.4:fastembed 不可用/离线时):简单分词 + 包含匹配
  private async keywordSearch(opts: SearchOptions): Promise<RetrievedChunk[]> {
    const topK = opts.topK ?? 4;
    const terms = tokenize(opts.query);
    if (terms.length === 0) return [];

    const typeFilter = opts.sourceTypes?.length
      ? sql`AND d.source_type IN (${sql.raw(opts.sourceTypes.map((t) => `'${t}'`).join(','))})`
      : sql``;
    const rows = await getDb().execute(sql`
      SELECT c.id, c.doc_id, c.chunk_index, c.text, c.metadata_json, d.title, d.source_type
      FROM knowledge_chunks c
      JOIN knowledge_docs d ON d.id = c.doc_id
      WHERE d.user_id = ${opts.userId} ${typeFilter}
    `);
    const scored: RetrievedChunk[] = [];
    for (const r of rows) {
      const text = String(r.text);
      const hits = terms.filter((t) => text.includes(t)).length;
      if (hits === 0) continue;
      scored.push({
        docId: String(r.doc_id),
        docName: String(r.title),
        chunkIndex: Number(r.chunk_index),
        text,
        sourceType: String(r.source_type),
        distance: 1 - hits / terms.length, // 伪距离:命中率越高越近
      });
    }
    return scored.sort((a, b) => a.distance - b.distance).slice(0, topK);
  }

  // ============ context 组装(4.4 ⑥) ============

  // 拼接检索块为"参考资料"文本,带来源引用,按 token 预算截断
  buildContext(chunks: RetrievedChunk[], maxTokens: number): string {
    if (chunks.length === 0) return '';
    const parts: string[] = [];
    let used = 0;
    for (const c of chunks) {
      const part = `【${c.docName}#${c.chunkIndex}】${c.text}`;
      const cost = estimateTokens(part) + 4;
      if (used + cost > maxTokens && parts.length > 0) break;
      parts.push(part);
      used += cost;
    }
    return parts.join('\n\n');
  }
}

function tokenize(text: string): string[] {
  // 中文:2-4 字滑窗片段 + 英文单词/专有名词
  const terms = new Set<string>();
  for (const m of text.match(/[a-zA-Z0-9+#.-]{2,}/g) ?? []) terms.add(m);
  const cjk = text.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i + 2 <= cjk.length; i++) {
    terms.add(cjk.slice(i, i + 2));
    if (i + 3 <= cjk.length) terms.add(cjk.slice(i, i + 3));
  }
  return [...terms];
}

function dedupe(chunks: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set<string>();
  return chunks.filter((c) => {
    const k = `${c.docId}:${c.chunkIndex}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
