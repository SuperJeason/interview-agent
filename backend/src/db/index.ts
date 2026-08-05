import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

// 设计 6 节:postgres.js 驱动 + drizzle,max 10 连接
type DB = ReturnType<typeof drizzle<typeof schema>>;

let client: postgres.Sql | null = null;
let db: DB | null = null;

export function createDb(url: string, max = 10) {
  client = postgres(url, { max, prepare: false });
  db = drizzle(client, { schema });
  return { client, db };
}

export function getClient(): postgres.Sql {
  if (!client) throw new Error('db 未初始化,先调用 createDb()');
  return client;
}

export function getDb(): DB {
  if (!db) throw new Error('db 未初始化,先调用 createDb()');
  return db;
}

// 乐观锁更新辅助(4.6):version 不匹配返回 null,调用方抛 409
export async function updateWithVersion<T>(
  table: any,
  id: string,
  patch: Record<string, unknown>,
  expectedVersion: number,
): Promise<T | null> {
  const rows = await getDb()
    .update(table)
    .set({ ...patch, version: expectedVersion + 1 })
    .where(and(eq(table.id, id), eq(table.version, expectedVersion)))
    .returning();
  return (rows[0] as T | undefined) ?? null;
}
