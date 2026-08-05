import postgres from 'postgres';

// 启动时幂等初始化:vector 扩展 + HNSW 索引。
// 表结构由 drizzle-kit push 同步(dev 工作流,见 package.json db:push)。
export async function ensureDatabaseSchema(sql: postgres.Sql): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS vector`;

  // HNSW 索引(vector_cosine_ops,4.4):表由 db:push 创建后建索引
  await sql`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'knowledge_chunks') THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw
                 ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)';
      END IF;
    END $$;
  `;
}
