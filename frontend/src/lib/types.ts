// 前端类型(与 backend zod schema 对齐)

export interface RubricItem {
  dimension: string
  weight: number
  criteria: string
  score_anchors: { '1': string; '3': string; '5': string }
}

export interface EvalTag {
  category: string
  label: string
  round_index: number
}

export interface AnswerEval {
  score: number
  strengths: string[]
  weaknesses: string[]
  evidence: string
  tags: EvalTag[]
}

export interface Round {
  question: string
  answer: string
  eval: AnswerEval | null
  used_context: boolean
}

export interface InterviewConfig {
  resume_id: string | null
  role: string
  level: string
  jd: string
  company: string
  persona: string
  carry_review: boolean
}

export interface InterviewState {
  config: InterviewConfig
  rubric: RubricItem[]
  directions: string[]
  difficulty: number
  question_counts: Array<{ followups: number; guides: number }>
  rounds: Round[]
  tags: EvalTag[]
  status: 'in_progress' | 'finished'
}

export interface AgentDecision {
  action: 'followup' | 'guide' | 'new_question' | 'finish'
  guidance: { kind: string; content: string } | null
  next_question: string | null
  directions: string[]
  difficulty_delta: -1 | 0 | 1
  used_context: boolean
  reason: string
}

export interface ResumeIssue {
  quote: string
  type: string
  severity: 'high' | 'med' | 'low'
  description: string
  rewrite_before: string
  rewrite_after: string
}

export interface ResumeReview {
  overall_score: number
  dimensions: Array<{ name: string; score: number; weight: number; summary: string; evidence: string }>
  issues: ResumeIssue[]
  jd_gap: { matched: string[]; missing: string[]; suggestion: string }
  hard_errors: string[]
  priorities: string[]
}

export interface ReviewCompare {
  base_version: number
  current_version: number
  score_delta: number
  dimension_deltas: Array<{ name: string; before: number; after: number; delta: number }>
  resolved_issues: ResumeIssue[]
  new_issues: ResumeIssue[]
}

export interface ReportJson {
  overall_score: number
  dimensions: Array<{ name: string; score: number; weight: number; summary: string; evidence: string }>
  question_reviews: Array<{
    qid: number
    question: string
    answer_summary: string
    comment: string
    improvement: string
    reference_answer: string
  }>
  issues: Array<{ type: string; topic: string; severity: 'high' | 'med' | 'low'; evidence: string; suggestion: string }>
  highlights: string[]
  action_plan: string[]
  resume_feedback: string
}

export interface InterviewListItem {
  id: string
  role: string
  level: string
  company: string
  status: string
  roundCount: number
  createdAt: string
  finishedAt: string | null
}

export interface ResumeListItem {
  id: string
  filename: string
  version: number
  prevId: string | null
  createdAt: string
  hasReview: boolean
  hasJd: boolean
}
