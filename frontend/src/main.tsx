import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
// Astryx reset/astryx.css 与 Tailwind 的层级顺序统一在 index.css 顶部管理
// (见 index.css 的 @layer 顺序声明),这里不再单独引入,避免层级顺序错乱
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <App />
    </ThemeProvider>
  </StrictMode>,
)