import { Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, AlertTriangle, Send, SkipForward, Square, FileText, MessageSquare, Bot, Lightbulb,
  BookOpen, ChevronDown, CheckCircle2, Sparkles, Target, TrendingUp, Loader2, ClipboardCheck,
  GitFork, Copy, Check, RotateCcw, Flag,
} from 'lucide-react'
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
import type { DebriefStatusInfo, InterviewState, ReportJson, Round } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import ScoreRing from '@/components/app/ScoreRing'
import DimensionBar from '@/components/app/DimensionBar'
import ThinkingBlock from '@/components/app/ThinkingBlock'
import ConfirmDialog from '@/components/app/ConfirmDialog'
import SessionActionsMenu from '@/components/app/SessionActionsMenu'
// Markdown 渲染器(react-markdown + highlight.js)体积大,动态加载拆出主包;
// 首次渲染前 fallback 纯文本,chunk 就绪后自动切换
const Markdown = lazy(() => import('@/components/app/Markdown'))

interface Msg {
  kind: 'user' | 'ai' | 'guide' | 'finish'
  text: string
  round?: number // AI 历史消息对应的轮次索引(用于消息级 fork)
  initial?: boolean // 引导前的初次回答(弱化展示)
  reasoning?: string // 该题对应的思考过程(已落库,重建消息时挂载)
}

/** 面试官标识:蓝色圆角块 + 白描图标(空状态与头部用) */
function BotAvatar({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-blue-400 text-primary-foreground dark:to-sky-400',
        size === 'md' ? 'size-8' : 'size-12',
      )}
    >
      <Bot className={size === 'md' ? 'size-4' : 'size-6'} strokeWidth={2} />
    </div>
  )
}

/** 打字指示:三个呼吸点 */
function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <span className="typing-dot size-1.5 rounded-full bg-current" />
      <span className="typing-dot size-1.5 rounded-full bg-current" style={{ animationDelay: '0.15s' }} />
      <span className="typing-dot size-1.5 rounded-full bg-current" style={{ animationDelay: '0.3s' }} />
    </span>
  )
}

/** 消息操作栏按钮:小圆角图标,静默淡显 */
function MsgActionButton({ onClick, title, children }: { onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  )
}

