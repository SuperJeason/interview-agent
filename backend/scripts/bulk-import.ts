// 批量导入知识文档(自用/运营入口):扫目录下 .md/.txt/.pdf → 知识库
// 用法:docker compose run --rm backend npm run bulk:import -- <目录> [--user demo] [--type tech] [--queue]
//   - 子目录名匹配 company/jd/tech/notes 时,自动作为该文档的 source_type(优先于 --type)
//   - 默认脚本内同步嵌入(需模型已下载:make models);
//     --queue 时只入队(BullMQ),由常驻 backend 的 kb_embed worker 后台补向量,适合大批量
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../src/config.js';
import { createDb, getDb } from '../src/db/index.js';
import { ensureDatabaseSchema } from '../src/db/migrate.js';
import { users } from '../src/db/schema.js';
import { KnowledgeBase, type DocSourceType } from '../src/services/knowledge.js';
import { KbEmbedQueueService } from '../src/services/kb-embed-queue.js';
import { extractPdfText } from '../src/services/resume-parser.js';

const DOC_TYPES: DocSourceType[] = ['company', 'jd', 'tech', 'notes'];
const EXT = new Set(['.md', '.txt', '.pdf']);

function usage(): never {
  console.log('用法: npm run bulk:import -- <目录> [--user demo] [--type tech] [--queue]');
  console.log('  <目录>     递归扫描该目录下的 .md/.txt/.pdf');
  console.log('  --user     目标用户名(默认 demo)');
  console.log('  --type     默认文档类型 company|jd|tech|notes(默认 tech)');
  console.log('  --queue    只入队后台向量化(默认脚本内同步嵌入)');
  process.exit(1);
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (EXT.has(extname(e.name).toLowerCase())) out.push(p);
  }
  return out.sort();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) usage();

  let username = 'demo';
  let defaultType: DocSourceType = 'tech';
  let useQueue = false;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--user') username = args[++i] ?? '';
    else if (args[i] === '--type') {
      const t = args[++i] as DocSourceType;
      if (!DOC_TYPES.includes(t)) usage();
      defaultType = t;
    } else if (args[i] === '--queue') useQueue = true;
  }
  if (!username) usage();

  const cfg = loadConfig();
  const { client } = createDb(cfg.DATABASE_URL);
  await ensureDatabaseSchema(client);

  const [u] = await getDb().select().from(users).where(eq(users.username, username)).limit(1);
  if (!u) throw new Error(`用户 ${username} 不存在(先 npm run seed)`);

  const files = await walk(dir);
  if (files.length === 0) throw new Error(`目录 ${dir} 下没有 .md/.txt/.pdf 文件`);

  const kb = new KnowledgeBase(cfg);
  const queue = useQueue ? new KbEmbedQueueService(cfg, kb) : null;

  let ok = 0;
  let failed = 0;
  console.log(`[bulk] 目标用户 ${username},共 ${files.length} 个文件,${useQueue ? '异步入队' : '同步嵌入'}`);
  for (const f of files) {
    // 子目录名即文档类型:company/ jd/ tech/ notes/ 优先于 --type
    const parentDir = basename(dirname(f));
    const type = (DOC_TYPES as string[]).includes(parentDir) ? (parentDir as DocSourceType) : defaultType;
    const title = basename(f, extname(f));
    try {
      const raw =
        extname(f).toLowerCase() === '.pdf'
          ? await extractPdfText(new Uint8Array(await readFile(f)))
          : await readFile(f, 'utf8');
      if (!raw.trim()) {
        console.warn(`  - 跳过(空内容): ${f}`);
        continue;
      }
      const r = useQueue
        ? await kb.addDocumentDeferred({ userId: u.id, title, sourceType: type, rawText: raw })
        : await kb.addDocument({ userId: u.id, title, sourceType: type, rawText: raw });
      if (useQueue) await queue!.enqueue(r.docId, u.id);
      console.log(`  ✓ ${f} → ${r.chunkCount} 块${useQueue ? '(已入队)' : `,嵌入=${r.embedded}`}`);
      ok++;
    } catch (e) {
      console.error(`  ✗ ${f}: ${e instanceof Error ? e.message : e}`);
      failed++;
    }
  }
  if (queue) await queue.close();
  console.log(`[bulk] 完成:成功 ${ok},失败 ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('[bulk] 失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
