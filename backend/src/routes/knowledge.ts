// 知识库路由(设计 4.4 / 7 节):上传(文本/PDF/粘贴)/ 列表 / 删除 / 检索测试
import { Hono } from 'hono';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { knowledgeDocs } from '../db/schema.js';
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

  // 列表
  router.get('/', async (c) => {
    const userId = c.get('userId');
    const rows = await getDb()
      .select({ id: knowledgeDocs.id, title: knowledgeDocs.title, sourceType: knowledgeDocs.sourceType, createdAt: knowledgeDocs.createdAt })
      .from(knowledgeDocs)
      .where(eq(knowledgeDocs.userId, userId))
      .orderBy(desc(knowledgeDocs.createdAt))
      .limit(200);
    return c.json(rows);
  });

  // 删除(连带 chunks 级联)
  router.delete('/:id', async (c) => {
    const userId = c.get('userId');
    const ok = await kb.deleteDocument(c.req.param('id'), userId);
    if (!ok) return c.json({ error: '文档不存在' }, 404);
    return c.json({ ok: true });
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
