import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * 思考过程块(cherry-studio 风格):默认折叠,整行可点击展开。
 * streaming=true 时标题为「思考中…」+ 呼吸点,折叠态额外显示最新一行思考内容
 * (实时更新,换行瞬间沿用上一行避免跳动);结束后为「已深度思考」。
 * 正文 max-h-96 内部滚动,块体全宽(max-w-full)。
 */
export default function ThinkingBlock({ content, streaming }: { content: string; streaming?: boolean }) {
  const [open, setOpen] = useState(false)

  // 折叠预览 = 最新一行(过滤空行)
  const latestLine = useMemo(() => {
    const ls = content.split('\n').map((l) => l.trim()).filter(Boolean)
    return ls.length > 0 ? ls[ls.length - 1]! : ''
  }, [content])
  // 防跳动:新行起头不足 4 字时沿用上一行预览,避免换行瞬间内容闪烁
  const stableRef = useRef('')
  useEffect(() => {
    if (latestLine.length >= 4) stableRef.current = latestLine
  }, [latestLine])
  const preview = streaming && !open && latestLine.length < 4 && stableRef.current ? stableRef.current : latestLine

  if (!content) return null
  return (
    <div className="mb-0.5 max-w-full">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer flex-col gap-0.5 rounded-lg px-1.5 py-1 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted/60 focus-visible:bg-accent/50 focus-visible:outline-none"
      >
        <span className="flex min-h-5 items-center gap-1.5">
          <ChevronDown
            className={cn('size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200', open && 'rotate-180')}
          />
          <span className="shrink-0">{streaming ? '思考中' : '已深度思考'}</span>
          {streaming && (
            <span className="flex shrink-0 items-center gap-1 text-primary">
              <span className="typing-dot size-2 rounded-full bg-current" />
              <span className="typing-dot size-2 rounded-full bg-current" style={{ animationDelay: '0.15s' }} />
              <span className="typing-dot size-2 rounded-full bg-current" style={{ animationDelay: '0.3s' }} />
            </span>
          )}
        </span>
        {/* 折叠态最新一行预览:独立成行,与标题分开,实时反映思考进度 */}
        {streaming && !open && preview && (
          <span className="truncate pl-5 text-[12px] leading-5 text-muted-foreground/70">{preview}</span>
        )}
      </button>
      {open && (
        <div className="mt-1.5 max-h-96 animate-in fade-in-0 slide-in-from-top-1 overflow-auto rounded-xl bg-muted px-4 py-3 text-[13px] leading-5 whitespace-pre-wrap text-muted-foreground/90">
          {content}
        </div>
      )}
    </div>
  )
}
