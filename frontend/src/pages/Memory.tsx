import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Brain, Target, AlertTriangle, CheckCircle2, Sparkles, BookOpen, RotateCcw,
  Plus, Trash2, Undo2, Loader2, Archive, ShieldCheck, MessagesSquare,
  Search, CalendarDays, TrendingUp, TrendingDown, Minus, ChevronDown, ChevronUp, ChevronRight, ArrowLeft,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { List, ListItem } from '@astryxdesign/core/List'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { VStack } from '@astryxdesign/core/Stack'
import { Toolbar } from '@astryxdesign/core/Toolbar'
import { Button as XButton } from '@astryxdesign/core/Button'
import { api, ApiError } from '@/lib/api'
import type { ProfileJson, MemorySnapshot, WeakSpot } from '@/lib/types'
import { toast } from 'sonner'
import PageHeader from '@/components/app/PageHeader'
import EmptyState from '@/components/app/EmptyState'

const EMPTY: ProfileJson = {
  goal: { role: '', level: '' },
  preferences: { persona: '', language: '中文' },
  dimensions: {},
  weak_spots: [],
  resolved_spots: [],
  strengths: [],
  covered_topics: [],
  summary: '',
  last_interview_at: '',
}

/** 覆盖主题默认预览数量,超出后折叠为「展开全部」 */
const TOPIC_PREVIEW = 32

/** 记忆页分区:左侧侧边栏入口 + 右侧内容面板 */
type SectionId = 'overview' | 'dimensions' | 'weak' | 'growth' | 'strengths' | 'topics' | 'snapshots' | 'reset'

function fmtDate(iso: string): string {
  return iso ? iso.slice(0, 10) : ''
}

/** 维度趋势的视觉语义:方向图标 + 颜色 + 柱条配色 */
function trendMeta(trend: string): { Icon: LucideIcon; cls: string; bar: string; barSoft: string } {
  if (trend === 'up') return { Icon: TrendingUp, cls: 'text-emerald-600 dark:text-emerald-400', bar: 'bg-emerald-500', barSoft: 'bg-emerald-500/45' }
  if (trend === 'down') return { Icon: TrendingDown, cls: 'text-red-500', bar: 'bg-red-500', barSoft: 'bg-red-500/45' }
  return { Icon: Minus, cls: 'text-muted-foreground', bar: 'bg-primary/60', barSoft: 'bg-primary/30' }
}

/** 短板次数分级:高频(≥3)警示、中频(2)强调、低频(1)中性 */
function countChipCls(count: number): string {
  if (count >= 3) return 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
  if (count === 2) return 'bg-primary/10 text-primary'
  return 'bg-muted text-muted-foreground'
}

/** 区块标题行:图标 + 标题 + 计数 + 右侧插槽 */
function SectionHeader({
  icon: Icon, title, count, iconCls, right,
}: {
  icon: LucideIcon
  title: string
  count?: number
  iconCls?: string
  right?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Icon className={`size-4 ${iconCls ?? 'text-primary'}`} />
      <h3 className="text-sm font-semibold">{title}</h3>
      {count !== undefined && (
        <Badge variant="outline" className="tnum text-[10px]">{count}</Badge>
      )}
      {right && <div className="ml-auto">{right}</div>}
    </div>
  )
}

// =============================================================================
// 分区内容(每个分区一张 paper-card,与原单页堆叠内容一致)
// =============================================================================

