import { useEffect, useState } from 'react'

/** 径向分数环:SVG 描边 + 蓝→青渐层,挂载后过渡动画 */
export default function ScoreRing({
  score,
  max = 100,
  size = 148,
  stroke = 9,
  label = '总分',
}: {
  score: number
  max?: number
  size?: number
  stroke?: number
  label?: string
}) {
  const [progress, setProgress] = useState(0)
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const ratio = Math.min(Math.max(score / max, 0), 1)

  useEffect(() => {
    const t = requestAnimationFrame(() => setProgress(ratio))
    return () => cancelAnimationFrame(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [score, max])

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id="score-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--primary)" />
            <stop offset="100%" stopColor="oklch(0.65 0.12 245)" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={stroke} strokeLinecap="round" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="url(#score-ring-grad)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progress)}
          style={{ transition: 'stroke-dashoffset 1s var(--ease-out-expo)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[12px] tracking-wide text-muted-foreground">{label}</span>
        <span className="tnum mt-0.5 text-4xl font-semibold tracking-tight text-foreground">{score}</span>
        <span className="mt-0.5 text-[11px] text-muted-foreground">/ {max}</span>
      </div>
    </div>
  )
}
