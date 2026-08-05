import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { InterviewListItem, ReportJson } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

export default function HistoryPage() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const [report, setReport] = useState<ReportJson | null>(null)
  const [current, setCurrent] = useState<InterviewListItem | null>(null)

  useEffect(() => {
    api<InterviewListItem[]>('/interviews')
      .then(setList)
      .catch((e) => toast.error(e instanceof ApiError ? e.message : '加载失败'))
  }, [])

  async function open(id: string, item: InterviewListItem) {
    setCurrent(item)
    try {
      const r = await api<ReportJson>(`/interviews/${id}/report`)
      setReport(r)
    } catch {
      setReport(null)
      toast.info('该面试还没有复盘报告')
    }
  }

  return (
    <div className="flex h-full">
      <div className="flex w-72 flex-col border-r border-border bg-card">
        <ScrollArea className="flex-1">
          <div className="flex flex-col gap-1 p-2">
            {list.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">还没有面试记录</p>}
            {list.map((iv) => (
              <button
                key={iv.id}
                onClick={() => open(iv.id, iv)}
                className={cn(
                  'flex flex-col gap-1 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                  current?.id === iv.id ? 'bg-primary/15 text-primary' : 'hover:bg-muted',
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium">{iv.role} · {iv.level}</span>
                  <Badge variant="outline" className="text-[10px]">{iv.roundCount} 轮</Badge>
                </div>
                <span className="text-xs text-muted-foreground">
                  {new Date(iv.createdAt).toLocaleString()} {iv.company && `· ${iv.company}`}
                </span>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>

      <ScrollArea className="flex-1">
        {!report ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            {current ? '该面试还没有复盘报告(未结束或复盘失败)' : '选择一场面试查看复盘报告'}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl p-6">
            <div className="mb-4 flex items-center gap-3">
              <FileText className="size-5 text-primary" />
              <h2 className="text-lg font-semibold">
                {current?.role} · {current?.level} — 复盘报告 · 总分 {report.overall_score}
              </h2>
            </div>
            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-3 text-sm font-medium">维度评分</h3>
                {report.dimensions.map((d) => (
                  <div key={d.name} className="mb-2">
                    <div className="flex justify-between text-xs">
                      <span>{d.name}</span>
                      <span className="text-muted-foreground">{d.score}/5</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded bg-muted">
                      <div className="h-full rounded bg-primary" style={{ width: `${(d.score / 5) * 100}%` }} />
                    </div>
                    {d.summary && <p className="mt-1 text-xs text-muted-foreground">{d.summary}</p>}
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-3 text-sm font-medium">逐题复盘</h3>
                {report.question_reviews.map((q) => (
                  <details key={q.qid} className="mb-2 rounded-lg border border-border p-3">
                    <summary className="cursor-pointer text-sm">第{q.qid}题 · {q.comment.slice(0, 36)}…</summary>
                    <div className="mt-2 flex flex-col gap-2 text-sm">
                      <p className="text-xs text-muted-foreground">{q.question}</p>
                      <p className="text-muted-foreground">{q.comment}</p>
                      <p className="text-primary">💡 改进: {q.improvement}</p>
                      <p className="text-emerald-500">📖 参考回答: {q.reference_answer}</p>
                    </div>
                  </details>
                ))}
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-3 text-sm font-medium">问题清单</h3>
                {report.issues.map((i, idx) => (
                  <div key={idx} className="mb-3 border-b border-border pb-3 last:border-0">
                    <Badge variant={i.severity === 'high' ? 'destructive' : i.severity === 'med' ? 'secondary' : 'outline'} className="mr-2 text-[10px]">
                      {i.severity}
                    </Badge>
                    <span className="text-sm font-medium">{i.topic}</span>
                    <p className="mt-1 text-xs text-muted-foreground">{i.evidence}</p>
                    {i.suggestion && <p className="mt-1 text-xs text-primary">建议: {i.suggestion}</p>}
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-3 text-sm font-medium">亮点</h3>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
                  {report.highlights.map((h, i) => (
                    <li key={i}>✦ {h}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <h3 className="mb-2 text-sm font-medium">改进计划</h3>
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
                  {report.action_plan.map((a, i) => (
                    <li key={i}>→ {a}</li>
                  ))}
                </ul>
              </div>
              {report.resume_feedback && (
                <div className="rounded-xl border border-border bg-card p-4">
                  <h3 className="mb-2 text-sm font-medium">简历反馈</h3>
                  <p className="text-sm text-muted-foreground">{report.resume_feedback}</p>
                </div>
              )}
              <div className="text-right">
                <Button variant="outline" size="sm" onClick={() => { setReport(null); setCurrent(null) }}>
                  返回列表
                </Button>
              </div>
            </div>
          </div>
        )}
      </ScrollArea>
    </div>
  )
}
