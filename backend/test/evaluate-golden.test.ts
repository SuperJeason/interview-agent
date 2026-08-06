// evaluate golden set 回归(工程决策 7)——评估一致性防线。
// 用真实 LLM 跑固定样本,改 evaluator.md / answerEvalSchema / 评分卡后必须通过:
//   ① 分数漂移 ≤ ±1  ② evidence 必须引用回答原文(公共子串 ≥ 8 字符)  ③ tags 类别合法且命中期望类别
// 未配置 LLM provider 时自动跳过(不阻塞无 LLM 环境的测试)。
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { LLMService } from '../src/services/llm.js';
import { loadPrompt } from '../src/prompts.js';
import { answerEvalSchema, evalTagCategorySchema } from '../src/types.js';
import { buildEvaluatePrompt, defaultRubric } from '../src/services/interview-agent.js';
import { evaluateGoldenSet } from './golden/evaluate-golden.js';

const cfg = loadConfig();
const hasLlm = !!(cfg.DEEPSEEK_API_KEY || cfg.QWEN_API_KEY || cfg.OPENAI_API_KEY);

// 最长公共子串长度(evidence 引用原文的近似检测)
function longestCommonSubstring(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return 0;
  const dp: number[] = new Array(m + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= n; i++) {
    let prev = 0;
    for (let j = 1; j <= m; j++) {
      const cur = dp[j] ?? 0;
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev + 1;
        if ((dp[j] ?? 0) > best) best = dp[j] ?? 0;
      } else {
        dp[j] = 0;
      }
      prev = cur;
    }
  }
  return best;
}

describe.skipIf(!hasLlm)('evaluate golden set 回归(工程决策 7)', () => {
  const llm = hasLlm ? LLMService.fromConfig(cfg) : null;
  const rubric = defaultRubric('backend');
  const system = loadPrompt('evaluator.md');

  it(`样本数: ${evaluateGoldenSet.length} 个,覆盖 9 类 EvalTag`, () => {
    const cats = new Set(evaluateGoldenSet.flatMap((g) => g.expected_tags));
    expect(cats.size).toBeGreaterThanOrEqual(9);
  });

  for (const g of evaluateGoldenSet) {
    it(`${g.id} — ${g.description}`, { timeout: 60000 }, async () => {
      const res = await llm!.streamJsonOnce({
        system,
        user: buildEvaluatePrompt({ rubric, direction: g.direction, question: g.question, answer: g.answer, guide: g.guide, initialAnswer: g.initialAnswer, context: g.context }),
        schema: answerEvalSchema,
        temperature: 0.2,
        trace: { action: 'evaluate_golden', section: g.id },
      });
      const ev = res.data;

      // ① 分数漂移 ≤ ±1
      const drift = Math.abs(ev.score - g.expected_score);
      expect(drift, `分数漂移: 期望 ${g.expected_score}, 实际 ${ev.score}`).toBeLessThanOrEqual(1);

      // ② evidence 必须引用回答原文(公共子串 ≥ 8 字符)
      const lcs = longestCommonSubstring(ev.evidence, g.answer);
      expect(lcs, `evidence 未引用回答原文(公共子串仅 ${lcs} 字符): ${ev.evidence}`).toBeGreaterThanOrEqual(8);

      // ③ tags 类别合法
      for (const t of ev.tags) {
        expect(evalTagCategorySchema.safeParse(t.category).success, `非法标签类别: ${t.category}`).toBe(true);
        expect(t.label.length, `标签超长(>20): ${t.label}`).toBeLessThanOrEqual(20);
      }
      // ③b 命中期望类别(至少一类)
      const actual = new Set(ev.tags.map((t) => t.category));
      const hit = g.expected_tags.some((c) => actual.has(c));
      expect(hit, `标签未命中期望类别: 实际 [${[...actual].join(', ')}], 期望至少命中 [${g.expected_tags.join(', ')}]`).toBe(true);
    });
  }
});
