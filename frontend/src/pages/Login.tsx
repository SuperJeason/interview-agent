import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, setToken, ApiError } from '@/lib/api'
import { toast } from 'sonner'

export default function Login() {
  const [u, setU] = useState('demo')
  const [p, setP] = useState('')
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()

  async function doAuth(mode: 'login' | 'register') {
    setBusy(true)
    try {
      if (mode === 'register') {
        await api('/auth/register', { method: 'POST', body: { username: u, password: p } })
        toast.success('注册成功,请登录')
      } else {
        const d = await api<{ accessToken: string }>('/auth/login', { method: 'POST', body: { username: u, password: p } })
        setToken(d.accessToken)
        nav('/interviews')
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
            <Input
              id="p"
              type="password"
              value={p}
              onChange={(e) => setP(e.target.value)}
              autoComplete="current-password"
              onKeyDown={(e) => e.key === 'Enter' && doAuth('login')}
            />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => doAuth('login')}>
              {busy ? '登录中…' : '登录'}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => doAuth('register')}>
              注册
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
