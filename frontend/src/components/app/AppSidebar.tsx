import { useMemo, useState } from 'react'
import {
  CalendarDays, MessagesSquare, Pencil, Plus, Search, Trash2, UserCircle,
} from 'lucide-react'
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { Divider } from '@astryxdesign/core/Divider'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Badge } from '@astryxdesign/core/Badge'
import { TextInput } from '@astryxdesign/core/TextInput'
import { HStack, Stack, VStack } from '@astryxdesign/core/Stack'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { NAV } from '@/components/app/nav'
import ThemeToggle from '@/components/app/ThemeToggle'
import UserMenu from '@/components/app/UserMenu'
import RenameDialog from '@/components/app/RenameDialog'
import type { InterviewListItem } from '@/lib/types'

// XDS(SideNav)侧边栏:
//   展开态:品牌头 → 新建面试 + 搜索(粘顶)→ 模块导航 → 分割线 → 会话分组(今天/昨天/更早,
//   可折叠,行内 StatusDot + 轮数 Badge,悬停换 MoreMenu)→ 底部账号行 + 主题/头像图标栏
//   折叠态:44px 图标栏(logo/新建/导航/分组弹出层/主题/头像),由 SideNav 内建折叠按钮控制
//   会话行在折叠态自动隐藏(无 icon 的 SideNavItem 折叠时不渲染),日期分组变 hover 弹出层

function dayKey(d: Date) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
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

// 品牌 logo:浅/深色双版本经 CSS 切换;尺寸走 token,不写死像素
function SidebarLogo() {
  const imgStyle = {
    width: 'var(--spacing-6)',
    height: 'var(--spacing-6)',
    borderRadius: 'var(--radius-element)',
  } as const
  return (
    <>
      <img src="/logo.svg" alt="面试助手" draggable={false} style={imgStyle} className="dark:hidden" />
      <img src="/logo-dark.svg" alt="" aria-hidden draggable={false} style={imgStyle} className="hidden dark:block" />
    </>
  )
}

// 单个会话行:标题截断 + 轮数 Badge + 状态点(进行中 accent 脉冲/已结束 neutral)。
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
    >
      <SideNavItem
        label={title}
        onClick={() => onOpen(s.id)}
        isSelected={isActive}
        endContent={
          <HStack gap={1.5} vAlign="center" style={{ paddingInlineEnd: 'var(--spacing-2)' }}>
            <Badge label={`${s.roundCount} 轮`} variant="neutral" />
            {!showMenu && (
              <StatusDot
                variant={inProgress ? 'accent' : 'neutral'}
                isPulsing={inProgress}
                label={inProgress ? '进行中' : '已结束'}
                tooltip={[s.role, s.level, new Date(s.createdAt).toLocaleString()].filter(Boolean).join(' · ')}
              />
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
  // 过滤 + 按创建时间倒序(稳定排序,切换模块不重排)
  const sorted = useMemo(() => {
    const qq = q.trim().toLowerCase()
    let list = sessions
    if (qq) list = list.filter((s) => `${s.role}${s.level}${s.company}${s.name ?? ''}`.toLowerCase().includes(qq))
    return [...list].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
  }, [sessions, q])

  // 按日期分组:今天 / 昨天 / 更早
  const groups = useMemo(() => {
    const byLabel = new Map<string, InterviewListItem[]>()
    for (const s of sorted) {
      const d = new Date(s.createdAt)
      const now = new Date()
      let label: string
      if (dayKey(d) === dayKey(now)) {
        label = '今天'
      } else {
        const y = new Date(now)
        y.setDate(now.getDate() - 1)
        label = dayKey(d) === dayKey(y) ? '昨天' : '更早'
      }
      const arr = byLabel.get(label) ?? []
      arr.push(s)
      byLabel.set(label, arr)
    }
    return ['今天', '昨天', '更早']
      .map((label) => ({ label, items: byLabel.get(label) ?? [] }))
      .filter((g) => g.items.length > 0)
  }, [sorted])

  // 模块激活判断:精确命中或子路由前缀
  const isNavActive = (to: string) => pathname === to || pathname.startsWith(to + '/')

  return (
    <aside className="hidden shrink-0 border-r border-sidebar-border bg-sidebar md:flex">
      <SideNav
        collapsible={{ isCollapsed: collapsed, onCollapsedChange: onCollapsedChange }}
        resizable={{ defaultWidth: 264, minWidth: 224, maxWidth: 400, autoSaveId: 'ia_sidebar_width' }}
        header={
          <SideNavHeading heading="面试助手" headingHref="/interviews" icon={<SidebarLogo />} />
        }
        topContent={
          <>
            <SideNavItem label="新建面试" icon={Plus} href="/interviews?new=1" />
            {!collapsed && (
              <TextInput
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
          <SideNavSection title="账号" isHeaderHidden>
            <SideNavItem label={username} icon={UserCircle} href="/settings" />
          </SideNavSection>
        }
        footerIcons={
          <>
            <ThemeToggle />
            <UserMenu username={username} onLogout={onLogout} />
          </>
        }
      >
        <SideNavSection title="导航" isHeaderHidden>
          {NAV.map((n) => (
            <SideNavItem
              key={n.to}
              label={n.label}
              icon={n.icon}
              href={n.to}
              isSelected={isNavActive(n.to)}
            />
          ))}
        </SideNavSection>

        <Divider />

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
      </SideNav>
    </aside>
  )
}
