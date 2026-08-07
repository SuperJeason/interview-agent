import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { getToken, setToken, getRefreshToken, api, ApiError } from '@/lib/api'
import Brand from '@/components/app/Brand'
import AmbientBackground from '@/components/app/AmbientBackground'
import AppSidebar from '@/components/app/AppSidebar'
import ConfirmDialog from '@/components/app/ConfirmDialog'
import ThemeToggle from '@/components/app/ThemeToggle'
import UserMenu from '@/components/app/UserMenu'
import MobileTabBar from '@/components/app/MobileTabBar'
import { toast } from 'sonner'
import type { InterviewListItem } from '@/lib/types'

// 应用壳:仿 open-webui(ChatGPT 形态)的单条侧边栏(XDS SideNav)
//   展开态:品牌头 → 新建面试+搜索(粘顶)→ 模块导航 → 分割线 → 会话列表(按时间分组)
//           → 底部账号区 + 主题/头像(永远钉底),支持拖拽调宽、折叠成 44px 图标栏
//   移动端:细顶栏 + 底部标签栏(侧边栏隐藏)
const USERNAME_KEY = 'ia_username'
const SIDEBAR_KEY = 'ia_sidebar_collapsed'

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
  // 会话列表全模块常显(open-webui 侧栏形态):简历/历史/记忆页同样保留;
  // 设置页已拆出主布局,独立整页配置(见 pages/Settings.tsx)
  // 页面切换动画 key:按路由模式(参数归一)变化,仅跨页面切换时重放动画
  const routeKey = loc.pathname.replace(/\/[0-9a-fA-F-]{36}(?=\/|$)/, '/:id')

  return (
    <div className="relative flex h-full flex-col bg-background text-foreground">
      <AmbientBackground />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col md:flex-row">
        {/* 侧边栏:XDS SideNav(品牌/新建/搜索/导航/会话分组/账号),折叠与调宽由 SideNav 接管 */}
        <AppSidebar
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          q={q}
          onQChange={setQ}
          sessions={sessions}
          pathname={loc.pathname}
          activeId={activeId}
          onOpenSession={(id) => nav(`/interviews/${id}`)}
          onRename={renameSession}
          onDelete={setDeleteTarget}
          username={username}
          onLogout={logout}
        />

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
