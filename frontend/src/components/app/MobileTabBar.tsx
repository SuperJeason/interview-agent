import { NavLink } from 'react-router-dom'
import { Settings as SettingsIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { NAV } from '@/components/app/nav'

/** 移动端主导航:底部标签栏(桌面端由侧边栏模块导航承担),激活项带药丸底色 */
const TABS = [...NAV, { to: '/settings', label: '设置', icon: SettingsIcon }]

export default function MobileTabBar({ className }: { className?: string }) {
  return (
    <nav
      aria-label="主导航(移动端)"
      className={cn(
        'relative z-10 grid grid-cols-5 border-t border-border/70 bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md',
        className,
      )}
    >
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          className={({ isActive }) =>
            cn(
              'flex flex-col items-center gap-0.5 pt-2.5 text-muted-foreground transition-colors duration-200',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
              'active:scale-95',
              isActive && 'text-primary',
            )
          }
        >
          {({ isActive }) => (
            <>
              <span
                className={cn(
                  'relative flex h-6 w-12 items-center justify-center rounded-full transition-colors duration-200',
                  isActive && 'bg-primary/12',
                )}
              >
                <t.icon className="size-5" strokeWidth={isActive ? 2.2 : 1.9} />
              </span>
              <span className="text-[10px] font-medium">{t.label}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  )
}
