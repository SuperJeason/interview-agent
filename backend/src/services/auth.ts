// 鉴权服务(设计 4.6):scrypt 密码哈希 + jose JWT + refresh token 白名单(Redis)
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../config.js';
import type { RedisService } from './redis.js';

const ACCESS_TTL = 15 * 60; // 15min
const REFRESH_TTL = 7 * 24 * 3600; // 7d

// ============ 密码哈希(scrypt,零依赖) ============

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt:${salt.toString('hex')}:${Buffer.from(hash).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split(':');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}

function scryptAsync(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

// ============ JWT ============

export class AuthService {
  private secret: Uint8Array;

  constructor(
    private cfg: AppConfig,
    private redis: RedisService,
  ) {
    this.secret = new TextEncoder().encode(cfg.JWT_SECRET);
  }

  async signAccessToken(userId: string): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TTL}s`)
      .sign(this.secret);
  }

  // refresh 白名单模式:token 带 jti,Redis 存 refresh:{userId}:{jti} → 1
  async issueRefreshToken(userId: string): Promise<{ token: string; jti: string }> {
    const jti = randomBytes(16).toString('hex');
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${REFRESH_TTL}s`)
      .sign(this.secret);
    await this.redis.set(`refresh:${userId}:${jti}`, '1', REFRESH_TTL);
    return { token, jti };
  }

  async rotateRefresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string } | null> {
    try {
      const { payload } = await jwtVerify(refreshToken, this.secret);
      if (!payload.sub || !payload.jti) return null;
      const key = `refresh:${payload.sub}:${payload.jti}`;
      const exists = await this.redis.get(key);
      if (exists === null) return null; // 已登出/过期/被轮换
      // 白名单轮换:删旧发新(4.6 令牌轮换)
      await this.redis.del(key);
      const accessToken = await this.signAccessToken(payload.sub);
      const issued = await this.issueRefreshToken(payload.sub);
      return { accessToken, refreshToken: issued.token };
    } catch {
      return null;
    }
  }

  async logout(userId: string, refreshToken: string): Promise<void> {
    try {
      const { payload } = await jwtVerify(refreshToken, this.secret);
      if (payload.jti) await this.redis.del(`refresh:${userId}:${payload.jti}`);
    } catch {
      /* token 已失效,无需清理 */
    }
  }

  async verifyAccessToken(token: string): Promise<string | null> {
    try {
      const { payload } = await jwtVerify(token, this.secret);
      return payload.sub ?? null;
    } catch {
      return null;
    }
  }
}