/** 概览:目标 + 一句话总结 + 统计块(点击直达对应分区) */
function OverviewSection({ p, onNavigate }: { p: ProfileJson; onNavigate: (id: SectionId) => void }) {
  const dimEntries = Object.entries(p.dimensions)
  const dimAvg = dimEntries.length
    ? dimEntries.reduce((acc, [, d]) => acc + (d.latest ?? 0), 0) / dimEntries.length
    : 0

  const tiles: Array<{
    icon: LucideIcon
    label: string
    value: string
    iconCls: string
    delay: number
    target: SectionId
    disabled: boolean
  }> = [
    { icon: AlertTriangle, label: '待攻克短板', value: String(p.weak_spots.length), iconCls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400', delay: 40, target: 'weak', disabled: p.weak_spots.length === 0 },
    { icon: ShieldCheck, label: '已克服', value: String(p.resolved_spots.length), iconCls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', delay: 80, target: 'growth', disabled: p.resolved_spots.length === 0 },
    { icon: Sparkles, label: '优势沉淀', value: String(p.strengths.length), iconCls: 'bg-primary/10 text-primary', delay: 120, target: 'strengths', disabled: p.strengths.length === 0 },
    { icon: BookOpen, label: '覆盖主题', value: String(p.covered_topics.length), iconCls: 'bg-secondary text-secondary-foreground', delay: 160, target: 'topics', disabled: p.covered_topics.length === 0 },
    { icon: Target, label: '维度均分', value: dimEntries.length ? dimAvg.toFixed(1) : '—', iconCls: 'bg-primary/10 text-primary', delay: 200, target: 'dimensions', disabled: dimEntries.length === 0 },
  ]

  return (
    <div className="flex flex-col gap-4">
      {(p.summary || p.goal.role) && (
        <section className="paper-card relative overflow-hidden p-5 md:p-6">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-primary/[0.06] blur-3xl dark:bg-primary/[0.08]"
          />
          <div className="relative">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="kicker inline-flex items-center gap-1.5">
                <Brain className="size-3" /> 画像摘要
              </span>
              {p.last_interview_at && (
                <span className="tnum ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <CalendarDays className="size-3.5" />
                  最近面试 {fmtDate(p.last_interview_at)}
                </span>
              )}
            </div>
            {p.goal.role && (
              <h2 className="font-display mt-3 text-xl leading-snug font-semibold tracking-tight md:text-2xl">
                {p.goal.role}
                <span className="mx-2 text-muted-foreground/50">·</span>
                <span className="text-primary">{p.goal.level || '未定级别'}</span>
              </h2>
            )}
            <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-muted-foreground">
              {p.summary || '还没有一句话摘要,积累几场面试后自动生成'}
            </p>
            {p.preferences.persona && (
              <p className="mt-3 text-xs text-muted-foreground/80">
                偏好风格: {p.preferences.persona} · {p.preferences.language}
              </p>
            )}
          </div>
        </section>
      )}

      {/* 统计块:点击直达对应分区 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {tiles.map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={() => onNavigate(t.target)}
            disabled={t.disabled}
            style={{ animationDelay: `${t.delay}ms` }}
            className="paper-card paper-card-hover animate-in-up flex min-w-0 items-center gap-3 p-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none"
          >
            <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${t.iconCls}`}>
              <t.icon className="size-4" strokeWidth={1.9} />
            </span>
            <span className="min-w-0">
              <span className="tnum block text-lg leading-none font-semibold tracking-tight">{t.value}</span>
              <span className="mt-1 block truncate text-[11px] text-muted-foreground">{t.label}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** 维度趋势 */
function DimensionsSection({ dims }: { dims: Array<[string, ProfileJson['dimensions'][string]]> }) {
  const dimAvg = dims.length
    ? dims.reduce((acc, [, d]) => acc + (d.latest ?? 0), 0) / dims.length
    : 0
  if (dims.length === 0) {
    return (
      <section className="paper-card p-5">
        <SectionHeader icon={Target} title="维度趋势" />
        <p className="mt-3 text-xs text-muted-foreground">完成面试复盘后,各维度得分趋势会记录在这里</p>
      </section>
    )
  }
  return (
    <section className="paper-card p-5">
      <SectionHeader icon={Target} title="维度趋势" count={dims.length} right={
        <span className="tnum text-[11px] text-muted-foreground">均分 {dimAvg.toFixed(1)}</span>
      } />
      <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
        {dims.map(([name, d]) => {
          const meta = trendMeta(d.trend)
          const avg = d.recent.length
            ? d.recent.reduce((a, v) => a + v, 0) / d.recent.length
            : 0
          return (
            <div key={name}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-medium">{name}</span>
                <span className="tnum flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                  均分 {avg.toFixed(1)}
                  <span className={`inline-flex items-center gap-0.5 font-medium ${meta.cls}`}>
                    <meta.Icon className="size-3.5" strokeWidth={2.2} />
                    {d.latest}/5
                  </span>
                </span>
              </div>
              {d.recent.length === 0 ? (
                <p className="mt-3 text-[11px] text-muted-foreground">暂无趋势数据</p>
              ) : (
                <div className="mt-2 flex h-8 items-end gap-[3px]">
                  {d.recent.map((v, i) => (
                    <span
                      key={i}
                      title={`第 ${i + 1} 次 · ${v} 分`}
                      className={`flex-1 rounded-t-[3px] ${i === d.recent.length - 1 ? meta.bar : meta.barSoft}`}
                      style={{ height: `${Math.max(8, v * 20)}%` }}
                    />
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** 待攻克短板:按次数排序 + 分级色块 + 操作按钮 */
function WeakSpotsSection({
  weak, busy, onResolve, onOpenConversation,
}: {
  weak: WeakSpot[]
  busy: boolean
  onResolve: (topic: string) => void
  onOpenConversation: (w: WeakSpot) => void
}) {
  return (
    <section className="paper-card p-5">
      <SectionHeader
        icon={AlertTriangle}
        iconCls="text-amber-500"
        title="待攻克短板"
        count={weak.length}
        right={weak.length > 0 && (
          <span className="hidden text-[11px] text-muted-foreground sm:block">按出现次数排序,优先攻克高频项</span>
        )}
      />
      {weak.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">暂无短板,继续保持</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {weak.map((w) => (
            <li key={w.topic} className="group flex items-start gap-3 border-b border-border/60 py-2.5 last:border-b-0">
              <span
                title={`共出现 ${w.count} 次`}
                className={`tnum mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold ${countChipCls(w.count)}`}
              >
                {w.count}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-medium">
                  {w.topic}
                  <span className="tnum text-[10.5px] font-normal text-muted-foreground/70">
                    最近 {fmtDate(w.last_seen)}
                  </span>
                </p>
                {w.evidence && (
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground/70" title={w.evidence}>
                    {w.evidence}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                {w.interview_id && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-primary"
                    onClick={() => onOpenConversation(w)}
                    title="查看产生该短板的对话"
                  >
                    <MessagesSquare className="size-3.5" />
                  </Button>
                )}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-emerald-600 dark:hover:text-emerald-400"
                  onClick={() => onResolve(w.topic)}
                  disabled={busy}
                  title="标记已解决,移入成长轨迹"
                >
                  <CheckCircle2 className="size-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 成长轨迹:已克服短板的按时间轴排列 */
function GrowthSection({ resolved }: { resolved: Array<{ topic: string; count: number; last_seen: string }> }) {
  return (
    <section className="paper-card p-5">
      <SectionHeader
        icon={ShieldCheck}
        iconCls="text-emerald-600 dark:text-emerald-400"
        title="成长轨迹"
        count={resolved.length}
      />
      {resolved.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">已克服的短板会按时间记录在这里</p>
      ) : (
        <ol className="relative mt-4 ml-1 flex flex-col gap-3.5 border-l border-border/70 pl-4">
          {resolved.map((r, i) => (
            <li key={i} className="relative">
              <span
                aria-hidden
                className="absolute top-1 -left-[21px] size-2 rounded-full bg-emerald-500/70 ring-4 ring-emerald-500/10"
              />
              <p className="text-[12.5px] leading-snug font-medium">{r.topic}</p>
              <p className="tnum mt-0.5 text-[10.5px] text-muted-foreground/70">
                {fmtDate(r.last_seen)} · 曾出现 {r.count} 次
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** 优势沉淀 */
function StrengthsSection({ strengths }: { strengths: string[] }) {
  return (
    <section className="paper-card p-5">
      <SectionHeader icon={Sparkles} title="优势沉淀" count={strengths.length} />
      {strengths.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">面试中的亮点会沉淀在这里</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-1.5">
          {strengths.map((s, i) => (
            <li key={i} className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2">
              <Sparkles className="mt-0.5 size-3 shrink-0 text-primary/70" />
              <span className="text-[12.5px] leading-snug text-foreground/90">{s}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 覆盖主题:数据量大,支持筛选 + 折叠 */
function TopicsSection({
  topics, query, onQueryChange, open, onOpenChange,
}: {
  topics: string[]
  query: string
  onQueryChange: (v: string) => void
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? topics.filter((t) => t.toLowerCase().includes(q)) : topics
  }, [topics, query])
  const visible = open ? filtered : filtered.slice(0, TOPIC_PREVIEW)

  return (
    <section className="paper-card p-5">
      <SectionHeader
        icon={BookOpen}
        title="覆盖主题"
        count={topics.length}
        right={topics.length > TOPIC_PREVIEW && (
          <span className="hidden text-[11px] text-muted-foreground sm:block">输入关键词可快速定位</span>
        )}
      />
      <div className="relative mt-3">
        <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
        <Input
          value={query}
          onChange={(e) => { onQueryChange(e.target.value); onOpenChange(false) }}
          placeholder="筛选主题…"
          className="h-8 rounded-lg pr-3 pl-8 text-xs"
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {visible.map((t) => (
          <Badge key={t} variant="outline" className="text-[11px]">{t}</Badge>
        ))}
      </div>
      {filtered.length === 0 && (
        <p className="mt-3 text-xs text-muted-foreground">没有匹配「{query.trim()}」的主题</p>
      )}
      {filtered.length > TOPIC_PREVIEW && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-3 rounded-lg text-[11px] text-muted-foreground"
          onClick={() => onOpenChange(!open)}
        >
          {open ? (
            <><ChevronUp className="size-3.5" />收起</>
          ) : (
            <><ChevronDown className="size-3.5" />展开全部 {filtered.length} 个</>
          )}
        </Button>
      )}
    </section>
  )
}

/** 存档点 */
function SnapshotsSection({
  snapshots, snapName, snapNote, busy,
  onNameChange, onNoteChange, onCreate, onLoad, onDelete,
}: {
  snapshots: MemorySnapshot[]
  snapName: string
  snapNote: string
  busy: boolean
  onNameChange: (v: string) => void
  onNoteChange: (v: string) => void
  onCreate: () => void
  onLoad: (id: string) => void
  onDelete: (id: string) => void
}) {
  return (
    <section className="paper-card p-5">
      <SectionHeader icon={Archive} title="存档点" right={
        <span className="text-[11px] text-muted-foreground">方向切换时保存画像,随时回退</span>
      } />
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Input value={snapName} onChange={(e) => onNameChange(e.target.value)} placeholder="存档名称,如:agent特训-9月" className="h-9 flex-1 rounded-lg" />
        <Input value={snapNote} onChange={(e) => onNoteChange(e.target.value)} placeholder="备注(可选)" className="h-9 flex-1 rounded-lg" />
        <Button onClick={onCreate} disabled={busy || !snapName.trim()} className="btn-seal h-9 rounded-lg bg-primary hover:bg-primary/90">
          <Plus className="size-3.5" /> 保存当前画像
        </Button>
      </div>
      {snapshots.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">还没有存档点</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {snapshots.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-b border-border/60 py-2.5 last:border-b-0">
              <Archive className="size-3.5 shrink-0 text-primary/70" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{s.name}</p>
                <p className="tnum mt-0.5 truncate text-[10.5px] text-muted-foreground/70">
                  {new Date(s.createdAt).toLocaleString()}
                  {s.note ? ` · ${s.note}` : ''}
                </p>
              </div>
              <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground hover:text-primary" onClick={() => onLoad(s.id)} disabled={busy}>
                加载
              </Button>
              <Button size="icon-sm" variant="ghost" className="shrink-0 text-muted-foreground hover:text-destructive" onClick={() => onDelete(s.id)} disabled={busy} title="删除存档">
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 重置画像 */
function ResetSection({
  scope, busy, onScopeChange, onUndo, onReset,
}: {
  scope: 'all' | 'weak_spots' | 'dimensions' | 'preferences' | 'covered'
  busy: boolean
  onScopeChange: (v: 'all' | 'weak_spots' | 'dimensions' | 'preferences' | 'covered') => void
  onUndo: () => void
  onReset: () => void
}) {
  return (
    <section className="paper-card p-5">
      <SectionHeader icon={RotateCcw} iconCls="text-muted-foreground" title="重置画像" />
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        重置前自动快照,可随时撤销(最多回退 3 次)。面试记录/简历/知识库不受影响。
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <select
          value={scope}
          onChange={(e) => onScopeChange(e.target.value as typeof scope)}
          className="h-9 flex-1 rounded-lg border border-input bg-card px-2.5 text-[13px] outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <option value="all">全部清空(冷启动)</option>
          <option value="weak_spots">仅短板</option>
          <option value="dimensions">仅维度趋势</option>
          <option value="preferences">仅偏好</option>
          <option value="covered">仅覆盖主题</option>
        </select>
        <Button variant="outline" className="h-9 rounded-lg" onClick={onUndo} disabled={busy} title="撤销最近一次重置">
          <Undo2 className="size-3.5" /> 撤销重置
        </Button>
        <Button variant="destructive" className="h-9 rounded-lg" onClick={onReset} disabled={busy}>
          重置
        </Button>
      </div>
    </section>
  )
}

// =============================================================================
// 页面:PageHeader + 左侧记忆分区导航 + 右侧内容
// =============================================================================

export default function Memory() {
  const nav = useNavigate()
  const [profile, setProfile] = useState<ProfileJson | null>(null)
  const [snapshots, setSnapshots] = useState<MemorySnapshot[]>([])
  const [snapName, setSnapName] = useState('')
  const [snapNote, setSnapNote] = useState('')
  const [resetScope, setResetScope] = useState<'all' | 'weak_spots' | 'dimensions' | 'preferences' | 'covered'>('all')
  const [confirmReset, setConfirmReset] = useState(false)
  const [busy, setBusy] = useState(false)
  const [topicQuery, setTopicQuery] = useState('')
  const [topicOpen, setTopicOpen] = useState(false)

  // ---- 分区导航:桌面双栏,移动端钻取 ----
  const isNarrow = useMediaQuery('(max-width: 767px)')
  const [activeId, setActiveId] = useState<SectionId>('overview')
  const [mobileView, setMobileView] = useState<'nav' | 'detail'>('nav')
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [activeId])

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([
        api<ProfileJson>('/me/profile'),
        api<MemorySnapshot[]>('/me/memory/snapshots'),
      ])
      setProfile(p)
      setSnapshots(s)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载画像失败')
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function resolveSpot(topic: string) {
    setBusy(true)
    try {
      await api('/me/profile/weak-spots/resolve', { method: 'POST', body: { topic } })
      toast.success('已标记解决,移入成长轨迹')
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  async function createSnapshot() {
    if (!snapName.trim() || busy) return
    setBusy(true)
    try {
      await api('/me/memory/snapshots', { method: 'POST', body: { name: snapName.trim(), note: snapNote.trim() || undefined } })
      setSnapName('')
      setSnapNote('')
      toast.success('存档点已保存')
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function loadSnapshot(id: string) {
    if (busy) return
    setBusy(true)
    try {
      const r = await api<{ goal: ProfileJson['goal'] }>(`/me/memory/snapshots/${id}/load`, { method: 'POST' })
      toast.success(`已加载存档${r.goal?.role ? `(目标:${r.goal.role} ${r.goal.level})` : ''}`)
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载失败')
    } finally {
      setBusy(false)
    }
  }

  async function deleteSnapshot(id: string) {
    if (busy) return
    setBusy(true)
    try {
      await api(`/me/memory/snapshots/${id}`, { method: 'DELETE' })
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  async function doReset() {
    setBusy(true)
    try {
      await api('/me/profile/reset', { method: 'POST', body: { scope: resetScope } })
      toast.success('已重置(可撤销)')
      setConfirmReset(false)
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '重置失败')
    } finally {
      setBusy(false)
    }
  }

  async function undoReset() {
    setBusy(true)
    try {
      await api('/me/profile/reset/undo', { method: 'POST' })
      toast.success('已撤销最近一次重置')
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '撤销失败')
    } finally {
      setBusy(false)
    }
  }

  async function compact() {
    setBusy(true)
    try {
      await api('/me/profile/compact', { method: 'POST' })
      toast.success('画像已整理')
      await load()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '整理失败')
    } finally {
      setBusy(false)
    }
  }

  const p = profile ?? EMPTY

  // 派生数据:排序只读,不写回
  const weakSorted = useMemo(
    () => [...p.weak_spots].sort((a, b) => b.count - a.count || b.last_seen.localeCompare(a.last_seen)),
    [p.weak_spots],
  )
  const resolvedSorted = useMemo(
    () => [...p.resolved_spots].sort((a, b) => b.last_seen.localeCompare(a.last_seen)),
    [p.resolved_spots],
  )
  const dimEntries = useMemo(() => Object.entries(p.dimensions), [p.dimensions])

  const selectSection = (id: SectionId) => {
    setActiveId(id)
    setMobileView('detail')
  }

  // ---- 分区定义(侧边栏入口 + 内容) ----
  const sections: Record<SectionId, { label: string; icon: LucideIcon; count?: number; node: ReactNode }> = {
    overview: { label: '概览', icon: Brain, node: <OverviewSection p={p} onNavigate={selectSection} /> },
    dimensions: {
      label: '维度趋势', icon: Target, count: dimEntries.length,
      node: <DimensionsSection dims={dimEntries} />,
    },
    weak: {
      label: '待攻克短板', icon: AlertTriangle, count: p.weak_spots.length,
      node: (
        <WeakSpotsSection
          weak={weakSorted}
          busy={busy}
          onResolve={resolveSpot}
          onOpenConversation={(w) =>
            nav(`/interviews/${w.interview_id}${w.round_index != null ? `?round=${w.round_index}` : ''}`)
          }
        />
      ),
    },
    growth: {
      label: '成长轨迹', icon: ShieldCheck, count: p.resolved_spots.length,
      node: <GrowthSection resolved={resolvedSorted} />,
    },
    strengths: {
      label: '优势沉淀', icon: Sparkles, count: p.strengths.length,
      node: <StrengthsSection strengths={p.strengths} />,
    },
    topics: {
      label: '覆盖主题', icon: BookOpen, count: p.covered_topics.length,
      node: (
        <TopicsSection
          topics={p.covered_topics}
          query={topicQuery}
          onQueryChange={setTopicQuery}
          open={topicOpen}
          onOpenChange={setTopicOpen}
        />
      ),
    },
    snapshots: {
      label: '存档点', icon: Archive, count: snapshots.length,
      node: (
        <SnapshotsSection
          snapshots={snapshots}
          snapName={snapName}
          snapNote={snapNote}
          busy={busy}
          onNameChange={setSnapName}
          onNoteChange={setSnapNote}
          onCreate={createSnapshot}
          onLoad={loadSnapshot}
          onDelete={deleteSnapshot}
        />
      ),
    },
    reset: {
      label: '重置画像', icon: RotateCcw,
      node: (
        <ResetSection
          scope={resetScope}
          busy={busy}
          onScopeChange={setResetScope}
          onUndo={undoReset}
          onReset={() => setConfirmReset(true)}
        />
      ),
    },
  }

  const SECTION_TITLES: Record<SectionId, string> = {
    overview: '概览',
    dimensions: '维度趋势',
    weak: '待攻克短板',
    growth: '成长轨迹',
    strengths: '优势沉淀',
    topics: '覆盖主题',
    snapshots: '存档点',
    reset: '重置画像',
  }

  // 左侧分区导航(桌面端侧栏 / 移动端导航视图共用)
  const navList = (
    <VStack
      gap={4}
      style={{ paddingBlock: 'var(--spacing-4)', paddingInline: 'var(--spacing-3)' }}
    >
      <Heading level={3} style={{ marginInline: 'var(--spacing-4)' }}>记忆</Heading>
      <List density="spacious">
        {(Object.keys(sections) as SectionId[]).map((id) => {
          const s = sections[id]
          const isActive = !isNarrow && activeId === id
          return (
            <ListItem
              key={id}
              label={s.label}
              startContent={<Icon icon={s.icon} size="sm" color={isActive ? 'primary' : 'secondary'} />}
              endContent={
                isNarrow ? (
                  <Icon icon={ChevronRight} size="sm" color="secondary" />
                ) : s.count ? (
                  <Badge variant="outline" className="tnum text-[10px]">{s.count}</Badge>
                ) : undefined
              }
              isSelected={isActive}
              onClick={() => selectSection(id)}
            />
          )
        })}
      </List>
    </VStack>
  )

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="记忆画像" desc="跨会话的长期记忆:短板自动优先考察,进步可度量">
        <Button variant="outline" size="sm" className="rounded-lg" onClick={compact} disabled={busy} title="LLM 压缩整理画像">
          <RotateCcw className="size-3.5" /> 整理
        </Button>
      </PageHeader>

      {!profile ? (
        <ScrollArea className="flex-1">
          <EmptyState icon={Brain} title="还没有画像" desc="完成一场面试后,复盘会自动生成你的记忆画像;短板会在下一场自动优先考察" />
        </ScrollArea>
      ) : isNarrow && mobileView === 'nav' ? (
        /* 移动端:导航视图(全宽列表,无侧栏) */
        <div className="min-h-0 flex-1">
          <Layout height="fill" content={<LayoutContent padding={2}>{navList}</LayoutContent>} />
        </div>
      ) : (
        /* 桌面端:左侧 232px 记忆分区侧栏 + 右侧内容;移动端详情视图 */
        <div className="min-h-0 flex-1">
          <Layout
            height="fill"
            start={
              isNarrow ? undefined : (
                <LayoutPanel hasDivider padding={0} width={232} label="记忆分区">
                  {navList}
                </LayoutPanel>
              )
            }
            content={
              <LayoutContent ref={contentRef} padding={4}>
                {/* 移动端详情视图:返回按钮 + 分区标题 */}
                {isNarrow && (
                  <Toolbar
                    label={`返回记忆 — ${SECTION_TITLES[activeId]}`}
                    gap={2}
                    startContent={
                      <>
                        <XButton
                          label="返回记忆"
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          icon={<Icon icon={ArrowLeft} size="sm" />}
                          onClick={() => setMobileView('nav')}
                        />
                        <Heading level={2}>{SECTION_TITLES[activeId]}</Heading>
                      </>
                    }
                  />
                )}
                <div key={activeId} className="animate-in-up">
                  <VStack gap={4} width="100%" maxWidth={720}>
                    {sections[activeId].node}
                  </VStack>
                </div>
              </LayoutContent>
            }
          />
        </div>
      )}

      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent className="rounded-xl sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[15px] font-semibold tracking-tight">确认重置画像?</DialogTitle>
            <DialogDescription className="text-[13px]">
              {resetScope === 'all' ? '将清空全部画像(可撤销),重置后 = 新用户冷启动。' : `将清空「${resetScope}」范围(可撤销)。`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmReset(false)} className="rounded-lg">取消</Button>
            <Button onClick={doReset} disabled={busy} className="rounded-lg bg-destructive text-white hover:bg-destructive/85">
              {busy && <Loader2 className="size-4 animate-spin" />}
              确认重置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
