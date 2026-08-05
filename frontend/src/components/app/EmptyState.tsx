import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** 空状态:图标块 + 标题 + 描述 + 可选操作 */
export default function EmptyState({
  icon: Icon,
  title,
  desc,
  children,
}: {
  icon: LucideIcon
  title: string
  desc?: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-20 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Icon className="size-5" strokeWidth={1.9} />
      </div>
      <div>
        <p className="text-[15px] font-semibold">{title}</p>
        {desc && <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-muted-foreground">{desc}</p>}
      </div>
      {children}
    </div>
  )
}
