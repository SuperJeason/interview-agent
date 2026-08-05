// 鉴权中间件(4.6):Bearer 校验 → 注入 userId
import type { Context, MiddlewareHandler } from 'hono';
import type { AuthService } from '../services/auth.js';

export type AppEnv = {
  Variables: {
    userId: string;
    auth: AuthService;
  };
};

export function authMiddleware(auth: AuthService): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const header = c.req.header('Authorization');
    if (!header?.startsWith('Bearer ')) {
      return c.json({ error: '未登录' }, 401);
    }
    const userId = await auth.verifyAccessToken(header.slice(7));
    if (!userId) {
      return c.json({ error: '登录已过期,请重新登录' }, 401);
    }
    c.set('userId', userId);
    c.set('auth', auth);
    await next();
  };
}

export function getUserId(c: Context<AppEnv>): string {
  return c.get('userId');
}
