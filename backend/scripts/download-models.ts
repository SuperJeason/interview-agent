// 预下载嵌入模型(设计 8 节 5:scripts/download-models.ts)
// 用法:docker compose run --rm backend npm run models
// 模型缓存写入容器 /data/models(宿主机 ./data/models),启动/运行时复用
import { pipeline, env } from '@huggingface/transformers';

async function main(): Promise<void> {
  const model = process.env.EMBED_MODEL ?? 'Xenova/bge-small-zh-v1.5';
  env.cacheDir = process.env.HF_CACHE_DIR ?? '/data/models';
  console.log(`[models] 下载/加载嵌入模型: ${model} → ${env.cacheDir}`);
  const extractor = await pipeline('feature-extraction', model, { dtype: 'q8' });
  const out = await extractor(['面试助手模型预检'], { pooling: 'mean', normalize: true });
  const dim = (out as any).tolist()[0]?.length;
  console.log(`[models] 就绪,维度=${dim},首次嵌入通过`);
}

main().catch((e) => {
  console.error('[models] 失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
