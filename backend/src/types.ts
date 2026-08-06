import { z } from 'zod';

// ============ 面试核心模型(设计 4.1.4,v1.4) ============

export const evalTagCategorySchema = z.enum([
  'knowledge_gap',
  'depth_insufficient',
  'quantification_missing',
  'star_missing',
  'vague',
  'logic_issue',
  'avoidance',
  'needs_guidance',
  'highlight',
]);

export const evalTagSchema = z.object({
  category: evalTagCategorySchema,
  label: z.string().max(20),
  round_index: z.number().int().min(0),
});
export type EvalTag = z.infer<typeof evalTagSchema>;

export const answerEvalSchema = z.object({
  score: z.number().int().min(1).max(5),
  strengths: z.array(z.string()).max(5),
  weaknesses: z.array(z.string()).max(5),
  evidence: z.string(), // 评分依据,必须引用回答原文
  tags: z.array(evalTagSchema).max(3), // 评估标签,只流向复盘(评估隔离)
});
export type AnswerEval = z.infer<typeof answerEvalSchema>;

export const guidanceSchema = z.object({
  kind: z.enum(['hint', 'framework', 'redirect', 'pivot', 'stage']),
  content: z.string(),
});
export type Guidance = z.infer<typeof guidanceSchema>;

export const agentDecisionSchema = z.object({
  action: z.enum(['followup', 'guide', 'new_question', 'finish']),
  guidance: guidanceSchema.nullable().optional(), // action == "guide" 时必填
  next_question: z.string().nullable().optional(), // followup/new_question 时必填
  closing_message: z.string().nullable().optional(), // action == "finish" 时:面向用户的收尾语(1-2 句);其余为 null
  directions: z.array(z.string()), // 更新后的考察方向(动态增删)
  difficulty_delta: z.union([z.literal(-1), z.literal(0), z.literal(1)]).default(0), // 难度档位(4.1.11)
  used_context: z.boolean().default(false), // 本轮是否实际引用背景知识/参考资料(4.4 观测)
  reason: z.string(), // 决策理由(可审计)
});
export type AgentDecision = z.infer<typeof agentDecisionSchema>;

// ============ 面试官动作工具契约(多工具 agent 形态,4.1.3) ============
// 模型的「动作」= 调用哪个工具:出题/追问/引导/终止对话都是独立的工具调用,
// 不再是 agentDecision 里的 action 字段值。网关按工具名路由 + 分工具校验。

// 公共参数:方向更新 / 难度档位 / 上下文引用标注 / 理由(可审计)
const agentToolBase = {
  directions: z.array(z.string()),
  difficulty_delta: z.union([z.literal(-1), z.literal(0), z.literal(1)]).default(0),
  used_context: z.boolean().default(false),
  reason: z.string(),
} as const;

// 出题/追问:question 为题目全文(增量流式推送的前端渲染字段)
export const askQuestionToolSchema = z.object({
  question: z.string(),
  ...agentToolBase,
});

// 引导:不换题,给用户提示帮助继续回答本题
export const giveGuidanceToolSchema = z.object({
  guidance: guidanceSchema,
  ...agentToolBase,
});

// 终止对话:closing_message 为面向用户的收尾语(1-2 句)
export const finishInterviewToolSchema = z.object({
  closing_message: z.string(),
  ...agentToolBase,
});

export const roundSchema = z.object({
  question: z.string(),
  answer: z.string(),
  eval: answerEvalSchema.nullable().optional(), // 封存,只供复盘消费
  used_context: z.boolean().default(false),
  reasoning: z.string().optional(), // 生成该题时的思考过程(reasoning_content,open-webui 式回看)
  guide: z.string().optional(), // 面试官引导(独立气泡展示,落库可回看)
  initial_answer: z.string().optional(), // 引导前的初次回答(重答时保留,弱化展示)
});
export type Round = z.infer<typeof roundSchema>;

