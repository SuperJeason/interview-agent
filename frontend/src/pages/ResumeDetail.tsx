import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Play, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Progress } from '@/components/ui/progress'
import { api, ssePost, ApiError } from '@/lib/api'
import type { ResumeListItem, ResumeReview, ReviewCompare } from '@/lib/types'
import { toast } from 'sonner'

export default function ResumeDetail() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const [meta, setMeta] = useState<ResumeListItem | null>(null)
  const [list, setList] = useState<ResumeListItem[]>([])
  const [review, setReview] = useState<ResumeReview | null>(null)
  const [progress, setProgress] = useState(0)
  const [progressLabel, setProgressLabel] = useState('')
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
    }
  }

  async function compareWith(prevId: string) {
    setParams({ base: prevId })
  }

  const candidates = list.filter((r) => r.id !== id && r.hasReview)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2 text-sm">
        <Button variant="ghost" size="sm" onClick={() => nav('/resumes')}>
          <ArrowLeft /> 列表
        </Button>
        <span className="font-medium">{meta?.filename ?? '简历'} <Badge variant="outline" className="text-[10px]">v{meta?.version}</Badge></span>
        <Button size="sm" className="ml-auto" onClick={runReview} disabled={busy}>
          <Play /> {review ? '重新诊断' : '开始诊断'}
        </Button>
      </div>
      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
          {busy && (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
              <Progress value={progress} className="h-1.5 flex-1" />
              <span className="text-xs text-muted-foreground">{progressLabel} {progress}%</span>
            </div>
          )}

          {candidates.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm">
              <RotateCcw className="size-4 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">与旧版本对比:</span>
              <select
                className="rounded-md border border-input bg-background px-2 py-1 text-xs"
                value={params.get('base') ?? ''}
                onChange={(e) => e.target.value && compareWith(e.target.value)}
              >
                <option value="">选择版本…</option>
                {candidates.map((r) => (
                  <option key={r.id} value={r.id}>v{r.version} · {r.filename}</option>
                ))}
              </select>
            </div>
          )}

          {compare && (
            <div className="rounded-xl border border-primary/40 bg-primary/5 p-4">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <RotateCcw className="size-4" />
                版本对比: v{compare.base_version} → v{compare.current_version}
                <Badge className={compare.score_delta >= 0 ? '' : 'bg-destructive'}>
                  {compare.score_delta >= 0 ? '+' : ''}{compare.score_delta} 分
                </Badge>
              </h3>
              <div className="mb-3 grid grid-cols-2 gap-2">
                {compare.dimension_deltas.map((d) => (
                  <div key={d.name} className="text-xs">
                    <span className="text-muted-foreground">{d.name}:</span> {d.before} → {d.after}
                    <span className={d.delta > 0 ? 'text-emerald-500' : d.delta < 0 ? 'text-red-500' : ''}>
                      {' '}({d.delta > 0 ? '+' : ''}{d.delta})
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                已解决 {compare.resolved_issues.length} 条问题,新增 {compare.new_issues.length} 条
              </p>
            </div>
          )}

          {!review && !busy && (
            <p className="py-16 text-center text-sm text-muted-foreground">
              这份简历还没有诊断报告。点右上角"开始诊断"。
            </p>
          )}

          {review && (
            <>
              <div className="rounded-xl border border-border bg-card p-4">
                <div className="mb-4 flex items-baseline gap-3">
                  <h3 className="text-lg font-semibold">诊断报告 · {review.overall_score} 分</h3>
                  <span className="text-xs text-muted-foreground">满分 100</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {review.dimensions.map((d) => (
                    <div key={d.name}>
                      <div className="flex justify-between text-xs">
                        <span>{d.name}</span>
                        <span className="text-muted-foreground">{d.score}/5</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded bg-muted">
                        <div className="h-full rounded bg-primary" style={{ width: `${(d.score / 5) * 100}%` }} />
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{d.summary}</p>
                    </div>
                  ))}
                </div>
              </div>

              {review.jd_gap.missing.length > 0 && (
                <div className="rounded-xl border border-border bg-card p-4">
                  <h3 className="mb-2 text-sm font-medium">JD 缺口</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {review.jd_gap.missing.map((m, i) => (
                      <Badge key={i} variant="outline" className="text-[11px]">{m}</Badge>
                    ))}
                  </div>
                  {review.jd_gap.suggestion && <p className="mt-2 text-xs text-muted-foreground">{review.jd_gap.suggestion}</p>}
                </div>
              )}

              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-3 text-sm font-medium">问题清单({review.issues.length})</h3>
                <div className="flex flex-col gap-3">
                  {review.issues.map((i, idx) => (
                    <div key={idx} className="rounded-lg border border-border p-3">
                      <div className="flex items-start gap-2">
                        <Badge variant={i.severity === 'high' ? 'destructive' : i.severity === 'med' ? 'secondary' : 'outline'} className="mt-0.5 text-[10px]">
                          {i.severity}
                        </Badge>
                        <div className="min-w-0">
                          <p className="text-sm">“{i.quote}”</p>
                          <p className="mt-1 text-xs text-muted-foreground">{i.description}</p>
                          {i.rewrite_before && i.rewrite_after && (
                            <div className="mt-2 rounded-md bg-muted p-2 text-xs">
                              <p className="text-red-400 line-through decoration-red-400/50">{i.rewrite_before.slice(0, 120)}</p>
                              <p className="mt-1 text-emerald-400">{i.rewrite_after.slice(0, 160)}</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-2 text-sm font-medium">优先级建议</h3>
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
                  {review.priorities.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
