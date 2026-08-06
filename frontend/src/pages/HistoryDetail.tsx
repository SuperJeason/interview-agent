import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, FileText, Target, BookOpen, TrendingUp, Sparkles, CheckCircle2,
  ChevronDown, Lightbulb, RotateCcw, Loader2, AlertTriangle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { DebriefStatusInfo, ReportJson } from '@/lib/types'
import { toast } from 'sonner'
import ScoreRing from '@/components/app/ScoreRing'
import DimensionBar from '@/components/app/DimensionBar'
import ConfirmDialog from '@/components/app/ConfirmDialog'
import SessionActionsMenu from '@/components/app/SessionActionsMenu'

const SEVERITY_LABEL: Record<string, string> = { high: '严重', med: '中等', low: '轻微' }

export default function HistoryDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const [report, setReport] = useState<ReportJson | null>(null)
  const [debrief, setDebrief] = useState<DebriefStatusInfo | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false) // 删除会话确认
  const [deleting, setDeleting] = useState(false)
  const pollRef = useRef<number | null>(null)

  // 重命名会话(报告页头部三点菜单)
  async function renameConversation(newName: string) {
    if (!id) return
    await api(`/interviews/${id}`, { method: 'PATCH', body: { name: newName } })
    toast.success('已重命名')
  }

  // 删除会话:级联删除报告/分支后回列表
  async function deleteConversation() {
    if (!id || deleting) return
    setDeleting(true)
    try {
      await api(`/interviews/${id}`, { method: 'DELETE' })
      toast.success('会话已删除')
      nav('/history')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '删除失败')
    } finally {
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  // 恢复继续作答:回到对话页继续回答,再次结束会重新生成报告
  async function reopen() {
    if (!id || reopening) return
    setReopening(true)
    try {
      await api(`/interviews/${id}/reopen`, { method: 'POST', body: {} })
      toast.success('已恢复面试,可继续作答')
      nav(`/interviews/${id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '恢复失败')
    } finally {
      setReopening(false)
    }
  }

  // ---- 异步复盘状态轮询(4.5 队列化):done 直接拿报告;queued/running 继续等;failed 可重试 ----
  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const pollOnce = useCallback(async (interviewId: string) => {
    try {
      const s = await api<DebriefStatusInfo>(`/interviews/${interviewId}/debrief/status`)
      setDebrief(s)
      if (s.status === 'done' && s.report) {
        stopPolling()
        setReport(s.report)
      } else if (s.status === 'queued' || s.status === 'running') {
        startPolling(interviewId)
      } else if (s.status === 'failed') {
        stopPolling()
      } else {
        stopPolling()
        setNotFound(true)
      }
    } catch {
      stopPolling()
      setNotFound(true)
    }
  }, [stopPolling])

  const startPolling = useCallback((interviewId: string) => {
    if (pollRef.current !== null) return
    pollOnce(interviewId)
    pollRef.current = window.setInterval(() => pollOnce(interviewId), 3000)
  }, [pollOnce])

  useEffect(() => {
    if (!id) return
    pollOnce(id)
  }, [id, pollOnce])

  useEffect(() => () => stopPolling(), [stopPolling])

  // 复盘失败后重试:重新入队并恢复轮询
  async function retryDebrief() {
    if (!id) return
    try {
      await api(`/interviews/${id}/debrief/retry`, { method: 'POST', body: {} })
      toast.success('复盘已重新排队')
      setDebrief({ status: 'queued', has_report: false })
      startPolling(id)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '重试失败')
    }
  }

  // 异步复盘(4.5 队列化):失败可重试
  if (debrief?.status === 'failed') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6">
        <div className="flex size-14 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
          <AlertTriangle className="size-6" strokeWidth={1.8} />
        </div>
        <div className="text-center">
          <p className="text-sm font-medium">复盘失败</p>
          <p className="mt-1 max-w-md text-[13px] leading-relaxed text-muted-foreground">{debrief.error ?? '生成报告时出错,请重试'}</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={retryDebrief} className="rounded-lg">
            <RotateCcw className="size-4" /> 重试复盘
          </Button>
          <Button variant="outline" onClick={() => nav('/history')} className="rounded-lg">
            <ArrowLeft className="size-4" /> 返回列表
          </Button>
        </div>
      </div>
    )
  }
  // 异步复盘:后台生成中(无需停留,可稍后回来)
  if (debrief?.status === 'queued' || debrief?.status === 'running') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6">
        <div className="flex size-14 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
          <FileText className="size-6" strokeWidth={1.8} />
        </div>
        <div className="text-center">
          <p className="text-sm text-muted-foreground">
            {debrief.progress ? `正在生成复盘报告:${debrief.progress.label} ${debrief.progress.percent}%` : '正在后台生成复盘报告…'}
          </p>
          {/* 流式增量:逐题点评/建议实时滚动(来自复盘结构化调用的流式解析) */}
          {debrief.progress?.live && (
            <p className="mx-auto mt-2 max-h-24 max-w-md overflow-hidden text-left text-xs leading-relaxed text-muted-foreground/70">
              {debrief.progress.live}
            </p>
          )}
          <div className="mt-3 flex items-center justify-center gap-2 text-primary">
            <Loader2 className="size-4 animate-spin" />
            <span className="text-xs">后台生成中,可稍后回来查看</span>
          </div>
        </div>
      </div>
    )
  }
  if (notFound) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <div className="flex size-14 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
          <FileText className="size-6" strokeWidth={1.8} />
        </div>
        <p className="text-sm text-muted-foreground">该面试还没有复盘报告(未结束或复盘失败)</p>
        <Button variant="outline" onClick={() => nav('/history')} className="rounded-lg">
          <ArrowLeft className="size-4" /> 返回列表
        </Button>
      </div>
    )
  }
  if (!report) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <div className="h-4 w-40 animate-pulse rounded-full bg-muted" />
        <div className="h-4 w-56 animate-pulse rounded-full bg-muted/60" />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      {/* 头部 */}
      <div className="flex items-center gap-2 border-b border-border/80 bg-background/80 px-3 py-2.5 backdrop-blur-sm md:px-4">
        <Button variant="ghost" size="sm" onClick={() => nav('/history')} className="text-muted-foreground">
          <ArrowLeft className="size-4" /> 列表
        </Button>
        <span className="mx-1 h-4 w-px bg-border" />
        <FileText className="size-4 text-primary" />
        <h2 className="font-display font-semibold tracking-tight">复盘报告</h2>
        <SessionActionsMenu
          name="复盘报告"
          onRename={renameConversation}
          onDelete={() => setConfirmDelete(true)}
          className="size-8 rounded-lg hover:bg-destructive/10 hover:text-destructive"
        />
        <Button
          variant="outline"
          size="sm"
          onClick={reopen}
          disabled={reopening}
          className="ml-auto shrink-0 rounded-lg"
          title="恢复到进行中状态,继续回答上次没答完的问题;再次结束会重新生成报告"
        >
          {reopening ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
          {reopening ? '恢复中…' : '继续作答'}
        </Button>
        <Badge variant="outline" className="tnum shrink-0 text-[10px]">
          总分 {report.overall_score}
        </Badge>
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
          {/* 总分 + 维度 */}
          <div className="grid gap-4 md:grid-cols-[auto_1fr]">
            <div className="paper-card flex items-center justify-center p-6">
              <ScoreRing score={report.overall_score} />
            </div>
            <div className="paper-card flex flex-col gap-4 p-6">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Target className="size-4 text-primary" />
                维度评分
              </h3>
              {report.dimensions.map((d) => (
                <DimensionBar key={d.name} name={d.name} score={d.score} summary={d.summary} />
              ))}
            </div>
          </div>

          {/* 逐题复盘 */}
          <div className="paper-card p-6">
            <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="size-4 text-primary" />
              逐题复盘
            </h3>
            <div className="flex flex-col gap-2.5">
              {report.question_reviews.map((q) => (
                <details
                  key={q.qid}
                  className="group rounded-xl border border-border/80 bg-background/50 transition-colors hover:border-primary/30 open:border-primary/30"
                >
                  <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-[13px] font-medium [&::-webkit-details-marker]:hidden">
                    <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/[0.07] text-[11px] font-semibold text-primary">
                      {q.qid}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{q.question || q.comment.slice(0, 40)}</span>
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
                  </summary>
                  <div className="flex flex-col gap-2.5 border-t border-border/70 px-4 py-3.5 text-[13px] leading-relaxed">
                    {q.question && <p className="text-muted-foreground">{q.question}</p>}
                    <p>{q.comment}</p>
                    <p className="flex items-start gap-1.5 text-primary">
                      <Lightbulb className="mt-0.5 size-3.5 shrink-0" />
                      改进: {q.improvement}
                    </p>
                    <p className="flex items-start gap-1.5 text-emerald-700 dark:text-emerald-400">
                      <BookOpen className="mt-0.5 size-3.5 shrink-0" />
                      参考回答: {q.reference_answer}
                    </p>
                  </div>
                </details>
              ))}
            </div>
          </div>

          {/* 问题清单 */}
          <div className="paper-card p-6">
            <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold">
              <TrendingUp className="size-4 text-primary" />
              问题清单
            </h3>
            <div className="flex flex-col gap-3">
              {report.issues.map((i, idx) => (
                <div key={idx} className="rounded-xl border border-border/80 bg-background/50 p-4">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={i.severity === 'high' ? 'destructive' : i.severity === 'med' ? 'secondary' : 'outline'}
                      className="text-[10px]"
                    >
                      {SEVERITY_LABEL[i.severity] ?? i.severity}
                    </Badge>
                    <span className="text-[13px] font-medium">{i.topic}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{i.evidence}</p>
                  {i.suggestion && <p className="mt-1.5 text-xs text-primary">建议: {i.suggestion}</p>}
                </div>
              ))}
            </div>
          </div>

          {/* 亮点 */}
          {report.highlights.length > 0 && (
            <div className="paper-card p-6">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="size-4 text-primary" />
                亮点
              </h3>
              <ul className="flex flex-col gap-2">
                {report.highlights.map((h, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                    <Sparkles className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                    {h}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 改进计划 */}
          {report.action_plan.length > 0 && (
            <div className="paper-card p-6">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 className="size-4 text-primary" />
                改进计划
              </h3>
              <ul className="flex flex-col gap-2">
                {report.action_plan.map((a, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                    <span className="tnum mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/[0.07] text-[11px] font-semibold text-primary">
                      {i + 1}
                    </span>
                    {a}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 简历反馈 */}
          {report.resume_feedback && (
            <div className="paper-card p-6">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <FileText className="size-4 text-primary" />
                简历反馈
              </h3>
              <p className="text-[13px] leading-relaxed text-muted-foreground">{report.resume_feedback}</p>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="删除这场历史会话?"
        description="将删除全部对话记录与复盘报告(分支会话一并删除),此操作不可恢复。"
        loading={deleting}
        onConfirm={deleteConversation}
      />
    </div>
  )
}
