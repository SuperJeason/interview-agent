import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut, Settings as SettingsIcon } from 'lucide-react'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import UserAvatar from '@/components/app/UserAvatar'

/**
 * 用户菜单:头像入口 → 设置 / 退出登录。桌面侧栏(用户卡行/头像)与移动端顶栏共用。
 * trigger 不传时默认渲染头像按钮(移动端顶栏用)。
 */
export default function UserMenu({
  username,
  onLogout,
  trigger,
}: {
  username: string
  onLogout: () => void
  trigger?: ReactNode
}) {
  const nav = useNavigate()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <button
            aria-label="用户菜单"
            title={username}
            className="group flex size-9 cursor-pointer items-center justify-center rounded-xl transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <UserAvatar name={username} />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <div className="flex items-center gap-2.5 py-1">
            <UserAvatar name={username} size="lg" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[13px] font-semibold">{username}</span>
              <span className="text-[11px] text-muted-foreground">本地账号</span>
            </div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => nav('/settings')}>
          <SettingsIcon className="size-4" />
          设置与用量
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onLogout}>
          <LogOut className="size-4" />
          退出登录
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
