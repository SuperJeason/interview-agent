// 知识库嵌入队列:上传秒回,向量化后台补(4.4 异步化)。
// 流程:上传路由 addDocumentDeferred(chunks 落库,embedding null)→ enqueue(jobId=docId 幂等)
//       → worker 调 kb.embedDocument 补向量;失败重试 2 次,仍失败保持关键词降级(不阻塞)。
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { knowledgeDocs } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { KnowledgeBase } from './knowledge.js';

const JOB_OPTS = {
  attempts: 2,
  backoff: { type: 'exponential' as const, delay: 2000 },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
};

export class KbEmbedQueueService {
  private queue: Queue;
  private worker: Worker;
  private queueConn: IORedis;
  private workerConn: IORedis;

  constructor(
    private cfg: AppConfig,
    private kb: KnowledgeBase,
  ) {
    const mk = (): IORedis =>
      new IORedis(cfg.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    this.queueConn = mk();
    this.workerConn = mk();
    this.queue = new Queue('kb_embed', { connection: this.queueConn });
    this.worker = new Worker('kb_embed', (job) => this.process(job), {
      connection: this.workerConn,
      concurrency: 1, // 本地嵌入 CPU 密集,串行防打满
      lockDuration: 120_000,
    });
    this.worker.on('completed', (job) => {
      console.log(`[kb] 嵌入完成 ${job?.data?.docId ?? '?'}`);
    });
    this.worker.on('failed', (job, err) => {
      console.warn(`[kb] 嵌入失败(保持关键词降级) ${job?.data?.docId ?? '?'}: ${err.message}`);
    });
    this.worker.on('error', (err) => {
      console.error(`[kb] worker 错误: ${err.message}`);
    });
  }

  // 入队(幂等:jobId=docId);失败不阻塞上传——chunks 已落库,关键词检索仍可用
  async enqueue(docId: string, userId: string): Promise<void> {
    try {
      await this.queue.add('embed', { docId, userId }, { jobId: docId, ...JOB_OPTS });
    } catch (e) {
      console.error(`[kb] 嵌入入队失败: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async process(job: Job<{ docId: string; userId: string }>): Promise<void> {
    const { docId, userId } = job.data;
    const [doc] = await getDb()
      .select({ id: knowledgeDocs.id })
      .from(knowledgeDocs)
      .where(and(eq(knowledgeDocs.id, docId), eq(knowledgeDocs.userId, userId)))
      .limit(1);
    if (!doc) return; // 已删除
    await this.kb.embedDocument(docId);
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
