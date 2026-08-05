import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, CalendarDays, MessagesSquare, Building2, ArrowUpRight, History } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { InterviewListItem } from '@/lib/types'
import { toast } from 'sonner'
import PageHeader from '@/components/app/PageHeader'
import EmptyState from '@/components/app/EmptyState'
import ListSkeleton from '@/components/app/ListSkeleton'

export default function HistoryList() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const [loading, setLoading] = useState(true)
  const nav = useNavigate()

  useEffect(() => {
    api<InterviewListItem[]>('/interviews')
      .then((l) => setList(l.filter((i) => i.status === 'finished')))
      .catch((e) => toast.error(e instanceof ApiError ? e.message : '加载失败'))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="历史报告" desc="所有面试的复盘报告,可随时回看与追问" />

      <ScrollArea className="flex-1">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 p-6 md:grid-cols-2 xl:grid-cols-3">
          {loading && <ListSkeleton count={6} className="col-span-full sm:col-span-1" />}

          {!loading && list.length === 0 && (
            <div className="col-span-full">
              <EmptyState
                icon={History}
                title="还没有面试记录"
                desc="完成一场模拟面试后,复盘报告会自动归档到这里"
              />
            </div>
          )}

          {list.map((iv, i) => (
            <button
              key={iv.id}
              onClick={() => nav(`/history/${iv.id}`)}
              style={{ animationDelay: `${Math.min(i, 8) * 45}ms` }}
              className="paper-card paper-card-hover animate-in-up group flex flex-col gap-3 p-5 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <FileText className="size-4" strokeWidth={1.9} />
                </span>
                <span className="min-w-0 truncate text-[15px] font-semibold tracking-tight">
                  {iv.role || '未知岗位'} · {iv.level}
                </span>
                <Badge variant="outline" className="ml-auto shrink-0 text-[10px]">
                  {iv.roundCount} 轮
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="tnum inline-flex items-center gap-1 text-[11px]">
                  <CalendarDays className="size-3.5" />
                  {new Date(iv.createdAt).toLocaleString()}
                </span>
                {iv.company && (
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="size-3.5" />
                    {iv.company}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <MessagesSquare className="size-3.5" />
                  {iv.roundCount} 轮问答
                </span>
              </div>

              <span className="mt-auto inline-flex items-center gap-1 text-xs font-medium text-primary opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                查看复盘
                <ArrowUpRight className="size-3.5" />
              </span>
            </button>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
