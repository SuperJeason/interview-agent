// 嵌入服务(设计 4.4):本地 transformers.js(bge-small-zh-v1.5)→ 外部 API → null(关键词降级)
// 懒加载 + 失败降级:嵌入不可用绝不阻塞知识库主流程。
import type { AppConfig } from '../config.js';

export interface Embedder {
  readonly kind: 'local' | 'api';
  embed(texts: string[]): Promise<number[][]>;
}

const EMBED_DIM = 512;
let singleton: Embedder | null | undefined; // undefined = 未初始化,null = 不可用

export async function getEmbedder(cfg: AppConfig): Promise<Embedder | null> {
  if (singleton !== undefined) return singleton;
  singleton = await tryLocal(cfg) ?? await tryApi(cfg) ?? null;
  if (singleton === null) {
    console.warn('[embedder] 本地/外部嵌入均不可用,知识库将降级为关键词检索');
  }
  return singleton;
}

// 测试/重载用
export function resetEmbedder(): void {
  singleton = undefined;
}

async function tryLocal(cfg: AppConfig): Promise<Embedder | null> {
  try {
    // 动态 import:@huggingface/transformers 体积大,懒加载避免拖慢启动
    const { pipeline, env } = await import('@huggingface/transformers');
    // 模型缓存放到项目 data 目录(容器挂载 ./data:/data)
    env.cacheDir = process.env.HF_CACHE_DIR ?? '/data/models';
    const extractor = await pipeline('feature-extraction', cfg.EMBED_MODEL, { dtype: 'q8' });
    return {
      kind: 'local',
      async embed(texts: string[]): Promise<number[][]> {
        const out = await extractor(texts, { pooling: 'mean', normalize: true });
        const list: number[][] = Array.isArray(out) ? (out as any).map((t: any) => t.tolist()) : (out as any).tolist();
        for (const vec of list) {
          if (vec.length !== EMBED_DIM) throw new Error(`嵌入维度 ${vec.length} != ${EMBED_DIM}`);
        }
        return list;
      },
    };
  } catch (e) {
    console.warn(`[embedder] 本地嵌入不可用: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

async function tryApi(cfg: AppConfig): Promise<Embedder | null> {
  if (!cfg.EMBEDDING_API_KEY || !cfg.EMBEDDING_BASE_URL) return null;
  try {
    const res = await fetch(`${cfg.EMBEDDING_BASE_URL}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.EMBEDDING_API_KEY}` },
      body: JSON.stringify({ input: ['ping'], model: 'text-embedding-3-small' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as any;
    const dim = data?.data?.[0]?.embedding?.length;
    if (dim !== EMBED_DIM) {
      console.warn(`[embedder] 外部嵌入维度 ${dim} != ${EMBED_DIM}(需 512 维),忽略外部 API`);
      return null;
    }
    return {
      kind: 'api',
      async embed(texts: string[]): Promise<number[][]> {
        const r = await fetch(`${cfg.EMBEDDING_BASE_URL}/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.EMBEDDING_API_KEY}` },
          body: JSON.stringify({ input: texts, model: 'text-embedding-3-small' }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as any;
        return d.data.map((x: any) => x.embedding as number[]);
      },
    };
  } catch (e) {
    console.warn(`[embedder] 外部嵌入不可用: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

// 文本 → 向量字符串 '[0.1,0.2,...]'(pgvector 输入格式)
export function toVectorLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}
