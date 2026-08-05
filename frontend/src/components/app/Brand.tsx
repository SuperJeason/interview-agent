import { cn } from '@/lib/utils'

/** 品牌标识:问答双点标记(实心=面试官,空心=你)。浅色用黑版,深色用白版,经 CSS 切换 */
export default function Brand({ showText = true, className }: { showText?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      {/* 黑白双版本:浅色显示黑版,深色(.dark)显示白版 */}
      <img
        src="/logo.svg"
        alt="面试助手 logo"
        className="size-8 shrink-0 dark:hidden"
        draggable={false}
      />
      <img
        src="/logo-dark.svg"
        alt=""
        aria-hidden
        className="hidden size-8 shrink-0 dark:block"
        draggable={false}
      />
      {showText && (
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="font-display truncate text-[15px] font-semibold tracking-tight">面试助手</span>
          <span className="kicker mt-0.5">AI Interview Coach</span>
        </div>
      )}
    </div>
  )
}
