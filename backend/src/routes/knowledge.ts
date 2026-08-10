// 知识库路由(设计 4.4 / 7 节):上传(文本/PDF/粘贴)/ 列表 / 删除 / 检索测试
import { Hono } from 'hono';
import { and, count, desc, eq, ilike, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { knowledgeDocs, knowledgeChunks } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import { KnowledgeBase, type DocSourceType } from '../services/knowledge.js';
import type { KbEmbedQueueService } from '../services/kb-embed-queue.js';
import { extractPdfText } from '../services/resume-parser.js';
import { authMiddleware, type AppEnv } from '../middleware/auth.js';
import type { AuthService } from '../services/auth.js';

const docSchema = z.object({
  title: z.string().min(1).max(255),
  source_type: z.enum(['company', 'jd', 'tech', 'notes']),
  text: z.string().optional(), // 粘贴文本
});

const searchSchema = z.object({
  query: z.string().min(1).max(500),
  top_k: z.number().int().min(1).max(10).default(5),
  source_types: z.array(z.enum(['company', 'jd', 'tech', 'notes'])).optional(),
});

export function createKnowledgeRouter(cfg: AppConfig, auth: AuthService, embedQueue?: KbEmbedQueueService): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  router.use('*', authMiddleware(auth));
  const kb = new KnowledgeBase(cfg);

  // 上传文档(JSON 粘贴 或 multipart 文件;PDF 自动提取文本)
  router.post('/', async (c) => {
    const userId = c.get('userId');
    const contentType = c.req.header('Content-Type') ?? '';

    let title: string;
    let sourceType: DocSourceType;
    let rawText: string;

    if (contentType.includes('multipart/form-data')) {
      const body = await c.req.parseBody();
      const file = body.file;
      const t = typeof body.title === 'string' ? body.title : '';
      const st = typeof body.source_type === 'string' ? body.source_type : '';
      if (!(file instanceof File)) return c.json({ error: '缺少文件' }, 400);
      const stOk = docSchema.shape.source_type.safeParse(st);
      if (!stOk.success || !t.trim()) return c.json({ error: 'title/source_type 无效' }, 400);
      title = t;
      sourceType = stOk.data;
      const buf = new Uint8Array(await file.arrayBuffer());
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        rawText = await extractPdfText(buf);
      } else {
        rawText = new TextDecoder().decode(buf);
      }
    } else {
      const body = docSchema.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return c.json({ error: `参数无效: ${body.error.issues[0]?.message}` }, 400);
      if (!body.data.text?.trim()) return c.json({ error: '文档内容为空' }, 400);
      title = body.data.title;
      sourceType = body.data.source_type;
      rawText = body.data.text;
    }

    // 上传秒回:chunks 落库(向量留空),嵌入后台队列补;无队列时同步嵌入(降级兼容)
    const result = embedQueue
      ? await kb.addDocumentDeferred({ userId, title, sourceType, rawText })
      : await kb.addDocument({ userId, title, sourceType, rawText });
    if (embedQueue) await embedQueue.enqueue(result.docId, userId);
    return c.json({ id: result.docId, chunk_count: result.chunkCount, embedded: result.embedded, queued: result.queued ?? false }, 201);
  });

  // 列表(分页 + 筛选 + 全库统计):?offset&limit&source_type&status&q
  // status: ready(已嵌入) / pending(嵌入中+未嵌入) / empty(空文档);q 按标题模糊搜索
  // 返回 items(当前页) + total(筛选后总数) + stats(全库统计,供概览分区,不受筛选影响)
  router.get('/', async (c) => {
    const userId = c.get('userId');
    const q = (c.req.query('q') ?? '').trim();
    const sourceType = c.req.query('source_type');
    const status = c.req.query('status');
    const offset = Math.max(0, Number(c.req.query('offset') ?? 0) || 0);
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 20) || 20));
    const db = getDb();

    const where = [eq(knowledgeDocs.userId, userId)];
    if (sourceType) where.push(eq(knowledgeDocs.sourceType, sourceType));
    if (q) where.push(ilike(knowledgeDocs.title, `%${q}%`));

    // 列表主查询:leftJoin 聚合出 块数/已嵌入块数;status 筛选走 HAVING(聚合后判定)
    const base = db
      .select({
        id: knowledgeDocs.id,
        title: knowledgeDocs.title,
        sourceType: knowledgeDocs.sourceType,
        createdAt: knowledgeDocs.createdAt,
        chunkCount: count(knowledgeChunks.id),
        embeddedCount: sql<number>`count(${knowledgeChunks.embedding})`,
      })
      .from(knowledgeDocs)
      .leftJoin(knowledgeChunks, eq(knowledgeChunks.docId, knowledgeDocs.id))
      .where(and(...where))
      .groupBy(knowledgeDocs.id);

    const withStatus =
      status === 'ready'
        ? base.having(sql`count(${knowledgeChunks.id}) > 0 and count(${knowledgeChunks.embedding}) >= count(${knowledgeChunks.id})`)
        : status === 'pending'
          ? base.having(sql`count(${knowledgeChunks.id}) > 0 and count(${knowledgeChunks.embedding}) < count(${knowledgeChunks.id})`)
          : status === 'empty'
            ? base.having(sql`count(${knowledgeChunks.id}) = 0`)
            : base;

    const rows = await withStatus.orderBy(desc(knowledgeDocs.createdAt)).limit(limit).offset(offset);

    // 筛选后总数(与列表同条件,包一层子查询 count)
    const totalRow = (await db
      .select({ total: count() })
      .from(withStatus.as('kb_list')))[0];

    // ---- 全库统计(不过滤,供概览分区) ----
    const byTypeRows = await db
      .select({ t: knowledgeDocs.sourceType, n: count() })
      .from(knowledgeDocs)
      .where(eq(knowledgeDocs.userId, userId))
      .groupBy(knowledgeDocs.sourceType);
    const byType: Record<string, number> = { company: 0, jd: 0, tech: 0, notes: 0 };
    for (const r of byTypeRows) byType[r.t] = Number(r.n);

    const docsRow = (await db
      .select({ docs: count() })
      .from(knowledgeDocs)
      .where(eq(knowledgeDocs.userId, userId)))[0];

    const [agg] = await db
      .select({
        chunks: count(knowledgeChunks.id),
        embedded: sql<number>`count(${knowledgeChunks.embedding})`,
      })
      .from(knowledgeDocs)
      .leftJoin(knowledgeChunks, eq(knowledgeChunks.docId, knowledgeDocs.id))
      .where(eq(knowledgeDocs.userId, userId));

    const pendingSub = db
      .select({ id: knowledgeDocs.id })
      .from(knowledgeDocs)
      .leftJoin(knowledgeChunks, eq(knowledgeChunks.docId, knowledgeDocs.id))
      .where(eq(knowledgeDocs.userId, userId))
      .groupBy(knowledgeDocs.id)
      .having(sql`count(${knowledgeChunks.id}) > 0 and count(${knowledgeChunks.embedding}) < count(${knowledgeChunks.id})`)
      .as('kb_pending');
    const pendingRow = (await db.select({ pendingDocs: count() }).from(pendingSub))[0];

    return c.json({
      // pg 驱动把 count 聚合返回为 bigint 字符串,统一转 number(前端依赖数值比较)
      items: rows.map((r) => ({ ...r, chunkCount: Number(r.chunkCount), embeddedCount: Number(r.embeddedCount) })),
      total: Number(totalRow?.total ?? 0),
      offset,
      limit,
      stats: {
        docs: Number(docsRow?.docs ?? 0),
        chunks: Number(agg?.chunks ?? 0),
        embedded: Number(agg?.embedded ?? 0),
        pendingDocs: Number(pendingRow?.pendingDocs ?? 0),
        byType,
      },
    });
  });

  // 删除(连带 chunks 级联)
  router.delete('/:id', async (c) => {
    const userId = c.get('userId');
    const ok = await kb.deleteDocument(c.req.param('id'), userId);
    if (!ok) return c.json({ error: '文档不存在' }, 404);
    return c.json({ ok: true });
  });

  // 文档详情(原文 + 分块列表;不返回 embedding 向量,仅文本)
  router.get('/:id', async (c) => {
    const userId = c.get('userId');
    const [doc] = await getDb()
      .select({ id: knowledgeDocs.id, title: knowledgeDocs.title, sourceType: knowledgeDocs.sourceType, createdAt: knowledgeDocs.createdAt, rawText: knowledgeDocs.rawText })
      .from(knowledgeDocs)
      .where(and(eq(knowledgeDocs.id, c.req.param('id')), eq(knowledgeDocs.userId, userId)))
      .limit(1);
    if (!doc) return c.json({ error: '文档不存在' }, 404);
    const chunks = await getDb()
      .select({ chunkIndex: knowledgeChunks.chunkIndex, text: knowledgeChunks.text, embedded: sql<boolean>`${knowledgeChunks.embedding} IS NOT NULL` })
      .from(knowledgeChunks)
      .where(eq(knowledgeChunks.docId, doc.id))
      .orderBy(knowledgeChunks.chunkIndex);
    return c.json({
      ...doc,
      chunkCount: chunks.length,
      embeddedCount: chunks.filter((c) => c.embedded).length,
      chunks,
    });
  });

  // 重试嵌入(嵌入失败/中断的文档):有队列则入队后台补,无队列同步执行
  router.post('/:id/reembed', async (c) => {
    const userId = c.get('userId');
    const docId = c.req.param('id');
    const [doc] = await getDb()
      .select({ id: knowledgeDocs.id })
      .from(knowledgeDocs)
      .where(and(eq(knowledgeDocs.id, docId), eq(knowledgeDocs.userId, userId)))
      .limit(1);
    if (!doc) return c.json({ error: '文档不存在' }, 404);
    if (embedQueue) {
      await embedQueue.enqueue(docId, userId);
      return c.json({ ok: true, queued: true });
    }
    const ok = await kb.embedDocument(docId);
    return c.json({ ok, queued: false });
  });

  // 检索测试(debug,设计 7 节)
  router.post('/search', async (c) => {
    const userId = c.get('userId');
    const body = searchSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: '参数无效' }, 400);
    const hits = await kb.search({
      userId,
      query: body.data.query,
      topK: body.data.top_k,
      sourceTypes: body.data.source_types,
    });
    return c.json({
      count: hits.length,
      hits: hits.map((h) => ({ doc: h.docName, chunk: h.chunkIndex, distance: Number(h.distance.toFixed(3)), text: h.text.slice(0, 200) })),
    });
  });

  return router;
}
