import { forwardRef, type ComponentProps } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { LinkProvider } from '@astryxdesign/core/Link'
import { Toaster } from '@/components/ui/sonner'
import Layout from '@/components/Layout'
import Login from '@/pages/Login'
import InterviewList from '@/pages/InterviewList'
import InterviewChat from '@/pages/InterviewChat'
import ResumeList from '@/pages/ResumeList'
import ResumeDetail from '@/pages/ResumeDetail'
import HistoryList from '@/pages/HistoryList'
import HistoryDetail from '@/pages/HistoryDetail'
import Knowledge from '@/pages/Knowledge'
import Memory from '@/pages/Memory'
import Settings from '@/pages/Settings'

// Astryx 链接统一走 react-router:SideNavHeading 品牌、SideNavItem 的 href 均为 SPA 导航
const RouterLink = forwardRef<HTMLAnchorElement, { href?: string } & Omit<ComponentProps<typeof Link>, 'to'>>(
  ({ href, ...rest }, ref) => <Link ref={ref} to={href ?? '/'} {...rest} />,
)
RouterLink.displayName = 'RouterLink'

// 入口分层:登录独立;主布局下三模块各"列表 → 详情"两级
export default function App() {
  return (
    <BrowserRouter>
      <LinkProvider component={RouterLink}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Layout />}>
            <Route path="/" element={<Navigate to="/interviews" replace />} />
            <Route path="/interviews" element={<InterviewList />} />
            <Route path="/interviews/:id" element={<InterviewChat />} />
            <Route path="/interviews/:id/report" element={<InterviewChat showReport />} />
            <Route path="/resumes" element={<ResumeList />} />
            <Route path="/resumes/:id" element={<ResumeDetail />} />
            <Route path="/history" element={<HistoryList />} />
            <Route path="/history/:id" element={<HistoryDetail />} />
            <Route path="/knowledge" element={<Knowledge />} />
            <Route path="/memory" element={<Memory />} />
            <Route path="*" element={<Navigate to="/interviews" replace />} />
          </Route>
          {/* 设置页独立于主布局:整页独占,自带分区导航面板,不挂全局会话侧边栏 */}
          <Route path="/settings" element={<Settings />} />
        </Routes>
        <Toaster />
      </LinkProvider>
    </BrowserRouter>
  )
}
