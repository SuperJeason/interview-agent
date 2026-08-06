// Hono 入口(设计 8 节):配置校验 → db → 迁移 → 路由注册 → 启动
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { createDb, getClient } from './db/index.js';
import { ensureDatabaseSchema } from './db/migrate.js';
import { RedisService } from './services/redis.js';
import { KnowledgeBase } from './services/knowledge.js';
import { AuthService } from './services/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createResumesRouter } from './routes/resumes.js';
import { createKnowledgeRouter } from './routes/knowledge.js';
import { createInterviewsRouter } from './routes/interviews.js';
import { createMemoryRouter } from './routes/memory.js';
import { MemoryService } from './services/memory.js';
import { DebriefQueueService } from './services/debrief-queue.js';
import { InterviewInitQueueService } from './services/init-queue.js';
import { KbEmbedQueueService } from './services/kb-embed-queue.js';
import { getEmbedder } from './services/embedder.js';
import type { AppEnv } from './middleware/auth.js';
import type { LLMGateway } from './services/llm.js';

async function main(): Promise<void> {
  const cfg = loadConfig();

  // db
  const { client } = createDb(cfg.DATABASE_URL);
  await ensureDatabaseSchema(client);
  console.log('[db] 连接就绪 + vector 扩展确认');

  // redis(容错:不可用不阻塞)
  const redis = new RedisService(cfg.REDIS_URL);
  await redis.connect();
  console.log(`[redis] ${(await redis.ping()) ? '连接就绪' : '不可用(降级运行)'}`);

  // LLM 网关(4.9 日志/用量钩子):工厂按配置动态组装,业务代码只依赖 LLMGateway 接口
  const { createLLMGateway } = await import('./services/llm.js');
  let llm: LLMGateway | null = null;
  try {
    llm = createLLMGateway(cfg, redis);
    console.log(`[llm] provider 就绪: ${llm.providerCount} 个`);
  } catch (e) {
    console.error(`[llm] ${e instanceof Error ? e.message : e}`);
  }

  const auth = new AuthService(cfg, redis);

  // 异步复盘队列(4.5 队列化):worker 随进程常驻;SIGTERM/SIGINT 优雅关闭
  let debriefQueue: DebriefQueueService | null = null;
  let initQueue: InterviewInitQueueService | null = null;
  let kbEmbedQueue: KbEmbedQueueService | null = null;
  let memory: MemoryService | null = null;
  if (llm) {
    memory = new MemoryService(llm, redis);
    debriefQueue = new DebriefQueueService(cfg, llm, redis, memory);
    initQueue = new InterviewInitQueueService(cfg, llm, new KnowledgeBase(cfg), redis);
    console.log('[debrief] 异步复盘队列就绪(BullMQ worker 常驻)');
    console.log('[init] 会话初始化队列就绪(评分卡/背景检索后台补全)');
  }

  // ---- 应用 ----
  const app = new Hono<AppEnv>();

  // 最小 Web 对话页(M2 验收;M3 换 React + Vite)
  const page = readFileSync(join(import.meta.dirname, '..', 'public', 'index.html'), 'utf8');
  app.get('/', (c) => c.html(page));

  app.get('/healthz', async (c) => {
    const dbOk = await getClient()`SELECT 1`.then(() => true).catch(() => false);
    const redisOk = await redis.ping();
    const status = dbOk ? (redisOk ? 'ok' : 'degraded') : 'down';
    return c.json({ ok: status === 'ok', status, db: dbOk, redis: redisOk, llm: llm?.providerCount ?? 0, time: new Date().toISOString() });
  });

  // 路由挂载(auth 公开;resumes/knowledge/interviews 需登录)
  app.route('/api/auth', createAuthRouter(auth, redis));
  if (llm) {
    const kb = new KnowledgeBase(cfg);
    kbEmbedQueue = new KbEmbedQueueService(cfg, kb);
    console.log('[kb] 知识库嵌入队列就绪(上传秒回,向量后台补)');
    app.route('/api/resumes', createResumesRouter(cfg, llm, auth));
    app.route('/api/knowledge', createKnowledgeRouter(cfg, auth, kbEmbedQueue));
    app.route('/api/interviews', createInterviewsRouter(cfg, llm, kb, auth, debriefQueue!, initQueue!, memory));
    app.route('/api/me', createMemoryRouter(memory!, auth, redis));
    console.log('[routes] /api/resumes + /api/knowledge + /api/interviews + /api/me(memory) 已挂载(需登录)');
  } else {
    console.warn('[routes] 未配置 LLM provider,业务路由跳过(配置 .env 后重启即可)');
  }

  const port = cfg.PORT;
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`[server] listening on http://0.0.0.0:${info.port} (${cfg.NODE_ENV})`);
  });

  // 知识库嵌入预热:transformers.js 模型懒加载有 1-5s 初始化,启动后后台加载,
  // 避免用户首次面试/上传撞上冷加载(不阻塞启动,失败静默走关键词降级)
  setTimeout(() => {
    const t0 = Date.now();
    getEmbedder(cfg)
      .then((e) => console.log(`[embedder] 预热完成 ${Date.now() - t0}ms(${e?.kind ?? '不可用,关键词降级'})`))
      .catch(() => console.warn('[embedder] 预热失败(首次使用时会重试加载)'));
  }, 0);

  // 优雅退出:先停 worker(进行中任务交给 BullMQ 停滞恢复重新入队),再关队列连接
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      console.log(`[server] ${sig} 收到,优雅退出…`);
      const closing = [debriefQueue?.close(), initQueue?.close(), kbEmbedQueue?.close()].filter(Boolean) as Promise<void>[];
      Promise.allSettled(closing).finally(() => process.exit(0));
      setTimeout(() => process.exit(0), 8000).unref(); // 兜底,不无限挂起
    });
  }
}

main().catch((e) => {
  console.error('[startup] 启动失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
