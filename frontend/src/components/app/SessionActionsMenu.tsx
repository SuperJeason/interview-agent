import { useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import RenameDialog from '@/components/app/RenameDialog'

interface Props {
  name: string // 重命名弹窗预填的当前名称
  onRename: (newName: string) => Promise<void>
  onDelete: () => void // 由调用方打开删除确认弹窗
}

// 会话操作菜单(XDS MoreMenu):重命名会话 + 删除会话。
// 重命名内聚实现(弹窗/提交/错误提示);删除只负责唤起确认,由调用方处理。
// 注意:MoreMenu 的 className 会落在弹出层而非触发器,悬浮定位请在调用方用外层包裹。
export default function SessionActionsMenu({ name, onRename, onDelete }: Props) {
  const [renameOpen, setRenameOpen] = useState(false)

  return (
    <>
      <MoreMenu
        label="会话操作"
        size="sm"
        items={[
          { label: '重命名', icon: Pencil, onClick: () => setRenameOpen(true) },
          { type: 'divider' },
          { label: '删除会话', icon: Trash2, onClick: onDelete },
        ]}
      />
      <RenameDialog
        open={renameOpen}
        name={name}
        onOpenChange={setRenameOpen}
        onRename={onRename}
      />
    </>
  )
}
