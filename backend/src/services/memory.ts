// 长期记忆 MemoryService(设计 4.7)——用户级画像,跨会话读写。
// 生命周期:mergeDebrief(日常增减,规则级) → 衰减(未暴露 count*=0.8,<1 归档) →
//          compactIfNeeded(LLM 压缩,>8KB/每10场) → reset/snapshot(用户显式,软重置可撤销)。
// 读取只经 init(面试)/debrief(复盘)两处定向切片,decide 每轮永不加载(隔离原则)。
import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { userProfiles, profileArchives, memorySnapshots } from '../db/schema.js';
import { profileJsonSchema, type ProfileJson, type ReportJson } from '../types.js';
import type { RedisService } from './redis.js';
import type { LLMGateway } from './llm.js';

const PROFILE_CACHE_TTL = 3600; // Redis 缓存 1h(init 高频读)
const PROFILE_LOCK_TTL = 5; // 并发 merge 锁(秒)
const WEAK_SPOT_DECAY = 0.8; // 本场未暴露的短板衰减系数
const COMPACT_THRESHOLD = 8 * 1024; // profileJson > 8KB 触发压缩
const ARCHIVE_KEEP = 3; // 软重置快照保留份数

export function emptyProfile(): ProfileJson {
  return {
    goal: { role: '', level: '' },
    preferences: { persona: '', language: '中文' },
    dimensions: {},
    weak_spots: [],
    resolved_spots: [],
    strengths: [],
    covered_topics: [],
    summary: '',
    last_interview_at: '',
  };
}

export class MemoryService {
  constructor(
    private llm: LLMGateway | null,
    private redis: RedisService,
  ) {}

  // ---------- 读取(Redis 缓存 + DB 回源) ----------

  async getProfile(userId: string): Promise<ProfileJson> {
    const cacheKey = `profile:${userId}`;
    const cached = await this.redis.get(cacheKey).catch(() => null);
    if (cached) {
      const parsed = profileJsonSchema.safeParse(JSON.parse(cached));
      if (parsed.success) return parsed.data;
    }
    const [row] = await getDb().select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
    const profile = row ? profileJsonSchema.parse(row.profileJson) : emptyProfile();
    await this.redis.set(cacheKey, JSON.stringify(profile), PROFILE_CACHE_TTL).catch(() => {});
    return profile;
  }

  // ---------- 定向切片(4.7:消费方投影,decide 永不加载) ----------

  /** 面试 init 切片(≤800 tokens):weak_spots → directions、dimensions → rubric 参考、preferences → persona */
  async loadForInterview(userId: string): Promise<{ directions: string[]; rubricRef: string; persona: string }> {
    const p = await this.getProfile(userId);
    const directions = p.weak_spots
      .filter((w) => w.count >= 1)
      .slice(0, 3)
      .map((w) => `历史短板优先考察:${w.topic.slice(0, 40)}`);
    const dimEntries = Object.entries(p.dimensions)
      .slice(0, 6)
      .map(([k, v]) => `${k}: ${v.recent.join('→')}(${v.latest})`);
    const rubricRef = dimEntries.length
      ? `历史维度均分参考(弱项提高考察权重): ${dimEntries.join('; ')}`
      : '';
    const persona = p.preferences.persona ? `用户偏好风格:${p.preferences.persona}` : '';
    return { directions, rubricRef, persona };
  }

  /** 复盘汇总切片(≤600 tokens):历史维度对比基线 + 已克服短板 */
  async loadForDebrief(userId: string): Promise<string> {
    const p = await this.getProfile(userId);
    const parts: string[] = [];
    const dims = Object.entries(p.dimensions)
      .slice(0, 6)
      .map(([k, v]) => `${k} ${v.recent.join('→')}(${v.trend})`);
    if (dims.length) parts.push(`历史维度趋势: ${dims.join('; ')}`);
    if (p.resolved_spots.length) parts.push(`已克服短板: ${p.resolved_spots.slice(0, 5).map((r: any) => r.topic ?? r).join('、')}`);
    return parts.join('\n');
  }

