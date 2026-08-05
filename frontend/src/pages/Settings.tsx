import { useCallback, useEffect, useState } from 'react'
import { Gauge, Activity, Database, Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import { toast } from 'sonner'
import PageHeader from '@/components/app/PageHeader'

interface Usage {
  month: string
  calls: number
  tokensIn: number
  tokensOut: number
  providers: Record<string, number>
  kb_usage: { total_rounds: number; used_rounds: number; pct: number } | null
}

export default function Settings() {
  const [usage, setUsage] = useState<Usage | null>(null)
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const dark = mounted ? resolvedTheme === 'dark' : true

  const load = useCallback(async () => {
    try {
      setUsage(await api<Usage>('/me/usage'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载用量失败')
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const providerTotal = usage ? Object.values(usage.providers).reduce((a, b) => a + b, 0) : 0

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="设置" desc="用量统计与外观偏好" />

      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4 md:p-6">
          {/* 外观 */}
          <div className="paper-card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Moon className="size-4 text-primary" />
              外观
            </h3>
            <button
              onClick={() => setTheme(dark ? 'light' : 'dark')}
              className="flex w-full items-center justify-between rounded-xl border border-border/80 bg-background/50 px-4 py-3 transition-colors hover:border-primary/30"
            >
              <span className="flex items-center gap-2 text-[13px]">
                {dark ? <Moon className="size-4" /> : <Sun className="size-4" />}
                当前: {dark ? '深色模式' : '浅色模式'}(点击切换)
              </span>
              <Badge variant="outline" className="text-[10px]">默认深色</Badge>
            </button>
          </div>

          {/* 用量面板(4.9) */}
          <div className="paper-card p-5">
            <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold">
              <Gauge className="size-4 text-primary" />
              用量统计
              {usage && <Badge variant="outline" className="tnum ml-auto text-[10px]">{usage.month}</Badge>}
            </h3>

            {!usage && (
              <div className="flex flex-col gap-2">
                <div className="h-4 w-32 animate-pulse rounded-full bg-muted" />
                <div className="h-4 w-48 animate-pulse rounded-full bg-muted/60" />
              </div>
            )}

            {usage && (
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-border/80 bg-background/50 p-3.5">
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Activity className="size-3" /> 调用次数
                  </span>
                  <span className="tnum mt-1 block text-2xl font-semibold tracking-tight">{usage.calls}</span>
                </div>
                <div className="rounded-xl border border-border/80 bg-background/50 p-3.5">
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">输入 token</span>
                  <span className="tnum mt-1 block text-2xl font-semibold tracking-tight">{usage.tokensIn.toLocaleString()}</span>
                </div>
                <div className="rounded-xl border border-border/80 bg-background/50 p-3.5">
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">输出 token</span>
                  <span className="tnum mt-1 block text-2xl font-semibold tracking-tight">{usage.tokensOut.toLocaleString()}</span>
                </div>
              </div>
            )}

            {usage && providerTotal > 0 && (
              <div className="mt-4">
                <span className="text-[11px] font-medium text-muted-foreground">Provider 分布</span>
                <div className="mt-2 flex flex-col gap-2">
                  {Object.entries(usage.providers).map(([name, n]) => (
                    <div key={name}>
                      <div className="mb-1 flex items-baseline justify-between text-xs">
                        <span className="font-medium">{name}</span>
                        <span className="tnum text-muted-foreground">{n} 次 · {Math.round((n / providerTotal) * 100)}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${(n / providerTotal) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {usage && usage.kb_usage && (
              <div className="mt-4">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Database className="size-3" /> 知识库利用率(面试轮次实际引用背景/资料的占比)
                </span>
                <div className="mt-2 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${usage.kb_usage.pct}%` }} />
                  </div>
                  <span className="tnum shrink-0 text-xs text-muted-foreground">
                    {usage.kb_usage.used_rounds}/{usage.kb_usage.total_rounds} 轮 · {usage.kb_usage.pct}%
                  </span>
                </div>
              </div>
            )}
          </div>

          <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
            LLM 网关统一计量(4.9):每次调用累计次数与 token,按 provider 分布;用量为演示数据,仅统计登录用户自身。
          </p>
        </div>
      </ScrollArea>
    </div>
  )
}
