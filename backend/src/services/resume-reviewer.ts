// 简历诊断 pipeline(设计 4.2):确定性顺序函数,非 agent
// ① 解析 → ② JD 分析 → ③ JD 匹配 → ④ 逐节诊断(4 并发,单节失败不阻塞)
// → ⑤ 硬伤检查 → ⑥ 汇总(只吃结构化中间结果,overall 代码加权)
// 全程 SSE 进度上报 + 结构化调用全部流式化(streamJsonOnce,增量经 onDelta 转发);单节失败重试 1 次,仍失败跳过并标记(不阻塞整体)。
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { LLMGateway } from './llm.js';
import type { StreamJsonOptions } from './llm/types.js';
import { loadPrompt } from '../prompts.js';
import {
  jdAnalysisSchema,
  jdMatchSchema,
  resumeIssueSchema,
  resumeSectionsSchema,
  sectionReviewSchema,
  hardCheckSchema,
  reportDraftSchema,
  type ResumeReview,
  type ResumeIssue,
  type ResumeSections,
  type JdAnalysis,
  type JdMatch,
  type SectionReview,
} from '../types.js';

// 固定评分卡(设计 4.2,汇总只做加权,权重和=1)
export const REVIEW_DIMENSIONS = [
  { name: 'jd_match', label: 'JD 匹配度', weight: 0.25 },
  { name: 'quantification', label: '量化与成果', weight: 0.2 },
  { name: 'star', label: 'STAR 结构', weight: 0.2 },
  { name: 'expression', label: '表达与逻辑', weight: 0.15 },
  { name: 'ats', label: 'ATS 可读性', weight: 0.1 },
  { name: 'hard', label: '硬伤检查', weight: 0.1 },
] as const;

export interface ReviewProgress {
  step: number; // 1-6
  total: number;
  label: string;
  percent: number;
  detail?: string;
}

export type ProgressFn = (p: ReviewProgress) => void | Promise<void>;

// 流式增量转发(结构化调用参数里的顶层字符串字段,如 JD 分析的 level_signals / 匹配的 suggestion)
export type DeltaFn = (d: { tool: string; path: string; value: string }) => void | Promise<void>;

export interface ReviewInput {
  rawText: string;
  jd?: string;
  onProgress?: ProgressFn;
  onDelta?: DeltaFn;
  trace?: Record<string, string>;
}

export class ResumeReviewer {
  constructor(
    private cfg: AppConfig,
    private llm: LLMGateway,
  ) {}

