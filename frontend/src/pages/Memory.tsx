import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Brain, Target, AlertTriangle, CheckCircle2, Sparkles, BookOpen, RotateCcw,
  Plus, Trash2, Undo2, Loader2, Archive, ShieldCheck, MessagesSquare,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { api, ApiError } from '@/lib/api'
import type { ProfileJson, MemorySnapshot } from '@/lib/types'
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

export default function Memory() {
  const nav = useNavigate()
  const [profile, setProfile] = useState<ProfileJson | null>(null)
  const [snapshots, setSnapshots] = useState<MemorySnapshot[]>([])
  const [snapName, setSnapName] = useState('')
  const [snapNote, setSnapNote] = useState('')
  const [resetScope, setResetScope] = useState<'all' | 'weak_spots' | 'dimensions' | 'preferences' | 'covered'>('all')
  const [confirmReset, setConfirmReset] = useState(false)
  const [busy, setBusy] = useState(false)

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

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="记忆画像" desc="跨会话的长期记忆:短板自动优先考察,进步可度量">
        <Button variant="outline" size="sm" className="rounded-lg" onClick={compact} disabled={busy} title="LLM 压缩整理画像">
          <RotateCcw className="size-3.5" /> 整理
        </Button>
      </PageHeader>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
          {!profile && (
            <EmptyState icon={Brain} title="还没有画像" desc="完成一场面试后,复盘会自动生成你的记忆画像;短板会在下一场自动优先考察" />
          )}

          {profile && (
            <>
              {/* 摘要 */}
              {(p.summary || p.goal.role) && (
                <div className="paper-card p-5">
                  <div className="flex items-center gap-2">
                    <Brain className="size-4 text-primary" />
                    <span className="text-sm font-semibold">画像摘要</span>
                    {p.goal.role && (
                      <Badge variant="outline" className="ml-auto text-[10px]">
                        目标: {p.goal.role} · {p.goal.level}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
                    {p.summary || '还没有一句话摘要,积累几场面试后自动生成'}
                  </p>
                  {p.preferences.persona && (
                    <p className="mt-1.5 text-xs text-muted-foreground/80">偏好风格: {p.preferences.persona} · {p.preferences.language}</p>
                  )}
                </div>
              )}

              {/* 短板 + 已克服 */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="paper-card p-5">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                    <AlertTriangle className="size-4 text-amber-500" />
                    短板({p.weak_spots.length})
                  </h3>
                  {p.weak_spots.length === 0 && <p className="text-xs text-muted-foreground">暂无短板,继续保持</p>}
                  <div className="flex flex-col gap-2">
                    {p.weak_spots.map((w) => (
                      <div key={w.topic} className="flex items-start gap-2 rounded-lg border border-border/80 bg-background/50 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-medium">{w.topic}</p>
                          <p className="tnum mt-0.5 text-[11px] text-muted-foreground">近期 {w.count} 次 · {w.last_seen.slice(0, 10)}</p>
                          {w.evidence && <p className="mt-1 truncate text-[11px] text-muted-foreground/70">{w.evidence}</p>}
                        </div>
                        {w.interview_id && (
                          <Button
                            size="xs"
                            variant="ghost"
                            className="shrink-0 text-muted-foreground hover:text-primary"
                            onClick={() => nav(`/interviews/${w.interview_id}${w.round_index != null ? `?round=${w.round_index}` : ''}`)}
                            title="查看产生该短板的对话"
                          >
                            <MessagesSquare className="size-3.5" /> 对话
                          </Button>
                        )}
                        <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground hover:text-primary" onClick={() => resolveSpot(w.topic)} disabled={busy} title="标记已解决">
                          <CheckCircle2 className="size-3.5" /> 解决
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-4">
                  <div className="paper-card p-5">
                    <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                      <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                      已克服({p.resolved_spots.length})
                    </h3>
                    {p.resolved_spots.length === 0 && <p className="text-xs text-muted-foreground">成长轨迹会记录在这里</p>}
                    <div className="flex flex-wrap gap-1.5">
                      {p.resolved_spots.map((r, i) => (
                        <Badge key={i} variant="outline" className="border-emerald-500/30 bg-emerald-500/[0.06] text-[11px] text-emerald-700 dark:text-emerald-400">
                          {r.topic}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  <div className="paper-card p-5">
                    <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                      <Sparkles className="size-4 text-primary" />
                      优势({p.strengths.length})
                    </h3>
                    {p.strengths.length === 0 && <p className="text-xs text-muted-foreground">亮点会沉淀在这里</p>}
                    <ul className="flex flex-col gap-1.5">
                      {p.strengths.map((s, i) => (
                        <li key={i} className="text-[13px] text-muted-foreground">· {s}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* 维度趋势 */}
              {Object.keys(p.dimensions).length > 0 && (
                <div className="paper-card p-5">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                    <Target className="size-4 text-primary" />
                    维度趋势
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {Object.entries(p.dimensions).map(([name, d]) => (
                      <div key={name} className="rounded-lg border border-border/80 bg-background/50 px-3 py-2.5">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[13px] font-medium">{name}</span>
                          <span className="tnum text-[11px] text-muted-foreground">
                            {d.recent.join(' → ')}
                            <span className={d.trend === 'up' ? 'ml-1.5 text-emerald-600 dark:text-emerald-400' : d.trend === 'down' ? 'ml-1.5 text-red-500' : 'ml-1.5 text-muted-foreground'}>
                              {d.trend === 'up' ? '↑' : d.trend === 'down' ? '↓' : '→'}
                            </span>
                          </span>
                        </div>
                        <div className="mt-2 flex h-1.5 items-end gap-0.5">
                          {d.recent.map((v, i) => (
                            <span key={i} className="flex-1 rounded-full bg-primary/25" style={{ height: `${Math.max(12, v * 20)}%` }} />
                          ))}
                          <span className="tnum ml-1 text-[10px] text-muted-foreground">{d.latest}/5</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 覆盖主题 */}
              {p.covered_topics.length > 0 && (
                <div className="paper-card p-5">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                    <BookOpen className="size-4 text-primary" />
                    覆盖主题({p.covered_topics.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {p.covered_topics.map((t, i) => (
                      <Badge key={i} variant="outline" className="text-[11px]">{t}</Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* 存档点 */}
              <div className="paper-card p-5">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <Archive className="size-4 text-primary" />
                  存档点(方向切换的记忆)
                </h3>
                <div className="mb-3 flex flex-col gap-2 sm:flex-row">
                  <Input value={snapName} onChange={(e) => setSnapName(e.target.value)} placeholder="存档名称,如:agent特训-9月" className="h-9 flex-1 rounded-lg" />
                  <Input value={snapNote} onChange={(e) => setSnapNote(e.target.value)} placeholder="备注(可选)" className="h-9 flex-1 rounded-lg" />
                  <Button onClick={createSnapshot} disabled={busy || !snapName.trim()} className="btn-seal h-9 rounded-lg bg-primary hover:bg-primary/90">
                    <Plus className="size-3.5" /> 保存当前画像
                  </Button>
                </div>
                {snapshots.length === 0 && <p className="text-xs text-muted-foreground">还没有存档点</p>}
                <div className="flex flex-col gap-2">
                  {snapshots.map((s) => (
                    <div key={s.id} className="flex items-center gap-2 rounded-lg border border-border/80 bg-background/50 px-3 py-2">
                      <Archive className="size-3.5 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <span className="text-[13px] font-medium">{s.name}</span>
                        {s.note && <span className="ml-2 text-[11px] text-muted-foreground">{s.note}</span>}
                        <span className="tnum ml-2 text-[11px] text-muted-foreground/70">{new Date(s.createdAt).toLocaleString()}</span>
                      </div>
                      <Button size="xs" variant="ghost" className="text-muted-foreground hover:text-primary" onClick={() => loadSnapshot(s.id)} disabled={busy}>
                        加载
                      </Button>
                      <Button size="xs" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => deleteSnapshot(s.id)} disabled={busy}>
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 重置 */}
              <div className="paper-card p-5">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <RotateCcw className="size-4 text-primary" />
                  重置画像
                </h3>
                <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
                  重置前自动快照,可随时撤销(最多回退 3 次)。面试记录/简历/知识库不受影响。
                </p>
                <div className="flex gap-2">
                  <select
                    value={resetScope}
                    onChange={(e) => setResetScope(e.target.value as 'all' | 'weak_spots' | 'dimensions' | 'preferences' | 'covered')}
                    className="h-9 flex-1 rounded-lg border border-input bg-card px-2.5 text-[13px] outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <option value="all">全部清空(冷启动)</option>
                    <option value="weak_spots">仅短板</option>
                    <option value="dimensions">仅维度趋势</option>
                    <option value="preferences">仅偏好</option>
                    <option value="covered">仅覆盖主题</option>
                  </select>
                  <Button variant="outline" className="h-9 rounded-lg" onClick={undoReset} disabled={busy} title="撤销最近一次重置">
                    <Undo2 className="size-3.5" /> 撤销重置
                  </Button>
                  <Button variant="destructive" className="h-9 rounded-lg" onClick={() => setConfirmReset(true)} disabled={busy}>
                    重置
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </ScrollArea>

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
