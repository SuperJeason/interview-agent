// 异步复盘队列(设计 4.5 队列化):BullMQ(复用已有 Redis)+ 后台 worker。
// 结束面试 → enqueue(interviewId 幂等去重)→ SSE 立即返回;worker 后台跑 debrief.run。
// 状态机(interviews.debrief_status):none → queued → running → done / failed(重试耗尽)
//   - 重试:BullMQ attempts=3 指数退避;最终失败由 worker 'failed' 事件落库 failed + error
//   - 进度:worker 写 Redis debrief_progress:{interviewId}(1h TTL),status 接口透出
//   - 停滞恢复:worker 崩溃/被杀后 BullMQ 自动把 active 任务重新入队
//   - reopen 保护:任务执行时若面试已恢复 in_progress,跳过(报告等下次 finish 重新生成)
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { interviews, reports, resumes } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { LLMGateway } from './llm.js';
import { Debrief, type DebriefProgress } from './debrief.js';
import { interviewStateSchema, type ReportJson } from '../types.js';
import type { RedisService } from './redis.js';
import type { MemoryService } from './memory.js';

export type DebriefStatus = 'none' | 'queued' | 'running' | 'done' | 'failed';

export interface DebriefStatusInfo {
  status: DebriefStatus;
  error?: string | null;
  progress?: DebriefProgress | null;
  has_report: boolean;
  report?: ReportJson; // done 时附带,省一次请求
}

const PROGRESS_KEY = (id: string): string => `debrief_progress:${id}`;

const JOB_OPTS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5000 }, // 5s → 10s → 20s
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
};

export class DebriefQueueService {
  private queue: Queue;
  private worker: Worker;
  private queueConn: IORedis;
  private workerConn: IORedis;
  private debrief: Debrief;