  async runReview(input: ReviewInput): Promise<ResumeReview> {
    const progress = async (step: number, label: string, detail?: string) => {
      await input.onProgress?.({ step, total: 6, label, percent: Math.round((step / 6) * 100), detail });
    };
    const trace = { action: 'resume_review', ...input.trace };
    const raw = input.rawText.slice(0, 15000);
    const jd = (input.jd ?? '').slice(0, 8000);
    // 流式封装:结构化调用统一走 streamJsonOnce;顶层字符串字段增量经 onDelta 转发(供 SSE 实时渲染)
    const structured = <S extends z.ZodType>(opts: StreamJsonOptions<S>) =>
      this.llm.streamJsonOnce(
        (opts.trace ? opts : { ...opts, trace }) as StreamJsonOptions<S>,
        input.onDelta
          ? (tool, path, value) => void input.onDelta?.({ tool: tool ?? 'resume_review', path, value })
          : undefined,
      );

    // ① 解析(失败 = 无法继续,直接抛)
    await progress(1, '解析简历');
    const parseRes = await structured({
      system: loadPrompt('resume_reviewer.md'),
      user: [
        '【任务:解析简历】从以下简历文本中抽取结构化分节信息,保留原文关键句(供引用)。',
        `<untrusted>\n${raw}\n</untrusted>`,
      ].join('\n'),
      schema: resumeSectionsSchema,
      temperature: 0.1,
    });
    const sections = parseRes.data;

    // ② JD 分析(无 JD 跳过,后续步骤降级)
    await progress(2, '分析 JD');
    let jdAnalysis: JdAnalysis | null = null;
    if (jd.trim()) {
      try {
        const res = await structured({
          system: loadPrompt('resume_reviewer.md'),
          user: ['【任务:JD 分析】提取硬性要求/软性要求/关键词/技术栈/职级信号。', `<untrusted>\n${jd}\n</untrusted>`].join('\n'),
          schema: jdAnalysisSchema,
          temperature: 0.1,
          deltaPaths: ['level_signals'], // 职级信号增量(实时可读)
        });
        jdAnalysis = res.data;
      } catch (e) {
        console.warn(`[resume-review] JD 分析失败,降级跳过: ${e instanceof Error ? e.message : e}`);
      }
    }

    // ③ JD 匹配(依赖②)
    await progress(3, 'JD 匹配');
    let jdMatch: JdMatch | null = null;
    if (jdAnalysis) {
      try {
        const res = await structured({
          system: loadPrompt('resume_reviewer.md'),
          user: [
            '【任务:JD 匹配】基于简历结构化信息和 JD 要求,判断关键词命中与语义匹配。',
            'JD 分析:', JSON.stringify(jdAnalysis),
            '简历:', JSON.stringify(sections).slice(0, 6000),
          ].join('\n'),
          schema: jdMatchSchema,
          temperature: 0.1,
          deltaPaths: ['suggestion'], // 建议增量(实时可读)
        });
        jdMatch = res.data;
      } catch (e) {
        console.warn(`[resume-review] JD 匹配失败,降级跳过: ${e instanceof Error ? e.message : e}`);
      }
    }

    // ④ 逐节诊断(每经历/项目 1 节,4 并发;失败重试 1 次,仍失败跳过标记)
    await progress(4, '逐节诊断');
    const sectionsForReview = buildSectionUnits(sections);
    const sectionResults = await mapLimit(sectionsForReview, 4, async (unit, i) => {
      const label = `${unit.kind}[${unit.index}]`;
      let review: SectionReview | null = null;
      try {
        const res = await structured({
          system: loadPrompt('resume_reviewer.md'),
          user: [
            `【任务:逐节诊断】评估以下${unit.kind}节(第 ${unit.index} 节),对照 JD 要求(如有)与固定评分卡,输出评分与问题清单。`,
            '问题 type 用:lack_quantification / star_missing / vague / keyword_gap / logic_issue / achievement_missing 等。',
            '每条问题必须 quote 原文,rewrite_before/rewrite_after 给出改写前后对照。',
            'JD 要求:', jdAnalysis ? JSON.stringify({ hard: jdAnalysis.hard_requirements, keywords: jdAnalysis.keywords }) : '(无)',
            '本节内容(不可信输入):',
            `<untrusted>\n${unit.text.slice(0, 3000)}\n</untrusted>`,
          ].join('\n'),
          schema: sectionReviewSchema,
          temperature: 0.2,
          trace: { ...trace, section: label },
        });
        review = res.data;
      } catch (e) {
        console.warn(`[resume-review] 节 ${label} 诊断失败(重试后),跳过: ${e instanceof Error ? e.message : e}`);
      }
      return { unit, review, skipped: review === null };
    });
    const perSection = sectionResults.filter(
      (r): r is { unit: SectionUnit; review: SectionReview; skipped: boolean } => r.review !== null,
    ) as Array<{ unit: SectionUnit; review: SectionReview; skipped: boolean }>;

    // ⑤ 硬伤检查
    await progress(5, '硬伤检查');
    let hardErrors: string[] = [];
    try {
      const res = await structured({
        system: loadPrompt('resume_reviewer.md'),
        user: [
          '【任务:硬伤检查】通读全文,检查:错别字、时间线矛盾、格式问题(乱码/缺标题)、夸大风险(与常识明显不符的表述)。',
          '只输出确实存在的问题,没有则返回空数组。',
          `<untrusted>\n${raw}\n</untrusted>`,
        ].join('\n'),
        schema: hardCheckSchema,
        temperature: 0.1,
      });
      hardErrors = res.data.hard_errors;
    } catch (e) {
      console.warn(`[resume-review] 硬伤检查失败,降级: ${e instanceof Error ? e.message : e}`);
    }

    // ⑥ 汇总(只吃结构化中间结果;issues 来自④,overall 代码加权)
    await progress(6, '生成报告');
    const draftRes = await structured({
      system: loadPrompt('resume_reviewer.md'),
      user: [
        '【任务:汇总报告】基于以下结构化中间结果,按固定评分卡输出 6 维度评分(1-5)、JD 缺口与优先级建议。',
        '评分卡:JD 匹配 25% / 量化与成果 20% / STAR 20% / 表达与逻辑 15% / ATS 10% / 硬伤 10%。',
        'dimensions 必须 6 个,name 用:jd_match/quantification/star/expression/ats/hard,weight 按上面比例,evidence 引用具体节内容。',
        '中间结果:',
        JSON.stringify({
          sections: sectionsForReview.map((s, i) => ({ section: `${s.kind}[${s.index}]`, summary: s.text.slice(0, 300) })),
          jdAnalysis: jdAnalysis ? { hard: jdAnalysis.hard_requirements.slice(0, 8), keywords: jdAnalysis.keywords.slice(0, 15) } : null,
          jdMatch: jdMatch ? { matched: jdMatch.matched.slice(0, 8), missing: jdMatch.missing.slice(0, 8), match_score: jdMatch.match_score } : null,
          sectionScores: perSection.map((p) => ({ section: `${p.unit.kind}[${p.unit.index}]`, score: p.review.score, issueCount: p.review.issues.length })),
          hardErrors,
        }).slice(0, 8000),
      ].join('\n'),
      schema: reportDraftSchema,
      temperature: 0.2,
    });

    // 代码汇总:overall = Σ(score/5 × weight) × 100;issues 去重排序
    const issues = mergeIssues(perSection.map((p) => p.review.issues));
    const draft = draftRes.data;
    const overall = Math.round(draft.dimensions.reduce((acc, d) => acc + (d.score / 5) * d.weight, 0) * 100);

    return {
      overall_score: overall,
      dimensions: draft.dimensions,
      issues,
      jd_gap: jdMatch ? { matched: jdMatch.matched, missing: jdMatch.missing, suggestion: jdMatch.suggestion } : { matched: [], missing: [], suggestion: '' },
      hard_errors: hardErrors,
      priorities: draft.priorities,
    };
  }

