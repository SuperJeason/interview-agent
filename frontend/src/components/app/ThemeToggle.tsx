import { useEffect, useState } from 'react'
import { useTheme } from 'next-themes'
import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export default function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const dark = mounted ? resolvedTheme === 'dark' : true

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={dark ? '切换到浅色模式' : '切换到深色模式'}
      title={dark ? '切换到浅色模式' : '切换到深色模式'}
      className={cn('group text-muted-foreground hover:text-foreground', className)}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
    >
      {dark ? (
        <Moon className="size-4 transition-transform duration-300 group-hover:rotate-12" />
      ) : (
        <Sun className="size-4 transition-transform duration-300 group-hover:-rotate-12" />
      )}
    </Button>
  )
}
