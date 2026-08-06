import { cn } from '@/lib/utils'

/** 品牌标识:问答双点标记(实心=面试官,空心=你)。浅色用黑版,深色用白版,经 CSS 切换
 *  compact:侧边栏用——单行(去副标题)、logo 略小,减少顶部拥挤 */
export default function Brand({ showText = true, compact = false, className }: { showText?: boolean; compact?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      {/* 黑白双版本:浅色显示黑版,深色(.dark)显示白版 */}
      <img
        src="/logo.svg"
        alt="面试助手 logo"
        className={cn('shrink-0 dark:hidden', compact ? 'size-7' : 'size-8')}
        draggable={false}
      />
      <img
        src="/logo-dark.svg"
        alt=""
        aria-hidden
        className={cn('hidden shrink-0 dark:block', compact ? 'size-7' : 'size-8')}
        draggable={false}
      />
      {showText && (
        <div className="flex min-w-0 flex-col leading-tight">
          <span
            className={cn(
              'font-display truncate font-semibold tracking-tight',
              compact ? 'text-[14px]' : 'text-[15px]',
            )}
          >
            面试助手
          </span>
          {!compact && <span className="kicker mt-0.5">AI Interview Coach</span>}
        </div>
      )}
    </div>
  )
}
