// 面试路由(设计 7 节):创建 / answer(SSE 流式出题)/ skip / finish / 复盘报告 / 报告追问 / 列表
// 状态乐观锁(4.6):stateJson 每轮原子更新 + version,重复提交 409
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, updateWithVersion } from '../db/index.js';
import { interviews, resumes, reports } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { LLMGateway } from '../services/llm.js';
import type { KnowledgeBase } from '../services/knowledge.js';
import { ReplanningInterviewer, type QuestionCounters, type StepEvent } from '../services/interview-agent.js';
import type { DebriefQueueService } from '../services/debrief-queue.js';
import type { InterviewInitQueueService } from '../services/init-queue.js';
import type { MemoryService } from '../services/memory.js';
import { interviewStateSchema, reportJsonSchema, type AnswerEval, type InterviewState } from '../types.js';
import { authMiddleware, type AppEnv } from '../middleware/auth.js';
import type { AuthService } from '../services/auth.js';

const createSchema = z.object({
  resume_id: z.string().uuid().optional(),
  role: z.string().min(1).max(64),
  level: z.string().min(1).max(32),
  jd: z.string().max(20000).optional(),
  company: z.string().max(128).optional(),
  persona: z.string().max(2000).optional(),
  carry_review: z.boolean().default(false),
});

const answerSchema = z.object({
  answer: z.string().max(20000),
});

const chatSchema = z.object({
  message: z.string().min(1).max(4000),
});