  // ---------- 合并(4.7 ①:每场 debrief 后,规则级确定性,纯函数) ----------

  merge(report: ReportJson, existing: ProfileJson, source?: { interviewId: string }, now = new Date().toISOString()): ProfileJson {
    const p: ProfileJson = JSON.parse(JSON.stringify(existing)) as ProfileJson;
    p.last_interview_at = now;
    if (report.dimensions?.length) {
      p.goal = p.goal ?? { role: '', level: '' };
      for (const d of report.dimensions) {
        const cur = p.dimensions[d.name] ?? { recent: [], trend: 'flat', latest: 0 };
        cur.recent.push(d.score);
        if (cur.recent.length > 10) cur.recent.shift();
        cur.latest = d.score;
        cur.trend = cur.recent.length >= 2 ? (cur.recent[cur.recent.length - 1]! > cur.recent[cur.recent.length - 2]! ? 'up' : cur.recent[cur.recent.length - 1]! < cur.recent[cur.recent.length - 2]! ? 'down' : 'flat') : 'flat';
        p.dimensions[d.name] = cur;
      }
    }
    // 短板 upsert + 未暴露衰减;记录来源面试/轮次(跳转对话用)
    const exposed = new Set<string>();
    for (const issue of report.issues ?? []) {
      const topic = issue.topic?.slice(0, 40);
      if (!topic) continue;
      exposed.add(topic);
      const hit = p.weak_spots.find((w) => fuzzyMatch(w.topic, topic));
      if (hit) {
        hit.count += 1;
        hit.last_seen = now;
        hit.evidence = issue.evidence?.slice(0, 200) ?? hit.evidence;
        if (source) {
          hit.interview_id = source.interviewId;
          hit.round_index = roundIndexFromEvidence(issue.evidence);
        }
      } else {
        p.weak_spots.push({
          topic,
          count: 1,
          last_seen: now,
          evidence: issue.evidence?.slice(0, 200) ?? '',
          interview_id: source?.interviewId ?? null,
          round_index: source ? roundIndexFromEvidence(issue.evidence) : null,
        });
      }
    }
    for (const w of p.weak_spots) {
      if (!exposed.has(w.topic) && ![...exposed].some((t) => fuzzyMatch(t, w.topic))) {
        w.count *= WEAK_SPOT_DECAY;
      }
    }
    // count < 1 → 归档 resolved_spots(保留成长轨迹)
    const [still, archived] = partition(p.weak_spots, (w) => w.count >= 1);
    p.weak_spots = still.slice(0, 15);
    for (const a of archived) {
      p.resolved_spots.push({ topic: a.topic, count: a.count, last_seen: a.last_seen });
    }
    p.resolved_spots = p.resolved_spots.slice(-10);
    // 亮点 → strengths
    for (const h of report.highlights ?? []) {
      const key = h.slice(0, 30);
      if (!p.strengths.some((s) => fuzzyMatch(s, key))) p.strengths.push(h.slice(0, 50));
    }
    p.strengths = p.strengths.slice(-10);
    // covered_topics union(来自问题清单主题 + 评估标签知识面)
    for (const i of report.issues ?? []) {
      if (i.topic && !p.covered_topics.includes(i.topic.slice(0, 30))) p.covered_topics.push(i.topic.slice(0, 30));
    }
    p.covered_topics = p.covered_topics.slice(-200);
    return p;
  }



  /** 写库(Redis 锁串行化并发 merge,防多分支同时 finish 互相覆盖) */
  async mergeDebrief(userId: string, report: ReportJson, source?: { interviewId: string }): Promise<void> {
    const lockKey = `profile:${userId}:lock`;
    const locked = await this.redis.lock(lockKey, PROFILE_LOCK_TTL).catch(() => true);
    try {
      const existing = await this.getProfile(userId);
      const merged = this.merge(report, existing, source);
      await this.upsertProfile(userId, merged);
    } finally {
      if (locked) await this.redis.unlock(lockKey).catch(() => {});
    }
  }

