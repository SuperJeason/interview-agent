/** 列表加载骨架屏,与纸卡同构 */
export default function ListSkeleton({ count = 6, className = '' }: { count?: number; className?: string }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className={`h-[124px] animate-pulse rounded-xl border border-border/50 bg-muted/40 ${className}`}
        />
      ))}
    </>
  )
}
