// 初始化数据库扩展(db:push 前置):CREATE EXTENSION IF NOT EXISTS vector
// 必须在 drizzle-kit push 之前执行,否则 vector(512) 列类型不存在
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('缺少 DATABASE_URL');
  process.exit(1);
}
const sql = postgres(url, { max: 1 });
await sql`CREATE EXTENSION IF NOT EXISTS vector`;
console.log('[db:init] vector 扩展已就绪');
await sql.end();
