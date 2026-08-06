import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Button } from '@astryxdesign/core/Button'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'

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

// 危险操作确认弹窗(XDS Dialog):统一视觉与交互,防误触。
// purpose="required" 禁用 Esc 与 backdrop 点击关闭,必须显式选择。
export default function ConfirmDialog({
  open, onOpenChange, title, description, confirmText = '确认删除', loading = false, onConfirm, icon,
}: Props) {
  return (
    <Dialog isOpen={open} onOpenChange={onOpenChange} purpose="required" width={420}>
      <DialogHeader
        title={title}
        onOpenChange={onOpenChange}
        startContent={icon ?? <Icon icon={AlertTriangle} color="error" size="lg" />}
      />
      <VStack gap={3} style={{ paddingTop: 'var(--spacing-3)' }}>
        <Text type="body" color="secondary" display="block">
          {description}
        </Text>
        <HStack gap={2} hAlign="end">
          <Button label="取消" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button
            label={loading ? '删除中…' : confirmText}
            variant="destructive"
            isLoading={loading}
            onClick={onConfirm}
          />
        </HStack>
      </VStack>
    </Dialog>
  )
}
