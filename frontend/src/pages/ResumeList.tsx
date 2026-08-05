import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Upload, FileText, ArrowUpRight, ClipboardList, ShieldCheck, Clock3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { ResumeListItem } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import PageHeader from '@/components/app/PageHeader'
import EmptyState from '@/components/app/EmptyState'
import ListSkeleton from '@/components/app/ListSkeleton'

export default function ResumeList() {
  const [list, setList] = useState<ResumeListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [jd, setJd] = useState('')
  const [filename, setFilename] = useState('resume.txt')
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()

  const loadList = useCallback(async () => {
    try {
      setList(await api<ResumeListItem[]>('/resumes'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载失败')
    } finally {
      setLoading(false)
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
      const d = await api<{ id: string }>('/resumes', {
        method: 'POST',
        body: { text, filename: filename || 'resume.txt', jd: jd || undefined },
      })
      toast.success('已上传,进入详情页开始诊断')
      setText('')
      setJd('')
      nav(`/resumes/${d.id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="简历诊断" desc="上传简历 + 目标 JD,获取结构化诊断报告与改写建议" />

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-5xl p-6">
          {/* 上传区 */}
          <div className="paper-card animate-in-up p-6">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold tracking-tight">
              <span className="flex size-7 items-center justify-center rounded-lg bg-primary/[0.07] text-primary">
                <Upload className="size-3.5" />
              </span>
              粘贴简历
            </h2>
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                <div className="flex flex-col gap-1.5">
                  <Label className="text-[13px]">文件名</Label>
                  <Input value={filename} onChange={(e) => setFilename(e.target.value)} className="h-9 rounded-lg bg-muted/40" />
                </div>
                <div className="flex items-end">
                  <Button
                    onClick={upload}
                    disabled={busy || !text.trim()}
                    className="btn-seal h-9 w-full rounded-lg bg-primary hover:bg-primary/90 sm:w-auto"
                  >
                    <Upload className="size-4" />
                    {busy ? '诊断中…' : '上传并诊断'}
                  </Button>
                </div>
              </div>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={7}
                placeholder="粘贴简历文本…"
                className="rounded-lg border-border/80 bg-background/60 text-[13px] leading-relaxed focus-visible:ring-primary/35"
              />
              <div className="flex flex-col gap-1.5">
                <Label className="text-[13px]">目标 JD(可选,用于匹配度诊断)</Label>
                <Textarea
                  value={jd}
                  onChange={(e) => setJd(e.target.value)}
                  rows={3}
                  placeholder="粘贴目标岗位 JD…"
                  className="rounded-lg border-border/80 bg-background/60 text-[13px] focus-visible:ring-primary/35"
                />
              </div>
            </div>
          </div>

          {/* 列表 */}
          <h2 className="mb-3 mt-8 flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
            <ClipboardList className="size-4" />
            简历列表({list.length})
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {loading && <ListSkeleton count={4} />}

            {!loading && list.length === 0 && (
              <div className="col-span-full">
                <EmptyState
                  icon={FileText}
                  title="还没有简历"
                  desc="粘贴简历文本,AI 顾问将逐条诊断问题并给出改写建议"
                />
              </div>
            )}

            {list.map((r, i) => (
              <button
                key={r.id}
                onClick={() => nav(`/resumes/${r.id}`)}
                style={{ animationDelay: `${Math.min(i, 8) * 45}ms` }}
                className="paper-card paper-card-hover animate-in-up group flex items-center gap-3.5 p-4 text-left"
              >
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-lg',
                    r.hasReview
                      ? 'border border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'border border-border bg-muted text-muted-foreground',
                  )}
                >
                  <FileText className="size-[18px]" strokeWidth={1.9} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold tracking-tight">{r.filename}</span>
                    <Badge variant="outline" className="shrink-0 text-[10px]">v{r.version}</Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {r.hasReview ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck className="size-3.5" /> 已诊断
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Clock3 className="size-3.5" /> 未诊断
                      </span>
                    )}
                    {r.hasJd && <span>· 含 JD</span>}
                    <span className="tnum text-[11px]">· {new Date(r.createdAt).toLocaleString()}</span>
                  </div>
                </div>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-primary group-hover:opacity-100" />
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
