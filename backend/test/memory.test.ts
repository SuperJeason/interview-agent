// 长期记忆 MemoryService 单元测试(设计 4.7):merge 规则/衰减/归档/定向切片
import { describe, expect, it } from 'vitest';
import { emptyProfile, MemoryService } from '../src/services/memory.js';
import type { ReportJson } from '../src/types.js';

// 不依赖 Redis/DB:直接用 merge 纯函数(通过构造器注入假依赖)
function svc() {
  return new MemoryService(null, { lock: async () => true, unlock: async () => {}, get: async () => null, set: async () => {}, del: async () => {} } as any);
}

const sampleReport: ReportJson = {
  overall_score: 68,
  dimensions: [
    { name: 'tech_depth', score: 2, weight: 0.3, summary: '深度不足', evidence: '第1题' },
    { name: 'communication', score: 4, weight: 0.15, summary: '表达清晰', evidence: '第2题' },
  ],
  question_reviews: [],
  issues: [
    { type: 'knowledge_gap', topic: 'Redis持久化', severity: 'high', evidence: '第1题未提及AOF', suggestion: '补' },
    { type: 'star_missing', topic: 'STAR表达', severity: 'med', evidence: '第2题', suggestion: '补' },
  ],
  highlights: ['量化清晰'],
  action_plan: [],
  resume_feedback: '',
};

describe('MemoryService.merge(4.7 ①:规则级确定性)', () => {
  it('维度分 append(超 10 次 shift)', () => {
    const p = emptyProfile();
    for (let i = 0; i < 12; i++) {
      const r = { ...sampleReport, dimensions: [{ name: 'tech_depth', score: i % 5 + 1, weight: 0.3, summary: '', evidence: '' }] };
      Object.assign(p, svc().merge(r, p));
    }
    expect(p.dimensions['tech_depth']!.recent.length).toBe(10);
    expect(p.dimensions['tech_depth']!.latest).toBe(11 % 5 + 1); // 最后一次 i=11
  });

  it('短板 upsert:同名(模糊)合并 count++,新增独立', () => {
    const p = { ...emptyProfile(), weak_spots: [{ topic: 'Redis持久化', count: 2, last_seen: 'a', evidence: 'x' }] };
    const merged = svc().merge(sampleReport, p);
    const redis = merged.weak_spots.find((w) => w.topic.includes('Redis'));
    expect(redis?.count).toBe(3); // 2 + 1
    expect(merged.weak_spots.some((w) => w.topic === 'STAR表达')).toBe(true);
  });

  it('未暴露短板衰减 count *= 0.8,<1 归档 resolved_spots', () => {
    const p = {
      ...emptyProfile(),
      weak_spots: [
        { topic: '消息队列', count: 1, last_seen: 'a', evidence: 'x' }, // 本场未暴露 → 0.8 → 归档
        { topic: 'Redis持久化', count: 3, last_seen: 'a', evidence: 'x' }, // 本场暴露 → +1 = 4
      ],
    };
    const merged = svc().merge(sampleReport, p);
    expect(merged.weak_spots.some((w) => w.topic === '消息队列')).toBe(false);
    expect(merged.resolved_spots.some((r: any) => r.topic === '消息队列')).toBe(true);
    expect(merged.weak_spots.find((w) => w.topic.includes('Redis'))?.count).toBe(4);
  });

  it('highlights → strengths,covered_topics union', () => {
    const merged = svc().merge(sampleReport, emptyProfile());
    expect(merged.strengths).toContain('量化清晰');
    expect(merged.covered_topics).toContain('Redis持久化');
  });

  it('last_interview_at 更新', () => {
    const merged = svc().merge(sampleReport, emptyProfile(), undefined, '2026-08-05T00:00:00Z');
    expect(merged.last_interview_at).toBe('2026-08-05T00:00:00Z');
  });

  it('短板记录来源面试/轮次(evidence 解析第N题),可跳转对话', () => {
    const merged = svc().merge(sampleReport, emptyProfile(), { interviewId: 'iv-1' });
    const redis = merged.weak_spots.find((w) => w.topic.includes('Redis'));
    expect(redis?.interview_id).toBe('iv-1');
    // sampleReport issues evidence 含「第1题」→ round_index 0(0-based)
    expect(redis?.round_index).toBe(0);
    // 无 source 时不写入来源(null)
    const noSource = svc().merge(sampleReport, emptyProfile());
    expect(noSource.weak_spots[0]?.interview_id).toBeNull();
  });
});

describe('MemoryService 定向切片(4.7:消费方投影)', () => {
  it('loadForInterview:weak_spots → directions(≤3 条)', async () => {
    const m = svc();
    const p = { ...emptyProfile(), weak_spots: [
      { topic: 'A', count: 3, last_seen: 'a', evidence: 'x' },
      { topic: 'B', count: 2, last_seen: 'a', evidence: 'x' },
      { topic: 'C', count: 1, last_seen: 'a', evidence: 'x' },
      { topic: 'D', count: 5, last_seen: 'a', evidence: 'x' },
    ] };
    // 直接调用私有切片逻辑(通过 merge 写入后读)
    (m as any).getProfile = async () => p;
    const r = await m.loadForInterview('u1');
    expect(r.directions.length).toBe(3);
    expect(r.directions[0]).toContain('A');
  });

  it('空画像返回空切片(记忆是增强不是依赖)', async () => {
    const m = svc();
    (m as any).getProfile = async () => emptyProfile();
    const r = await m.loadForInterview('u1');
    expect(r.directions).toEqual([]);
    expect(r.rubricRef).toBe('');
  });
});
