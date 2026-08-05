import { describe, expect, it } from 'vitest';
import { ResumeReviewer, mapLimit } from '../src/services/resume-reviewer.js';
import type { ResumeReview } from '../src/types.js';

function makeReview(overall: number, issues: Array<{ quote: string; severity: 'high' | 'med' | 'low' }>): ResumeReview {
  return {
    overall_score: overall,
    dimensions: [
      { name: 'jd_match', score: 3, weight: 0.25, summary: '', evidence: '' },
      { name: 'quantification', score: 2, weight: 0.2, summary: '', evidence: '' },
      { name: 'star', score: 2, weight: 0.2, summary: '', evidence: '' },
      { name: 'expression', score: 3, weight: 0.15, summary: '', evidence: '' },
      { name: 'ats', score: 4, weight: 0.1, summary: '', evidence: '' },
      { name: 'hard', score: 5, weight: 0.1, summary: '', evidence: '' },
    ],
    issues: issues.map((i, idx) => ({
      id: idx + 1,
      section: 'work_experience[0]',
      quote: i.quote,
      type: 'lack_quantification',
      severity: i.severity,
      description: '',
      rewrite_before: '',
      rewrite_after: '',
    })),
    jd_gap: { matched: [], missing: [], suggestion: '' },
    hard_errors: [],
    priorities: [],
  };
}

describe('ResumeReviewer.compare(复查对比)', () => {
  it('识别已解决/新增问题与分数变化', () => {
    const prev = makeReview(60, [
      { quote: '负责XX系统的开发', severity: 'high' },
      { quote: '参与需求评审', severity: 'med' },
    ]);
    const cur = makeReview(75, [
      { quote: '参与需求评审', severity: 'med' },
      { quote: '负责XX系统的开发', severity: 'low' }, // 同问题,严重度降低(仍算未解决,但 evidence 变化)
    ]);
    const cmp = ResumeReviewer.compare(prev, cur, 1, 2);
    expect(cmp.score_delta).toBe(15);
    expect(cmp.base_version).toBe(1);
    expect(cmp.current_version).toBe(2);
    // "负责XX系统的开发" 在 cur 中仍存在(quote 相同)→ 不算 resolved
    expect(cmp.resolved_issues.map((i) => i.quote)).toEqual([]);
    expect(cmp.new_issues.map((i) => i.quote)).toEqual([]);
    // 新增真实问题
    const prev2 = makeReview(60, [{ quote: '负责XX系统的开发', severity: 'high' }]);
    const cur2 = makeReview(80, [{ quote: '负责XX系统的开发', severity: 'high' }, { quote: '新暴露的问题', severity: 'high' }]);
    const cmp2 = ResumeReviewer.compare(prev2, cur2, 1, 2);
    expect(cmp2.new_issues.map((i) => i.quote)).toEqual(['新暴露的问题']);
  });

  it('dimension_deltas 按维度名对齐', () => {
    const prev = makeReview(60, []);
    const cur = makeReview(75, []);
    const cmp = ResumeReviewer.compare(prev, cur, 1, 2);
    const quant = cmp.dimension_deltas.find((d) => d.name === 'quantification');
    expect(quant).toBeDefined();
    expect(quant!.delta).toBe(0); // 两版维度分相同
  });
});

describe('mapLimit(4 路并发池)', () => {
  it('限制并发数且结果顺序与输入一致', async () => {
    let active = 0;
    let maxActive = 0;
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = await mapLimit(items, 4, async (x) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return x * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16]);
    expect(maxActive).toBe(4);
  });

  it('空输入直接返回', async () => {
    const out = await mapLimit([], 4, async () => 1);
    expect(out).toEqual([]);
  });
});
