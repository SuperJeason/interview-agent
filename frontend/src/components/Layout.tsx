import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Mic, FileText, History, LogOut } from 'lucide-react'
import { getToken, setToken } from '@/lib/api'
import { cn } from '@/lib/utils'

const NAV = [
  { to: '/interviews', label: '模拟面试', icon: Mic },
  { to: '/resumes', label: '简历诊断', icon: FileText },
  { to: '/history', label: '历史报告', icon: History },
]

export default function Layout() {
  const loc = useLocation()
  if (!getToken()) return <Navigate to="/login" replace />

  // 二级页(详情)时,导航保持所属模块高亮
  const active = NAV.find((n) => loc.pathname.startsWith(n.to))?.to ?? '/interviews'

  return (
    <div className="flex h-full bg-background text-foreground">
      <nav className="flex w-52 flex-col gap-1 border-r border-border bg-card p-3">
        <div className="px-3 py-4 text-lg font-semibold">🎙 面试助手</div>
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            className={cn(
              'flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors',
              active === n.to ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted',
            )}
          >
            <n.icon className="size-4" />
            {n.label}
          </NavLink>
        ))}
        <div className="flex-1" />
        <button
          onClick={() => {
            setToken(null)
            window.location.href = '/login'
          }}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted"
        >
          <LogOut className="size-4" />
          退出登录
        </button>
      </nav>
      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  )
}
