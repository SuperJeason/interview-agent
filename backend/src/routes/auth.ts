// 认证路由(设计 7 节):register / login / refresh / logout / me
import { Hono } from 'hono';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { users } from '../db/schema.js';
import { AuthService, hashPassword, verifyPassword } from '../services/auth.js';
import type { RedisService } from '../services/redis.js';
import { authMiddleware, type AppEnv } from '../middleware/auth.js';

const credentialsSchema = z.object({
  username: z.string().min(2).max(64).regex(/^[a-zA-Z0-9_.-]+$/, '用户名只能包含字母数字._-'),
  password: z.string().min(6).max(128),
});

export function createAuthRouter(auth: AuthService, redis: RedisService): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.post('/register', async (c) => {
    const body = credentialsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: `参数无效: ${body.error.issues[0]?.message}` }, 400);

    const existing = await getDb().select().from(users).where(eq(users.username, body.data.username)).limit(1);
    if (existing.length > 0) return c.json({ error: '用户名已存在' }, 409);

    const passwordHash = await hashPassword(body.data.password);
    const [user] = await getDb()
      .insert(users)
      .values({ username: body.data.username, passwordHash })
      .returning({ id: users.id, username: users.username });
    if (!user) return c.json({ error: '注册失败' }, 500);

    return c.json({ id: user.id, username: user.username }, 201);
  });

  router.post('/login', async (c) => {
    const body = credentialsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: '参数无效' }, 400);

    const [user] = await getDb().select().from(users).where(eq(users.username, body.data.username)).limit(1);
    if (!user) return c.json({ error: '用户名或密码错误' }, 401);
    const ok = await verifyPassword(body.data.password, user.passwordHash);
    if (!ok) return c.json({ error: '用户名或密码错误' }, 401);

    const accessToken = await auth.signAccessToken(user.id);
    const { token: refreshToken } = await auth.issueRefreshToken(user.id);
    return c.json({ accessToken, refreshToken, user: { id: user.id, username: user.username } });
  });

  router.post('/refresh', async (c) => {
    const { refreshToken } = await c.req.json().catch(() => ({})) as { refreshToken?: string };
    if (!refreshToken) return c.json({ error: '缺少 refreshToken' }, 400);
    const rotated = await auth.rotateRefresh(refreshToken);
    if (!rotated) return c.json({ error: 'refresh token 无效或已过期' }, 401);
    return c.json(rotated);
  });

  router.post('/logout', authMiddleware(auth), async (c) => {
    const { refreshToken } = await c.req.json().catch(() => ({})) as { refreshToken?: string };
    if (refreshToken) await auth.logout(c.get('userId'), refreshToken);
    return c.json({ ok: true });
  });

  router.get('/me', authMiddleware(auth), async (c) => {
    const [user] = await getDb()
      .select({ id: users.id, username: users.username, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, c.get('userId')))
      .limit(1);
    if (!user) return c.json({ error: '用户不存在' }, 404);
    return c.json(user);
  });

  // 个人资料编辑(设置页):改用户名,规则与注册一致 + 唯一性校验
  router.patch('/me', authMiddleware(auth), async (c) => {
    const body = credentialsSchema.pick({ username: true }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: `参数无效: ${body.error.issues[0]?.message}` }, 400);

    const userId = c.get('userId');
    const [existing] = await getDb()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, body.data.username))
      .limit(1);
    if (existing && existing.id !== userId) return c.json({ error: '用户名已存在' }, 409);

    const [user] = await getDb()
      .update(users)
      .set({ username: body.data.username })
      .where(eq(users.id, userId))
      .returning({ id: users.id, username: users.username, createdAt: users.createdAt });
    if (!user) return c.json({ error: '用户不存在' }, 404);
    return c.json(user);
  });

  return router;
}
