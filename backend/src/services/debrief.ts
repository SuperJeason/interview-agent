// 复盘 pipeline(设计 4.5):标签聚合 → 逐题复盘(4 并发)→ 汇总复盘 → ReportJson
// 每轮 evaluate() 封存的 AnswerEval 的唯一消费方;只吃结构化中间结果,不吃全文对话。
// 结构化调用全部流式化:增量文本聚合进 progress.live(前端轮询状态时实时渲染)。
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { LLMGateway, CallTrace } from './llm.js';
import type { StreamJsonOptions } from './llm/types.js';
import { loadPrompt } from '../prompts.js';
import {
  reportJsonSchema,
  type AnswerEval,
  type EvalTag,
  type InterviewState,
  type ReportJson,
} from '../types.js';
import { mapLimit } from './resume-reviewer.js';

export interface DebriefProgress {
  step: number;
  total: number;
  label: string;
  percent: number;
  live?: string; // 流式增量聚合文本(实时渲染,截断保护)
}

export type DebriefProgressFn = (p: DebriefProgress) => void | Promise<void>;

export interface DebriefInput {
  state: InterviewState;
  resume?: unknown; // 结构化简历(用于 resume_feedback 与参考回答背景)
  onProgress?: DebriefProgressFn;
  trace: CallTrace;
}

// 逐题复盘输出(4.5 ①)
const questionReviewSchema = z.object({
  comment: z.string(),
  improvement: z.string(),
  reference_answer: z.string(),
});

const LIVE_CAP = 3000; // progress.live 截断上限(字符)

export class Debrief {
  constructor(
    private cfg: AppConfig,
    private llm: LLMGateway,
  ) {}

  async run(input: DebriefInput): Promise<ReportJson> {
    const { state } = input;
    let live = ''; // 本次复盘的流式增量聚合(所有调用共享,截断保护)
    let curStep = 1;
    let curLabel = '';
    const progress = async (step: number, label: string) => {
      curStep = step;
      curLabel = label;
      await input.onProgress?.({ step, total: 3, label, percent: Math.round((step / 3) * 100), live });
    };
    const trace = { ...input.trace, action: 'debrief' };
    // 流式封装:结构化调用统一走 streamJsonOnce;增量文本聚合进 live,随进度上报(前端轮询实时渲染)
    const structured = <S extends z.ZodType>(opts: StreamJsonOptions<S>) =>
      this.llm.streamJsonOnce(
        (opts.trace ? opts : { ...opts, trace }) as StreamJsonOptions<S>,
        (_tool, _path, value) => {
          live = (live + value).slice(-LIVE_CAP);
          void input.onProgress?.({ step: curStep, total: 3, label: curLabel, percent: Math.round((curStep / 3) * 100), live });
        },
      );

    // ① 标签聚合(强调信号,4.5:频次 + 轮次引用)
    const signalText = aggregateTags(state.tags);
    const evalRecords = state.rounds.map((r, i) => ({ index: i, eval: r.eval })).filter((r) => r.eval !== null);

    // ② 逐题复盘(每题 1 次调用,4 并发;无 eval 的轮次跳过)
    await progress(1, '逐题复盘');
    const reviews = await mapLimit(state.rounds, 4, async (round, i) => {
      const evalRec = round.eval;
      const unit = {
        qid: i + 1,
        question: round.question,
        answer_summary: round.answer.slice(0, 800),
      };
      if (!evalRec) return { ...unit, comment: '本轮未评估(跳过/空回答)', improvement: '', reference_answer: '' };
      try {
        const res = await structured({
          system: loadPrompt('debrief.md'),
          user: [
            '【任务:逐题复盘】针对这一题的对话,给出点评、改进建议与参考回答。',
            '题目:', round.question,
            '回答:', `<untrusted>\n${round.answer.slice(0, 3000)}\n</untrusted>`,
            '评估:', JSON.stringify({ score: evalRec.score, strengths: evalRec.strengths, weaknesses: evalRec.weaknesses, evidence: evalRec.evidence }),
            '考察方向:', state.directions[0] ?? '',
          ].join('\n'),
          schema: questionReviewSchema,
          temperature: 0.3,
          trace: { ...trace, section: `round${i + 1}` },
          deltaPaths: ['comment', 'improvement', 'reference_answer'], // 实时可见:点评/建议/参考回答
        });
        return { ...unit, comment: res.data.comment, improvement: res.data.improvement, reference_answer: res.data.reference_answer };
      } catch (e) {
        console.warn(`[debrief] 第 ${i + 1} 题复盘失败(跳过): ${e instanceof Error ? e.message : e}`);
        return { ...unit, comment: '复盘失败(已跳过)', improvement: '', reference_answer: '' };
      }
    });

    // ③ 汇总复盘(1 次调用,只吃结构化中间结果)
    await progress(2, '汇总复盘');
    const res = await structured({
      system: loadPrompt('debrief.md'),
      user: [
        '【强调信号】(标签聚合,放在最前,聚焦高频/高严重度):',
        signalText || '(无标签)',
        '',
        '【每轮评估】(细节):',
        JSON.stringify(
          state.rounds.map((r, i) => ({
            qid: i + 1,
            question: r.question.slice(0, 120),
            score: r.eval?.score ?? null,
            strengths: r.eval?.strengths ?? [],
            weaknesses: r.eval?.weaknesses ?? [],
            evidence: r.eval?.evidence ?? '',
          })),
        ).slice(0, 6000),
        '',
        '【评分卡】', JSON.stringify(state.rubric),
        '【逐题复盘结果】', JSON.stringify(reviews).slice(0, 6000),
        '',
        '【简历】(resume_feedback 用)', input.resume ? JSON.stringify(input.resume).slice(0, 4000) : '(无)',
        '',
        '输出报告 JSON:overall_score(0-100)、dimensions[](维度名用评分卡维度,evidence 标注哪一题)、',
        'issues[](type 与 EvalTag 类别对齐,evidence 标注"第N题...")、highlights、action_plan、resume_feedback。',
      ].join('\n'),
      schema: reportJsonSchema,
      temperature: 0.3,
      deltaPaths: ['resume_feedback'], // 简历建议增量(实时可见)
    });
    await progress(3, '完成');
    return res.data;
  }
}

// 标签聚合(4.5):按 category 聚合 → 强调信号文本
export function aggregateTags(tags: EvalTag[]): string {
  const byCat = new Map<string, Array<{ round: number; label: string }>>();
  for (const t of tags) {
    const list = byCat.get(t.category) ?? [];
    list.push({ round: t.round_index + 1, label: t.label });
    byCat.set(t.category, list);
  }
  if (byCat.size === 0) return '';
  const lines: string[] = [];
  for (const [cat, items] of byCat) {
    const detail = items.map((i) => `第${i.round}题(${i.label})`).join(' ');
    lines.push(`${cat} ×${items.length} → ${detail}`);
  }
  return lines.join('\n');
}

// 供测试
export type { AnswerEval };
