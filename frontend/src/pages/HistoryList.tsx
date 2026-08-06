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
import ConfirmDialog from '@/components/app/ConfirmDialog'
import SessionActionsMenu from '@/components/app/SessionActionsMenu'

export default function HistoryList() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [deleteTarget, setDeleteTarget] = useState<InterviewListItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const nav = useNavigate()

  useEffect(() => {
    api<InterviewListItem[]>('/interviews')
      .then((l) => setList(l.filter((i) => i.status === 'finished')))
      .catch((e) => toast.error(e instanceof ApiError ? e.message : '加载失败'))
      .finally(() => setLoading(false))
  }, [])

  // 删除历史会话:后端级联清报告/分支,本地移除卡片
  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api(`/interviews/${deleteTarget.id}`, { method: 'DELETE' })
      toast.success('会话已删除')
      setList((prev) => prev.filter((i) => i.id !== deleteTarget.id))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '删除失败')
    } finally {
      setDeleting(false)
      setDeleteTarget(null)
    }
  }

  // 重命名历史会话:本地同步更新卡片标题
  async function renameSession(id: string, newName: string) {
    await api(`/interviews/${id}`, { method: 'PATCH', body: { name: newName } })
    setList((prev) => prev.map((i) => (i.id === id ? { ...i, name: newName } : i)))
    toast.success('已重命名')
  }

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
            <div
              key={iv.id}
              style={{ animationDelay: `${Math.min(i, 8) * 45}ms` }}
              className="group relative"
            >
              <button
                onClick={() => nav(`/history/${iv.id}`)}
                className="paper-card paper-card-hover animate-in-up flex w-full flex-col gap-3 p-5 pr-11 text-left"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FileText className="size-4" strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 truncate text-[15px] font-semibold tracking-tight">
                    {iv.name || `${iv.role || '未知岗位'} · ${iv.level}`}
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
              {/* 会话操作菜单:重命名 + 删除(悬停出现) */}
              <SessionActionsMenu
                name={iv.name || `${iv.role || '未知岗位'} · ${iv.level}`}
                onRename={(n) => renameSession(iv.id, n)}
                onDelete={() => setDeleteTarget(iv)}
                className="absolute top-3.5 right-3 z-10 size-7 rounded-lg bg-transparent opacity-0 transition-all duration-150 hover:bg-destructive/15 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
              />
            </div>
          ))}
        </div>
      </ScrollArea>

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="删除这场历史会话?"
        description={
          <>将删除「{deleteTarget?.role ?? ''} · {deleteTarget?.level ?? ''}」的全部对话记录与复盘报告(分支会话一并删除),此操作不可恢复。</>
        }
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
