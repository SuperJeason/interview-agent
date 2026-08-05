import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { ReportJson } from '@/lib/types'
import { toast } from 'sonner'

export default function HistoryDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const [report, setReport] = useState<ReportJson | null>(null)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    if (!id) return
    api<ReportJson>(`/interviews/${id}/report`)
      .then(setReport)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) setNotFound(true)
        else toast.error(e instanceof ApiError ? e.message : '加载失败')
      })
  }, [id])

  if (notFound) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <p className="text-sm text-muted-foreground">该面试还没有复盘报告(未结束或复盘失败)</p>
        <Button variant="outline" onClick={() => nav('/history')}>← 返回列表</Button>
      </div>
    )
  }
  if (!report) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">加载中…</div>
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2 text-sm">
        <Button variant="ghost" size="sm" onClick={() => nav('/history')}>
          <ArrowLeft /> 列表
        </Button>
        <FileText className="size-4 text-primary" />
        <h2 className="font-semibold">复盘报告 · 总分 {report.overall_score}</h2>
      </div>
      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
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
        </div>
      </ScrollArea>
    </div>
  )
}
