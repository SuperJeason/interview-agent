// 简历路由(设计 7 节):上传(版本化)/ 诊断(SSE 进度)/ 报告 / 复查对比 / 版本列表
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { resumes } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { LLMGateway } from '../services/llm.js';
import { ResumeReviewer, type ReviewProgress } from '../services/resume-reviewer.js';
import { extractPdfText, checkTextQuality } from '../services/resume-parser.js';
import { resumeReviewSchema, type ResumeReview } from '../types.js';
import { authMiddleware, type AppEnv } from '../middleware/auth.js';
import type { AuthService } from '../services/auth.js';

const uploadSchema = z.object({
  text: z.string().optional(), // 粘贴文本
  filename: z.string().max(255).default('resume.txt'),
  jd: z.string().max(20000).optional(),
  baseResumeId: z.string().uuid().optional(), // 版本化:基于该版本生成新版本
});

export function createResumesRouter(cfg: AppConfig, llm: LLMGateway, auth: AuthService): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  router.use('*', authMiddleware(auth));
  const reviewer = new ResumeReviewer(cfg, llm);

  // 上传/粘贴简历(版本化:baseResumeId 传入则 version+1 链向前版)
  router.post('/', async (c) => {
    const userId = c.get('userId');
    const contentType = c.req.header('Content-Type') ?? '';

    let rawText: string;
    let filename = 'resume.txt';
    let jd: string | undefined;
    let baseResumeId: string | undefined;

    if (contentType.includes('multipart/form-data')) {
      const body = await c.req.parseBody();
      const file = body.file;
      if (file instanceof File) {
        filename = file.name || filename;
        const buf = new Uint8Array(await file.arrayBuffer());
        if (file.type === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) {
          rawText = await extractPdfText(buf);
        } else {
          rawText = new TextDecoder().decode(buf);
        }
        if (typeof body.jd === 'string') jd = body.jd;
        if (typeof body.baseResumeId === 'string') baseResumeId = body.baseResumeId;
      } else {
        return c.json({ error: '缺少文件' }, 400);
      }
    } else {
      const body = uploadSchema.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return c.json({ error: `参数无效: ${body.error.issues[0]?.message}` }, 400);
      if (!body.data.text?.trim()) return c.json({ error: '简历文本为空(请粘贴或上传文件)' }, 400);
      rawText = body.data.text;
      filename = body.data.filename;
      jd = body.data.jd;
      baseResumeId = body.data.baseResumeId;
    }

    // 质量检查(4.7):过短/乱码 → 明确引导,不接 OCR
    const quality = checkTextQuality(rawText);
    if (!quality.ok) {
      return c.json({ error: quality.reason }, 422);
    }

    // 版本化(4.2):baseResumeId 存在则 version+1, prevId 链向前版
    let version = 1;
    let prevId: string | null = null;
    if (baseResumeId) {
      const [prev] = await getDb()
        .select()
        .from(resumes)
        .where(and(eq(resumes.id, baseResumeId), eq(resumes.userId, userId)))
        .limit(1);
      if (!prev) return c.json({ error: 'baseResumeId 不存在或不属于当前用户' }, 404);
      version = prev.version + 1;
      prevId = prev.id;
    }

    const [row] = await getDb()
      .insert(resumes)
      .values({ userId, filename, rawText: quality.text, jd: jd ?? null, version, prevId })
      .returning({ id: resumes.id, version: resumes.version, filename: resumes.filename, createdAt: resumes.createdAt });
    return c.json(row, 201);
  });

  // 列表(含版本信息)
  router.get('/', async (c) => {
    const userId = c.get('userId');
    const rows = await getDb()
      .select({ id: resumes.id, filename: resumes.filename, version: resumes.version, prevId: resumes.prevId, createdAt: resumes.createdAt, hasReview: resumes.reviewJson, hasJd: resumes.jd })
      .from(resumes)
      .where(eq(resumes.userId, userId))
      .orderBy(desc(resumes.createdAt))
      .limit(100);
    return c.json(rows.map((r) => ({ ...r, hasReview: r.hasReview !== null, hasJd: !!r.hasJd })));
  });

  // 版本列表(整条链:向上 prevId + 向下后继,4.2 版本化)
  router.get('/:id/versions', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const all = await getDb()
      .select({ id: resumes.id, version: resumes.version, prevId: resumes.prevId, createdAt: resumes.createdAt, hasReview: resumes.reviewJson })
      .from(resumes)
      .where(eq(resumes.userId, userId));
    const byId = new Map(all.map((r) => [r.id, r]));
    const start = byId.get(id);
    if (!start) return c.json({ error: '简历不存在' }, 404);
    // 向上找链头
    let head = start;
    while (head.prevId && byId.has(head.prevId)) head = byId.get(head.prevId)!;
    // 向下收集整条链
    const chain = [head];
    const byPrev = new Map<string, (typeof all)[number]>();
    for (const r of all) if (r.prevId) byPrev.set(r.prevId, r);
    let cur = head;
    while (byPrev.has(cur.id)) {
      cur = byPrev.get(cur.id)!;
      chain.push(cur);
    }
    return c.json(
      chain
        .sort((a, b) => b.version - a.version)
        .map((r) => ({ id: r.id, version: r.version, createdAt: r.createdAt, hasReview: r.hasReview !== null })),
    );
  });

  // 诊断(SSE 进度 ①→⑥,完成后落库)
  router.post('/:id/review', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const [row] = await getDb().select().from(resumes).where(and(eq(resumes.id, id), eq(resumes.userId, userId))).limit(1);
    if (!row) return c.json({ error: '简历不存在' }, 404);

    // body 可携带 JD(更新)
    let jd = row.jd ?? '';
    const body = await c.req.json().catch(() => ({})) as { jd?: string };
    if (typeof body.jd === 'string' && body.jd.trim()) {
      jd = body.jd;
      await getDb().update(resumes).set({ jd }).where(eq(resumes.id, id));
    }

    return streamSSE(c, async (stream) => {
      let report: ResumeReview | null = null;
      let error: string | null = null;
      try {
        report = await reviewer.runReview({
          rawText: row.rawText,
          jd,
          trace: { userId, resumeId: id },
          onProgress: (p: ReviewProgress) =>
            stream.writeSSE({ event: 'progress', data: JSON.stringify(p) }),
          // 结构化调用增量(流式化):透传为 SSE delta,前端实时渲染
          onDelta: (d) => stream.writeSSE({ event: 'delta', data: JSON.stringify(d) }),
        });
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      if (report) {
        // 结构化结果落库(4.2:structuredJson/reviewJson 按版本独立存储)
        await getDb().update(resumes).set({ reviewJson: report }).where(eq(resumes.id, id));
        await stream.writeSSE({ event: 'done', data: JSON.stringify(report) });
      } else {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: error ?? '诊断失败' }) });
      }
    });
  });

  // 取诊断报告
  router.get('/:id/review', async (c) => {
    const userId = c.get('userId');
    const [row] = await getDb().select().from(resumes).where(and(eq(resumes.id, c.req.param('id')), eq(resumes.userId, userId))).limit(1);
    if (!row) return c.json({ error: '简历不存在' }, 404);
    if (!row.reviewJson) return c.json({ error: '尚未诊断' }, 404);
    const parsed = resumeReviewSchema.safeParse(row.reviewJson);
    return c.json(parsed.success ? parsed.data : { error: '报告数据损坏' }, parsed.success ? 200 : 500);
  });

  // 复查对比(4.2):base 参数指定对比的版本 id
  router.get('/:id/review/compare', async (c) => {
    const userId = c.get('userId');
    const baseId = c.req.query('base');
    if (!baseId) return c.json({ error: '缺少 base 参数' }, 400);
    const [cur] = await getDb().select().from(resumes).where(and(eq(resumes.id, c.req.param('id')), eq(resumes.userId, userId))).limit(1);
    const [prev] = await getDb().select().from(resumes).where(and(eq(resumes.id, baseId), eq(resumes.userId, userId))).limit(1);
    if (!cur || !prev) return c.json({ error: '简历版本不存在' }, 404);
    if (!cur.reviewJson || !prev.reviewJson) return c.json({ error: '两个版本均需先诊断' }, 400);
    const curReview = resumeReviewSchema.safeParse(cur.reviewJson);
    const prevReview = resumeReviewSchema.safeParse(prev.reviewJson);
    if (!curReview.success || !prevReview.success) return c.json({ error: '报告数据损坏' }, 500);
    return c.json(ResumeReviewer.compare(prevReview.data, curReview.data, prev.version, cur.version));
  });

  return router;
}
