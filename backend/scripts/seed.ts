// seed 脚本(M1 ⑦ 验收用):创建测试用户 + 示例知识文档
// 用法:docker compose run --rm backend npm run seed
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/index.js';
import { ensureDatabaseSchema } from '../src/db/migrate.js';
import { getDb } from '../src/db/index.js';
import { users } from '../src/db/schema.js';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../src/services/auth.js';
import { KnowledgeBase } from '../src/services/knowledge.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const { client } = createDb(cfg.DATABASE_URL);
  await ensureDatabaseSchema(client);

  const username = process.env.SEED_USERNAME ?? 'demo';
  const password = process.env.SEED_PASSWORD ?? 'demo123456';
  let [user] = await getDb().select().from(users).where(eq(users.username, username)).limit(1);
  if (!user) {
    const [created] = await getDb()
      .insert(users)
      .values({ username, passwordHash: await hashPassword(password) })
      .returning();
    user = created!;
    console.log(`[seed] 用户 ${username} 已创建`);
  } else {
    console.log(`[seed] 用户 ${username} 已存在`);
  }

  // 示例知识文档
  const kb = new KnowledgeBase(cfg);
  const doc = await kb.addDocument({
    userId: user.id,
    title: '示例:Redis 面试知识点',
    sourceType: 'tech',
    rawText: `# Redis 持久化
Redis 支持两种持久化方式:RDB(快照)和 AOF(追加日志)。
RDB 在指定时间间隔内生成内存快照,恢复快但可能丢失最近一次快照之后的数据。
AOF 记录每次写命令,数据安全性更高,可通过 appendfsync 策略控制同步频率。

# Redis 淘汰策略
Redis 内存达到 maxmemory 后按策略淘汰键:noeviction / allkeys-lru / volatile-lru 等。
LRU 近似实现,不是严格 LRU。

# 缓存穿透与雪崩
穿透:查询不存在的数据,绕过缓存打 DB。解决:布隆过滤器 / 空值缓存。
雪崩:大量 key 同时过期。解决:过期时间加随机抖动 / 多级缓存。`,
  });
  console.log(`[seed] 示例知识文档已写入: ${doc.chunkCount} 块,嵌入=${doc.embedded}`);
  console.log('[seed] 完成。验收:注册 → 传文档 → /api/knowledge/search 检索命中');
  process.exit(0);
}

main().catch((e) => {
  console.error('[seed] 失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