  constructor(
    private cfg: AppConfig,
    private llm: LLMGateway,
    private redis: RedisService,
    private memory?: MemoryService, // 报告生成后合并进长期记忆(4.7;失败不阻塞)
  ) {
    this.debrief = new Debrief(cfg, llm);
    // BullMQ 要求阻塞连接 maxRetriesPerRequest=null;Queue 与 Worker 各用独立连接(官方推荐)
    const mk = (): IORedis =>
      new IORedis(cfg.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    this.queueConn = mk();
    this.workerConn = mk();
    this.queue = new Queue('debrief', { connection: this.queueConn });
    this.worker = new Worker('debrief', (job) => this.process(job), {
      connection: this.workerConn,
      concurrency: 1, // debrief.run 内部已 4 并发调 LLM;单 worker 串行防打爆单一 provider
      lockDuration: 120_000, // 单次复盘可达数分钟;锁自动续期,防误判 stalled
    });
    this.worker.on('completed', (job) => {
      console.log(`[debrief] 完成 ${job?.data?.interviewId ?? job?.id ?? '?'}`);
    });
    // 重试耗尽(最终失败)→ 落 failed 状态,前端可触发重试
    this.worker.on('failed', async (job, err) => {
      if (!job) return;
      const interviewId = (job.data as { interviewId?: string })?.interviewId;
      if (!interviewId) return;
      try {
        await getDb()
          .update(interviews)
          .set({ debriefStatus: 'failed', debriefError: err.message.slice(0, 500) })
          .where(eq(interviews.id, interviewId));
      } catch (e) {
        console.error(`[debrief] failed 状态落库失败: ${e instanceof Error ? e.message : e}`);
      }
      await this.redis.del(PROGRESS_KEY(interviewId));
      console.error(`[debrief] 失败 ${interviewId}: ${err.message}`);
    });
    this.worker.on('error', (err) => {
      console.error(`[debrief] worker 错误: ${err.message}`);
    });
  }

  // 入队(幂等:jobId=interviewId,BullMQ 自动去重;状态先行落库,队列不可用时可见 failed)
  async enqueue(interviewId: string, userId: string): Promise<void> {
    await getDb()
      .update(interviews)
      .set({ debriefStatus: 'queued', debriefError: null })
      .where(eq(interviews.id, interviewId));
    try {
      await this.queue.add(
        'debrief',
        { interviewId, userId },
        { jobId: interviewId, ...JOB_OPTS },
      );
    } catch (e) {
      console.error(`[debrief] 入队失败(Redis 不可用?): ${e instanceof Error ? e.message : e}`);
      await getDb()
        .update(interviews)
        .set({ debriefStatus: 'failed', debriefError: `入队失败: ${e instanceof Error ? e.message : e}`.slice(0, 500) })
        .where(eq(interviews.id, interviewId));
    }
  }

  // 重试(仅 failed 或 none 且无报告;queued/running 幂等返回;done 拒绝)
  async retry(interviewId: string, userId: string): Promise<DebriefStatus> {    const [iv] = await getDb()
      .select({ status: interviews.status, debriefStatus: interviews.debriefStatus })
      .from(interviews)
      .where(and(eq(interviews.id, interviewId), eq(interviews.userId, userId)))
      .limit(1);
    if (!iv) throw new Error('面试不存在');
    if (iv.status !== 'finished') throw new Error('面试未结束,无需复盘');
    const current = iv.debriefStatus as DebriefStatus;
    if (current === 'queued' || current === 'running') return current;
    if (current === 'done') throw new Error('复盘报告已生成,无需重试');
    await this.enqueue(interviewId, userId);
    return 'queued';
  }

  /** 删除会话时移除排队中的复盘任务(尽早清理;worker 对已删会话也会跳过,双保险) */
  async remove(interviewId: string): Promise<void> {
    try {
      await this.queue.remove(interviewId);
    } catch {
      /* 任务可能已完成/不存在/正被执行,忽略 */
    }
  }

  // 状态 + 进度 + 报告(有效状态:有报告即 done,兼容队列化之前的存量数据)
  async getStatus(interviewId: string): Promise<DebriefStatusInfo> {
    const [iv] = await getDb()
      .select({
        debriefStatus: interviews.debriefStatus,
        debriefError: interviews.debriefError,
      })
      .from(interviews)
      .where(eq(interviews.id, interviewId))
      .limit(1);
    if (!iv) throw new Error('面试不存在');

    let progress: DebriefProgress | null = null;
    const raw = await this.redis.get(PROGRESS_KEY(interviewId));
    if (raw) {
      try {
        progress = JSON.parse(raw) as DebriefProgress;
      } catch {
        progress = null;
      }
    }

    const [rep] = await getDb()
      .select({ reportJson: reports.reportJson })
      .from(reports)
      .where(eq(reports.interviewId, interviewId))
      .limit(1);
    const hasReport = rep !== undefined;

    const status: DebriefStatus = hasReport ? 'done' : (iv.debriefStatus as DebriefStatus);
    return {
      status,
      error: iv.debriefError,
      progress: status === 'done' || status === 'failed' ? null : progress,
      has_report: hasReport,
      report: hasReport ? (rep.reportJson as ReportJson) : undefined,
    };
  }

  // worker 任务主体
  private async process(job: Job<{ interviewId: string; userId: string }>): Promise<void> {
    const { interviewId, userId } = job.data;
    try {
      const [iv] = await getDb()
        .select()
        .from(interviews)
        .where(and(eq(interviews.id, interviewId), eq(interviews.userId, userId)))
        .limit(1);
      if (!iv) return; // 面试已删除,任务丢弃
      if (iv.status !== 'finished') {
        // 已被 reopen:本次报告作废,等下次 finish 重新入队
        await getDb()
          .update(interviews)
          .set({ debriefStatus: 'none', debriefError: null })
          .where(eq(interviews.id, interviewId));
        return;
      }

      await getDb()
        .update(interviews)
        .set({ debriefStatus: 'running', debriefStartedAt: new Date(), debriefError: null })
        .where(eq(interviews.id, interviewId));

      const state = interviewStateSchema.parse(iv.stateJson);
      let resume: unknown = null;
      if (iv.resumeId) {
        const [r] = await getDb().select().from(resumes).where(eq(resumes.id, iv.resumeId)).limit(1);
        resume = r?.structuredJson ?? null;
      }

      const report = await this.debrief.run({
        state,
        resume,
        trace: { userId, interviewId },
        onProgress: (p) => this.redis.set(PROGRESS_KEY(interviewId), JSON.stringify(p), 3600),
      });

      // 幂等覆盖(重复复盘/reopen 后再次 finish)
      await getDb().delete(reports).where(eq(reports.interviewId, interviewId));
      await getDb().insert(reports).values({ interviewId, reportJson: report });
      // 合并进长期记忆画像(4.7):短板/维度/亮点/已覆盖主题;失败不阻塞报告落库
      if (this.memory) {
        try {
          await this.memory.mergeDebrief(userId, report, { interviewId });
        } catch (e) {
          console.warn(`[debrief] 画像合并失败(跳过): ${e instanceof Error ? e.message : e}`);
        }
      }
      await this.redis.del(PROGRESS_KEY(interviewId));
      await getDb()
        .update(interviews)
        .set({ debriefStatus: 'done', debriefFinishedAt: new Date() })
        .where(eq(interviews.id, interviewId));
    } catch (e) {
      // 抛出 → BullMQ 指数退避重试;最终失败由 'failed' 事件落 failed 状态
      throw new Error(`复盘失败: ${e instanceof Error ? e.message : e}`);
    }
  }

  // 优雅关闭(SIGTERM/SIGINT;先停 worker 再关队列)
  async close(): Promise<void> {
    try {
      await this.worker.close();
    } catch {
      /* 忽略 */
    }
    try {
      await this.queue.close();
    } catch {
      /* 忽略 */
    }
    this.workerConn.disconnect();
    this.queueConn.disconnect();
  }
}
