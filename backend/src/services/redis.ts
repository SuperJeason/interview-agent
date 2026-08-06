import Redis from 'ioredis';

// Redis 封装(4.6):refresh token 白名单 / 面试状态热缓存 / 限流 / 用量计数。
// 所有方法级容错:Redis 不可用时返回 null/0,绝不阻塞主流程(记忆/用量是增强不是依赖)。
export class RedisService {
  private client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 200, 3000),
    });
    this.client.on('error', () => {
      /* 容错:不打印噪音,ping 会反映真实状态 */
    });
  }

  async connect(): Promise<void> {
    try {
      await this.client.connect();
    } catch {
      /* 忽略,后续操作自动降级 */
    }
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    try {
      return await this.client.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSec?: number): Promise<void> {
    try {
      if (ttlSec) await this.client.set(key, value, 'EX', ttlSec);
      else await this.client.set(key, value);
    } catch {
      /* 降级 */
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.client.del(key);
    } catch {
      /* 降级 */
    }
  }

  // 计数(限流):key 不存在则创建并设 TTL
  async incr(key: string, ttlSec?: number): Promise<number> {
    try {
      const n = await this.client.incr(key);
      if (ttlSec && n === 1) await this.client.expire(key, ttlSec);
      return n;
    } catch {
      return 0;
    }
  }

  // 计数递减(进行中面试数闸释放)
  async decr(key: string): Promise<number> {
    try {
      const n = await this.client.decr(key);
      if (n <= 0) await this.client.del(key);
      return n;
    } catch {
      return 0;
    }
  }

  // hash 字段自增(用量统计 usage:{userId}:{YYYY-MM})
  async hincrby(key: string, field: string, by = 1): Promise<void> {
    try {
      await this.client.hincrby(key, field, by);
    } catch {
      /* 降级 */
    }
  }

  // 读取整个 hash(用量统计查询)
  async hgetall(key: string): Promise<Record<string, string>> {
    try {
      return await this.client.hgetall(key);
    } catch {
      return {};
    }
  }

  // 分布式锁(4.7 并发 merge 用)
  async lock(key: string, ttlSec = 5): Promise<boolean> {
    try {
      const ok = await this.client.set(key, '1', 'EX', ttlSec, 'NX');
      return ok === 'OK';
    } catch {
      return true; // Redis 不可用时放行(DB 乐观锁仍是最后防线)
    }
  }

  async unlock(key: string): Promise<void> {
    await this.del(key);
  }

  get raw(): Redis {
    return this.client;
  }
}
