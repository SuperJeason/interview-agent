import { describe, expect, it } from 'vitest';
import { applySafetyNet, clamp, defaultDirections, defaultRubric } from '../src/services/interview-agent.js';
import { aggregateTags } from '../src/services/debrief.js';
import type { AgentDecision, EvalTag } from '../src/types.js';

function decision(over: Partial<AgentDecision>): AgentDecision {
  return {
    action: 'new_question',
    guidance: null,
    next_question: '下一题?',
    directions: ['技术基础'],
    difficulty_delta: 0,
    used_context: false,
    reason: 'test',
    ...over,
  };
}

const counters = {
  followups: 0,
  guides: 0,
  roundIndex: 2,
  totalRounds: 3,
  maxRounds: 12,
  minAgentFinishRounds: 4,
  difficulty: 0,
};

describe('applySafetyNet(代码安全网 4.1.5)', () => {
  it('每题最多 1 次追问:超限强制换题', () => {
    const d = applySafetyNet(decision({ action: 'followup', next_question: '追问?' }), { ...counters, followups: 1 });
    expect(d.action).toBe('new_question');
    expect(d.reason).toContain('追问超限');
  });

  it('每题最多 1 次引导:超限强制换题', () => {
    const d = applySafetyNet(decision({ action: 'guide', guidance: { kind: 'hint', content: '提示' } }), { ...counters, guides: 1 });
    expect(d.action).toBe('new_question');
    expect(d.guidance).toBeNull();
  });

  it('MAX_ROUNDS 强制 finish', () => {
    const d = applySafetyNet(decision({ action: 'new_question' }), { ...counters, totalRounds: 12 });
    expect(d.action).toBe('finish');
    expect(d.reason).toContain('MAX_ROUNDS');
  });

  it('agent 主动 finish 需最小轮数(MIN_AGENT_FINISH_ROUNDS)', () => {
    const d = applySafetyNet(decision({ action: 'finish' }), { ...counters, totalRounds: 2 });
    expect(d.action).toBe('new_question');
    expect(d.reason).toContain('不能提前结束');
  });

  it('轮数足够时 agent 可正常 finish', () => {
    const d = applySafetyNet(decision({ action: 'finish' }), { ...counters, totalRounds: 6 });
    expect(d.action).toBe('finish');
  });

  it('追问+引导未超限时原样保留', () => {
    const d = applySafetyNet(decision({ action: 'followup' }), counters);
    expect(d.action).toBe('followup');
    const g = applySafetyNet(decision({ action: 'guide', guidance: { kind: 'redirect', content: '拉回' } }), counters);
    expect(g.action).toBe('guide');
  });
});

describe('clamp / defaultRubric / defaultDirections', () => {
  it('clamp 边界', () => {
    expect(clamp(2, -1, 1)).toBe(1);
    expect(clamp(-2, -1, 1)).toBe(-1);
    expect(clamp(0, -1, 1)).toBe(0);
  });

  it('默认评分卡权重和为 1', () => {
    for (const role of ['backend', 'frontend', 'algo', 'product', 'unknown']) {
      const r = defaultRubric(role);
      const sum = r.reduce((a, i) => a + i.weight, 0);
      expect(sum).toBeCloseTo(1, 3);
    }
  });

  it('默认方向按岗位', () => {
    expect(defaultDirections('backend')).toContain('系统设计');
    expect(defaultDirections('algo')).toContain('算法与数据结构');
  });
});

describe('aggregateTags(复盘强调信号 4.5)', () => {
  it('按类别聚合,带轮次引用', () => {
    const tags: EvalTag[] = [
      { category: 'knowledge_gap', label: '未提及AOF/RDB', round_index: 1 },
      { category: 'knowledge_gap', label: '缓存穿透说错', round_index: 3 },
      { category: 'highlight', label: '量化清晰', round_index: 2 },
    ];
    const text = aggregateTags(tags);
    expect(text).toContain('knowledge_gap ×2');
    expect(text).toContain('第2题(未提及AOF/RDB)');
    expect(text).toContain('第4题(缓存穿透说错)');
    expect(text).toContain('highlight ×1 → 第3题(量化清晰)');
  });

  it('空标签返回空串', () => {
    expect(aggregateTags([])).toBe('');
  });
});
