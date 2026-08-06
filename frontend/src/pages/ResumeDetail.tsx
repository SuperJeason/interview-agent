import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Play, RotateCcw, FileText, AlertTriangle, ListChecks, GitCompareArrows } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Progress } from '@/components/ui/progress'
import { api, ssePost, ApiError } from '@/lib/api'
import type { ResumeListItem, ResumeReview, ReviewCompare } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import DimensionBar from '@/components/app/DimensionBar'

const SEVERITY_LABEL: Record<string, string> = { high: '严重', med: '中等', low: '轻微' }

export default function ResumeDetail() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const [meta, setMeta] = useState<ResumeListItem | null>(null)
  const [list, setList] = useState<ResumeListItem[]>([])
  const [review, setReview] = useState<ResumeReview | null>(null)
  const [progress, setProgress] = useState(0)
  const [progressLabel, setProgressLabel] = useState('')
  const [liveDelta, setLiveDelta] = useState('') // 流式增量(结构化调用实时渲染)
  const [busy, setBusy] = useState(false)
  const [compare, setCompare] = useState<ReviewCompare | null>(null)

  const loadList = useCallback(async () => {
    try {
      const l = await api<ResumeListItem[]>('/resumes')
      setList(l)
      setMeta(l.find((r) => r.id === id) ?? null)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载失败')
    }
  }, [id])

  const loadReview = useCallback(async () => {
    if (!id) return
    try {
      const r = await api<ResumeReview>(`/resumes/${id}/review`)
      setReview(r)
    } catch {
      setReview(null)
    }
  }, [id])

  useEffect(() => {
    loadList()
    loadReview()
  }, [loadList, loadReview])

  // ?base= 参数 → 自动执行版本对比
  useEffect(() => {
    const base = params.get('base')
    if (base && id && base !== id) {
      api<ReviewCompare>(`/resumes/${id}/review/compare?base=${base}`)
        .then(setCompare)
        .catch(() => toast.error('版本对比失败'))
    }
  }, [params, id])

  async function runReview() {
    if (!id) return
    setBusy(true)
    setProgress(0)
    setLiveDelta('')
    setCompare(null)
    try {
      await ssePost(
        `/resumes/${id}/review`,
        {},
        {
          progress: (p) => {
            setProgress(p.percent)
            setProgressLabel(p.label)
          },
          // 流式增量:顶层字符串字段(如 JD 职级信号/匹配建议)实时追加展示
          delta: (d) => {
            setLiveDelta((prev) => (prev + (d.value ?? '')).slice(-500))
          },
          done: (r) => {
            setReview(r)
            toast.success(`诊断完成,总分 ${r.overall_score}`)
          },
          error: (e) => toast.error(e.error),
        },
      )
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '诊断失败')
    } finally {
      setBusy(false)
      setProgressLabel('')
      setLiveDelta('')
    }
  }

  async function compareWith(prevId: string) {
    setParams({ base: prevId })
  }

  const candidates = list.filter((r) => r.id !== id && r.hasReview)

  return (
    <div className="flex h-full flex-col">
      {/* 头部 */}
      <div className="flex items-center gap-2 border-b border-border/80 bg-background/80 px-3 py-2.5 backdrop-blur-sm md:px-4">
        <Button variant="ghost" size="sm" onClick={() => nav('/resumes')} className="text-muted-foreground">
          <ArrowLeft className="size-4" /> 列表
        </Button>
        <span className="mx-1 h-4 w-px bg-border" />
        <FileText className="size-4 text-primary" />
        <span className="min-w-0 truncate font-medium tracking-tight">{meta?.filename ?? '简历'}</span>
        <Badge variant="outline" className="text-[10px]">v{meta?.version}</Badge>
        <Button size="sm" className="btn-seal ml-auto rounded-lg bg-primary hover:bg-primary/90" onClick={runReview} disabled={busy}>
          <Play className="size-3.5" /> {review ? '重新诊断' : '开始诊断'}
        </Button>
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
          {/* 诊断进度 */}
          {busy && (
            <div className="paper-card animate-in-up flex flex-col gap-2 p-5">
              <div className="flex items-center gap-4">
                <Progress value={progress} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted [&>div]:bg-primary" />
                <span className="tnum shrink-0 text-xs text-muted-foreground">
                  {progressLabel} {progress}%
                </span>
              </div>
              {liveDelta && (
                <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground/80">{liveDelta}</p>
              )}
            </div>
          )}

          {/* 版本对比入口 */}
          {candidates.length > 0 && (
            <div className="paper-card animate-in-up flex flex-wrap items-center gap-2.5 p-4 text-sm">
              <span className="flex size-7 items-center justify-center rounded-lg bg-primary/[0.07] text-primary">
                <GitCompareArrows className="size-3.5" />
              </span>
              <span className="text-xs text-muted-foreground">与旧版本对比:</span>
              <Select
                value={params.get('base') ?? 'none'}
                onValueChange={(v) => { if (v !== 'none') compareWith(v) }}
              >
                <SelectTrigger className="h-8 rounded-md px-2.5 text-xs">
                  <SelectValue placeholder="选择版本…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">选择版本…</SelectItem>
                  {candidates.map((r) => (
                    <SelectItem key={r.id} value={r.id}>v{r.version} · {r.filename}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* 对比结果 */}
          {compare && (
            <div className="paper-card animate-in-up !border-primary/30 p-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold tracking-tight">
                <RotateCcw className="size-4 text-primary" />
                版本对比: v{compare.base_version} → v{compare.current_version}
                <Badge
                  className={cn(
                    'ml-auto',
                    compare.score_delta >= 0
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                      : 'bg-destructive/12 text-destructive',
                  )}
                >
                  {compare.score_delta >= 0 ? '+' : ''}{compare.score_delta} 分
                </Badge>
              </h3>
              <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {compare.dimension_deltas.map((d) => (
                  <div key={d.name} className="flex items-center justify-between rounded-lg bg-background/50 px-3 py-2 text-xs">
                    <span className="text-muted-foreground">{d.name}</span>
                    <span>
                      <span className="tnum">{d.before} → {d.after}</span>
                      <span className={cn('tnum ml-1.5 font-medium', d.delta > 0 ? 'text-emerald-600 dark:text-emerald-400' : d.delta < 0 ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')}>
                        ({d.delta > 0 ? '+' : ''}{d.delta})
                      </span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                已解决 <span className="tnum font-medium text-emerald-600 dark:text-emerald-400">{compare.resolved_issues.length}</span> 条问题,新增{' '}
                <span className="tnum font-medium text-red-600 dark:text-red-400">{compare.new_issues.length}</span> 条
              </p>
            </div>
          )}

          {/* 空状态 */}
          {!review && !busy && (
            <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
              <div className="flex size-14 items-center justify-center rounded-xl border border-primary/20 bg-primary/[0.06] text-primary">
                <Play className="size-6" strokeWidth={1.8} />
              </div>
              <div>
                <p className="font-display text-[15px] font-semibold">还没有诊断报告</p>
                <p className="mt-1 text-[13px] text-muted-foreground">点击右上角「开始诊断」,AI 顾问将逐条审查你的简历</p>
              </div>
            </div>
          )}

          {review && (
            <>
              {/* 总分 + 维度 */}
              <div className="paper-card animate-in-up p-6">
                <div className="mb-4 flex items-baseline gap-3">
                  <h3 className="text-lg font-semibold tracking-tight">诊断报告</h3>
                  <span className="tnum text-3xl font-semibold tracking-tight text-primary">{review.overall_score}</span>
                  <span className="text-xs text-muted-foreground">/ 100 分</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {review.dimensions.map((d) => (
                    <DimensionBar key={d.name} name={d.name} score={d.score} summary={d.summary} />
                  ))}
                </div>
              </div>

              {/* JD 缺口 */}
              {review.jd_gap.missing.length > 0 && (
                <div className="paper-card animate-in-up p-6">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                    <AlertTriangle className="size-4 text-amber-500" />
                    JD 缺口
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {review.jd_gap.missing.map((m, i) => (
                      <Badge key={i} variant="outline" className="border-amber-500/35 bg-amber-500/[0.08] text-[11px] text-amber-700 dark:text-amber-400">
                        {m}
                      </Badge>
                    ))}
                  </div>
                  {review.jd_gap.suggestion && (
                    <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">{review.jd_gap.suggestion}</p>
                  )}
                </div>
              )}

              {/* 问题清单 */}
              <div className="paper-card animate-in-up p-6">
                <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold">
                  <ListChecks className="size-4 text-primary" />
                  问题清单({review.issues.length})
                </h3>
                <div className="flex flex-col gap-3">
                  {review.issues.map((i, idx) => (
                    <div key={idx} className="rounded-xl border border-border/80 bg-background/50 p-4">
                      <div className="flex items-start gap-2.5">
                        <Badge
                          variant={i.severity === 'high' ? 'destructive' : i.severity === 'med' ? 'secondary' : 'outline'}
                          className="mt-0.5 shrink-0 text-[10px]"
                        >
                          {SEVERITY_LABEL[i.severity] ?? i.severity}
                        </Badge>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-medium">“{i.quote}”</p>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{i.description}</p>
                          {i.rewrite_before && i.rewrite_after && (
                            <div className="mt-2.5 rounded-lg border border-border/70 bg-muted/40 p-3 text-xs leading-relaxed">
                              <p className="text-red-600 line-through decoration-red-500/50 dark:text-red-400">{i.rewrite_before.slice(0, 120)}</p>
                              <p className="mt-1.5 text-emerald-700 dark:text-emerald-400">{i.rewrite_after.slice(0, 160)}</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 优先级建议 */}
              {review.priorities.length > 0 && (
                <div className="paper-card animate-in-up p-6">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                    <GitCompareArrows className="size-4 text-primary" />
                    优先级建议
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {review.priorities.map((p, i) => (
                      <li key={i} className="flex items-start gap-2 text-[13px] leading-relaxed text-muted-foreground">
                        <span className="tnum mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/[0.07] text-[11px] font-semibold text-primary">
                          {i + 1}
                        </span>
                        {p}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
