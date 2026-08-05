import { useCallback, useEffect, useState } from 'react'
import { Upload, Play, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Progress } from '@/components/ui/progress'
import { api, ssePost, ApiError } from '@/lib/api'
import type { ResumeListItem, ResumeReview, ReviewCompare } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

export default function ResumeReviewPage() {
  const [list, setList] = useState<ResumeListItem[]>([])
  const [text, setText] = useState('')
  const [jd, setJd] = useState('')
  const [filename, setFilename] = useState('resume.txt')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [review, setReview] = useState<ResumeReview | null>(null)
  const [progress, setProgress] = useState(0)
  const [progressLabel, setProgressLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [compare, setCompare] = useState<ReviewCompare | null>(null)

  const loadList = useCallback(async () => {
    try {
      setList(await api<ResumeListItem[]>('/resumes'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载失败')
    }
  }, [])

  useEffect(() => {
    loadList()
  }, [loadList])

  async function upload() {
    if (!text.trim()) {
      toast.error('请粘贴简历文本')
      return
    }
    setBusy(true)
    try {
      await api('/resumes', {
        method: 'POST',
        body: { text, filename: filename || 'resume.txt', jd: jd || undefined },
      })
      toast.success('已上传')
      setText('')
      await loadList()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  async function reviewThis(id: string) {
    setSelectedId(id)
    setBusy(true)
    setProgress(0)
    setCompare(null)
    try {
      await ssePost(`/resumes/${id}/review`, {}, {
        progress: (p) => {
          setProgress(p.percent)
          setProgressLabel(p.label)
        },
        done: (r) => {
          setReview(r)
          toast.success(`诊断完成,总分 ${r.overall_score}`)
        },
        error: (e) => toast.error(e.error),
      })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '诊断失败')
    } finally {
      setBusy(false)
      setProgressLabel('')
    }
  }

  async function loadReview(id: string) {
    setSelectedId(id)
    try {
      const r = await api<ResumeReview>(`/resumes/${id}/review`)
      setReview(r)
      setCompare(null)
    } catch {
      toast.info('该简历尚未诊断')
    }
  }

  async function compareWith(prevId: string) {
    if (!selectedId) return
    try {
      const c = await api<ReviewCompare>(`/resumes/${selectedId}/review/compare?base=${prevId}`)
      setCompare(c)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '对比失败')
    }
  }

  const selected = list.find((r) => r.id === selectedId)

  return (
    <div className="flex h-full">
      <div className="flex w-72 flex-col border-r border-border bg-card">
        <ScrollArea className="flex-1">
          <div className="flex flex-col gap-1 p-2">
            {list.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">还没有简历</p>}
            {list.map((r) => (
              <button
                key={r.id}
                onClick={() => loadReview(r.id)}
                className={cn(
                  'flex flex-col gap-0.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                  selectedId === r.id ? 'bg-primary/15 text-primary' : 'hover:bg-muted',
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{r.filename}</span>
                  <Badge variant="outline" className="text-[10px]">v{r.version}</Badge>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{new Date(r.createdAt).toLocaleDateString()}</span>
                  {r.hasReview ? <Badge className="text-[10px]">已诊断</Badge> : <Badge variant="outline" className="text-[10px]">未诊断</Badge>}
                  {r.hasJd && <span>含JD</span>}
                </div>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
          <div className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 text-base font-semibold">粘贴简历</h2>
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>文件名</Label>
                  <Input value={filename} onChange={(e) => setFilename(e.target.value)} />
                </div>
                <div className="flex items-end">
                  <Button onClick={upload} disabled={busy || !text.trim()}>
                    <Upload /> 上传
                  </Button>
                </div>
              </div>
              <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder="粘贴简历文本(或将来支持 PDF 上传)" />
              <div className="flex flex-col gap-1.5">
                <Label>目标 JD(可选,用于匹配度诊断)</Label>
                <Textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={3} placeholder="粘贴目标岗位 JD" />
              </div>
            </div>
          </div>

          {selected && (
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-medium">
                  {selected.filename} v{selected.version}
                </h3>
                <Button size="sm" onClick={() => reviewThis(selected.id)} disabled={busy}>
                  <Play /> {selected.hasReview ? '重新诊断' : '开始诊断'}
                </Button>
              </div>
              {busy && selectedId === selected.id && (
                <div className="mt-3 flex items-center gap-3">
                  <Progress value={progress} className="h-1.5 flex-1" />
                  <span className="text-xs text-muted-foreground">{progressLabel} {progress}%</span>
                </div>
              )}
              {/* 版本对比 */}
              {list.filter((r) => r.id !== selected.id && r.hasReview).length > 0 && (
                <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
                  <span className="text-xs text-muted-foreground">与旧版本对比:</span>
                  <select
                    className="rounded-md border border-input bg-background px-2 py-1 text-xs"
                    onChange={(e) => e.target.value && compareWith(e.target.value)}
                    defaultValue=""
                  >
                    <option value="">选择版本…</option>
                    {list
                      .filter((r) => r.id !== selected.id && r.hasReview)
                      .map((r) => (
                        <option key={r.id} value={r.id}>v{r.version} · {r.filename}</option>
                      ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {compare && (
            <div className="rounded-xl border border-primary/40 bg-primary/5 p-4">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <RotateCcw className="size-4" />
                版本对比: v{compare.base_version} → v{compare.current_version}
                <Badge className={compare.score_delta >= 0 ? '' : 'bg-destructive'}>{compare.score_delta >= 0 ? '+' : ''}{compare.score_delta} 分</Badge>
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
              <p className="text-xs text-muted-foreground">已解决 {compare.resolved_issues.length} 条问题,新增 {compare.new_issues.length} 条</p>
            </div>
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