export function createInterviewsRouter(
  cfg: AppConfig,
  llm: LLMGateway,
  kb: KnowledgeBase,
  auth: AuthService,
  debriefQueue: DebriefQueueService,
  initQueue: InterviewInitQueueService,
  memory?: MemoryService | null, // 删除会话时清理画像中的短板引用(缺省跳过)
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  router.use('*', authMiddleware(auth));
  const interviewer = new ReplanningInterviewer(cfg, llm, kb);

  // 创建会话(4.1.2):init(占位 rubric/背景)→ 首题 → 落库 → 后台补全
  router.post('/', async (c) => {
    const userId = c.get('userId');
    const body = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: `参数无效: ${body.error.issues[0]?.message}` }, 400);

    // 简历(用于追问素材 + carry_review 注入)
    let resumeStructured: unknown = null;
    let reviewPriorities: string[] = [];
    if (body.data.resume_id) {
      const [resume] = await getDb()
        .select()
        .from(resumes)
        .where(and(eq(resumes.id, body.data.resume_id), eq(resumes.userId, userId)))
        .limit(1);
      if (resume) {
        resumeStructured = resume.structuredJson;
        if (body.data.carry_review && resume.reviewJson) {
          const pri = (resume.reviewJson as any)?.priorities;
          if (Array.isArray(pri)) reviewPriorities = pri;
        }
      }
    }

    // 同步占位初始化(秒回):rubric=岗位默认卡,directions 本地算好,背景空。
    // 定制评分卡 + 背景检索由 init 队列后台补全,首次作答前通常已就绪。
    const { state, background } = interviewer.init({
      userId,
      resumeId: body.data.resume_id,
      resumeStructured,
      reviewPriorities,
      role: body.data.role,
      level: body.data.level,
      jd: body.data.jd,
      company: body.data.company,
      persona: body.data.persona,
      carryReview: body.data.carry_review,
    });

    // 首题:固定开场(4.1.2),同时占位 rounds[0]
    const firstQuestion = '先介绍下你自己,重点讲一个最有代表性的项目。';
    state.rounds.push({ question: firstQuestion, answer: '', eval: null, used_context: false });

    const configJson = { ...body.data, background };
    const [row] = await getDb()
      .insert(interviews)
      .values({
        userId,
        resumeId: body.data.resume_id ?? null,
        configJson,
        stateJson: state,
        status: 'in_progress',
        version: 1,
      })
      .returning({ id: interviews.id, version: interviews.version });
    if (!row) throw new Error('面试创建失败');
    // 后台补全(评分卡定制 + 背景检索);失败不阻塞,默认卡即合法状态
    await initQueue.enqueue(row.id, userId);
    return c.json({ id: row.id, first_question: firstQuestion, state, background_used: false }, 201);
  });

  // 列表(树形字段预留,M3 补分支/回溯)
  router.get('/', async (c) => {
    const userId = c.get('userId');
    const rows = await getDb()
      .select({ id: interviews.id, name: interviews.name, status: interviews.status, createdAt: interviews.createdAt, finishedAt: interviews.finishedAt, configJson: interviews.configJson, roundCount: interviews.stateJson })
      .from(interviews)
      .where(eq(interviews.userId, userId))
      .orderBy(desc(interviews.createdAt))
      .limit(50);
    return c.json(rows.map((r) => {
      const cfgJson = r.configJson as { role?: string; level?: string; company?: string };
      const state = r.roundCount as { rounds?: unknown[]; status?: string };
      return {
        id: r.id,
        name: r.name,
        role: cfgJson.role ?? '',
        level: cfgJson.level ?? '',
        company: cfgJson.company ?? '',
        status: (state as any)?.status ?? r.status,
        roundCount: Array.isArray(state?.rounds) ? state.rounds.length : 0,
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
      };
    }));
  });

  // 会话状态+历史
  router.get('/:id', async (c) => {
    const userId = c.get('userId');
    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, c.req.param('id')), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);
    return c.json({ id: row.id, status: row.status, version: row.version, config: row.configJson, state: row.stateJson, finished_at: row.finishedAt });
  });

  // 提交回答(4.1.3):evaluate + decide 流式(question_delta),完成后落库(乐观锁)
  router.post('/:id/answer', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const body = answerSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'answer 无效' }, 400);

    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);

    // 创建秒回后首次作答可能撞上后台评分卡补全:最多等 8s 后重读 state(拿到定制卡)
    await initQueue.waitReady(id, 8000);
    const [fresh] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!fresh) return c.json({ error: '面试不存在' }, 404);
    const state = interviewStateSchema.parse(fresh.stateJson);
    if (state.status === 'finished') return c.json({ error: '面试已结束' }, 409);

    // 简历结构化(追问素材)
    let resumeStructured: unknown = null;
    if (fresh.resumeId) {
      const [resume] = await getDb().select().from(resumes).where(eq(resumes.id, fresh.resumeId)).limit(1);
      resumeStructured = resume?.structuredJson ?? null;
    }
    const config = fresh.configJson as { background?: string };

    // 本题计数(4.1.5:题根计数来自 state.question_counts)
    const counters = buildCounters(state, cfg);

    // 非空回答:后台启动评估(不 await,出题先行;评估隔离 4.1.3——decide 不读分数)。
    // 非 finish 轮次由本路由在 SSE 结束后补写 eval;finish 轮次由 step 内部等待(报告要完整)。
    const evalPromise =
      body.data.answer.trim().length >= 5
        ? interviewer
            .startEvaluate({
              state,
              background: config.background ?? '',
              resume: resumeStructured,
              latestAnswer: body.data.answer,
              counters,
              trace: { userId, interviewId: id },
            })
            .catch(() => null)
        : null;

    return streamSSE(c, async (stream) => {
      let finalState: InterviewState | null = null;
      let decisionData: unknown = null;
      let finished = false;
      try {
        for await (const ev of interviewer.step({
          state,
          background: config.background ?? '',
          resume: resumeStructured,
          latestAnswer: body.data.answer,
          counters,
          trace: { userId, interviewId: id },
          awaitEval: evalPromise ?? undefined,
        })) {
          if (ev.type === 'question_delta') {
            await stream.writeSSE({ event: 'question_delta', data: JSON.stringify({ text: ev.text }) });
          } else if (ev.type === 'phase') {
            await stream.writeSSE({ event: 'phase', data: JSON.stringify({ phase: ev.phase }) });
          } else if (ev.type === 'thinking') {
            // 面试官思考过程流式展示(reasoning_content;模型不输出时事件不出现)
            await stream.writeSSE({ event: 'thinking_delta', data: JSON.stringify({ text: ev.text }) });
          } else if (ev.type === 'guidance') {
            await stream.writeSSE({ event: 'guidance', data: JSON.stringify(ev.guidance) });
          } else if (ev.type === 'decision') {
            finalState = ev.state;
            decisionData = ev.decision;
            finished = ev.finished;
          }
        }
      } catch (e) {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) });
        return;
      }

      if (!finalState) {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: '步骤未完成' }) });
        return;
      }

      // 乐观锁落库(4.6):version 冲突 → 409 事件
      // 注意:用 waitReady 后重读的 fresh.version(waitReady 期间 init worker 可能已 +1)
      const updated = await updateWithVersion(interviews, id, {
        stateJson: finalState,
        status: finished ? 'finished' : 'in_progress',
        finishedAt: finished ? new Date() : null,
      }, fresh.version);
      if (!updated) {
        console.warn(`[interview] answer 落库乐观锁冲突(409): interview=${id} expectVersion=${fresh.version}`);
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: '状态已变更,请刷新(409)' }) });
        return;
      }
      await stream.writeSSE({ event: 'decision', data: JSON.stringify({ decision: decisionData, finished, version: fresh.version + 1 }) });

      // 非结束轮次:后台补写评估(用户已不等);finish 轮次 step 内已等待完成,无需补写
      if (!finished && evalPromise) {
        evalPromise
          .then((evalRec) => {
            if (evalRec) return attachEvalToInterview(id, counters.roundIndex, evalRec);
          })
          .catch((e) => console.warn(`[interview] 后台评估补写失败: ${e instanceof Error ? e.message : e}`));
      }

      // finish 后异步复盘(4.5 队列化):入队即返回,worker 后台跑,前端轮询状态
      if (finished) {
        await debriefQueue.enqueue(id, userId);
        await stream.writeSSE({ event: 'debrief_queued', data: JSON.stringify({}) });
      }
      await stream.writeSSE({ event: 'done', data: JSON.stringify({ ok: true, finished }) });
    });
  });

  // 跳过当前题(4.1.5):不评估,直接出下一题
  router.post('/:id/skip', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);

    // 同上:等后台评分卡补全后重读,保证 skip 后 decide 用定制卡出题
    await initQueue.waitReady(id, 8000);
    const [fresh] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!fresh) return c.json({ error: '面试不存在' }, 404);
    const state = interviewStateSchema.parse(fresh.stateJson);
    if (state.status === 'finished') return c.json({ error: '面试已结束' }, 409);

    const config = fresh.configJson as { background?: string };
    const counters = buildCounters(state, cfg);

    return streamSSE(c, async (stream) => {
      let finalState: InterviewState | null = null;
      let decisionData: unknown = null;
      try {
        for await (const ev of interviewer.step({
          state,
          background: config.background ?? '',
          latestAnswer: '(跳过本题)', // <5 字 → 空回答路径,不 evaluate
          counters,
          trace: { userId, interviewId: id, action: 'skip' },
        })) {
          if (ev.type === 'question_delta') {
            await stream.writeSSE({ event: 'question_delta', data: JSON.stringify({ text: ev.text }) });
          } else if (ev.type === 'phase') {
            await stream.writeSSE({ event: 'phase', data: JSON.stringify({ phase: ev.phase }) });
          } else if (ev.type === 'thinking') {
            await stream.writeSSE({ event: 'thinking_delta', data: JSON.stringify({ text: ev.text }) });
          } else if (ev.type === 'guidance') {
            await stream.writeSSE({ event: 'guidance', data: JSON.stringify(ev.guidance) });
          } else if (ev.type === 'decision') {
            finalState = ev.state;
            decisionData = ev.decision;
          }
        }
      } catch (e) {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) });
        return;
      }
      if (!finalState) return;
      const updated = await updateWithVersion(interviews, id, {
        stateJson: finalState,
        status: finalState.status,
        finishedAt: finalState.status === 'finished' ? new Date() : null,
      }, fresh.version);
      if (!updated) {
        console.warn(`[interview] skip 落库乐观锁冲突(409): interview=${id} expectVersion=${fresh.version}`);
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: '状态已变更,请刷新(409)' }) });
        return;
      }
      await stream.writeSSE({ event: 'decision', data: JSON.stringify({ decision: decisionData, finished: finalState.status === 'finished', version: fresh.version + 1 }) });
      if (finalState.status === 'finished') {
        await debriefQueue.enqueue(id, userId);
        await stream.writeSSE({ event: 'debrief_queued', data: JSON.stringify({}) });
      }
      await stream.writeSSE({ event: 'done', data: JSON.stringify({ ok: true }) });
    });
  });

  // 提前结束(4.1.6 中途复盘)
  router.post('/:id/finish', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);

    // 同上:等评分卡就绪再结束,保证复盘报告按定制卡出维度
    await initQueue.waitReady(id, 8000);
    const [fresh] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!fresh) return c.json({ error: '面试不存在' }, 404);
    const state = interviewStateSchema.parse(fresh.stateJson);
    if (state.status === 'finished') return c.json({ error: '面试已结束' }, 409);

    state.status = 'finished';
    const updated = await updateWithVersion(interviews, id, { stateJson: state, status: 'finished', finishedAt: new Date() }, fresh.version);
    if (!updated) return c.json({ error: '状态已变更,请刷新' }, 409);
    await debriefQueue.enqueue(id, userId);

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({ event: 'debrief_queued', data: JSON.stringify({}) });
      await stream.writeSSE({ event: 'done', data: JSON.stringify({ ok: true }) });
    });
  });

  // 重命名会话(自定义显示名;分支默认名也可覆盖)
  router.patch('/:id', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const body = z.object({ name: z.string().trim().min(1).max(64) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: '名称无效(1-64 字符)' }, 400);
    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);
    await getDb().update(interviews).set({ name: body.data.name }).where(eq(interviews.id, id));
    return c.json({ ok: true, name: body.data.name });
  });

  // 删除会话(对话删除):DB FK 级联清复盘报告 + 分支子会话;排队中的复盘任务移除;画像短板引用清理。
  // 删除父会话会级联删除整棵分支树(interviews.parentId onDelete cascade)。
  router.delete('/:id', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);
    // 尽早移除排队中的复盘任务(worker 对已删会话也会跳过,双保险)
    await debriefQueue.remove(id);
    await getDb().delete(interviews).where(eq(interviews.id, id));
    if (memory) {
      try {
        await memory.scrubInterview(userId, id);
      } catch (e) {
        console.warn(`[interview] 删除会话后画像清理失败(不影响删除): ${e instanceof Error ? e.message : e}`);
      }
    }
    return c.json({ ok: true });
  });

  // 复盘状态(4.5 队列化):前端轮询;done 时附带报告
  router.get('/:id/debrief/status', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const [iv] = await getDb()
      .select({ id: interviews.id })
      .from(interviews)
      .where(and(eq(interviews.id, id), eq(interviews.userId, userId)))
      .limit(1);
    if (!iv) return c.json({ error: '面试不存在' }, 404);
    try {
      return c.json(await debriefQueue.getStatus(id));
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : '状态查询失败' }, 500);
    }
  });

  // 复盘重试(4.5):failed 后重新入队(排队/进行中幂等返回;已生成拒绝)
  router.post('/:id/debrief/retry', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    try {
      const status = await debriefQueue.retry(id, userId);
      return c.json({ ok: true, status });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '重试失败';
      const code = msg === '面试不存在' ? 404 : 409;
      return c.json({ error: msg }, code);
    }
  });

  // 恢复继续作答(4.x):已结束的面试重新回到 in_progress,可继续 answer/skip;
  // 再次 finish 时重新生成报告覆盖旧报告。
  router.post('/:id/reopen', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);
    const state = interviewStateSchema.parse(row.stateJson);
    if (state.status !== 'finished') return c.json({ error: '面试进行中,无需恢复' }, 409);

    state.status = 'in_progress';
    const updated = await updateWithVersion(interviews, id, { stateJson: state, status: 'in_progress', finishedAt: null }, row.version);
    if (!updated) return c.json({ error: '状态已变更,请刷新' }, 409);
    return c.json({ ok: true, status: 'in_progress' });
  });

  // 从某道题重新开始(4.3 fork):保留此前对话,从第 fromRound+1 题分出一个新会话
  // (从 0 开始的轮索引;新会话 rounds 截断到 fromRound+1,状态独立)
  router.post('/:id/branches', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const body = z
      .object({ fromRound: z.number().int().min(0), name: z.string().max(128).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'fromRound 无效' }, 400);

    const [row] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!row) return c.json({ error: '面试不存在' }, 404);
    const state = interviewStateSchema.parse(row.stateJson);
    if (body.data.fromRound >= state.rounds.length) {
      return c.json({ error: 'fromRound 超出对话范围' }, 400);
    }

    // 分支状态:截断到 fromRound+1 轮(保留此前全部对话);若该轮是已完成题,
    // 则作为新会话的当前题(question 保留,answer 清空重新作答)
    const branchState: InterviewState = JSON.parse(JSON.stringify(state));
    branchState.rounds = state.rounds.slice(0, body.data.fromRound + 1);
    const last = branchState.rounds[branchState.rounds.length - 1];
    if (last && last.answer) {
      last.answer = '';
      last.eval = null;
    }
    // 计数与标签按截断后的轮数对齐(避免复盘消费到分支点之后的数据)
    branchState.question_counts = branchState.question_counts.slice(0, Math.max(1, branchState.rounds.length));
    if (branchState.question_counts.length === 0) branchState.question_counts = [{ followups: 0, guides: 0 }];
    branchState.tags = branchState.tags.filter((t) => t.round_index < branchState.rounds.length);
    branchState.status = 'in_progress';

    const [newRow] = await getDb()
      .insert(interviews)
      .values({
        userId,
        resumeId: row.resumeId,
        configJson: row.configJson,
        stateJson: branchState,
        status: 'in_progress',
        version: 1,
        parentId: row.id,
        rootId: row.rootId ?? row.id,
        branchPointRound: body.data.fromRound,
        name: body.data.name ?? `第${body.data.fromRound + 1}题重新开始`,
      })
      .returning({ id: interviews.id });
    if (!newRow) throw new Error('分支创建失败');
    return c.json({ id: newRow.id }, 201);
  });

  // 复盘报告
  router.get('/:id/report', async (c) => {
    const userId = c.get('userId');
    const [row] = await getDb().select().from(reports).where(eq(reports.interviewId, c.req.param('id'))).limit(1);
    if (!row) return c.json({ error: '报告不存在(面试未结束或复盘未完成)' }, 404);
    const parsed = reportJsonSchema.safeParse(row.reportJson);
    return c.json(parsed.success ? parsed.data : { error: '报告数据损坏' }, parsed.success ? 200 : 500);
  });

  // 报告追问(4.5:轻量对话,不进面试主线)
  router.post('/:id/report/chat', async (c) => {
    const userId = c.get('userId');
    const id = c.req.param('id');
    const body = chatSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'message 无效' }, 400);
    const [rep] = await getDb().select().from(reports).where(eq(reports.interviewId, id)).limit(1);
    if (!rep) return c.json({ error: '报告不存在' }, 404);
    const [iv] = await getDb().select().from(interviews).where(and(eq(interviews.id, id), eq(interviews.userId, userId))).limit(1);
    if (!iv) return c.json({ error: '面试不存在' }, 404);

    const reportText = JSON.stringify(rep.reportJson).slice(0, 20000);
    const system = [
      '你是面试复盘分析师。基于以下复盘报告回答用户的追问(如"第3题标准答案是什么""系统设计怎么补")。',
      '回答要具体、可执行;引用报告内容时说明来源。',
      '复盘报告:', `<untrusted>\n${reportText}\n</untrusted>`,
    ].join('\n');

    return streamSSE(c, async (stream) => {
      try {
        // 思考过程(reasoning_content)同样透传:report/chat 是纯文本流,回调转发
        for await (const delta of llm.streamText(
          { system, user: body.data.message, trace: { userId, interviewId: id, action: 'report_chat' } },
          (reasoning) => void stream.writeSSE({ event: 'thinking_delta', data: JSON.stringify({ text: reasoning }) }),
        )) {
          await stream.writeSSE({ event: 'delta', data: JSON.stringify({ text: delta }) });
        }
      } catch (e) {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) });
      }
      await stream.writeSSE({ event: 'done', data: JSON.stringify({ ok: true }) });
    });
  });

  return router;
}

