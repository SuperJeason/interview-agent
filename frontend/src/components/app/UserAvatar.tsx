import { cn } from '@/lib/utils'

// 用户头像:按用户名哈希稳定取色,渐变圆角块(去饱和蓝/靛/紫/青四组,与黑白灰·蓝配色同族)
const GRADIENTS: [string, string][] = [
  ['oklch(0.50 0.16 260)', 'oklch(0.60 0.13 240)'], // 蓝 → 靛
  ['oklch(0.52 0.12 230)', 'oklch(0.62 0.10 200)'], // 靛 → 青
  ['oklch(0.48 0.14 280)', 'oklch(0.58 0.12 260)'], // 紫 → 蓝紫
  ['oklch(0.54 0.10 215)', 'oklch(0.64 0.08 190)'], // 钢青 → 青
]

function hash(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return h
}

export default function UserAvatar({
  name,
  size = 'md',
  className,
}: {
  name: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const letter = (name?.trim().charAt(0) || '?').toUpperCase()
  const [a, b] = GRADIENTS[hash(name || '?') % GRADIENTS.length]
  const sizeCls =
    size === 'sm' ? 'size-6 text-[10px]' : size === 'lg' ? 'size-10 text-sm' : 'size-8 text-xs'

  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 select-none items-center justify-center rounded-xl font-semibold text-white',
        'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.28),0_1px_2px_rgba(0,0,0,0.18)] ring-1 ring-black/5',
        sizeCls,
        className,
      )}
      style={{ backgroundImage: `linear-gradient(135deg, ${a}, ${b})` }}
    >
      {letter}
    </span>
  )
}