export const interviewConfigSchema = z.object({
  resume_id: z.string().nullable().optional(),
  role: z.string(),
  level: z.string(),
  jd: z.string().default(''),
  company: z.string().default(''),
  persona: z.string().default(''), // 自定义人设(高级选项)
  carry_review: z.boolean().default(false), // 携带简历诊断注入 directions
});

export const rubricItemSchema = z.object({
  dimension: z.string(),
  weight: z.number().min(0).max(1),
  criteria: z.string(),
  score_anchors: z.object({ '1': z.string(), '3': z.string(), '5': z.string() }),
});
export type RubricItem = z.infer<typeof rubricItemSchema>;

export const questionCounterSchema = z.object({
  followups: z.number().int().min(0).default(0),
  guides: z.number().int().min(0).default(0),
});

export const interviewStateSchema = z.object({
  config: interviewConfigSchema,
  rubric: z.array(rubricItemSchema), // 评分卡,init 生成,会话内不变
  directions: z.array(z.string()), // 考察方向,每轮由 agent 动态更新
  difficulty: z.number().int().min(-1).max(1).default(0), // 难度档位(level 偏移)
  question_counts: z.array(questionCounterSchema).default([{ followups: 0, guides: 0 }]), // 每题根追问/引导计数(4.1.5)
  rounds: z.array(roundSchema),
  tags: z.array(evalTagSchema), // 评估标签累积处,复盘消费
  status: z.enum(['in_progress', 'finished']).default('in_progress'),
  finish_message: z.string().optional(), // 面试官收尾语(agent 主动结束时落库,前端渲染结束气泡;刷新可回看)
});
export type InterviewState = z.infer<typeof interviewStateSchema>;

// ============ 简历(设计 4.2) ============

// 分节抽取(① parse 的输出),节内保留行号供引用
export const resumeSectionsSchema = z.object({
  basic: z
    .object({
      name: z.string().optional(),
      title: z.string().optional(),
      contact: z.string().optional(),
    })
    .default({}),
  education: z.array(z.record(z.string(), z.string())).default([]),
  work_experience: z.array(z.record(z.string(), z.string())).default([]),
  projects: z.array(z.record(z.string(), z.string())).default([]),
  skills: z.array(z.string()).default([]),
  other: z.string().default(''),
});
export type ResumeSections = z.infer<typeof resumeSectionsSchema>;

export const resumeIssueSchema = z.object({
  quote: z.string(), // 原文引用
  type: z.string(), // lack_quantification / star_missing / ...
  severity: z.enum(['high', 'med', 'low']),
  description: z.string(),
  rewrite_before: z.string(),
  rewrite_after: z.string(),
});
export type ResumeIssue = z.infer<typeof resumeIssueSchema>;

export const resumeReviewSchema = z.object({
  overall_score: z.number().min(0).max(100),
  dimensions: z
    .array(
      z.object({
        name: z.string(),
        score: z.number().min(1).max(5),
        weight: z.number(),
        summary: z.string(),
        evidence: z.string(),
      }),
    )
    .default([]),
  issues: z.array(resumeIssueSchema).default([]),
  jd_gap: z
    .object({
      matched: z.array(z.string()).default([]),
      missing: z.array(z.string()).default([]),
      suggestion: z.string().default(''),
    })
    .default({ matched: [], missing: [], suggestion: '' }),
  hard_errors: z.array(z.string()).default([]),
  priorities: z.array(z.string()).default([]),
});
export type ResumeReview = z.infer<typeof resumeReviewSchema>;

// 复查对比(4.2 版本化):resolved_issues / new_issues / score_delta / dimension_deltas
export const reviewCompareSchema = z.object({
  base_version: z.number().int(),
  current_version: z.number().int(),
  score_delta: z.number(),
  dimension_deltas: z.array(z.object({ name: z.string(), before: z.number(), after: z.number(), delta: z.number() })),
  resolved_issues: z.array(resumeIssueSchema),
  new_issues: z.array(resumeIssueSchema),
});