  private async upsertProfile(userId: string, profile: ProfileJson): Promise<void> {
    const [row] = await getDb().select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
    if (row) {
      await getDb().update(userProfiles).set({ profileJson: profile, updatedAt: new Date() }).where(eq(userProfiles.userId, userId));
    } else {
      await getDb().insert(userProfiles).values({ userId, profileJson: profile });
    }
    await this.redis.del(`profile:${userId}`).catch(() => {}); // 先写 DB 再失效缓存
  }

  /** 供 /api/me/profile PUT 手动编辑 */
  async upsertProfilePublic(userId: string, profile: ProfileJson): Promise<void> {
    await this.upsertProfile(userId, profile);
  }

  // ---------- LLM 压缩(4.7 ③:每 10 场 / >8KB / 手动) ----------

  async compactIfNeeded(userId: string): Promise<boolean> {
    const p = await this.getProfile(userId);
    if (JSON.stringify(p).length <= COMPACT_THRESHOLD || !this.llm) return false;
    await this.compact(userId);
    return true;
  }

  async compact(userId: string): Promise<void> {
    if (!this.llm) return;
    const p = await this.getProfile(userId);
    const system = [
      '你是记忆整理员。把用户画像压缩整理:主题归一化(相似短板合并)、去冗余、生成一句话 summary。',
      '只输出 profileJson,结构与输入一致(goal/preferences/dimensions/weak_spots/resolved_spots/strengths/covered_topics/summary/last_interview_at)。',
      '约束:weak_spots ≤15、strengths ≤10、covered_topics ≤200,不得凭空添加新信息。',
    ].join('\n');
    try {
      const res = await this.llm.streamJsonOnce({
        system,
        user: `<untrusted>\n${JSON.stringify(p)}\n</untrusted>`,
        schema: profileJsonSchema,
        temperature: 0.2,
        trace: { userId, action: 'memory_compact' },
      });
      await this.upsertProfile(userId, res.data);
    } catch (e) {
      console.warn(`[memory] 压缩失败(跳过,不影响使用): ${e instanceof Error ? e.message : e}`);
    }
  }

  /** 删除会话后清理画像中指向该会话的短板引用(4.7 完整性):移除 weak_spots 中 interview_id 匹配项,避免记忆页跳转死链 */
  async scrubInterview(userId: string, interviewId: string): Promise<void> {
    const lockKey = `profile:${userId}:lock`;
    const locked = await this.redis.lock(lockKey, PROFILE_LOCK_TTL).catch(() => true);
    try {
      const existing = await this.getProfile(userId);
      const next = { ...existing, weak_spots: existing.weak_spots.filter((w) => w.interview_id !== interviewId) };
      if (next.weak_spots.length === existing.weak_spots.length) return;
      await this.upsertProfile(userId, next);
    } finally {
      if (locked) await this.redis.unlock(lockKey).catch(() => {});
    }
  }

  // ---------- 用户显式操作(4.7 ④) ----------

  async resolveWeakSpot(userId: string, topic: string): Promise<void> {
    const p = await this.getProfile(userId);
    const idx = p.weak_spots.findIndex((w) => w.topic === topic || fuzzyMatch(w.topic, topic));
    if (idx >= 0) {
      const [w] = p.weak_spots.splice(idx, 1);
      if (w) {
        p.resolved_spots.push({ topic: w.topic, count: w.count, last_seen: w.last_seen });
        p.resolved_spots = p.resolved_spots.slice(-10);
      }
      await this.upsertProfile(userId, p);
    }
  }

