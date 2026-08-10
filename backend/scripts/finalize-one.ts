// 单场补渲染:某场面试对话已完成、复盘已 done,但 md 未落盘时使用
// (模拟器中断/复盘超时后的补救入口)
//
// 用法:cd backend && npx tsx scripts/finalize-one.ts <interviewId> <roleCode> <序号>
//   例: npx tsx scripts/finalize-one.ts b24e9d06-6620-446d-abad-3889af452a3a product 4
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLES, renderMarkdown, type RoundRecord } from './simulate-interviews.js';

const API_BASE = process.env.SIM_API_BASE ?? 'http://127.0.0.1:10028';
const SIM_USER = process.env.SIM_USER ?? 'demo';
const SIM_PASS = process.env.SIM_PASS ?? 'demo123456';
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'simulated-interviews');
const RAW_DIR = join(OUT_DIR, 'raw');

async function main(): Promise<void> {
  const [id, roleCode, orderStr] = process.argv.slice(2);
  if (!id || !roleCode || !orderStr) {
    console.error('用法: finalize-one.ts <interviewId> <roleCode:backend|frontend|algo|product> <序号>');
    process.exit(1);
  }
  const order = Number(orderStr);
  const role = ROLES.find((r) => r.code === roleCode);
  if (!role) throw new Error(`未知岗位 ${roleCode}`);

  // 登录
  let res = await fetch(API_BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: SIM_USER, password: SIM_PASS }),
  });
  if (!res.ok) throw new Error(`登录失败: ${res.status}`);
  const { accessToken } = (await res.json()) as { accessToken: string };
  const auth = { Authorization: `Bearer ${accessToken}` };

  const detail = await fetch(`${API_BASE}/api/interviews/${id}`, { headers: auth }).then((r) => r.json());
  const state = detail.state;
  const report = await fetch(`${API_BASE}/api/interviews/${id}/report`, { headers: auth })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!state?.rounds?.length) throw new Error(`面试 ${id} 无对话数据`);

  // 从 state.rounds 重建 transcript(引导重答已并进同一轮:initial_answer/guide/answer)
  const transcript: RoundRecord[] = state.rounds.map((r: any, i: number) => ({
    index: i,
    question: r.question ?? '',
    answer: r.answer ?? '',
    initialAnswer: r.initial_answer || undefined,
    guide: r.guide || undefined,
    thinking: (r.reasoning ?? '').slice(0, 600),
    decision: null,
    eval: r.eval ?? undefined,
  }));

  const finishMessage = state.finish_message ?? '';
  const finished = state.status === 'finished';
  const naturalEnd = !String(finishMessage).startsWith('面试到此结束,感谢你的参与');

  await mkdir(RAW_DIR, { recursive: true });
  const safeName = `${String(order).padStart(2, '0')}-${role.label}-${role.level}-${role.company}`;
  const md = renderMarkdown(role, {
    id,
    transcript,
    state,
    report,
    finished,
    naturalEnd,
    finishMessage,
    startedAt: new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
  });
  await writeFile(join(OUT_DIR, `${safeName}.md`), md, 'utf8');
  await writeFile(join(RAW_DIR, `${id}-${role.code}.json`), JSON.stringify({ state, report }, null, 2), 'utf8');
  console.log(`[补渲染] ${safeName}.md(${md.length} 字符) · 共 ${transcript.length} 轮 · ${naturalEnd ? '面试官主动收尾' : '强制收尾'}`);
}

main().catch((e) => {
  console.error('[finalize] 失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
