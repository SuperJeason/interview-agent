import { z } from 'zod';

// env 配置校验(设计 8 节 config.ts)
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),

  // 存储(6 节)
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  // 鉴权(4.6)
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-in-prod'),

  // LLM 网关(5 节):OpenAI 兼容,至少一个 provider 有 key
  DEEPSEEK_API_KEY: z.string().optional(),
  DEEPSEEK_BASE_URL: z.string().default('https://api.deepseek.com'),
  QWEN_API_KEY: z.string().optional(),
  QWEN_BASE_URL: z.string().default('https://dashscope.aliyuncs.com/compatible-mode/v1'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  DEFAULT_MODEL: z.string().default(''), // 空 = 用各 provider 默认模型

  // 嵌入(4.4):本地 transformers.js 优先;填了 API 走外部(仅接受 512 维)
  EMBEDDING_API_KEY: z.string().optional(),
  EMBEDDING_BASE_URL: z.string().optional(),
  EMBED_MODEL: z.string().default('Xenova/bge-small-zh-v1.5'),

  // 面试安全网(4.1.5)
  MAX_ROUNDS: z.coerce.number().int().default(12),
  MIN_AGENT_FINISH_ROUNDS: z.coerce.number().int().default(4),
  MAX_ACTIVE_INTERVIEWS: z.coerce.number().int().default(3),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`配置无效(${detail})`);
  }
  return parsed.data;
}