  /** 软重置:快照 → 清空指定 scope(可撤销) */
  async reset(userId: string, scope: 'all' | 'weak_spots' | 'dimensions' | 'preferences' | 'covered'): Promise<void> {
    const p = await this.getProfile(userId);
    await getDb().insert(profileArchives).values({ userId, snapshot: p });
    // 只保留最近 ARCHIVE_KEEP 份
    const arch = await getDb().select({ id: profileArchives.id }).from(profileArchives).where(eq(profileArchives.userId, userId)).orderBy(desc(profileArchives.resetAt));
    for (const a of arch.slice(ARCHIVE_KEEP)) {
      await getDb().delete(profileArchives).where(eq(profileArchives.id, a.id));
    }
    const fresh = emptyProfile();
    const next: ProfileJson = {
      ...fresh,
      goal: scope === 'all' ? fresh.goal : p.goal,
      preferences: scope === 'all' ? fresh.preferences : scope === 'preferences' ? fresh.preferences : p.preferences,
      last_interview_at: scope === 'all' ? '' : p.last_interview_at,
    };
    if (scope !== 'weak_spots') next.weak_spots = p.weak_spots;
    if (scope !== 'dimensions') next.dimensions = p.dimensions;
    if (scope !== 'covered') next.covered_topics = p.covered_topics;
    if (scope !== 'all') next.resolved_spots = p.resolved_spots;
    if (scope !== 'all') next.strengths = p.strengths;
    if (scope !== 'all') next.summary = p.summary;
    await this.upsertProfile(userId, next);
  }

  /** 撤销:取最近快照回写(最多 3 次) */
  async undoReset(userId: string): Promise<boolean> {
    const [arch] = await getDb().select().from(profileArchives).where(eq(profileArchives.userId, userId)).orderBy(desc(profileArchives.resetAt)).limit(1);
    if (!arch) return false;
    const snapshot = profileJsonSchema.parse(arch.snapshot);
    await this.upsertProfile(userId, snapshot);
    await getDb().delete(profileArchives).where(eq(profileArchives.id, arch.id));
    return true;
  }

  // ---------- 命名存档点(4.7) ----------

  async createSnapshot(userId: string, name: string, note?: string): Promise<unknown> {
    const p = await this.getProfile(userId);
    const [row] = await getDb().insert(memorySnapshots).values({ userId, name: name.slice(0, 64), note: note?.slice(0, 500), snapshotJson: p }).returning();
    return row;
  }

  async listSnapshots(userId: string): Promise<unknown[]> {
    return getDb().select().from(memorySnapshots).where(eq(memorySnapshots.userId, userId)).orderBy(desc(memorySnapshots.createdAt));
  }

  /** 加载存档:当前画像非空 → 自动备份到 archives(可 undo),整体替换 */
  async loadSnapshot(userId: string, id: string): Promise<{ ok: boolean; goal: ProfileJson['goal'] }> {
    const [snap] = await getDb().select().from(memorySnapshots).where(and(eq(memorySnapshots.id, id), eq(memorySnapshots.userId, userId))).limit(1);
    if (!snap) return { ok: false, goal: { role: '', level: '' } };
    const cur = await this.getProfile(userId);
    if (JSON.stringify(cur) !== JSON.stringify(emptyProfile())) {
      await getDb().insert(profileArchives).values({ userId, snapshot: cur });
    }
    const loaded = profileJsonSchema.parse(snap.snapshotJson);
    await this.upsertProfile(userId, loaded);
    return { ok: true, goal: loaded.goal ?? { role: '', level: '' } };
  }

  async deleteSnapshot(userId: string, id: string): Promise<boolean> {
    const del = await getDb().delete(memorySnapshots).where(and(eq(memorySnapshots.id, id), eq(memorySnapshots.userId, userId))).returning({ id: memorySnapshots.id });
    return del.length > 0;
  }
}

// ---------- 工具 ----------

function fuzzyMatch(a: string, b: string): boolean {
  const na = a.replace(/[^\p{L}\p{N}]/gu, '');
  const nb = b.replace(/[^\p{L}\p{N}]/gu, '');
  if (!na || !nb) return false;
  return na.includes(nb.slice(0, 6)) || nb.includes(na.slice(0, 6));
}

// 从 evidence 文本解析轮次索引(0-based),如「第3题未提及AOF」→ 2;解析失败返回 null
function roundIndexFromEvidence(evidence?: string): number | null {
  const m = (evidence ?? '').match(/第\s*(\d+)\s*题/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 ? n - 1 : null;
}

function partition<T>(arr: T[], pred: (t: T) => boolean): [T[], T[]] {
  const yes: T[] = [];
  const no: T[] = [];
  for (const x of arr) (pred(x) ? yes : no).push(x);
  return [yes, no];
}
