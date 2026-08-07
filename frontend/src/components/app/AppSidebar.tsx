import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDays, MessagesSquare, Pencil, Plus, Search, Trash2,
} from 'lucide-react'
import { SideNav, SideNavCollapseButton, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { NavIcon } from '@astryxdesign/core/NavIcon'
import { Divider } from '@astryxdesign/core/Divider'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Badge } from '@astryxdesign/core/Badge'
import { TextInput } from '@astryxdesign/core/TextInput'
import { HStack, Stack, VStack } from '@astryxdesign/core/Stack'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { NAV_GROUPS } from '@/components/app/nav'
import ThemeToggle from '@/components/app/ThemeToggle'
import UserMenu from '@/components/app/UserMenu'
import UserAvatar from '@/components/app/UserAvatar'
import RenameDialog from '@/components/app/RenameDialog'
import type { InterviewListItem } from '@/lib/types'

// XDS(SideNav)侧边栏:
//   展开态:品牌头(logo + 右侧折叠按钮)→ 新建面试 + 搜索(粘顶)→ 模块导航 → 分割线
//           → 会话分组(今天/昨天/近 7 天/近 30 天/更早,行尾 进行中脉冲点/相对时间)
//           → 底部用户卡行(头像 + 用户名,整行弹用户菜单,设置/退出收在菜单内)+ 右侧主题按钮
//   折叠态:44px 图标栏(logo即展开按钮/新建/导航/头像/主题)——会话区不渲染,无会话图标
//   会话行在折叠态自动隐藏(无 icon 的 SideNavItem 折叠时不渲染)
//   open-webui 借鉴:底部用户卡、五段日期分组、行尾相对时间、Ctrl/Cmd+K 聚焦搜索、
//   双击重命名、底部滚动淡出渐变

