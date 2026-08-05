import { useState } from 'react'
import { Mic, FileText, History, LogOut } from 'lucide-react'
import { Toaster } from '@/components/ui/sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { api, getToken, setToken, ApiError } from '@/lib/api'
import { toast } from 'sonner'
import InterviewPage from '@/pages/Interview'
import ResumeReviewPage from '@/pages/ResumeReview'
import HistoryPage from '@/pages/History'

type Tab = 'interview' | 'resume' | 'history'

function Login({ onOk }: { onOk: () => void }) {
  const [u, setU] = useState('demo')
  const [p, setP] = useState('')
  const [busy, setBusy] = useState(false)

  async function doAuth(mode: 'login' | 'register') {
    setBusy(true)
    try {
      if (mode === 'register') {
        await api('/auth/register', { method: 'POST', body: { username: u, password: p } })
        toast.success('注册成功,请登录')
      } else {
        const d = await api<{ accessToken: string; refreshToken: string }>('/auth/login', { method: 'POST', body: { username: u, password: p } })
        setToken(d.accessToken)
        onOk()
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-background">
      <Card className="w-96">
        <CardHeader>
          <CardTitle className="text-xl">🎙 面试助手</CardTitle>
          <p className="text-sm text-muted-foreground">模拟面试陪练 · 简历诊断顾问</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="u">用户名</Label>
            <Input id="u" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="p">密码</Label>
            <Input id="p" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" onKeyDown={(e) => e.key === 'Enter' && doAuth('login')} />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => doAuth('login')}>{busy ? '登录中…' : '登录'}</Button>
            <Button variant="outline" disabled={busy} onClick={() => doAuth('register')}>注册</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

const NAV: Array<{ tab: Tab; label: string; icon: typeof Mic }> = [
  { tab: 'interview', label: '模拟面试', icon: Mic },
  { tab: 'resume', label: '简历诊断', icon: FileText },
  { tab: 'history', label: '历史报告', icon: History },
]

export default function App() {
  const [tab, setTab] = useState<Tab>('interview')
  const [authed, setAuthed] = useState(!!getToken())

  function logout() {
    setToken(null)
    setAuthed(false)
    toast('已退出登录')
  }

  if (!authed) {
    return (
      <>
        <Login onOk={() => setAuthed(true)} />
        <Toaster />
      </>
    )
  }

  return (
    <div className="flex h-full bg-background text-foreground">
      <nav className="flex w-52 flex-col gap-1 border-r border-border bg-card p-3">
        <div className="px-3 py-4 text-lg font-semibold">🎙 面试助手</div>
        {NAV.map((n) => (
          <button
            key={n.tab}
            onClick={() => setTab(n.tab)}
            className={cn(
              'flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors',
              tab === n.tab ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted',
            )}
          >
            <n.icon className="size-4" />
            {n.label}
          </button>
        ))}
        <div className="flex-1" />
        <button onClick={logout} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted">
          <LogOut className="size-4" />
          退出登录
        </button>
      </nav>
      <main className="min-w-0 flex-1">
        {tab === 'interview' && <InterviewPage />}
        {tab === 'resume' && <ResumeReviewPage />}
        {tab === 'history' && <HistoryPage />}
      </main>
      <Toaster />
    </div>
  )
}
