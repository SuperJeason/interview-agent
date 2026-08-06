import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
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

// 入口分层:登录独立;主布局下三模块各"列表 → 详情"两级
export default function App() {
  return (
    <BrowserRouter>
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
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/interviews" replace />} />
        </Route>
      </Routes>
      <Toaster />
    </BrowserRouter>
  )
}
