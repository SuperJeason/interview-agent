import type { ReactNode } from 'react'

/** 页面统一头部:无衬线标题 + 描述 + 右侧操作区,底部 hairline */
export default function PageHeader({ title, desc, children }: { title: string; desc?: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border/70 bg-background/70 px-6 py-4 backdrop-blur-sm md:px-8">
      <div className="min-w-0">
        <h1 className="font-display text-[22px] font-semibold leading-snug tracking-tight">{title}</h1>
        {desc && <p className="mt-1 text-[13px] text-muted-foreground">{desc}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}
