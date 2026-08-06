import { MessagesSquare, FileText, History, Library, Brain, type LucideIcon } from 'lucide-react'

/** 模块级导航:桌面端左侧图标栏与移动端底部标签栏共用同一份定义 */
export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

export const NAV: NavItem[] = [
  { to: '/interviews', label: '模拟面试', icon: MessagesSquare },
  { to: '/resumes', label: '简历诊断', icon: FileText },
  { to: '/history', label: '历史报告', icon: History },
  { to: '/knowledge', label: '知识库', icon: Library },
  { to: '/memory', label: '记忆', icon: Brain },
]