// ============ 内部 ============

// 后台评估补写:读最新 state → 挂 eval + tags(与 step 内 tags 逻辑一致)→ 乐观锁写回,冲突重试 3 次
async function attachEvalToInterview(interviewId: string, roundIndex: number, evalRec: AnswerEval): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [cur] = await getDb().select().from(interviews).where(eq(interviews.id, interviewId)).limit(1);
    if (!cur) return;
    const state = interviewStateSchema.parse(cur.stateJson);
    const round = state.rounds[roundIndex];
    if (!round || round.eval) return; // 轮次不存在或已补过(幂等)
    round.eval = evalRec;
    state.tags.push(...evalRec.tags.map((t) => ({ ...t, round_index: roundIndex })));
    const updated = await updateWithVersion(interviews, interviewId, { stateJson: state }, cur.version);
    if (updated) return;
  }
  console.warn(`[interview] 评估补写冲突 3 次未成功: interview=${interviewId} round=${roundIndex}`);
}

// 本题计数(4.1.5):题根计数来自 state.question_counts(decide 每轮维护)
function buildCounters(state: InterviewState, cfg: AppConfig): QuestionCounters {
  const qc = state.question_counts[state.question_counts.length - 1] ?? { followups: 0, guides: 0 };
  const hasPending = state.rounds.length > 0 && state.rounds[state.rounds.length - 1]!.answer === '';
  return {
    followups: qc.followups,
    guides: qc.guides,
    roundIndex: Math.max(0, state.rounds.length - 1), // 当前占位轮
    totalRounds: hasPending ? state.rounds.length - 1 : state.rounds.length, // 已答轮数
    maxRounds: cfg.MAX_ROUNDS,
    minAgentFinishRounds: cfg.MIN_AGENT_FINISH_ROUNDS,
    difficulty: state.difficulty,
  };
}

export type { StepEvent };
