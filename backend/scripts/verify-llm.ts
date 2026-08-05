// LLM 网关冒烟验证(M1 验收辅助):JSON mode + 流式增量双链路
// 用法:docker compose run --rm backend npm run verify:llm
import { loadConfig } from '../src/config.js';
import { LLMService } from '../src/services/llm.js';
import { z } from 'zod';

const answerEvalSchema = z.object({
  score: z.number().int().min(1).max(5),
  strengths: z.array(z.string()).max(3),
  weaknesses: z.array(z.string()).max(3),
  evidence: z.string(),
});

async function main(): Promise<void> {
  const cfg = loadConfig();
  const llm = LLMService.fromConfig(cfg);
  console.log(`[verify] provider: ${llm.providerCount} 个`);

  // 1. JSON mode + zod 校验
  const t0 = Date.now();
  const res = await llm.jsonCall({
    system: '你是严谨的面试评估员,严格按评分卡打分。',
    user: '题目:请介绍 Redis 持久化。回答:Redis 支持 RDB 和 AOF 两种持久化,RDB 是快照,AOF 记录写命令,可以通过 appendfsync 控制同步频率。',
    schema: answerEvalSchema,
    trace: { action: 'verify' },
  });
  console.log(`[verify] jsonCall OK(${Date.now() - t0}ms, provider=${res.provider}, model=${res.model})`);
  console.log('  score =', res.data.score, '| evidence =', res.data.evidence.slice(0, 60));

  // 2. 流式 + 增量解析
  const deltaSchema = z.object({ answer: z.string() });
  const deltas: string[] = [];
  const t1 = Date.now();
  for await (const ev of llm.streamJson({
    system: '你是测试助手。',
    user: '用一句话介绍 Redis(30 字以内)。',
    schema: deltaSchema,
    deltaPaths: ['answer'],
    trace: { action: 'verify' },
  })) {
    if (ev.type === 'delta') deltas.push(ev.value);
    if (ev.type === 'complete') console.log(`[verify] streamJson OK(${Date.now() - t1}ms) delta 次数=${deltas.length}, answer=${(ev.data as any).answer?.slice(0, 40)}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('[verify] 失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
