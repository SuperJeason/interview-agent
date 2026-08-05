import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Loader2, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, setSession, ApiError } from '@/lib/api'
import { toast } from 'sonner'
import Brand from '@/components/app/Brand'
import AmbientBackground from '@/components/app/AmbientBackground'

export default function Login() {
  const [u, setU] = useState('demo')
  const [p, setP] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const nav = useNavigate()

  async function doAuth(m: 'login' | 'register') {
    setMode(m)
    setBusy(true)
    try {
      if (m === 'register') {
        await api('/auth/register', { method: 'POST', body: { username: u, password: p } })
        toast.success('注册成功,请登录')
        setMode('login')
      } else {
        const d = await api<{ accessToken: string; refreshToken: string; user?: { username: string } }>('/auth/login', { method: 'POST', body: { username: u, password: p } })
        setSession(d.accessToken, d.refreshToken)
        if (d.user?.username) localStorage.setItem('ia_username', d.user.username)
        nav('/interviews')
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden bg-background p-4">
      <AmbientBackground />

      <div className="animate-in-up relative z-10 w-full max-w-[400px]">
        <div className="rounded-xl border border-border bg-card p-8 shadow-[0_8px_30px_-16px_color-mix(in_oklch,var(--foreground)_18%,transparent)]">
          <div className="mb-8 flex flex-col items-center gap-4 text-center">
            <Brand showText={false} className="scale-110" />
            <div>
              <h1 className="text-[24px] font-semibold tracking-tight">面试助手</h1>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
                模拟面试陪练 · 简历诊断顾问
                <br />
                每一场练习,都让你离 offer 更近一步
              </p>
            </div>
          </div>

          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy) doAuth(mode)
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="u" className="text-[13px]">用户名</Label>
              <Input
                id="u"
                value={u}
                onChange={(e) => setU(e.target.value)}
                autoComplete="username"
                placeholder="请输入用户名"
                className="h-10 rounded-lg bg-muted/50"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="p" className="text-[13px]">密码</Label>
              <Input
                id="p"
                type="password"
                value={p}
                onChange={(e) => setP(e.target.value)}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                placeholder={mode === 'register' ? '至少 6 位' : '请输入密码'}
                className="h-10 rounded-lg bg-muted/50"
              />
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={busy || !u.trim() || !p}
              className="btn-seal mt-1 h-10 rounded-xl bg-primary text-[13px] font-semibold hover:bg-primary/90"
            >
              {busy ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {mode === 'login' ? '登录中…' : '注册中…'}
                </>
              ) : mode === 'login' ? (
                <>
                  登录
                  <ArrowRight className="size-4" />
                </>
              ) : (
                <>
                  <UserPlus className="size-4" />
                  注册
                </>
              )}
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-muted-foreground">
            还没有账号?
            <button
              type="button"
              className="ml-1 font-medium text-primary transition-colors hover:text-primary/80"
              onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
              disabled={busy}
            >
              {mode === 'login' ? '立即注册' : '返回登录'}
            </button>
          </p>
        </div>
        <p className="mt-4 text-center text-[11px] text-muted-foreground">
          演示账号 demo · 密码 demo123456(与后端 seed 保持一致)
        </p>
      </div>
    </div>
  )
}
