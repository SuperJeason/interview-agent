import { useState } from 'react'
import { MoreVertical, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

interface Props {
  name: string // 重命名弹窗预填的当前名称
  onRename: (newName: string) => Promise<void>
  onDelete: () => void // 由调用方打开删除确认弹窗
  className?: string // 触发器样式(悬停显隐等)
}

// 会话操作菜单(三点):重命名会话 + 删除会话。
// 重命名内聚实现(弹窗/提交/错误提示);删除只负责唤起确认,由调用方处理。
export default function SessionActionsMenu({ name, onRename, onDelete, className }: Props) {
  const [renameOpen, setRenameOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [renaming, setRenaming] = useState(false)

  const openRename = () => {
    setDraft(name)
    setRenameOpen(true)
  }

  async function submitRename() {
    const v = draft.trim()
    if (!v || renaming) return
    setRenaming(true)
    try {
      await onRename(v)
      setRenameOpen(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重命名失败')
    } finally {
      setRenaming(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            title="会话操作"
            className={cn(
              'flex size-6 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-foreground',
              className,
            )}
          >
            <MoreVertical className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom" className="w-40">
          <DropdownMenuItem onSelect={openRename} className="cursor-pointer">
            <Pencil className="size-3.5" /> 重命名
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDelete} className="cursor-pointer text-destructive focus:text-destructive">
            <Trash2 className="size-3.5" /> 删除会话
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* 重命名弹窗 */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="rounded-xl sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="tracking-tight">重命名会话</DialogTitle>
            <DialogDescription>自定义会话名称,便于区分与查找</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px]">会话名称</Label>
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={64}
              placeholder="如:Redis 缓存专题"
              className="h-9 rounded-lg"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && submitRename()}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)} className="rounded-lg">
              取消
            </Button>
            <Button onClick={submitRename} disabled={renaming || !draft.trim()} className="rounded-lg">
              {renaming ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
