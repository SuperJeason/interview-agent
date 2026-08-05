/** 维度评分条:蓝色填充 + 分数,支持可选摘要 */
export default function DimensionBar({
  name,
  score,
  max = 5,
  summary,
  sub,
}: {
  name: string
  score: number
  max?: number
  summary?: string
  sub?: string
}) {
  const pct = Math.min(Math.max((score / max) * 100, 0), 100)
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium">{name}</span>
        <span className="tnum text-xs text-muted-foreground">
          {score}/{max}
          {sub && <span className="ml-1.5 text-muted-foreground/70">{sub}</span>}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${pct}%`, transition: 'width 0.8s var(--ease-out-expo)' }}
        />
      </div>
      {summary && <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{summary}</p>}
    </div>
  )
}
