import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { MessagesSquare, PanelLeftClose, PanelLeftOpen, Plus, Search, X } from 'lucide-react'
import { getToken, setToken, getRefreshToken, api, ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import Brand from '@/components/app/Brand'
import AmbientBackground from '@/components/app/AmbientBackground'
import ConfirmDialog from '@/components/app/ConfirmDialog'
import SessionActionsMenu from '@/components/app/SessionActionsMenu'
import ThemeToggle from '@/components/app/ThemeToggle'
import UserMenu from '@/components/app/UserMenu'
import MobileTabBar from '@/components/app/MobileTabBar'
import { NAV } from '@/components/app/nav'
import { ScrollArea } from '@/components/ui/scroll-area'
import { toast } from 'sonner'
import type { InterviewListItem } from '@/lib/types'

// 应用壳:仿 open-webui(ChatGPT 形态)的单条侧边栏
//   展开态:顶行(单行品牌+折叠开关)→ 搜索+新建(单行合并)→ 模块导航
//           → 分割线 → 会话列表(按时间分组)→ 底部用户栏(永远钉底)
//   折叠态:收成 42px 图标栏(logo + 新建 + 导航图标 + 主题 + 头像)
//   移动端:细顶栏 + 底部标签栏
const USERNAME_KEY = 'ia_username'
const SIDEBAR_KEY = 'ia_sidebar_collapsed'

function dayKey(d: Date) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export default function Layout() {
  const loc = useLocation()
  const nav = useNavigate()
  if (!getToken()) return <Navigate to="/login" replace />

  // ---- 用户信息(头像/菜单) ----
  const [user, setUser] = useState<{ id: string; username: string } | null>(() => {
    const u = localStorage.getItem(USERNAME_KEY)
    return u ? { id: '', username: u } : null
  })
  useEffect(() => {
    api<{ id: string; username: string }>('/auth/me')
      .then((me) => {
        setUser({ id: me.id, username: me.username })
        localStorage.setItem(USERNAME_KEY, me.username)
      })
      .catch(() => { /* 会话可能刚过期,保持本地缓存 */ })
  }, [])

  const username = user?.username || '…'

  // ---- 侧边栏折叠(持久化) ----
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_KEY) === '1')
  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0')
  }, [collapsed])

  // ---- 退出登录:通知服务端吊销 refresh token,再清本地会话 ----
  async function logout() {
    const rt = getRefreshToken()
    try {
      if (rt) await api('/auth/logout', { method: 'POST', body: { refreshToken: rt } })
    } catch {
      /* token 可能已失效,本地清理照常 */
    }
    setToken(null)
    localStorage.removeItem(USERNAME_KEY)
    nav('/login')
  }

  // ---- 会话列表(仅面试模块展示) ----
  const [sessions, setSessions] = useState<InterviewListItem[]>([])
  const [q, setQ] = useState('')
  // 删除会话:确认弹窗目标 + 删除中状态
  const [deleteTarget, setDeleteTarget] = useState<InterviewListItem | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    try {
      setSessions(await api<InterviewListItem[]>('/interviews'))
    } catch {
      /* 列表静默失败,页面内自带 toast */
    }
  }, [])
  // 路由变化时刷新(会话内答题后轮数/状态会变)
  useEffect(() => {
    load()
  }, [load, loc.pathname])

  // 新建面试乐观插入:创建成功即出现在列表顶部,不等列表刷新(消除跳转后「会话才产生」的延迟感)
  useEffect(() => {
    const onCreated = (e: Event) => {
      const detail = (e as CustomEvent<InterviewListItem>).detail
      if (!detail?.id) return
      setSessions((prev) => [detail, ...prev.filter((s) => s.id !== detail.id)])
    }
    window.addEventListener('interview:created', onCreated as EventListener)
    return () => window.removeEventListener('interview:created', onCreated as EventListener)
  }, [])

  const activeId = loc.pathname.match(/^\/interviews\/([^/]+)/)?.[1] ?? null

  // ---- 删除会话(对话删除):后端级联清报告/分支,本地同步移除;删当前会话 → 回入口自动直达最近一场 ----
  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api(`/interviews/${deleteTarget.id}`, { method: 'DELETE' })
      toast.success('会话已删除')
      const id = deleteTarget.id
      // 本地移除:自身 + 分支(直接子会话 parentId 匹配 / 整棵树 rootId 匹配);其余下次刷新自然消失
      setSessions((prev) => prev.filter((s) => s.id !== id && s.parentId !== id && s.rootId !== id))
      if (id === activeId) nav('/interviews')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '删除失败')
    } finally {
      setDeleting(false)
      setDeleteTarget(null)
    }
  }

  // ---- 重命名会话:本地同步更新列表(刷新后由列表接口返回 name) ----
  async function renameSession(id: string, newName: string) {
    await api(`/interviews/${id}`, { method: 'PATCH', body: { name: newName } })
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, name: newName } : s)))
    toast.success('已重命名')
  }
  // 会话列表全模块常显(open-webui 侧栏形态):简历/历史/记忆/设置页同样保留
  // 页面切换动画 key:按路由模式(参数归一)变化,仅跨页面切换时重放动画
  const routeKey = loc.pathname.replace(/\/[0-9a-fA-F-]{36}(?=\/|$)/, '/:id')

  // 过滤 + 按创建时间倒序(稳定排序,切换模块不重排)
  const sorted = useMemo(() => {
    const qq = q.trim().toLowerCase()
    let list = sessions
    if (qq) list = list.filter((s) => `${s.role}${s.level}${s.company}${s.name ?? ''}`.toLowerCase().includes(qq))
    return [...list].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
  }, [sessions, q])

  // 按日期分组:今天 / 昨天 / 更早(open-webui 形态)
  const groups = useMemo(() => {
    const byLabel = new Map<string, InterviewListItem[]>()
    for (const s of sorted) {
      const d = new Date(s.createdAt)
      const now = new Date()
      let label: string
      if (dayKey(d) === dayKey(now)) {
        label = '今天'
      } else {
        const y = new Date(now)
        y.setDate(now.getDate() - 1)
        label = dayKey(d) === dayKey(y) ? '昨天' : '更早'
      }
      const arr = byLabel.get(label) ?? []
      arr.push(s)
      byLabel.set(label, arr)
    }
    return ['今天', '昨天', '更早']
      .map((label) => ({ label, items: byLabel.get(label) ?? [] }))
      .filter((g) => g.items.length > 0)
  }, [sorted])

  return (
    <div className="relative flex h-full flex-col bg-background text-foreground">
      <AmbientBackground />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col md:flex-row">
        {/* 侧边栏:展开 = 品牌/搜索/导航/会话/用户;折叠 = 44px 图标栏(真正收缩) */}
        <aside
          className={cn(
            'hidden shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-300 md:flex',
            collapsed ? 'md:w-11' : 'md:w-64',
          )}
        >
          {/* ---------- 展开态 ---------- */}
          <div className={cn('flex h-full w-64 flex-col', collapsed && 'md:hidden')}>
            {/* 顶行:品牌(单行,去副标题)+ 折叠开关 */}
            <div className="flex items-center gap-1 px-3 pb-2.5 pt-3.5">
              <NavLink
                to="/interviews"
                aria-label="面试助手"
                className="flex min-w-0 flex-1 items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              >
                <Brand compact />
              </NavLink>
              <button
                onClick={() => setCollapsed(true)}
                title="收起侧边栏"
                aria-label="收起侧边栏"
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              >
                <PanelLeftClose className="size-4" />
              </button>
            </div>

            {/* 新建面试 + 搜索会话:合并为一行(搜索为主,新建为安静的图标按钮) */}
            <div className="flex items-center gap-1.5 px-2.5 pb-3 pt-0.5">
              <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-sidebar-accent/50 px-2.5 transition-colors duration-200 focus-within:bg-sidebar-accent/80 focus-within:ring-2 focus-within:ring-primary/15">
                <Search className="size-4 shrink-0 text-muted-foreground/70" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="搜索会话…"
                  className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60"
                />
                {q && (
                  <button
                    onClick={() => setQ('')}
                    aria-label="清空搜索"
                    className="flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
              <button
                onClick={() => nav('/interviews?new=1')}
                title="新建面试"
                aria-label="新建面试"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg text-primary transition-all duration-200 hover:bg-primary/10 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              >
                <Plus className="size-[18px]" strokeWidth={2.2} />
              </button>
            </div>

            {/* 模块导航:激活项浅蓝高亮,切换模块只改这里,会话列表不动 */}
            <nav aria-label="主导航" className="flex flex-col gap-0.5 px-2">
              {NAV.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors duration-150',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                      isActive
                        ? 'bg-primary/10 text-primary'
                        : 'text-foreground/75 hover:bg-sidebar-accent hover:text-foreground',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <n.icon className="size-4 shrink-0" strokeWidth={isActive ? 2.2 : 2} />
                      <span className="truncate">{n.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </nav>

            {/* 分割线 + 会话列表(全模块常显) */}
            <>
              <div className="mx-3 mt-3 border-t border-sidebar-border" />
              <div className="flex items-center gap-1.5 px-4 pb-1.5 pt-3">
                <span className="kicker">会话</span>
                {sessions.length > 0 && (
                  <span className="tnum rounded-full bg-sidebar-accent px-1.5 py-px text-[10px] font-medium text-muted-foreground">
                    {sessions.length}
                  </span>
                )}
              </div>
            </>

            <ScrollArea className="min-h-0 flex-1 px-2 pb-3">
                {sorted.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                    <MessagesSquare className="size-5 text-muted-foreground/40" />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {q ? '没有匹配的会话' : '还没有会话,点「新建面试」开始'}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {groups.map((g) => (
                      <section key={g.label}>
                        <div className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-1">
                          <span className="text-[10.5px] font-semibold tracking-wide text-muted-foreground/90">
                            {g.label}
                          </span>
                          <span className="tnum text-[10px] text-muted-foreground/60">{g.items.length}</span>
                        </div>
                        <div className="flex flex-col gap-0.5">
                          {g.items.map((s) => {
                            const on = s.id === activeId
                            const sub = [
                              s.name ? `${s.role || '未知岗位'} · ${s.level}` : null,
                              s.status === 'in_progress' ? '进行中' : '已结束',
                              new Date(s.createdAt).toLocaleString(),
                            ]
                              .filter(Boolean)
                              .join(' · ')
                            return (
                              <div key={s.id} className="group relative">
                                <button
                                  onClick={() => nav(`/interviews/${s.id}`)}
                                  aria-current={on ? 'true' : undefined}
                                  className={cn(
                                    'relative flex w-full flex-col gap-1 rounded-lg py-2 pl-3 pr-8 text-left transition-all duration-150 hover:translate-x-0.5',
                                    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                                    on ? 'bg-primary/10' : 'hover:bg-sidebar-accent',
                                  )}
                                >
                                  {on && (
                                    <span className="rail-indicator-bar absolute top-1/2 left-0 h-5 w-0.5 -translate-y-1/2 rounded-full bg-primary" />
                                  )}
                                  <span className="flex items-center gap-1.5">
                                    <span
                                      className={cn(
                                        'size-1.5 shrink-0 rounded-full',
                                        s.status === 'in_progress' ? 'dot-live bg-emerald-500' : 'bg-muted-foreground/40',
                                      )}
                                    />
                                    <span
                                      className={cn(
                                        'min-w-0 flex-1 truncate text-[13px] font-medium',
                                        on ? 'text-primary' : 'text-foreground',
                                      )}
                                    >
                                      {s.name || `${s.role || '未知岗位'} · ${s.level}`}
                                    </span>
                                    <span className="tnum shrink-0 text-[10px] text-muted-foreground/80">
                                      {s.roundCount} 轮
                                    </span>
                                  </span>
                                  <span className="tnum truncate pl-3 text-[11px] text-muted-foreground">{sub}</span>
                                </button>
                                {/* 会话操作菜单:重命名 + 删除(悬停出现,防误触) */}
                                <SessionActionsMenu
                                  name={s.name || `${s.role || '未知岗位'} · ${s.level}`}
                                  onRename={(n) => renameSession(s.id, n)}
                                  onDelete={() => setDeleteTarget(s)}
                                  className="absolute top-1/2 right-1.5 z-10 -translate-y-1/2 bg-transparent opacity-0 transition-all duration-150 hover:bg-destructive/15 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                                />
                              </div>
                            )
                          })}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </ScrollArea>

            {/* 底部用户栏:永远钉在底部 */}
            <div className="flex items-center gap-2 border-t border-sidebar-border px-2.5 py-2">
              <UserMenu username={username} onLogout={logout} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{username}</span>
              <ThemeToggle className="size-8 rounded-lg" />
            </div>
          </div>

          {/* ---------- 折叠态:44px 图标栏(logo + 新建 + 导航图标 + 主题 + 用户) ---------- */}
          <div className={cn('h-full w-11 flex-col items-center py-2.5', collapsed ? 'md:flex' : 'hidden')}>
            {/* logo 即展开开关(hover 换展开图标) */}
            <button
              onClick={() => setCollapsed(false)}
              title="展开侧边栏"
              aria-label="展开侧边栏"
              className="group relative flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <img
                src="/logo.svg"
                alt="面试助手"
                draggable={false}
                className="size-6 shrink-0 rounded-lg transition-opacity duration-150 group-hover:opacity-0 dark:hidden"
              />
              <img
                src="/logo-dark.svg"
                alt=""
                aria-hidden
                draggable={false}
                className="hidden size-6 shrink-0 rounded-lg transition-opacity duration-150 group-hover:opacity-0 dark:block"
              />
              <PanelLeftOpen className="absolute size-4 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
            </button>

            {/* 新建面试:紧凑图标按钮 */}
            <button
              onClick={() => nav('/interviews?new=1')}
              title="新建面试"
              aria-label="新建面试"
              className="mt-1.5 flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <Plus className="size-[18px]" strokeWidth={2.2} />
            </button>

            {/* 模块导航:图标 + tooltip */}
            <nav aria-label="主导航" className="mt-3 flex flex-col items-center gap-1">
              {NAV.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  title={n.label}
                  aria-label={n.label}
                  className={({ isActive }) =>
                    cn(
                      'flex size-9 items-center justify-center rounded-lg transition-all duration-200',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                      'active:scale-95',
                      isActive
                        ? 'bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
                    )
                  }
                >
                  <n.icon className="size-[18px]" strokeWidth={1.9} />
                </NavLink>
              ))}
            </nav>

            <div className="flex-1" />

            {/* 底部:主题 + 用户 */}
            <ThemeToggle className="size-9 rounded-lg" />
            <div className="mt-1">
              <UserMenu username={username} onLogout={logout} />
            </div>
          </div>
        </aside>

        {/* 主区:移动端细顶栏 + 页面内容 */}
        <main className="flex min-w-0 flex-1 flex-col">
          {/* 移动端顶栏:品牌 + 主题 + 用户(导航在底部标签栏) */}
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 bg-background/80 px-3 backdrop-blur-sm md:hidden">
            <NavLink to="/interviews" aria-label="面试助手" className="flex min-w-0 items-center">
              <Brand />
            </NavLink>
            <div className="ml-auto flex shrink-0 items-center gap-0.5">
              <ThemeToggle />
              <UserMenu username={username} onLogout={logout} />
            </div>
          </header>

          <div key={routeKey} className="page-enter min-h-0 flex-1">
            <Outlet />
          </div>
        </main>
      </div>

      {/* 移动端底部标签栏 */}
      <MobileTabBar className="md:hidden" />

      {/* 删除会话确认弹窗 */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="删除这场会话?"
        description={
          <>
            将删除「{deleteTarget?.name || `${deleteTarget?.role ?? ''} · ${deleteTarget?.level ?? ''}`}」的全部对话记录,
            关联的复盘报告{deleteTarget?.rootId ? '' : '与分支会话'}会一并删除,此操作不可恢复。
          </>
        }
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
