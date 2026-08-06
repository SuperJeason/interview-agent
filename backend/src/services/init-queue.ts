// 会话初始化队列(4.1.2 创建秒回版):定制评分卡 + 背景检索后台补全。
// 流程:create 路由 enqueue(interviewId 幂等)→ worker 从 DB 重建 InitInput →
//       finalizeInit(评分卡 LLM + 背景检索并行)→ 乐观锁写回 rubric / config.background。
// 降级设计:LLM/检索失败不抛错(内部兜底默认卡/空背景),会话始终可用;
//           乐观锁冲突重试 3 次(用户已作答时 answer 流程会改 state,只覆盖 rubric 与 background)。
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { and, eq } from 'drizzle-orm';
import { getDb, updateWithVersion } from '../db/index.js';
import { interviews, resumes } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { LLMService } from './llm.js';
import type { KnowledgeBase } from './knowledge.js';
import { ReplanningInterviewer, type InitInput } from './interview-agent.js';
import { interviewStateSchema } from '../types.js';

const JOB_OPTS = {
  attempts: 2,
  backoff: { type: 'exponential' as const, delay: 2000 },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
};

export class InterviewInitQueueService {
  private queue: Queue;
  private worker: Worker;
  private queueConn: IORedis;
  private workerConn: IORedis;
  private interviewer: ReplanningInterviewer;

  constructor(
    private cfg: AppConfig,
    llm: LLMService,
    kb: KnowledgeBase,
  ) {
    this.interviewer = new ReplanningInterviewer(cfg, llm, kb);
    // BullMQ 要求阻塞连接 maxRetriesPerRequest=null;Queue 与 Worker 各用独立连接
    const mk = (): IORedis =>
      new IORedis(cfg.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    this.queueConn = mk();
    this.workerConn = mk();
    this.queue = new Queue('interview_init', { connection: this.queueConn });
    this.worker = new Worker('interview_init', (job) => this.process(job), {
      connection: this.workerConn,
      concurrency: 2, // 评分卡 + 检索是单次 jsonCall,2 并发对 provider 压力很小
      lockDuration: 120_000,
    });
    this.worker.on('completed', (job) => {
      console.log(`[init] 会话初始化补全完成 ${job?.data?.interviewId ?? '?'}`);
    });
    this.worker.on('failed', (job, err) => {
      console.error(`[init] 会话初始化补全失败 ${job?.data?.interviewId ?? '?'}: ${err.message}`);
    });
    this.worker.on('error', (err) => {
      console.error(`[init] worker 错误: ${err.message}`);
    });
  }

  // 入队(幂等:jobId=interviewId)。失败不阻塞创建——占位状态(默认卡/空背景)完全可用
  async enqueue(interviewId: string, userId: string): Promise<void> {
    try {
      await this.queue.add(
        'init',
        { interviewId, userId },
        { jobId: interviewId, ...JOB_OPTS },
      );
    } catch (e) {
      console.error(`[init] 入队失败,会话保持默认评分卡: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async process(job: Job<{ interviewId: string; userId: string }>): Promise<void> {
    const { interviewId, userId } = job.data;
    const [row] = await getDb()
      .select()
      .from(interviews)
      .where(and(eq(interviews.id, interviewId), eq(interviews.userId, userId)))
      .limit(1);
    if (!row) return; // 已删除

    // 从 DB 重建 InitInput(与 create 路由同源,不信任 job 载荷之外的数据)
    const cfgJson = (row.configJson ?? {}) as {
      role?: string;
      level?: string;
      jd?: string;
      company?: string;
      persona?: string;
      carry_review?: boolean;
      resume_id?: string | null;
    };
    let resumeStructured: unknown = null;
    let reviewPriorities: string[] = [];
    if (row.resumeId) {
      const [resume] = await getDb().select().from(resumes).where(eq(resumes.id, row.resumeId)).limit(1);
      if (resume) {
        resumeStructured = resume.structuredJson;
        if (cfgJson.carry_review && resume.reviewJson) {
          const pri = (resume.reviewJson as any)?.priorities;
          if (Array.isArray(pri)) reviewPriorities = pri;
        }
      }
    }
    const input: InitInput = {
      userId,
      resumeId: row.resumeId ?? undefined,
      resumeStructured,
      reviewPriorities,
      role: cfgJson.role ?? '',
      level: cfgJson.level ?? '',
      jd: cfgJson.jd ?? '',
      company: cfgJson.company ?? '',
      persona: cfgJson.persona ?? '',
      carryReview: cfgJson.carry_review ?? false,
    };

    const { rubric, background } = await this.interviewer.finalizeInit(input);

    // 乐观锁写回:只覆盖 rubric 与 config.background,不动 directions/rounds 等
    // (answer 流程可能已推进会话,version 冲突则重读重试)
    for (let attempt = 0; attempt < 3; attempt++) {
      const [cur] = await getDb().select().from(interviews).where(eq(interviews.id, interviewId)).limit(1);
      if (!cur) return;
      const state = interviewStateSchema.parse(cur.stateJson);
      state.rubric = rubric;
      const configJson = { ...(cur.configJson as object), background };
      const updated = await updateWithVersion(interviews, interviewId, { stateJson: state, configJson }, cur.version);
      if (updated) return;
    }
    console.warn(`[init] ${interviewId} 写回冲突 3 次仍未成功,保留默认评分卡`);
  }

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
