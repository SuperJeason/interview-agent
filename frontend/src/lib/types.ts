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
  guide?: string
  initial_answer?: string // 引导前的初次回答(引导后重答时保留)
  reasoning?: string // 生成该题时的思考过程(持久化,刷新后可回看)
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
  finish_message?: string // 面试官收尾语(agent 主动结束时展示结束气泡)
}

export interface AgentDecision {
  action: 'followup' | 'guide' | 'new_question' | 'finish'
  guidance: { kind: string; content: string } | null
  next_question: string | null
  closing_message?: string | null // action == finish 时:面试官收尾语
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

// 异步复盘(4.5 队列化):状态机 none → queued → running → done / failed
// GET /interviews/:id/debrief/status 轮询;done 时直接附带报告
export interface DebriefProgress {
  step: number
  total: number
  label: string
  percent: number
  live?: string // 流式增量聚合文本(结构化调用实时渲染)
}

export type DebriefStatus = 'none' | 'queued' | 'running' | 'done' | 'failed'

export interface DebriefStatusInfo {
  status: DebriefStatus
  error?: string | null
  progress?: DebriefProgress | null
  has_report: boolean
  report?: ReportJson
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
  // 树形会话(4.3)
  parentId?: string | null
  rootId?: string | null
  branchPointRound?: number | null
  name?: string | null
}

export interface Checkpoint {
  id: string
  interviewId: string
  name: string
  roundIndex: number
  createdAt: string
}

export interface InterviewTree {
  root: { id: string }
  nodes: InterviewListItem[]
  checkpoints: Checkpoint[]
}

// 长期记忆画像(4.7)
export interface WeakSpot {
  topic: string
  count: number
  last_seen: string
  evidence: string
  // 来源引用(跳转对话定位用;旧数据/手动添加为 null)
  interview_id?: string | null
  round_index?: number | null
}

export interface ProfileJson {
  goal: { role: string; level: string }
  preferences: { persona: string; language: string }
  dimensions: Record<string, { recent: number[]; trend: string; latest: number }>
  weak_spots: WeakSpot[]
  resolved_spots: Array<{ topic: string; count: number; last_seen: string }>
  strengths: string[]
  covered_topics: string[]
  summary: string
  last_interview_at: string
}

export interface MemorySnapshot {
  id: string
  name: string
  note?: string | null
  createdAt: string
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
// 知识库
export type KnowledgeSourceType = 'company' | 'jd' | 'tech' | 'notes'

export interface KnowledgeDoc {
  id: string
  title: string
  sourceType: KnowledgeSourceType
  createdAt: string
  chunkCount: number
  embeddedCount: number
}

// 知识库全库统计(列表接口随响应返回,供概览分区;不受分页/筛选影响)
export interface KnowledgeListStats {
  docs: number // 文档总数
  chunks: number // 分块总数
  embedded: number // 已嵌入块数
  pendingDocs: number // 待处理文档数(嵌入中+未嵌入)
  byType: Record<KnowledgeSourceType, number>
}

// 知识库列表接口响应:分页 + 筛选后总数 + 全库统计
export interface KnowledgeListResponse {
  items: KnowledgeDoc[]
  total: number
  offset: number
  limit: number
  stats: KnowledgeListStats
}

export interface KnowledgeSearchHit {
  doc: string
  chunk: number
  distance: number
  text: string
}

export interface KnowledgeChunkDetail {
  chunkIndex: number
  text: string
  embedded: boolean
}

export interface KnowledgeDocDetail extends KnowledgeDoc {
  rawText: string
  chunks: KnowledgeChunkDetail[]
}
