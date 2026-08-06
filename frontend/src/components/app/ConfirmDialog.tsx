import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: ReactNode
  confirmText?: string
  loading?: boolean
  onConfirm: () => void
  icon?: ReactNode
}

// 危险操作确认弹窗(删除会话等):统一视觉与交互,防误触
export default function ConfirmDialog({
  open, onOpenChange, title, description, confirmText = '确认删除', loading = false, onConfirm, icon,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-md">
        <DialogHeader className="flex flex-row items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
            {icon ?? <AlertTriangle className="size-5" />}
          </div>
          <div className="flex flex-col gap-1.5">
            <DialogTitle className="text-[15px] font-semibold tracking-tight">{title}</DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">{description}</DialogDescription>
          </div>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="rounded-lg">
            取消
          </Button>
          <Button variant="destructive" onClick={onConfirm} disabled={loading} className="rounded-lg">
            {loading ? '删除中…' : confirmText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