// 诊断 pipeline 中间产物(4.2 ②③④⑤)
export const jdAnalysisSchema = z.object({
  hard_requirements: z.array(z.string()).default([]),
  soft_requirements: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  tech_stack: z.array(z.string()).default([]),
  level_signals: z.string().default(''),
});
export type JdAnalysis = z.infer<typeof jdAnalysisSchema>;

export const jdMatchSchema = z.object({
  matched: z.array(z.string()).default([]),
  missing: z.array(z.string()).default([]),
  match_score: z.number().min(0).max(100),
  suggestion: z.string().default(''),
});
export type JdMatch = z.infer<typeof jdMatchSchema>;

export const sectionReviewSchema = z.object({
  score: z.number().min(1).max(5),
  issues: z.array(resumeIssueSchema).default([]),
});
export type SectionReview = z.infer<typeof sectionReviewSchema>;

export const hardCheckSchema = z.object({
  hard_errors: z.array(z.string()).default([]),
});
export type HardCheck = z.infer<typeof hardCheckSchema>;

// report 阶段 LLM 只输出维度分/缺口/优先级(issues 来自④,overall 代码加权,4.2 ⑥)
export const reportDraftSchema = resumeReviewSchema
  .omit({ overall_score: true, issues: true, hard_errors: true })
  .extend({ dimensions: z.array(z.object({ name: z.string(), score: z.number().min(1).max(5), weight: z.number(), summary: z.string(), evidence: z.string() })) });
export type ReportDraft = z.infer<typeof reportDraftSchema>;

// ============ 复盘报告(设计 4.5) ============

export const reportJsonSchema = z.object({
  overall_score: z.number().min(0).max(100),
  dimensions: z
    .array(
      z.object({
        name: z.string(),
        score: z.number().min(1).max(5),
        weight: z.number(),
        summary: z.string(),
        evidence: z.string(),
      }),
    )
    .default([]),
  question_reviews: z
    .array(
      z.object({
        qid: z.number().int(),
        question: z.string(),
        answer_summary: z.string(),
        comment: z.string(),
        improvement: z.string(),
        reference_answer: z.string(),
      }),
    )
    .default([]),
  issues: z
    .array(
      z.object({
        type: z.string(),
        topic: z.string(),
        severity: z.enum(['high', 'med', 'low']),
        evidence: z.string(),
        suggestion: z.string(),
      }),
    )
    .default([]),
  highlights: z.array(z.string()).default([]),
  action_plan: z.array(z.string()).default([]),
  resume_feedback: z.string().default(''),
});
export type ReportJson = z.infer<typeof reportJsonSchema>;

// ============ 长期记忆 profile(设计 4.7) ============

export const profileJsonSchema = z.object({
  goal: z
    .object({ role: z.string().default(''), level: z.string().default('') })
    .default({ role: '', level: '' }),
  preferences: z
    .object({ persona: z.string().default(''), language: z.string().default('中文') })
    .default({ persona: '', language: '中文' }),
  dimensions: z
    .record(z.string(), z.object({ recent: z.array(z.number()).max(10), trend: z.string(), latest: z.number() }))
    .default({}),
  weak_spots: z
    .array(
      z.object({
        topic: z.string(),
        count: z.number(),
        last_seen: z.string(),
        evidence: z.string(),
        // 来源引用(可跳转对话页定位到相关轮次;旧数据/手动添加为 null)
        interview_id: z.string().nullable().optional(),
        round_index: z.number().int().min(0).nullable().optional(),
      }),
    )
    .max(15)
    .default([]),
  resolved_spots: z.array(z.any()).max(10).default([]),
  strengths: z.array(z.string()).max(10).default([]),
  covered_topics: z.array(z.string()).max(200).default([]),
  summary: z.string().default(''),
  last_interview_at: z.string().default(''),
});
export type ProfileJson = z.infer<typeof profileJsonSchema>;
