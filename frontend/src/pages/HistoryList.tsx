import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { InterviewListItem } from '@/lib/types'
import { toast } from 'sonner'

export default function HistoryList() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const nav = useNavigate()

  useEffect(() => {
    api<InterviewListItem[]>('/interviews')
      .then(setList)
      .catch((e) => toast.error(e instanceof ApiError ? e.message : '加载失败'))
  }, [])

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-lg font-semibold">历史报告</h1>
        <p className="text-sm text-muted-foreground">所有面试的复盘报告,可随时回看与追问</p>
      </div>
      <ScrollArea className="flex-1">
        <div className="grid grid-cols-1 gap-3 p-6 md:grid-cols-2 xl:grid-cols-3">
          {list.length === 0 && (
            <p className="col-span-full py-16 text-center text-sm text-muted-foreground">
              还没有面试记录,先去完成一场面试吧。
            </p>
          )}
          {list.map((iv) => (
            <button
              key={iv.id}
              onClick={() => nav(`/history/${iv.id}`)}
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/50"
            >
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{iv.role || '未知岗位'} · {iv.level}</span>
                <Badge variant="outline" className="text-[10px]">{iv.roundCount} 轮</Badge>
                <Badge variant={iv.status === 'finished' ? 'secondary' : 'default'} className="ml-auto text-[10px]">
                  {iv.status === 'finished' ? '已复盘' : '进行中'}
                </Badge>
              </div>
              <span className="text-xs text-muted-foreground">
                {new Date(iv.createdAt).toLocaleString()} {iv.company && `· ${iv.company}`}
              </span>
            </button>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
