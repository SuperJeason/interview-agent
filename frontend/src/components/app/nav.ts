import { MessagesSquare, FileText, History, Library, Brain, type LucideIcon } from 'lucide-react'

/** 模块级导航项(移动端平铺标签栏) */
export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

/** 侧边栏分层入口:按产品阶段分组(训练 → 准备 → 成长) */
export interface NavGroup {
  title: string
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: '训练',
    items: [
      { to: '/interviews', label: '模拟面试', icon: MessagesSquare },
      { to: '/history', label: '历史报告', icon: History },
    ],
  },
  {
    title: '准备',
    items: [
      { to: '/resumes', label: '简历诊断', icon: FileText },
      { to: '/knowledge', label: '知识库', icon: Library },
    ],
  },
  {
    title: '成长',
    items: [{ to: '/memory', label: '记忆画像', icon: Brain }],
  },
]

/** 平铺视图(移动端底部标签栏):与侧边栏共用同一份模块定义 */
export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items)
