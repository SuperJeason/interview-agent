import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Send, SkipForward, Square, FileText, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ssePost, ApiError } from '@/lib/api'
import type { InterviewState, ReportJson, Round } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

interface Msg {
  kind: 'user' | 'ai' | 'guide'
  text: string
}

export default function InterviewChat({ showReport: initialShowReport }: { showReport?: boolean }) {
  const { id } = useParams()
  const nav = useNavigate()
  const [state, setState] = useState<InterviewState | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<ReportJson | null>(null)
  const [showReport] = useState(!!initialShowReport)
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const loadState = useCallback(async () => {
    if (!id) return
    try {
      const d = await api<{ state: InterviewState }>(`/interviews/${id}`)
      setState(d.state)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载会话失败')
    }
  }, [id])

  useEffect(() => {
    loadState()
    api<ReportJson>(`/interviews/${id}/report`)
      .then(setReport)
      .catch(() => {})
  }, [id, loadState])

  // 从 state.rounds 重建消息
  useEffect(() => {
    if (!state) return
    const m: Msg[] = []
    state.rounds.forEach((r: Round) => {
      if (r.question) m.push({ kind: 'ai', text: r.question })
      if (r.answer) m.push({ kind: 'user', text: r.answer })
    })
    setMsgs(m)
  }, [state])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [msgs])

  function streamTo(index: number, text: string) {
    setMsgs((prev) => prev.map((m, i) => (i === index ? { ...m, text } : m)))
  }

  function stop() {
    abortRef.current?.abort()
    setBusy(false)
  }

  async function runStep(path: string, body: unknown, onDelta?: (t: string) => void) {
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const aiIdx = (() => {
      let idx = -1
      setMsgs((prev) => {
        idx = prev.length
        return [...prev, { kind: 'ai', text: '' }]
      })
      return idx
    })()
    let nextText = ''
    await ssePost(
      path,
      body,
      {
        question_delta: (d) => {
          nextText += d.text
          onDelta?.(nextText)
          streamTo(aiIdx, nextText)
        },
        guidance: (g) => streamTo(aiIdx, nextText + '\n\n💡 ' + g.content),
        report: (r) => {
          setReport(r)
          toast.success('复盘完成,分数 ' + r.overall_score)
        },
        debrief_progress: (p) => toast.loading(`复盘: ${p.label} ${p.percent}%`, { id: 'debrief' }),
        error: (e) => toast.error(e.error),
        done: () => toast.dismiss('debrief'),
      },
      ctrl.signal,
    )
  }

  async function send() {
    const text = input.trim()
    if (!text || !id || busy) return
    setInput('')
    setBusy(true)
    appendMsg({ kind: 'user', text })
    try {
      await runStep(`/interviews/${id}/answer`, { answer: text })
      await loadState()
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error(e instanceof ApiError ? e.message : '发送失败')
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  function appendMsg(m: Msg) {
    setMsgs((prev) => [...prev, m])
  }

  async function skip() {
    if (!id || busy) return
    setBusy(true)
    try {
      await runStep(`/interviews/${id}/skip`, {})
      await loadState()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '跳过失败')
    } finally {
      setBusy(false)
    }
  }

  async function finish() {
    if (!id || busy) return
    if (!confirm('确定结束面试并生成复盘报告?')) return
    setBusy(true)
    try {
      await runStep(`/interviews/${id}/finish`, {})
      await loadState()
      nav(`/interviews/${id}/report`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '结束失败')
    } finally {
      setBusy(false)
    }
  }

  if (showReport && report) {
    return <ReportView report={report} activeId={id} onBack={() => nav(`/interviews/${id}`)} />
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2 text-sm">
        <Button variant="ghost" size="sm" onClick={() => nav('/interviews')}>
          <ArrowLeft /> 列表
        </Button>
        <span className="font-medium">
          {state?.config.role} · {state?.config.level}
        </span>
        {state?.config.company && <span className="text-muted-foreground">{state.config.company}</span>}
        <Badge variant="outline" className="text-[10px]">
          难度 {state?.difficulty === 0 ? '标准' : state?.difficulty === 1 ? '+1' : '-1'}
        </Badge>
        {report && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => nav(`/interviews/${id}/report`)}>
            <FileText /> 查看报告
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={finish} disabled={busy}>
          <FileText /> 结束并复盘
        </Button>
      </div>
      <ScrollArea className="flex-1" ref={scrollRef}>
        <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4">
          {msgs.length === 0 && (
            <p className="py-16 text-center text-sm text-muted-foreground">加载中…</p>
          )}
          {msgs.map((m, i) => (
            <div
              key={i}
              className={cn(
                'max-w-[75%] whitespace-pre-wrap rounded-xl px-4 py-2.5 text-sm leading-relaxed',
                m.kind === 'user' && 'self-end bg-primary/20',
                m.kind === 'ai' && 'self-start border border-border bg-card',
                m.kind === 'guide' && 'self-start border-l-2 border-l-emerald-500 bg-emerald-500/10',
              )}
            >
              {m.kind === 'guide' && <div className="mb-1 text-xs text-emerald-400">面试官引导</div>}
              {m.text}
              {busy && i === msgs.length - 1 && <span className="ml-0.5 inline-block animate-pulse text-primary">▍</span>}
            </div>
          ))}
        </div>
      </ScrollArea>
      <div className="border-t border-border p-3">
        <div className="mx-auto flex max-w-3xl gap-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (input.trim() && !busy) send()
              }
            }}
            placeholder="输入你的回答…(Enter 发送,Shift+Enter 换行)"
            className="max-h-40 min-h-12 flex-1"
            disabled={busy}
          />
          {busy ? (
            <Button onClick={stop} variant="destructive">
              <Square /> 停止
            </Button>
          ) : (
            <>
              <Button onClick={send} disabled={!input.trim()}>
                <Send /> 发送
              </Button>
              <Button variant="outline" onClick={skip} title="跳过当前题">
                <SkipForward /> 跳过
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// ---- 报告视图(独立路由 /interviews/:id/report)----
function ReportView({ report, onBack, activeId }: { report: ReportJson; onBack: () => void; activeId?: string }) {
  const [chatMsg, setChatMsg] = useState('')
  const [chatOut, setChatOut] = useState('')
  const [chatBusy, setChatBusy] = useState(false)

  async function ask() {
    if (!chatMsg.trim() || chatBusy || !activeId) return
    setChatBusy(true)
    setChatOut('')
    try {
      await ssePost(
        `/interviews/${activeId}/report/chat`,
        { message: chatMsg },
        {
          delta: (d) => setChatOut((prev) => prev + d.text),
          error: (e) => toast.error(e.error),
          done: () => {},
        },
      )
      setChatMsg('')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '追问失败')
    } finally {
      setChatBusy(false)
    }
  }

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto max-w-3xl p-6">
        <div className="mb-4 flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={onBack}>← 返回对话</Button>
          <h2 className="text-lg font-semibold">复盘报告 · 总分 {report.overall_score}</h2>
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
          {report.action_plan.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4">
              <h3 className="mb-2 text-sm font-medium">改进计划</h3>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
                {report.action_plan.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}
          {report.resume_feedback && (
            <div className="rounded-xl border border-border bg-card p-4">
              <h3 className="mb-2 text-sm font-medium">简历反馈</h3>
              <p className="text-sm text-muted-foreground">{report.resume_feedback}</p>
            </div>
          )}
          <div className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-2 text-sm font-medium">
              <MessageSquare className="mr-1 inline size-3.5" />
              追问报告
            </h3>
            <div className="flex gap-2">
              <Input value={chatMsg} onChange={(e) => setChatMsg(e.target.value)} placeholder="如:第3题标准答案是什么?" onKeyDown={(e) => e.key === 'Enter' && ask()} />
              <Button onClick={ask} disabled={chatBusy || !chatMsg.trim()}>提问</Button>
            </div>
            {chatOut && (
              <div className="mt-3 whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm">
                {chatOut}
                {chatBusy && <span className="ml-0.5 animate-pulse text-primary">▍</span>}
              </div>
            )}
          </div>
        </div>
      </div>
    </ScrollArea>
  )
}
