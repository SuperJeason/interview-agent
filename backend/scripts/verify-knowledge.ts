// 知识库检索冒烟验证(M1 验收辅助)
// 用法:docker compose run --rm backend npm run verify:kb [查询词]
import { loadConfig } from '../src/config.js';
import { createDb, getDb } from '../src/db/index.js';
import { ensureDatabaseSchema } from '../src/db/migrate.js';
import { eq } from 'drizzle-orm';
import { users } from '../src/db/schema.js';
import { KnowledgeBase } from '../src/services/knowledge.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const { client } = createDb(cfg.DATABASE_URL);
  await ensureDatabaseSchema(client);

  const [u] = await getDb().select().from(users).where(eq(users.username, 'demo')).limit(1);
  if (!u) throw new Error('demo 用户不存在,先 npm run seed');

  const query = process.argv[2] ?? 'Redis 持久化怎么保证数据不丢';
  const kb = new KnowledgeBase(cfg);
  const r = await kb.search({ userId: u.id, query, topK: 3 });
  console.log(`查询「${query}」→ 命中 ${r.length} 块`);
  for (const c of r) {
    console.log(` - [${c.docName}#${c.chunkIndex}] dist=${c.distance.toFixed(3)} | ${c.text.slice(0, 50)}...`);
  }
  const ctx = kb.buildContext(r, 300);
  console.log(`buildContext: ${ctx.length} 字符(预算 300 tokens)`);
  process.exit(0);
}

main().catch((e) => {
  console.error('[verify] 失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