// ---- 相对时间(open-webui 同款:行尾 10px 灰色小字)----
function formatTimeAgo(input: string): string {
  const d = new Date(input)
  const diff = Date.now() - +d
  const m = Math.floor(diff / 60_000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  const days = Math.floor(h / 24)
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

// ---- 分组粒度:今天 / 昨天 / 近 7 天 / 近 30 天 / 更早(open-webui 同款五段)----
const DAY_MS = 86_400_000
const GROUP_ORDER = ['今天', '昨天', '近 7 天', '近 30 天', '更早'] as const
const GROUP_MAX_DAYS = [0, 1, 7, 30, Infinity]

function dayDiff(input: string): number {
  const d = new Date(input)
  const now = new Date()
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  return Math.floor((startOfDay(now) - startOfDay(d)) / DAY_MS)
}

// 激活指示条:open-webui/ChatGPT 形态的左侧蓝色 rail,标记当前会话。
// 挂在行容器(relative)内,伸到侧边栏真实左缘(补偿滚动区 8px 内边距);
// 复用 index.css 的 rail-indicator-bar 入场动画(展开 + 淡入),颜色走 accent token。
function ActiveRail() {
  return (
    <span
      aria-hidden
      className="rail-indicator-bar"
      style={{
        position: 'absolute',
        insetInlineStart: 'calc(-1 * var(--spacing-2))',
        top: '50%',
        height: 'var(--spacing-5)',
        width: 'var(--spacing-0-5)',
        borderRadius: 'var(--radius-full)',
        backgroundColor: 'var(--color-accent)',
        pointerEvents: 'none',
      }}
    />
  )
}

// 品牌 logo:shell-side-nav 模板同款 NavIcon 圆形强调色徽章——accent 底 + 白色问答双点标
// (accent 随主题变化,白标常驻,浅/深色下对比均成立;替代原先的裸图双版本方案)
function SidebarLogo() {
  const imgStyle = {
    width: 'var(--spacing-4)',
    height: 'var(--spacing-4)',
  } as const
  return (
    <NavIcon
      icon={<img src="/logo-dark.svg" alt="" aria-hidden draggable={false} style={imgStyle} />}
    />
  )
}

// 单个会话行:标题截断 + 进行中脉冲点(已结束显示相对时间,open-webui 同款)。
// 双击行打开重命名弹窗(open-webui 同款交互);
// 行本体用 onClick 导航(按钮模式,避免嵌套锚点的默认跳转竞态);
// MoreMenu 常驻 DOM、绝对定位悬浮于行右侧,visibility/pointer-events 控制显隐——
// 不与行按钮嵌套,点击互不干扰,也无挂载/卸载竞态。
function ConversationRow({
  s,
  isActive,
  onOpen,
  onRename,
  onDelete,
}: {
  s: InterviewListItem
  isActive: boolean
  onOpen: (id: string) => void
  onRename: (id: string, newName: string) => Promise<void>
  onDelete: (s: InterviewListItem) => void
}) {
  const [hovered, setHovered] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const showMenu = hovered || menuOpen
  const inProgress = s.status === 'in_progress'
  const title = s.name || `${s.role || '未知岗位'} · ${s.level}`

  return (
    <Stack
      style={{ position: 'relative' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDoubleClick={() => setRenameOpen(true)}
    >
      <SideNavItem
        label={title}
        onClick={() => onOpen(s.id)}
        isSelected={isActive}
        endContent={
          <HStack gap={1.5} vAlign="center" style={{ paddingInlineEnd: 'var(--spacing-2)' }}>
            {!showMenu && (
              <>
                {/* 进行中脉冲点 / 其余显示相对时间;hover 时整组让位于操作菜单 */}
                {inProgress ? (
                  <StatusDot
                    variant="accent"
                    isPulsing
                    label="进行中"
                    tooltip={[s.role, s.level, new Date(s.createdAt).toLocaleString()].filter(Boolean).join(' · ')}
                  />
                ) : (
                  <Text size="2xs" color="secondary">
                    <span title={new Date(s.createdAt).toLocaleString()}>{formatTimeAgo(s.createdAt)}</span>
                  </Text>
                )}
              </>
            )}
          </HStack>
        }
      />
      {/* 激活指示条:当前会话左缘蓝色 rail(与导航激活态区分,沿用旧版设计语言) */}
      {isActive && <ActiveRail />}
      {/* 操作菜单:绝对定位悬浮层,常驻 DOM,悬停/菜单展开时显隐 */}
      <span
        style={{
          position: 'absolute',
          insetInlineEnd: 'var(--spacing-2)',
          top: '50%',
          transform: 'translateY(-50%)',
          opacity: showMenu ? 1 : 0,
          visibility: showMenu ? 'visible' : 'hidden',
          pointerEvents: showMenu ? 'auto' : 'none',
          transition: 'opacity var(--duration-fast) var(--ease-standard)',
        }}
      >
        <MoreMenu
          size="sm"
          label="会话操作"
          onOpenChange={setMenuOpen}
          items={[
            { label: '重命名', icon: Pencil, onClick: () => setRenameOpen(true) },
            { type: 'divider' },
            { label: '删除会话', icon: Trash2, onClick: () => onDelete(s) },
          ]}
        />
      </span>
      <RenameDialog
        open={renameOpen}
        name={title}
        onOpenChange={setRenameOpen}
        onRename={(n) => onRename(s.id, n)}
      />
    </Stack>
  )
}

interface Props {
  collapsed: boolean
  onCollapsedChange: (c: boolean) => void
  q: string
  onQChange: (v: string) => void
  sessions: InterviewListItem[]
  pathname: string
  activeId: string | null
  onOpenSession: (id: string) => void
  onRename: (id: string, newName: string) => Promise<void>
  onDelete: (s: InterviewListItem) => void
  username: string
  onLogout: () => void
}

export default function AppSidebar({
  collapsed,
  onCollapsedChange,
  q,
  onQChange,
  sessions,
  pathname,
  activeId,
  onOpenSession,
  onRename,
  onDelete,
  username,
  onLogout,
}: Props) {
  // ---- Ctrl/Cmd+K 聚焦搜索(open-webui 同款快捷键)----
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // 过滤 + 按创建时间倒序(稳定排序,切换模块不重排)
  const sorted = useMemo(() => {
    const qq = q.trim().toLowerCase()
    let list = sessions
    if (qq) list = list.filter((s) => `${s.role}${s.level}${s.company}${s.name ?? ''}`.toLowerCase().includes(qq))
    return [...list].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
  }, [sessions, q])

  // 按日期分组:今天 / 昨天 / 近 7 天 / 近 30 天 / 更早(open-webui 同款粒度)
  const groups = useMemo(() => {
    const byLabel = new Map<string, InterviewListItem[]>()
    for (const s of sorted) {
      const diff = dayDiff(s.createdAt)
      let label: string = GROUP_ORDER[0]
      for (let i = 0; i < GROUP_MAX_DAYS.length; i++) {
        if (diff <= GROUP_MAX_DAYS[i]) {
          label = GROUP_ORDER[i]
          break
        }
      }
      const arr = byLabel.get(label) ?? []
      arr.push(s)
      byLabel.set(label, arr)
    }
    return GROUP_ORDER
      .map((label) => ({ label, items: byLabel.get(label) ?? [] }))
      .filter((g) => g.items.length > 0)
  }, [sorted])

  // 模块激活判断:精确命中或子路由前缀
  const isNavActive = (to: string) => pathname === to || pathname.startsWith(to + '/')

  return (
    <aside className="hidden shrink-0 border-r border-sidebar-border bg-sidebar md:flex">
      <SideNav
        collapsible={{ isCollapsed: collapsed, onCollapsedChange: onCollapsedChange, hasButton: false }}
        resizable={{ defaultWidth: 304, minWidth: 264, maxWidth: 480, autoSaveId: 'ia_sidebar_width' }}
        header={
          collapsed ? (
            /* 折叠态:logo 即展开按钮(点击 logo 展开侧边栏) */
            <SideNavCollapseButton
              className="flex size-9 items-center justify-center rounded-xl transition-colors hover:bg-sidebar-accent"
            >
              <SidebarLogo />
            </SideNavCollapseButton>
          ) : (
            <SideNavHeading
              heading="面试助手"
              headingHref="/interviews"
              icon={<SidebarLogo />}
              headerEndContent={<SideNavCollapseButton />}
            />
          )
        }
        topContent={
          <>
            {/* 顶部:新建面试(折叠按钮已移 logo 右侧,主题已移底部用户卡右侧) */}
            <SideNavItem label="新建面试" icon={Plus} href="/interviews?new=1" />
            {!collapsed && (
              <TextInput
                ref={searchRef}
                label="搜索会话"
                isLabelHidden
                size="sm"
                width="100%"
                value={q}
                onChange={onQChange}
                placeholder="搜索会话…"
                startIcon={Search}
                hasClear
              />
            )}
          </>
        }
        footer={
          <div style={{ position: 'relative' }}>
            {/* 滚动淡出(open-webui sidebar-bg-gradient-to-t 同款):渐变悬在滚动内容底部之上 */}
            <div
              aria-hidden
              style={{
                position: 'absolute',
                insetInline: 0,
                bottom: '100%',
                height: 'var(--spacing-10)',
                background: 'linear-gradient(to top, var(--sidebar) 12%, transparent)',
                pointerEvents: 'none',
              }}
            />
            {/* 底部:用户卡行 + 主题按钮(明暗切换在用户显示右侧);折叠态竖排:头像 / 主题
                (展开入口在顶部 logo,点击 logo 即展开) */}
            <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : ''}`}>
              <UserMenu
                username={username}
                onLogout={onLogout}
                trigger={
                  collapsed ? (
                    <button
                      aria-label="用户菜单"
                      title={username}
                      className="flex size-9 cursor-pointer items-center justify-center self-center rounded-xl transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    >
                      <UserAvatar name={username} />
                    </button>
                  ) : (
                    <button
                      aria-label="用户菜单"
                      title={username}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    >
                      <UserAvatar name={username} size="sm" />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{username}</span>
                    </button>
                  )
                }
              />
              <ThemeToggle />
            </div>
          </div>
        }
      >
        {/* 模块导航:分层入口,按 训练/准备/成长 分组;折叠态分组标题自动隐藏,只剩图标栏 */}
        {NAV_GROUPS.map((g) => (
          <SideNavSection key={g.title} title={g.title}>
            {g.items.map((n) => (
              <SideNavItem
                key={n.to}
                label={n.label}
                icon={n.icon}
                href={n.to}
                isSelected={isNavActive(n.to)}
              />
            ))}
          </SideNavSection>
        ))}

        <Divider />

        {/* 会话区:折叠态不渲染(用户要求:收缩时无会话图标入口,滚动区只剩导航) */}
        {!collapsed && (
          <SideNavSection
            title="会话"
            endContent={sessions.length > 0 ? <Badge label={sessions.length} variant="neutral" /> : undefined}
          >
            {sorted.length === 0 ? (
              <VStack gap={2} hAlign="center" style={{ paddingBlock: 'var(--spacing-8)', paddingInline: 'var(--spacing-2)' }}>
                <Icon icon={MessagesSquare} size="md" color="disabled" />
                <Text type="supporting" color="secondary" justify="center">
                  {q ? '没有匹配的会话' : '还没有会话,点「新建面试」开始'}
                </Text>
              </VStack>
            ) : (
              groups.map((g) => (
                <SideNavItem
                  key={g.label}
                  label={g.label}
                  icon={CalendarDays}
                  endContent={<Badge label={g.items.length} variant="neutral" />}
                  collapsible={{ defaultIsCollapsed: false }}
                >
                  <VStack gap={0.5}>
                    {g.items.map((s) => (
                      <ConversationRow
                        key={s.id}
                        s={s}
                        isActive={s.id === activeId}
                        onOpen={onOpenSession}
                        onRename={onRename}
                        onDelete={onDelete}
                      />
                    ))}
                  </VStack>
                </SideNavItem>
              ))
            )}
          </SideNavSection>
        )}
      </SideNav>
    </aside>
  )
}