export default function InterviewChat({ showReport: initialShowReport }: { showReport?: boolean }) {
  const { id } = useParams()
  const nav = useNavigate()
  const loc = useLocation()
  const [params] = useSearchParams()
  const [state, setState] = useState<InterviewState | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<ReportJson | null>(null)
  const [debrief, setDebrief] = useState<DebriefStatusInfo | null>(null)
  const [showReport] = useState(!!initialShowReport)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false) // 删除对话确认
  const [deleting, setDeleting] = useState(false)
  const [forkTarget, setForkTarget] = useState<number | null>(null) // 消息级 fork:目标轮次索引
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null) // 复制成功反馈
  const [thinking, setThinking] = useState('') // 面试官思考过程(流式展示,避免空等)
  const [thinkingDone, setThinkingDone] = useState(false) // 思考阶段是否结束(首个 question_delta/guidance 到达即结束)
  const [phase, setPhase] = useState<'evaluating' | 'deciding' | null>(null) // 阶段提示:评估中/思考中(沉默期反馈)
  const [highlightRound, setHighlightRound] = useState<number | null>(null) // 记忆页短板跳转定位的高亮轮
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const msgsRef = useRef<Msg[]>([]) // msgs 镜像:SSE 回调同步读消息数(建气泡不依赖 setState 异步)
  const reportRef = useRef<ReportJson | null>(null) // report 镜像:轮询启动判断
  const pollTimerRef = useRef<number | null>(null) // 异步复盘轮询定时器

  // report 镜像(轮询启动/停止判断)
  useEffect(() => {
    reportRef.current = report
  }, [report])

  // ---- 异步复盘轮询(4.5 队列化):debrief_queued 事件或加载到 finished 状态时启动 ----
  const stopDebriefPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const pollDebriefOnce = useCallback(async (interviewId: string) => {
    try {
      const s = await api<DebriefStatusInfo>(`/interviews/${interviewId}/debrief/status`)
      setDebrief(s)
      if (s.status === 'done' && s.report) {
        stopDebriefPolling()
        setReport(s.report)
        toast.success('复盘完成,分数 ' + s.report.overall_score)
      } else if (s.status === 'failed') {
        stopDebriefPolling()
        toast.error(`复盘失败: ${s.error ?? '未知错误'}`, {
          action: { label: '重试', onClick: () => retryDebrief(interviewId) },
        })
      }
      // queued/running:继续轮询
    } catch {
      // 网络抖动:下一轮再试
    }
  }, [stopDebriefPolling])

  const startDebriefPolling = useCallback((interviewId: string) => {
    if (pollTimerRef.current !== null) return // 已在轮询
    pollDebriefOnce(interviewId)
    pollTimerRef.current = window.setInterval(() => pollDebriefOnce(interviewId), 3000)
  }, [pollDebriefOnce])

  const retryDebrief = useCallback(async (interviewId: string) => {
    try {
      await api(`/interviews/${interviewId}/debrief/retry`, { method: 'POST', body: {} })
      toast.success('复盘已重新排队')
      setDebrief({ status: 'queued', has_report: false })
      startDebriefPolling(interviewId)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '重试失败')
    }
  }, [startDebriefPolling])

  // 卸载时停止轮询
  useEffect(() => () => stopDebriefPolling(), [stopDebriefPolling])

  const loadState = useCallback(async () => {
    if (!id) return
    try {
      const d = await api<{ state: InterviewState }>(`/interviews/${id}`)
      setState(d.state)
      // 已结束且本地尚无报告 → 轮询异步复盘状态(刷新/直达报告页时恢复进度)
      if (d.state.status === 'finished' && !reportRef.current) startDebriefPolling(id)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载会话失败')
    }
  }, [id, startDebriefPolling])

  useEffect(() => {
    loadState()
    api<ReportJson>(`/interviews/${id}/report`)
      .then(setReport)
      .catch(() => {})
    // 创建秒回跳转:创建响应自带首题 state(route state 预填),免二次请求空窗;
    // loadState 随后拉最新(后台补全后的完整 state,覆盖预填)
    const initial = loc.state?.initial as InterviewState | undefined
    if (initial) setState(initial)
  }, [id, loadState, loc.state])

  // 从 state.rounds 重建消息,时序:题目 → 初次回答(引导前)→ 引导 → 重答
  // 无重答时:题目 → 回答 → 引导(与实时 SSE 追加顺序一致,刷新不回退错位)
  useEffect(() => {
    if (!state) return
    const m: Msg[] = []
    state.rounds.forEach((r: Round, ri: number) => {
      if (r.question) m.push({ kind: 'ai', text: r.question, round: ri, reasoning: r.reasoning })
      if (r.initial_answer) {
        // 引导后重答:初次回答弱化展示,排在引导前
        m.push({ kind: 'user', text: r.initial_answer, initial: true })
      } else if (r.answer) {
        // 无重答:唯一回答排在引导前
        m.push({ kind: 'user', text: r.answer })
      }
      if (r.guide) m.push({ kind: 'guide', text: r.guide })
      if (r.initial_answer && r.answer) {
        // 引导后重答:正式回答排在引导后
        m.push({ kind: 'user', text: r.answer })
      }
    })
    // agent 主动结束:收尾气泡排最后(刷新/直达已结束会话时重建)
    if (state.status === 'finished' && state.finish_message) {
      m.push({ kind: 'finish', text: state.finish_message })
    }
    setMsgs(m)
    // 本轮已落库(含 reasoning),瞬时思考块不再需要,避免与持久化块重复渲染
    setThinking('')
    setThinkingDone(false)
  }, [state])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [msgs, thinking])

  // 记忆页短板跳转:?round=N → 消息就绪后定位到对应轮并短暂高亮(仅首次)
  const locatedRoundRef = useRef<number | null>(null)
  useEffect(() => {
    const raw = params.get('round')
    if (raw === null || showReport) return
    const ri = Number(raw)
    if (!Number.isFinite(ri) || locatedRoundRef.current === ri) return
    const el = document.getElementById(`round-${ri}`)
    if (!el) return
    locatedRoundRef.current = ri
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setHighlightRound(ri)
    const t = window.setTimeout(() => setHighlightRound(null), 2600)
    return () => window.clearTimeout(t)
  }, [params, msgs, showReport])

  // msgsRef 镜像:与 msgs 保持同步(重建/追加都经由此处)
  useEffect(() => {
    msgsRef.current = msgs
  }, [msgs])
  // 注意:思考块跨轮保留(cherry-studio 行为,完成后保留折叠行可点开),
  // 在下一轮 runStep 开始时清空,不在 busy 结束时清。

  // 输入框自适应高度由 textarea 的 field-sizing-content 原生处理

  function streamTo(index: number, text: string) {
    setMsgs((prev) => prev.map((m, i) => (i === index ? { ...m, text } : m)))
  }

  function stop() {
    abortRef.current?.abort()
    setBusy(false)
    setThinkingDone(true) // 停止生成:思考态结束,折叠行保留可查看已收到的部分
  }

  async function runStep(path: string, body: unknown) {
    const ctrl = new AbortController()
    abortRef.current = ctrl
    // 新一轮开始:清掉上一轮残留的思考块
    setThinking('')
    setThinkingDone(false)
    // AI 气泡懒创建:只有 question_delta 到达时才创建,避免 guide/finish
    // 等无新题动作留下一个永远为空的气泡
    let aiIdx: number | null = null
    let nextText = ''
    try {
      await ssePost(
      path,
      body,
      {
        question_delta: (d) => {
          // 首个正文增量 → 思考阶段结束,标题切为「已深度思考」
          setThinkingDone(true)
          setPhase(null) // 正文接管,阶段提示结束
          // AI 气泡懒创建:只有 question_delta 到达时才创建,避免 guide/finish
          // 等无新题动作留下一个永远为空的气泡。用 msgsRef 同步取长度,
          // 避免 setState updater 异步导致首个 delta 丢帧(单 chunk 送达整题时气泡留空)
          if (aiIdx === null) {
            aiIdx = msgsRef.current.length
            msgsRef.current = [...msgsRef.current, { kind: 'ai', text: '' }]
            setMsgs(msgsRef.current)
          }
          nextText += d.text
          streamTo(aiIdx, nextText)
        },
        // 思考过程流式展示(reasoning_content;模型不输出时此事件不会到达)
        thinking_delta: (d) => {
          setPhase(null) // 思考开始,阶段提示结束
          setThinking((prev) => prev + d.text)
        },
        // 引导作为独立气泡追加,不再拼进题目文本(流式 delta 会覆盖拼接内容)
        guidance: (g) => {
          setThinkingDone(true)
          setPhase(null)
          appendMsg({ kind: 'guide', text: (g.content ?? '').replace(/^💡\s*/, '') })
        },
        phase: (d) => {
          // 阶段提示(evaluating/deciding):把 LLM 沉默期变成明确反馈
          setPhase(d.phase)
        },
        debrief_queued: () => {
          // 异步复盘已入队:开始轮询状态(报告后台生成,前端不再同步等待)
          if (id) startDebriefPolling(id)
        },
        // agent 主动结束(finished: true):实时追加「面试结束」气泡(与引导同款渲染),
        // 收尾语由后端保证(closing_message 兜底);刷新后由 state.finish_message 重建
        decision: (d) => {
          if (d.finished && d.decision?.closing_message) {
            setThinkingDone(true)
            appendMsg({ kind: 'finish', text: d.decision.closing_message })
          }
        },
        error: (e) => {
          toast.error(e.error)
        },
      },
      ctrl.signal,
      )
    } finally {
      setPhase(null) // 流结束:阶段提示必定清理
      setThinkingDone(true) // 兜底:无 question/guidance 的轮次也结束思考态
    }
  }

  // 已结束的面试:发送/跳过前自动恢复(reopen)→ 继续走正常流程,再次结束会重新生成报告
  async function ensureActive(): Promise<boolean> {
    if (state?.status !== 'finished') return true
    if (!id) return false
    try {
      await api(`/interviews/${id}/reopen`, { method: 'POST', body: {} })
      toast.success('已恢复面试,继续作答')
      await loadState()
      return true
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '恢复失败')
      return false
    }
  }

  async function send() {
    const text = input.trim()
    if (!text || !id || busy) return
    if (!(await ensureActive())) return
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

  async function copyMsg(i: number, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedIdx(i)
      setTimeout(() => setCopiedIdx((c) => (c === i ? null : c)), 1500)
    } catch {
      toast.error('复制失败')
    }
  }

  async function skip() {
    if (!id || busy) return
    if (!(await ensureActive())) return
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
  if (showReport) {
    // 报告未就绪:异步复盘生成中/失败/未开始
    return (
      <DebriefPending
        interviewFinished={state?.status === 'finished'}
        debrief={debrief}
        onRetry={() => id && retryDebrief(id)}
        onBack={() => id && nav(`/interviews/${id}`)}
      />
    )
  }

  const lastIsEmptyAi = msgs.length > 0 && msgs[msgs.length - 1].kind === 'ai' && msgs[msgs.length - 1].text === ''

  // 删除对话:级联删除报告/分支后离开
  async function deleteConversation() {
    if (!id || deleting) return
    setDeleting(true)
    try {
      await api(`/interviews/${id}`, { method: 'DELETE' })
      toast.success('会话已删除')
      nav('/interviews')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '删除失败')
    } finally {
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  // 重命名会话(头部三点菜单)
  async function renameConversation(newName: string) {
    if (!id) return
    await api(`/interviews/${id}`, { method: 'PATCH', body: { name: newName } })
    toast.success('已重命名')
  }

  return (
    <div className="flex h-full flex-col">
      {/* 会话头部 */}
      <div className="flex items-center gap-2 border-b border-border/70 bg-background/80 px-3 py-2.5 backdrop-blur-sm md:px-4">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Bot className="size-3.5" strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium tracking-tight">
          {state?.config.role} · {state?.config.level}
        </span>
        {state?.config.company && <span className="hidden shrink-0 text-[13px] text-muted-foreground sm:inline">· {state.config.company}</span>}
        <Badge variant="outline" className="hidden shrink-0 text-[10px] sm:inline-flex">
          难度 {state?.difficulty === 0 ? '标准' : state?.difficulty === 1 ? '+1' : '-1'}
        </Badge>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {/* 会话操作菜单:重命名 + 删除(三点) */}
          <SessionActionsMenu
            name={state?.config.role && state?.config.level ? `${state.config.role} · ${state.config.level}` : '会话'}
            onRename={renameConversation}
            onDelete={() => setConfirmDelete(true)}
            className="size-8 rounded-lg hover:bg-destructive/10 hover:text-destructive"
          />
          {report && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => nav(`/interviews/${id}/report`)}
              className="shrink-0 text-muted-foreground"
              title="查看报告"
            >
              <FileText className="size-4" />
              <span className="hidden sm:inline">查看报告</span>
            </Button>
          )}
          {state?.status !== 'finished' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmFinish(true)}
              disabled={busy}
              className="shrink-0 rounded-lg"
              title="结束并复盘"
            >
              <FileText className="size-4" />
              <span className="hidden sm:inline">结束并复盘</span>
            </Button>
          )}
        </div>
      </div>

      {/* 消息区:窄居中列,同 open-webui 对话排版 */}
      <ScrollArea className="flex-1" ref={scrollRef}>
        <div className="mx-auto flex max-w-[44rem] flex-col gap-5 p-4 pb-8 md:p-6">
          {/* 已结束会话:提示可直接恢复继续 */}
          {state?.status === 'finished' && (
            <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/[0.05] px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              <RotateCcw className="size-3.5 shrink-0 text-primary" />
              这场面试已结束,直接发送消息即可恢复继续作答;再次结束会重新生成复盘报告。
            </div>
          )}
          {msgs.length === 0 && (
            <div className="flex flex-col items-center gap-4 py-28 text-center">
              <BotAvatar size="lg" />
              <p className="text-sm text-muted-foreground">面试官正在准备第一道题…</p>
            </div>
          )}
          {msgs.map((m, i) => {
            const showActions = !(busy && i === msgs.length - 1)
            // 思考块插在最后一条 AI/结束消息上方(cherry-studio 顺序:思考 → 题目/收尾);
            // 不依赖 busy:完成后折叠行保留,下一轮 runStep 才清空
            const thinkingAbove = !!thinking && i === msgs.length - 1 && (m.kind === 'ai' || m.kind === 'finish')
            return (
              <Fragment key={i}>
                {thinkingAbove && <ThinkingBlock content={thinking} streaming={!thinkingDone} />}
                {/* 已落库的思考过程:折叠展示,点开回看(刷新后仍在) */}
                {m.kind === 'ai' && m.reasoning && !thinkingAbove && <ThinkingBlock content={m.reasoning} />}
                {m.kind === 'user' ? (
                  <div className="group flex flex-col items-end gap-1">
                    <div
                      className={cn(
                        // open-webui 风格轻量气泡:浅色=淡蓝底深蓝字,深色=深蓝底亮蓝字
                        'w-full rounded-xl rounded-br-md bg-primary/[0.09] px-4 py-2.5 text-[14px] leading-relaxed text-foreground ring-1 ring-primary/10 transition-colors dark:bg-primary/[0.22] dark:text-blue-50 dark:ring-primary/20',
                        m.initial &&
                          'border border-dashed border-border bg-card text-foreground/60 ring-0 shadow-none dark:bg-card',
                      )}
                    >
                      {m.initial && <div className="mb-1 text-[11px] font-medium text-muted-foreground">初次回答(引导前)</div>}
                      <Suspense fallback={<span className="whitespace-pre-wrap">{m.text}</span>}>
                        <Markdown>{m.text}</Markdown>
                      </Suspense>
                    </div>
                    {showActions && !m.initial && (
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                        <MsgActionButton onClick={() => copyMsg(i, m.text)} title="复制回答">
                          {copiedIdx === i ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
                        </MsgActionButton>
                      </div>
                    )}
                  </div>
                ) : m.kind === 'guide' ? (
                  <div className="group flex flex-col gap-1">
                    <div className="w-full rounded-xl border border-primary/15 bg-primary/[0.06] px-4 py-3">
                      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-primary">
                        <Lightbulb className="size-3.5" /> 面试官引导
                      </div>
                      <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-foreground/90">{m.text}</p>
                    </div>
                    {showActions && (
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                        <MsgActionButton onClick={() => copyMsg(i, m.text)} title="复制引导">
                          {copiedIdx === i ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
                        </MsgActionButton>
                      </div>
                    )}
                  </div>
                ) : m.kind === 'finish' ? (
                  // agent 主动结束:与「面试官引导」同款卡片,绿调区分;思考块插其上方
                  <div className="group flex flex-col gap-1">
                    <div className="w-full rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3">
                      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        <Flag className="size-3.5" /> 面试官 · 面试结束
                      </div>
                      <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-foreground/90">{m.text}</p>
                    </div>
                    {showActions && (
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                        <MsgActionButton onClick={() => copyMsg(i, m.text)} title="复制收尾语">
                          {copiedIdx === i ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
                        </MsgActionButton>
                      </div>
                    )}
                  </div>
                ) : (
                  // AI:无气泡纯文本(open-webui 风格),消息下方操作栏(复制 / 从这道题重新开始)
                  // 流式期间纯文本打字机(光标/性能),流结束自动切 Markdown 渲染
                  <div
                    id={m.round !== undefined ? `round-${m.round}` : undefined}
                    className={cn(
                      'group flex flex-col gap-1.5 rounded-lg transition-shadow duration-300',
                      highlightRound === m.round && 'ring-2 ring-primary/25',
                    )}
                  >
                    {busy && i === msgs.length - 1 ? (
                      <p className="whitespace-pre-wrap text-[15px] leading-7 text-foreground">
                        {m.text}
                        {m.text === '' && <TypingDots className="ml-2 text-muted-foreground" />}
                        {m.text !== '' && (
                          <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-primary align-middle" />
                        )}
                      </p>
                    ) : (
                      <Suspense
                        fallback={
                          <p className="whitespace-pre-wrap text-[15px] leading-7 text-foreground">{m.text}</p>
                        }
                      >
                        <Markdown className="text-[15px] leading-7 text-foreground">{m.text}</Markdown>
                      </Suspense>
                    )}
                    {showActions && (
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                        <MsgActionButton onClick={() => copyMsg(i, m.text)} title="复制题目">
                          {copiedIdx === i ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
                        </MsgActionButton>
                        {m.round !== undefined && (
                          <MsgActionButton onClick={() => setForkTarget(m.round!)} title="从这道题重新开始(新会话)">
                            <GitFork className="size-3.5" />
                          </MsgActionButton>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Fragment>
            )
          })}
          {/* 思考过程:默认折叠可点开(cherry-studio 风格);无 AI/结束气泡时置于消息流底部(用户回答之后) */}
          {thinking && (msgs.length === 0 || (msgs[msgs.length - 1]!.kind !== 'ai' && msgs[msgs.length - 1]!.kind !== 'finish')) && (
            <ThinkingBlock content={thinking} streaming={!thinkingDone} />
          )}
          {busy && !thinking && !lastIsEmptyAi && msgs[msgs.length - 1]?.kind !== 'ai' && (
            <div className="flex items-center gap-2 text-muted-foreground">
              {phase === 'deciding' ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  <span className="text-xs">面试官正在思考…</span>
                </>
              ) : (
                <TypingDots />
              )}
            </div>
          )}
        </div>
      </ScrollArea>

      {/* 输入区:cherry-studio 式双层 composer(工具栏 + 编辑器 + 状态栏) */}
      <div className="border-t border-border/70 bg-background/80 px-3 py-3 backdrop-blur-sm md:px-4">
        <div className="mx-auto max-w-[44rem]">
          <div className="rounded-xl border border-border/90 bg-card shadow-[0_1px_2px_-1px_color-mix(in_oklch,var(--foreground)_8%,transparent),0_8px_24px_-16px_color-mix(in_oklch,var(--foreground)_18%,transparent)] transition-all duration-200 focus-within:border-primary/45 focus-within:shadow-[0_1px_2px_-1px_color-mix(in_oklch,var(--foreground)_8%,transparent),0_10px_28px_-16px_color-mix(in_oklch,var(--primary)_28%,transparent)] focus-within:ring-4 focus-within:ring-primary/10">
            {/* 工具栏:当前题号 + 跳过此题 */}
            <div className="flex items-center gap-2 px-3 pt-2">
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="tnum flex size-4.5 shrink-0 items-center justify-center rounded-md bg-primary/10 font-semibold text-primary">
                  {state?.rounds.length ?? 0}
                </span>
                <span className="shrink-0">第 {state?.rounds.length ?? 0} 题</span>
                {state && (
                  <span className="hidden truncate text-muted-foreground/60 sm:inline">
                    · {state.rounds[state.rounds.length - 1]?.question.slice(0, 26)}
                    {(state.rounds[state.rounds.length - 1]?.question.length ?? 0) > 26 ? '…' : ''}
                  </span>
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={skip}
                disabled={busy}
                title="跳过当前题,直接出下一题"
                className="ml-auto h-6 gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <SkipForward className="size-3" />
                跳过此题
              </Button>
            </div>

            {/* 编辑器 + 发送/停止按钮(框内右下角,同位切换) */}
            <div className="relative">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    if (input.trim() && !busy) send()
                  }
                }}
                placeholder={busy ? 'AI 正在作答,稍候可继续输入…' : '输入你的回答…'}
                rows={1}
                className="min-h-0 max-h-[168px] w-full resize-none border-0 bg-transparent px-4 pr-12 pt-2.5 text-[14px] leading-relaxed caret-primary shadow-none focus-visible:ring-0 disabled:opacity-60"
                disabled={busy}
              />
              {/* 框内右下角操作钮:空闲=发送,busy=停止,同位置切换(肌肉记忆一致) */}
              <div className="absolute right-2.5 bottom-2 flex items-center">
                {busy ? (
                  <Button
                    onClick={stop}
                    size="icon-sm"
                    title="停止生成"
                    aria-label="停止生成"
                    className="size-8 animate-in fade-in-0 zoom-in-95 rounded-full bg-destructive text-white shadow-[0_2px_10px_-4px_color-mix(in_oklch,var(--destructive)_50%,transparent),inset_0_1px_0_color-mix(in_oklch,white_18%,transparent)] ring-4 ring-destructive/15 transition-all duration-200 hover:bg-destructive/85 hover:ring-destructive/25 active:scale-95 active:translate-y-px"
                  >
                    <Square className="size-3.5" fill="currentColor" />
                  </Button>
                ) : (
                  <Button
                    onClick={send}
                    size="icon-sm"
                    title="发送"
                    aria-label="发送"
                    className={cn(
                      'size-8 rounded-full bg-gradient-to-br from-primary to-blue-500 text-primary-foreground shadow-[0_2px_10px_-4px_color-mix(in_oklch,var(--primary)_55%,transparent)] transition-all duration-200 ease-out active:scale-95 dark:from-blue-400 dark:to-blue-600',
                      input.trim()
                        ? 'scale-100 opacity-100 hover:scale-105 hover:brightness-110'
                        : 'pointer-events-none scale-90 opacity-40',
                    )}
                  >
                    <Send className="size-4" />
                  </Button>
                )}
              </div>
            </div>

            {/* 状态栏:快捷键提示 / 作答中 */}
            <div className="flex items-center justify-between gap-2 px-3 pb-2.5">
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground/70">
                {busy ? (
                  <span className="flex items-center gap-1.5 text-primary/80">
                    <span className="typing-dot size-1.5 rounded-full bg-current" />
                    <span className="typing-dot size-1.5 rounded-full bg-current" style={{ animationDelay: '0.15s' }} />
                    <span className="typing-dot size-1.5 rounded-full bg-current" style={{ animationDelay: '0.3s' }} />
                    AI 正在作答…
                  </span>
                ) : (
                  <>
                    <kbd className="rounded-[5px] border border-border bg-muted/70 px-1 py-px font-mono text-[10px] leading-none text-muted-foreground">Enter</kbd>
                    <span>发送</span>
                    <span className="text-muted-foreground/35">·</span>
                    <kbd className="rounded-[5px] border border-border bg-muted/70 px-1 py-px font-mono text-[10px] leading-none text-muted-foreground">Shift + Enter</kbd>
                    <span>换行</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 删除对话确认弹窗 */}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="删除这场对话?"
        description="将删除全部对话记录与关联的复盘报告(分支会话一并删除),此操作不可恢复。"
        loading={deleting}
        onConfirm={deleteConversation}
      />

      {/* 结束面试确认弹窗 */}
      <Dialog open={confirmFinish} onOpenChange={setConfirmFinish}>
        <DialogContent className="rounded-xl sm:max-w-md">
          <DialogHeader className="flex flex-row items-start gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <ClipboardCheck className="size-5" />
            </div>
            <div className="flex flex-col gap-1.5">
              <DialogTitle className="text-[15px] font-semibold tracking-tight">结束面试并生成复盘报告?</DialogTitle>
              <DialogDescription className="text-[13px] leading-relaxed">
                将基于已完成的问答生成维度评分、逐题复盘与改进计划。结束后将无法继续作答。
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex items-center gap-2 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <MessageSquare className="size-3.5 text-primary" />
              已答 <span className="tnum font-semibold text-foreground">{state?.rounds.length ?? 0}</span> 轮
            </span>
            <span className="text-border">·</span>
            <span>{state?.config.role} · {state?.config.level}</span>
            {state?.config.company && (
              <>
                <span className="text-border">·</span>
                <span className="truncate">{state.config.company}</span>
              </>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmFinish(false)} disabled={busy} className="rounded-lg">
              取消
            </Button>
            <Button
              onClick={() => {
                setConfirmFinish(false)
                finish()
              }}
              disabled={busy}
              className="btn-seal rounded-lg bg-primary hover:bg-primary/90"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
              结束并复盘
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 消息级 fork(4.3,cherry-studio 式):从某道题重新开始,分支即新会话 */}
      <ForkDialog
        open={forkTarget !== null}
        onOpenChange={(v) => !v && setForkTarget(null)}
        interviewId={id ?? ''}
        roundIndex={forkTarget}
        question={forkTarget !== null ? (state?.rounds[forkTarget]?.question ?? '') : ''}
        onForked={(newId) => nav(`/interviews/${newId}`)}
      />
    </div>
  )
}

// ---- 从某道题重新开始(4.3 cherry-studio 式 fork:分支 = 独立新会话,不显示树)----
function ForkDialog({
  open,
  onOpenChange,
  interviewId,
  roundIndex,
  question,
  onForked,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  interviewId: string
  roundIndex: number | null
  question: string
  onForked: (newId: string) => void
}) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  async function fork() {
    if (roundIndex === null || busy) return
    setBusy(true)
    try {
      const d = await api<{ id: string }>(`/interviews/${interviewId}/branches`, {
        method: 'POST',
        body: { fromRound: roundIndex, name: name.trim() || undefined },
      })
      toast.success('已从这道题分出新会话')
      onOpenChange(false)
      onForked(d.id)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '开新会话失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-md">
        <DialogHeader className="flex flex-row items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <GitFork className="size-4.5" />
          </div>
          <div className="flex flex-col gap-1.5">
            <DialogTitle className="text-[15px] font-semibold tracking-tight">
              从第 {(roundIndex ?? 0) + 1} 题重新开始
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">
              将保留此前全部对话,从这道题分出一个<b>新会话</b>;之后两条线各自独立,互不影响。
            </DialogDescription>
          </div>
        </DialogHeader>

        {question && (
          <div className="line-clamp-2 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
            {question}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label className="text-[13px]">会话名称(可选)</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && fork()}
            placeholder={`第${(roundIndex ?? 0) + 1}题重新开始`}
            className="h-9 rounded-lg border-border/80 bg-background/60"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy} className="rounded-lg">
            取消
          </Button>
          <Button onClick={fork} disabled={busy || roundIndex === null} className="btn-seal rounded-lg bg-primary hover:bg-primary/90">
            <GitFork className="size-4" />
            创建新会话
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---- 异步复盘等待视图(4.5 队列化):报告后台生成中;failed 提供重试 ----
function DebriefPending({ interviewFinished, debrief, onRetry, onBack }: {
  interviewFinished?: boolean
  debrief: DebriefStatusInfo | null
  onRetry: () => void
  onBack: () => void
}) {
  const failed = debrief?.status === 'failed'
  const pending = debrief?.status === 'queued' || debrief?.status === 'running'
  const progress = debrief?.progress
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6">
      <div className="flex size-14 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
        {failed ? <AlertTriangle className="size-6" strokeWidth={1.8} /> : <FileText className="size-6" strokeWidth={1.8} />}
      </div>
      <div className="text-center">
        <h2 className="font-display text-lg font-semibold tracking-tight">
          {failed ? '复盘失败' : pending || interviewFinished ? '面试已结束' : '暂无报告'}
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          {failed
            ? (debrief?.error ?? '生成报告时出错,请重试')
            : pending
              ? progress
                ? `正在生成复盘报告:${progress.label} ${progress.percent}%`
                : '正在后台生成复盘报告,完成后自动展示…'
              : interviewFinished
                ? '正在确认报告状态…'
                : '该面试尚未结束,结束并复盘后生成报告。'}
        </p>
      </div>
      {(pending || (interviewFinished && !failed)) && (
        <div className="flex items-center gap-2 text-primary">
          <Loader2 className="size-4 animate-spin" />
          <span className="text-xs">后台生成中,可稍后回来查看</span>
        </div>
      )}
      <div className="flex gap-2">
        {failed && (
          <Button onClick={onRetry} className="rounded-lg">
            <RotateCcw className="size-4" /> 重试复盘
          </Button>
        )}
        <Button variant="outline" onClick={onBack} className="rounded-lg">
          <ArrowLeft className="size-4" /> 返回对话
        </Button>
      </div>
    </div>
  )
}

// ---- 报告视图(独立路由 /interviews/:id/report)----
function ReportView({ report, onBack, activeId }: { report: ReportJson; onBack: () => void; activeId?: string }) {
  const [chatMsg, setChatMsg] = useState('')
  const [chatOut, setChatOut] = useState('')
  const [chatThinking, setChatThinking] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const [reopening, setReopening] = useState(false)

  // 恢复继续作答:面试回到 in_progress,可继续回答;再次结束会重新生成报告
  async function reopen() {
    if (!activeId || reopening) return
    setReopening(true)
    try {
      await api(`/interviews/${activeId}/reopen`, { method: 'POST', body: {} })
      toast.success('已恢复面试,可继续作答')
      onBack()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '恢复失败')
    } finally {
      setReopening(false)
    }
  }

  async function ask() {
    if (!chatMsg.trim() || chatBusy || !activeId) return
    setChatBusy(true)
    setChatOut('')
    setChatThinking('') // 新问题开始:清掉上一问的思考块
    try {
      await ssePost(
        `/interviews/${activeId}/report/chat`,
        { message: chatMsg },
        {
          delta: (d) => setChatOut((prev) => prev + d.text),
          thinking_delta: (d) => setChatThinking((prev) => prev + d.text),
          error: (e) => toast.error(e.error),
          done: () => {},
        },
      )
      setChatMsg('')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '追问失败')
    } finally {
      setChatBusy(false)
      // 思考块保留(open-webui 式折叠),下次提问时清空
    }
  }

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto max-w-3xl p-4 md:p-6">
        <div className="mb-4 flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack} className="text-muted-foreground">
            <ArrowLeft className="size-4" /> 返回对话
          </Button>
          <h2 className="text-lg font-semibold tracking-tight">复盘报告</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={reopen}
            disabled={reopening}
            className="ml-auto shrink-0 rounded-lg"
            title="恢复到进行中状态,继续回答上次没答完的问题;再次结束会重新生成报告"
          >
            <RotateCcw className="size-3.5" />
            {reopening ? '恢复中…' : '继续作答'}
          </Button>
        </div>

        <div className="flex flex-col gap-4">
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
                <details key={q.qid} className="group rounded-xl border border-border/80 bg-background/50 transition-colors hover:border-primary/30 open:border-primary/30">
                  <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-[13px] font-medium [&::-webkit-details-marker]:hidden">
                    <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-[11px] font-semibold text-primary">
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
                      {i.severity === 'high' ? '严重' : i.severity === 'med' ? '中等' : '轻微'}
                    </Badge>
                    <span className="text-[13px] font-medium">{i.topic}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{i.evidence}</p>
                  {i.suggestion && <p className="mt-1.5 text-xs text-primary">建议: {i.suggestion}</p>}
                </div>
              ))}
            </div>
          </div>

          {/* 亮点 + 改进计划 */}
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
          {report.action_plan.length > 0 && (
            <div className="paper-card p-6">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 className="size-4 text-primary" />
                改进计划
              </h3>
              <ul className="flex flex-col gap-2">
                {report.action_plan.map((a, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                    <span className="tnum mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/10 text-[11px] font-semibold text-primary">
                      {i + 1}
                    </span>
                    {a}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {report.resume_feedback && (
            <div className="paper-card p-6">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <FileText className="size-4 text-primary" />
                简历反馈
              </h3>
              <p className="text-[13px] leading-relaxed text-muted-foreground">{report.resume_feedback}</p>
            </div>
          )}

          {/* 追问报告 */}
          <div className="paper-card p-6">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <MessageSquare className="size-4 text-primary" />
              追问报告
            </h3>
            <div className="flex gap-2">
              <Input
                value={chatMsg}
                onChange={(e) => setChatMsg(e.target.value)}
                placeholder="如:第3题标准答案是什么?"
                onKeyDown={(e) => e.key === 'Enter' && ask()}
                className="h-9 flex-1 rounded-lg border-border/80 bg-background/60"
              />
              <Button onClick={ask} disabled={chatBusy || !chatMsg.trim()} className="btn-seal rounded-lg bg-primary hover:bg-primary/90">
                提问
              </Button>
            </div>
            {chatThinking && <ThinkingBlock content={chatThinking} streaming={chatBusy} />}
            {chatOut && (
              <div className="mt-3 whitespace-pre-wrap rounded-xl border border-primary/20 bg-primary/[0.04] p-4 text-[13px] leading-relaxed">
                {chatOut}
                {chatBusy && <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-primary align-middle" />}
              </div>
            )}
          </div>
        </div>
      </div>
    </ScrollArea>
  )
}