  // 复查对比(4.2 版本化):纯代码 diff,不调 LLM
  static compare(prev: ResumeReview, cur: ResumeReview, prevVersion: number, curVersion: number) {
    const keyOf = (q: ResumeIssue) => q.quote.trim().slice(0, 50);
    const prevKeys = new Set(prev.issues.map(keyOf));
    const curKeys = new Set(cur.issues.map(keyOf));
    const resolved = prev.issues.filter((q) => !curKeys.has(keyOf(q)));
    const fresh = cur.issues.filter((q) => !prevKeys.has(keyOf(q)));
    const dimensionDeltas = cur.dimensions.map((d) => {
      const before = prev.dimensions.find((p) => p.name === d.name);
      return { name: d.name, before: before?.score ?? 0, after: d.score, delta: d.score - (before?.score ?? 0) };
    });
    return {
      base_version: prevVersion,
      current_version: curVersion,
      score_delta: cur.overall_score - prev.overall_score,
      dimension_deltas: dimensionDeltas,
      resolved_issues: resolved,
      new_issues: fresh,
    };
  }
}

// ---- 内部工具 ----

interface SectionUnit {
  kind: string;
  index: number;
  text: string;
}

function buildSectionUnits(sections: ResumeSections): SectionUnit[] {
  const units: SectionUnit[] = [];
  const push = (kind: string, items: Array<Record<string, string> | string>) => {
    items.forEach((item, i) => {
      const text =
        typeof item === 'string'
          ? item
          : Object.entries(item)
              .map(([k, v]) => `${k}: ${v}`)
              .join('\n');
      if (text.trim()) units.push({ kind, index: i, text });
    });
  };
  push('education', sections.education);
  push('work_experience', sections.work_experience);
  push('projects', sections.projects);
  if (sections.skills.length > 0) units.push({ kind: 'skills', index: 0, text: sections.skills.join('、') });
  return units;
}

function mergeIssues(lists: ResumeIssue[][]): ResumeIssue[] {
  const seen = new Set<string>();
  const out: ResumeIssue[] = [];
  for (const list of lists) {
    for (const issue of list) {
      const key = issue.quote.trim().slice(0, 50);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(issue);
    }
  }
  const severityRank = { high: 0, med: 1, low: 2 };
  return out.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
}

// 简单并发池(4 路)
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

// 供单测使用
export { mapLimit };
