import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, Send, SkipForward, Square, FileText, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { api, ssePost, ApiError } from '@/lib/api'
import type { InterviewListItem, InterviewState, ReportJson, ResumeListItem, Round } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

interface Msg {
  kind: 'user' | 'ai' | 'guide'
  text: string
}

export default function InterviewPage() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [state, setState] = useState<InterviewState | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [report, setReport] = useState<ReportJson | null>(null)
  const [creating, setCreating] = useState(false)
  const [resumes, setResumes] = useState<ResumeListItem[]>([])
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // 表单
  const [fRole, setFRole] = useState('backend')
  const [fLevel, setFLevel] = useState('P6')
  const [fCompany, setFCompany] = useState('')
  const [fJd, setFJd] = useState('')
  const [fResume, setFResume] = useState('')
  const [fCarry, setFCarry] = useState(false)

  const loadList = useCallback(async () => {
    try {
      setList(await api<InterviewListItem[]>('/interviews'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载列表失败')
    }
  }, [])

  useEffect(() => {
    loadList()
    api<ResumeListItem[]>('/resumes').then(setResumes).catch(() => {})
  }, [loadList])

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

  async function openInterview(id: string) {
    setActiveId(id)
    setReport(null)
    try {
      const d = await api<{ state: InterviewState; status: string }>(`/interviews/${id}`)
      setState(d.state)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载会话失败')
    }
  }

  async function create() {
    setCreating(true)
    try {
      const d = await api<{ id: string; state: InterviewState }>('/interviews', {
        method: 'POST',
        body: {
          role: fRole,
          level: fLevel,
          company: fCompany || undefined,
          jd: fJd || undefined,
          resume_id: fResume || undefined,
          carry_review: fCarry,
        },
      })
      setOpen(false)
      await loadList()
      await openInterview(d.id)
      toast.success('面试已创建')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '创建失败')
    } finally {
      setCreating(false)
    }
  }

  function appendMsg(m: Msg) {
    setMsgs((prev) => [...prev, m])
  }

  // 追加流式文本(打字机)
  function streamTo(index: number, text: string) {
    setMsgs((prev) => prev.map((m, i) => (i === index ? { ...m, text } : m)))
  }

  function stop() {
    abortRef.current?.abort()
    setBusy(false)
  }

  async function send(answer: string) {
    if (!activeId || busy) return
    setBusy(true)
    appendMsg({ kind: 'user', text: answer })
    const aiIdx = (() => {
      let idx = -1
      setMsgs((prev) => {
        idx = prev.length
        return [...prev, { kind: 'ai', text: '' }]
      })
      return idx
    })()
    let nextText = ''
    let lastState: InterviewState | null = null
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await ssePost(
        `/interviews/${activeId}/answer`,
        { answer },
        {
          question_delta: (d) => {
            nextText += d.text
            streamTo(aiIdx, nextText)
          },
          guidance: (g) => streamTo(aiIdx, nextText + '\n\n💡 ' + g.content),
          decision: (d) => {
            lastState = d.state
          },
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
      if (lastState) setState(lastState)
      const updated = await api<{ state: InterviewState }>(`/interviews/${activeId}`).catch(() => null)
      if (updated) setState(updated.state)
      await loadList()
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error(e instanceof ApiError ? e.message : '发送失败')
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  async function skip() {
    if (!activeId || busy) return
    setBusy(true)
    try {
      await ssePost(`/interviews/${activeId}/skip`, {}, {
        question_delta: () => {},
        report: (r) => { setReport(r); toast.success('复盘完成,分数 ' + r.overall_score) },
        debrief_progress: () => {},
        error: (e) => toast.error(e.error),
        done: () => {},
      })
      const updated = await api<{ state: InterviewState }>(`/interviews/${activeId}`).catch(() => null)
      if (updated) setState(updated.state)
      await loadList()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '跳过失败')
    } finally {
      setBusy(false)
    }
  }

  async function finish() {
    if (!activeId || busy) return
    if (!confirm('确定结束面试并生成复盘报告?')) return
    setBusy(true)
    try {
      await ssePost(`/interviews/${activeId}/finish`, {}, {
        report: (r) => { setReport(r); toast.success('复盘完成,分数 ' + r.overall_score) },
        debrief_progress: (p) => toast.loading(`复盘: ${p.label} ${p.percent}%`, { id: 'debrief' }),
        error: (e) => toast.error(e.error),
        done: () => toast.dismiss('debrief'),
      })
      await loadList()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '结束失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full">
      {/* 会话列表 */}
      <div className="flex w-64 flex-col border-r border-border bg-card">
        <div className="p-3">
          <Button className="w-full" onClick={() => setOpen(true)}>
            <Plus /> 新建面试
          </Button>
        </div>
        <ScrollArea className="flex-1">
          <div className="flex flex-col gap-1 px-2 pb-4">
            {list.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">还没有面试,点"新建面试"开始</p>}
            {list.map((iv) => (
              <button
                key={iv.id}
                onClick={() => openInterview(iv.id)}
                className={cn(
                  'flex flex-col gap-1 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                  activeId === iv.id ? 'bg-primary/15 text-primary' : 'text-foreground hover:bg-muted',
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium">{iv.role || '?'}</span>
                  <span className="text-xs text-muted-foreground">{iv.level}</span>
                  <Badge variant={iv.status === 'finished' ? 'secondary' : 'default'} className="ml-auto text-[10px]">
                    {iv.status === 'finished' ? '已结束' : `${iv.roundCount} 轮`}
                  </Badge>
                </div>
                <span className="truncate text-xs text-muted-foreground">{iv.company || new Date(iv.createdAt).toLocaleString()}</span>
              </button>
            ))}
          </div>
        </ScrollArea>
      </div>

      {/* 主区域 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!activeId ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            选择或创建一个面试会话
          </div>
        ) : report ? (
          <ReportView report={report} onBack={() => setReport(null)} activeId={activeId} />
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-sm">
              <span className="font-medium">
                {state?.config.role} · {state?.config.level}
              </span>
              {state?.config.company && <span className="text-muted-foreground">{state.config.company}</span>}
              <Badge variant="outline" className="ml-auto text-[10px]">
                难度 {state?.difficulty === 0 ? '标准' : state?.difficulty === 1 ? '+1' : '-1'}
              </Badge>
              <Button variant="ghost" size="sm" onClick={finish} disabled={busy}>
                <FileText /> 结束并复盘
              </Button>
            </div>
            <ScrollArea className="flex-1" ref={scrollRef}>
              <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4">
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
                      if (input.trim() && !busy) {
                        const v = input
                        setInput('')
                        send(v)
                      }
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
                    <Button onClick={() => input.trim() && send(input.trim())} disabled={!input.trim()}>
                      <Send /> 发送
                    </Button>
                    <Button variant="outline" onClick={skip} title="跳过当前题">
                      <SkipForward /> 跳过
                    </Button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* 新建面试对话框 */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建面试</DialogTitle>
            <DialogDescription>评分卡按岗位 + JD 定制,可携带简历与诊断结果</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label>岗位</Label>
                <select value={fRole} onChange={(e) => setFRole(e.target.value)} className="rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <option value="backend">后端 backend</option>
                  <option value="frontend">前端 frontend</option>
                  <option value="algo">算法 algo</option>
                  <option value="product">产品 product</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>职级</Label>
                <Input value={fLevel} onChange={(e) => setFLevel(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>公司(可选)</Label>
              <Input value={fCompany} onChange={(e) => setFCompany(e.target.value)} placeholder="如:字节跳动" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>JD(可选,影响评分卡与出题)</Label>
              <Textarea value={fJd} onChange={(e) => setFJd(e.target.value)} rows={4} placeholder="粘贴目标岗位 JD" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>简历(可选,追问素材)</Label>
              <select value={fResume} onChange={(e) => setFResume(e.target.value)} className="rounded-md border border-input bg-background px-3 py-2 text-sm">
                <option value="">不使用简历</option>
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.filename} v{r.version}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={fCarry} onChange={(e) => setFCarry(e.target.checked)} />
              携带简历诊断(优先考察短板)
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={create} disabled={creating}>{creating ? '生成评分卡中…' : '开始面试'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---- 报告视图 ----
function ReportView({ report, onBack, activeId }: { report: ReportJson; onBack: () => void; activeId: string | null }) {
  const [chatMsg, setChatMsg] = useState('')
  const [chatOut, setChatOut] = useState('')
  const [chatBusy, setChatBusy] = useState(false)

  async function ask() {
    if (!chatMsg.trim() || chatBusy || !activeId) return
    setChatBusy(true)
    setChatOut('')
    try {
      await ssePost(`/interviews/${activeId}/report/chat`, { message: chatMsg }, {
        delta: (d) => setChatOut((prev) => prev + d.text),
        error: (e) => toast.error(e.error),
        done: () => {},
      })
      setChatMsg('')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '追问失败')
    } finally {
      setChatBusy(false)
    }
  }

  return (
    <ScrollArea className="flex-1">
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
                <summary className="cursor-pointer text-sm">
                  第{q.qid}题 · {q.comment.slice(0, 36)}…
                </summary>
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
