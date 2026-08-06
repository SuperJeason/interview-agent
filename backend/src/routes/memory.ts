// 长期记忆路由(设计 4.7):/api/me/profile(查看/编辑/重置/撤销/短板解决)+ /api/me/memory/snapshots(存档点)
import { Hono } from 'hono';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { interviews } from '../db/schema.js';
import { profileJsonSchema } from '../types.js';
import type { MemoryService } from '../services/memory.js';
import type { RedisService } from '../services/redis.js';
import { authMiddleware, type AppEnv } from '../middleware/auth.js';
import type { AuthService } from '../services/auth.js';

const resetSchema = z.object({
  scope: z.enum(['all', 'weak_spots', 'dimensions', 'preferences', 'covered']),
});

const snapshotSchema = z.object({
  name: z.string().min(1).max(64),
  note: z.string().max(500).optional(),
});

const weakSpotSchema = z.object({
  topic: z.string().min(1).max(64),
});

export function createMemoryRouter(memory: MemoryService, auth: AuthService, redis?: RedisService): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  router.use('*', authMiddleware(auth));

  // 用量统计(4.9):月度调用/token/provider 分布 + 知识库利用率(rounds.used_context 聚合)
  // 全量扫 interviews 较重 → Redis 缓存 5 分钟
  router.get('/usage', async (c) => {
    const userId = c.get('userId');
    const month = new Date().toISOString().slice(0, 7);
    const cacheKey = `usage_stats:${userId}`;
    if (redis) {
      const cached = await redis.get(cacheKey);
      if (cached) return c.json(JSON.parse(cached));
    }
    let usage = { calls: 0, tokensIn: 0, tokensOut: 0, providers: {} as Record<string, number> };
    if (redis) {
      const raw = await redis.hgetall(`usage:${userId}:${month}`);
      usage = {
        calls: Number(raw.calls ?? 0),
        tokensIn: Number(raw.tokens_in ?? 0),
        tokensOut: Number(raw.tokens_out ?? 0),
        providers: Object.fromEntries(
          Object.entries(raw)
            .filter(([k]) => k.startsWith('provider:'))
            .map(([k, v]) => [k.slice('provider:'.length), Number(v)]),
        ),
      };
    }
    // 知识库利用率:全量面试轮次的 used_context 聚合(量小,直接查)
    const rows = await getDb().select({ stateJson: interviews.stateJson }).from(interviews).where(eq(interviews.userId, userId));
    let totalRounds = 0;
    let usedRounds = 0;
    for (const r of rows) {
      const rounds = (r.stateJson as { rounds?: Array<{ used_context?: boolean }> })?.rounds ?? [];
      for (const rd of rounds) {
        if (typeof rd.used_context === 'boolean') {
          totalRounds += 1;
          if (rd.used_context) usedRounds += 1;
        }
      }
    }
    const payload = {
      month,
      ...usage,
      kb_usage: totalRounds ? { total_rounds: totalRounds, used_rounds: usedRounds, pct: Math.round((usedRounds / totalRounds) * 100) } : null,
    };
    if (redis) await redis.set(cacheKey, JSON.stringify(payload), 300);
    return c.json(payload);
  });

  // 查看画像
  router.get('/profile', async (c) => {
    const p = await memory.getProfile(c.get('userId'));
    return c.json(p);
  });

  // 手动编辑(完整替换,需通过 schema 校验)
  router.put('/profile', async (c) => {
    const body = profileJsonSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: `画像数据无效: ${body.error.issues[0]?.message}` }, 400);
    await memory.upsertProfilePublic(c.get('userId'), body.data);
    return c.json({ ok: true });
  });

  // 手动标记短板已解决
  router.post('/profile/weak-spots/resolve', async (c) => {
    const body = weakSpotSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'topic 无效' }, 400);
    await memory.resolveWeakSpot(c.get('userId'), body.data.topic);
    return c.json({ ok: true });
  });

  // 软重置(快照 → 清空 scope,可撤销)
  router.post('/profile/reset', async (c) => {
    const body = resetSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'scope 无效' }, 400);
    await memory.reset(c.get('userId'), body.data.scope);
    return c.json({ ok: true });
  });

  // 撤销最近一次重置
  router.post('/profile/reset/undo', async (c) => {
    const ok = await memory.undoReset(c.get('userId'));
    if (!ok) return c.json({ error: '没有可撤销的快照' }, 404);
    return c.json({ ok: true });
  });

  // LLM 压缩整理(手动触发)
  router.post('/profile/compact', async (c) => {
    await memory.compact(c.get('userId'));
    return c.json({ ok: true });
  });

  // 存档点:创建 / 列表 / 加载 / 删除
  router.post('/memory/snapshots', async (c) => {
    const body = snapshotSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'name 无效' }, 400);
    const row = await memory.createSnapshot(c.get('userId'), body.data.name, body.data.note);
    return c.json(row, 201);
  });

  router.get('/memory/snapshots', async (c) => {
    return c.json(await memory.listSnapshots(c.get('userId')));
  });

  router.post('/memory/snapshots/:id/load', async (c) => {
    const r = await memory.loadSnapshot(c.get('userId'), c.req.param('id'));
    if (!r.ok) return c.json({ error: '存档点不存在' }, 404);
    return c.json({ ok: true, goal: r.goal });
  });

  router.delete('/memory/snapshots/:id', async (c) => {
    const ok = await memory.deleteSnapshot(c.get('userId'), c.req.param('id'));
    if (!ok) return c.json({ error: '存档点不存在' }, 404);
    return c.json({ ok: true });
  });

  return router;
}
