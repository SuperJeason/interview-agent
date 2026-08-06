import { useEffect, useState } from 'react'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Button } from '@astryxdesign/core/Button'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { toast } from 'sonner'

interface Props {
  open: boolean
  /** 重命名弹窗预填的当前名称 */
  name: string
  onOpenChange: (open: boolean) => void
  onRename: (newName: string) => Promise<void>
}

// 重命名会话弹窗(XDS Dialog):打开时预填当前名称,Enter 提交,purpose="form" 防误触 backdrop 关闭
export default function RenameDialog({ open, name, onOpenChange, onRename }: Props) {
  const [draft, setDraft] = useState(name)
  const [renaming, setRenaming] = useState(false)

  useEffect(() => {
    if (open) setDraft(name)
  }, [open, name])

  async function submit() {
    const v = draft.trim()
    if (!v || renaming) return
    setRenaming(true)
    try {
      await onRename(v)
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重命名失败')
    } finally {
      setRenaming(false)
    }
  }

  return (
    <Dialog isOpen={open} onOpenChange={onOpenChange} purpose="form" width={400}>
      <DialogHeader title="重命名会话" subtitle="自定义会话名称,便于区分与查找" onOpenChange={onOpenChange} />
      <VStack gap={3} style={{ paddingTop: 'var(--spacing-3)' }}>
        <TextInput
          label="会话名称"
          value={draft}
          onChange={setDraft}
          placeholder="如:Redis 缓存专题"
          hasAutoFocus
          onEnter={() => submit()}
        />
        <HStack gap={2} hAlign="end">
          <Button label="取消" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button
            label={renaming ? '保存中…' : '保存'}
            variant="primary"
            isLoading={renaming}
            isDisabled={!draft.trim()}
            onClick={() => submit()}
          />
        </HStack>
      </VStack>
    </Dialog>
  )
}
