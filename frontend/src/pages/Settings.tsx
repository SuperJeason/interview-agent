import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import {
  Activity, ArrowLeft, CalendarDays, ChevronRight, Database, Info, LogOut, Moon,
  Palette, RefreshCw, SlidersHorizontal, Sun, UserCircle, Monitor,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { Toolbar } from '@astryxdesign/core/Toolbar'
import { Card } from '@astryxdesign/core/Card'
import { Divider } from '@astryxdesign/core/Divider'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { List, ListItem } from '@astryxdesign/core/List'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Button } from '@astryxdesign/core/Button'
import { IconButton } from '@astryxdesign/core/IconButton'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { api, ApiError, getRefreshToken, setToken } from '@/lib/api'
import { toast } from 'sonner'
import Brand from '@/components/app/Brand'
import ThemeToggle from '@/components/app/ThemeToggle'
import UserMenu from '@/components/app/UserMenu'
import UserAvatar from '@/components/app/UserAvatar'
import {
  ROLE_OPTIONS, DEFAULT_PREFS, loadPrefs, savePrefs, USERNAME_KEY,
  type InterviewPrefs,
} from '@/lib/prefs'

// 设置页:独立于主布局的整页配置视图(仿 GitHub/Linear 设置页形态,
// 参照 settings-sidebar 模板)——进入 /settings 即独占全屏,不挂全局会话侧边栏
//   顶栏:品牌(点击返回面试)+ 主题切换 + 用户菜单(替代主布局侧栏的底部图标区)
//   桌面端:左侧 232px 导航面板(个人资料/外观/面试偏好/用量统计/关于)+ 右侧内容面板
//   移动端:导航视图 ↔ 详情视图钻取(返回按钮在 Toolbar 里)
//   分区状态由 useState 管理,切换时内容面板滚动回顶部

interface Usage {
  month: string
  calls: number
  tokensIn: number
  tokensOut: number
  providers: Record<string, number>
  kb_usage: { total_rounds: number; used_rounds: number; pct: number } | null
}

interface Me {
  id: string
  username: string
  createdAt: string
}

const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,64}$/
const APP_VERSION = '0.1.0' // 与 frontend/package.json 同步

const THEME_HINTS: Record<string, string> = {
  light: '界面将固定使用浅色外观。',
  dark: '界面将固定使用深色外观。',
  system: '界面将跟随操作系统的外观设置。',
}

type SectionId = 'profile' | 'appearance' | 'prefs' | 'usage' | 'about'

// =============================================================================
// 分区面板(每个设置分区一个 Card,内容与原先单页堆叠时一致)
// =============================================================================

function ProfileSection({
  user, username, draft, error, saving, onDraftChange, onSave,
}: {
  user: Me | null
  username: string
  draft: string
  error: string
  saving: boolean
  onDraftChange: (v: string) => void
  onSave: () => void
}) {
  return (
    <Card>
      <VStack gap={3}>
        <HStack gap={3}>
          <UserAvatar name={username} size="lg" />
          <VStack gap={0.5}>
            <Text size="lg" weight="semibold">{username}</Text>
            <Text type="supporting">管理你的账号信息</Text>
          </VStack>
        </HStack>

        <Divider />

        <HStack gap={2} vAlign="end">
          <TextInput
            label="用户名"
            value={draft}
            onChange={onDraftChange}
            width="100%"
            description="2-64 位字母、数字、._-,保存后立即生效"
            hasClear
            status={error ? { type: 'error', message: error } : undefined}
          />
          <Button
            label={saving ? '保存中…' : '保存'}
            variant="primary"
            isLoading={saving}
            onClick={onSave}
          />
        </HStack>

        <Divider />

        <MetadataList columns="multi">
          <MetadataListItem label="用户 ID" icon={<Icon icon={UserCircle} size="xsm" />}>
            <Text type="code" size="xsm">{user?.id ?? '…'}</Text>
          </MetadataListItem>
          <MetadataListItem label="注册时间" icon={<Icon icon={CalendarDays} size="xsm" />}>
            <Text size="xsm">
              {user?.createdAt ? new Date(user.createdAt).toLocaleDateString('zh-CN') : '…'}
            </Text>
          </MetadataListItem>
        </MetadataList>
      </VStack>
    </Card>
  )
}

function AppearanceSection({
  themeMode, onThemeChange,
}: {
  themeMode: string
  onThemeChange: (v: string) => void
}) {
  return (
    <Card>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}><Icon icon={Palette} size="sm" /> 外观</Heading>
          <Text type="supporting">选择界面的明暗外观</Text>
        </VStack>
        <SegmentedControl
          label="外观模式"
          value={themeMode}
          onChange={onThemeChange}
          layout="fill"
        >
          <SegmentedControlItem value="light" label="浅色" icon={<Icon icon={Sun} size="sm" />} />
          <SegmentedControlItem value="dark" label="深色" icon={<Icon icon={Moon} size="sm" />} />
          <SegmentedControlItem value="system" label="跟随系统" icon={<Icon icon={Monitor} size="sm" />} />
        </SegmentedControl>
        <Text type="supporting">{THEME_HINTS[themeMode] ?? ''}</Text>
      </VStack>
    </Card>
  )
}

function PrefsSection({
  prefs, onUpdatePrefs, onRestore,
}: {
  prefs: InterviewPrefs
  onUpdatePrefs: (patch: Partial<InterviewPrefs>) => void
  onRestore: () => void
}) {
  return (
    <Card>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}><Icon icon={SlidersHorizontal} size="sm" /> 面试偏好</Heading>
          <Text type="supporting">新建面试时自动预填以下默认值,可在弹窗中临时修改</Text>
        </VStack>

        <HStack gap={3}>
          <Selector
            label="默认岗位"
            options={ROLE_OPTIONS}
            value={prefs.role}
            onChange={(v) => onUpdatePrefs({ role: v })}
            width="100%"
          />
          <TextInput
            label="默认职级"
            value={prefs.level}
            onChange={(v) => onUpdatePrefs({ level: v })}
            width="100%"
            placeholder="如 P6"
            description="自由填写,如 P5 / P7 / 高级工程师"
          />
        </HStack>

        <Switch
          label="默认携带简历诊断"
          description="新建面试时勾选「携带简历诊断」,优先考察短板"
          value={prefs.carry}
          onChange={(c) => onUpdatePrefs({ carry: c })}
          labelPosition="start"
          labelSpacing="spread"
        />

        <HStack hAlign="end">
          <Button label="恢复默认" variant="ghost" onClick={onRestore} />
        </HStack>
      </VStack>
    </Card>
  )
}

function UsageSection({
  usage, loading, onRefresh,
}: {
  usage: Usage | null
  loading: boolean
  onRefresh: () => void
}) {
  const providerTotal = usage ? Object.values(usage.providers).reduce((a, b) => a + b, 0) : 0

  return (
    <Card>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="start">
          <VStack gap={1}>
            <Heading level={2}><Icon icon={Activity} size="sm" /> 用量统计</Heading>
            <Text type="supporting">{usage ? `${usage.month} 月度累计,每 5 分钟刷新` : '加载中…'}</Text>
          </VStack>
          <IconButton
            label="刷新用量"
            icon={<Icon icon={RefreshCw} size="sm" />}
            variant="ghost"
            tooltip="刷新用量"
            isLoading={loading}
            onClick={onRefresh}
          />
        </HStack>

        {!usage && (
          <VStack gap={2}>
            <ProgressBar isIndeterminate label="加载用量" />
            <Text type="supporting">正在拉取本月用量统计…</Text>
          </VStack>
        )}

        {usage && (
          <>
            <List hasDividers>
              <ListItem
                label="调用次数"
                endContent={<Text size="lg" weight="semibold" hasTabularNumbers>{usage.calls}</Text>}
              />
              <ListItem
                label="输入 token"
                endContent={<Text size="lg" weight="semibold" hasTabularNumbers>{usage.tokensIn.toLocaleString()}</Text>}
              />
              <ListItem
                label="输出 token"
                endContent={<Text size="lg" weight="semibold" hasTabularNumbers>{usage.tokensOut.toLocaleString()}</Text>}
              />
            </List>

            {providerTotal > 0 && (
              <>
                <Divider />
                <VStack gap={2}>
                  <Text type="label">Provider 分布</Text>
                  {Object.entries(usage.providers).map(([name, n]) => (
                    <VStack key={name} gap={1}>
                      <HStack hAlign="between">
                        <Text weight="medium">{name}</Text>
                        <Text type="supporting" hasTabularNumbers>{n} 次 · {Math.round((n / providerTotal) * 100)}%</Text>
                      </HStack>
                      <ProgressBar
                        label={`${name} 调用占比`}
                        value={n}
                        max={providerTotal}
                        isLabelHidden
                      />
                    </VStack>
                  ))}
                </VStack>
              </>
            )}

            {usage.kb_usage && (
              <>
                <Divider />
                <VStack gap={1.5}>
                  <HStack gap={1.5} vAlign="center">
                    <Icon icon={Database} size="sm" color="secondary" />
                    <Text weight="medium">知识库利用率</Text>
                  </HStack>
                  <Text type="supporting">面试轮次中实际引用背景/资料的占比</Text>
                  <ProgressBar
                    label="知识库利用率"
                    value={usage.kb_usage.pct}
                    hasValueLabel
                    formatValueLabel={(v) => `${usage.kb_usage!.used_rounds}/${usage.kb_usage!.total_rounds} 轮 · ${v}%`}
                  />
                </VStack>
              </>
            )}

            <Text type="supporting">
              LLM 网关统一计量(4.9):每次调用累计次数与 token,按 provider 分布;用量为演示数据,仅统计登录用户自身。
            </Text>
          </>
        )}
      </VStack>
    </Card>
  )
}

function AboutSection({
  health, loggingOut, onLogout,
}: {
  health: 'checking' | 'ok' | 'down'
  loggingOut: boolean
  onLogout: () => void
}) {
  return (
    <Card>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}><Icon icon={Info} size="sm" /> 关于</Heading>
          <Text type="supporting">应用信息与服务状态</Text>
        </VStack>

        <List hasDividers>
          <ListItem label="应用名称" endContent={<Text>AI 面试助手</Text>} />
          <ListItem label="版本" endContent={<Text type="code" size="xsm">v{APP_VERSION}</Text>} />
          <ListItem
            label="数据存储"
            endContent={<Text type="supporting">会话与报告存于服务端</Text>}
          />
          <ListItem
            label="服务状态"
            endContent={
              <HStack gap={1.5} vAlign="center">
                <StatusDot
                  variant={health === 'ok' ? 'success' : health === 'down' ? 'error' : 'neutral'}
                  label={health === 'ok' ? '服务正常' : health === 'down' ? '服务不可用' : '检测中'}
                  isPulsing={health === 'checking'}
                />
                <Text type="supporting">
                  {health === 'ok' ? '正常' : health === 'down' ? '不可用' : '检测中'}
                </Text>
              </HStack>
            }
          />
        </List>

        <Divider />

        <HStack hAlign="between" vAlign="center">
          <Text type="supporting">退出后需要重新登录才能继续使用</Text>
          <Button
            label={loggingOut ? '退出中…' : '退出登录'}
            variant="destructive"
            icon={<Icon icon={LogOut} size="sm" />}
            isLoading={loggingOut}
            onClick={onLogout}
          />
        </HStack>
      </VStack>
    </Card>
  )
}

// =============================================================================
// 页面:Layout 壳 + 分区导航
// =============================================================================

export default function Settings() {
  const nav = useNavigate()

  // ---- 响应式:桌面端双栏,移动端钻取 ----
  const isNarrow = useMediaQuery('(max-width: 767px)')
  const [activeId, setActiveId] = useState<SectionId>('profile')
  const [mobileView, setMobileView] = useState<'nav' | 'detail'>('nav')
  // 切换分区时内容面板回到顶部
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [activeId])

  // ---- 外观(浅色/深色/跟随系统) ----
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const themeMode = mounted ? (theme ?? 'system') : 'system'

  // ---- 个人资料 ----
  const [user, setUser] = useState<Me | null>(null)
  const [usernameDraft, setUsernameDraft] = useState('')
  const [usernameError, setUsernameError] = useState('')
  const [savingUsername, setSavingUsername] = useState(false)

  useEffect(() => {
    api<Me>('/auth/me')
      .then((me) => {
        setUser(me)
        setUsernameDraft(me.username)
        localStorage.setItem(USERNAME_KEY, me.username)
      })
      .catch(() => {
        // 会话可能刚过期,回退到本地缓存的用户名
        const cached = localStorage.getItem(USERNAME_KEY)
        if (cached) setUsernameDraft(cached)
      })
  }, [])

  const username = user?.username ?? localStorage.getItem(USERNAME_KEY) ?? '…'

  async function saveUsername() {
    const name = usernameDraft.trim()
    if (!USERNAME_RE.test(name)) {
      setUsernameError('2-64 位,仅限字母、数字、._-')
      return
    }
    if (name === user?.username) return
    setSavingUsername(true)
    try {
      const updated = await api<Me>('/auth/me', {
        method: 'PATCH',
        body: { username: name },
      })
      setUser((u) => (u ? { ...u, username: updated.username } : u))
      localStorage.setItem(USERNAME_KEY, updated.username)
      toast.success('用户名已更新')
    } catch (e) {
      setUsernameError(e instanceof ApiError ? e.message : '保存失败,请重试')
    } finally {
      setSavingUsername(false)
    }
  }

  // ---- 面试偏好(本地持久化,新建面试时预填) ----
  const [prefs, setPrefs] = useState<InterviewPrefs>(loadPrefs)
  function updatePrefs(patch: Partial<InterviewPrefs>) {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      savePrefs(next)
      return next
    })
  }
  function restoreDefaultPrefs() {
    setPrefs({ ...DEFAULT_PREFS })
    savePrefs({ ...DEFAULT_PREFS })
    toast.success('已恢复默认偏好')
  }

  // ---- 用量统计(4.9) ----
  const [usage, setUsage] = useState<Usage | null>(null)
  const [usageLoading, setUsageLoading] = useState(true)

  const load = useCallback(async () => {
    setUsageLoading(true)
    try {
      setUsage(await api<Usage>('/me/usage'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载用量失败')
    } finally {
      setUsageLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // ---- 服务状态(/healthz) ----
  const [health, setHealth] = useState<'checking' | 'ok' | 'down'>('checking')
  useEffect(() => {
    fetch('/healthz')
      .then((r) => setHealth(r.ok ? 'ok' : 'down'))
      .catch(() => setHealth('down'))
  }, [])

  // ---- 退出登录(与 Layout 同流程:吊销 refresh token 后清本地会话) ----
  const [loggingOut, setLoggingOut] = useState(false)
  async function logout() {
    if (loggingOut) return
    setLoggingOut(true)
    const rt = getRefreshToken()
    try {
      if (rt) await api('/auth/logout', { method: 'POST', body: { refreshToken: rt } })
    } catch {
      /* token 可能已失效,本地清理照常 */
    }
    setToken(null)
    localStorage.removeItem(USERNAME_KEY)
    nav('/login')
  }

  // ---- 分区导航定义 ----
  const sections: Record<SectionId, { label: string; icon: typeof UserCircle; node: ReactNode }> = {
    profile: {
      label: '个人资料',
      icon: UserCircle,
      node: (
        <ProfileSection
          user={user}
          username={username}
          draft={usernameDraft}
          error={usernameError}
          saving={savingUsername}
          onDraftChange={(v) => {
            setUsernameDraft(v)
            if (usernameError) setUsernameError('')
          }}
          onSave={saveUsername}
        />
      ),
    },
    appearance: {
      label: '外观',
      icon: Palette,
      node: <AppearanceSection themeMode={themeMode} onThemeChange={(v) => setTheme(v)} />,
    },
    prefs: {
      label: '面试偏好',
      icon: SlidersHorizontal,
      node: <PrefsSection prefs={prefs} onUpdatePrefs={updatePrefs} onRestore={restoreDefaultPrefs} />,
    },
    usage: {
      label: '用量统计',
      icon: Activity,
      node: <UsageSection usage={usage} loading={usageLoading} onRefresh={load} />,
    },
    about: {
      label: '关于',
      icon: Info,
      node: <AboutSection health={health} loggingOut={loggingOut} onLogout={logout} />,
    },
  }

  const SECTION_TITLES: Record<SectionId, string> = {
    profile: '个人资料',
    appearance: '外观',
    prefs: '面试偏好',
    usage: '用量统计',
    about: '关于',
  }

  const selectSection = (id: SectionId) => {
    setActiveId(id)
    setMobileView('detail')
  }

  const navList = (
    <VStack
      gap={4}
      style={{ paddingBlock: 'var(--spacing-4)', paddingInline: 'var(--spacing-3)' }}
    >
      <Heading level={3} style={{ marginInline: 'var(--spacing-4)' }}>设置</Heading>
      <List density="spacious">
        {(Object.keys(sections) as SectionId[]).map((id) => {
          const s = sections[id]
          const isActive = !isNarrow && activeId === id
          return (
            <ListItem
              key={id}
              label={s.label}
              startContent={<Icon icon={s.icon} size="sm" color={isActive ? 'primary' : 'secondary'} />}
              endContent={
                isNarrow ? (
                  <Icon icon={ChevronRight} size="sm" color="secondary" />
                ) : undefined
              }
              isSelected={isActive}
              onClick={() => selectSection(id)}
            />
          )
        })}
      </List>
    </VStack>
  )

  // 独立设置页顶栏:品牌点击返回面试(移动端加返回箭头),右侧主题 + 用户菜单
  const topBar = (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 bg-background/80 px-3 backdrop-blur-sm md:px-4">
      <NavLink
        to="/interviews"
        aria-label="返回面试助手"
        title="返回面试助手"
        className="flex min-w-0 items-center gap-1.5 rounded-lg py-1 pr-2 transition-colors hover:bg-muted"
      >
        <ArrowLeft className="size-4 shrink-0 md:hidden" />
        <Brand compact />
      </NavLink>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <ThemeToggle />
        <UserMenu username={username} onLogout={logout} />
      </div>
    </header>
  )

  // 移动端:导航视图(全宽列表,无侧栏)
  if (isNarrow && mobileView === 'nav') {
    return (
      <div className="flex h-full flex-col">
        {topBar}
        <div className="min-h-0 flex-1">
          <Layout height="fill" content={<LayoutContent padding={2}>{navList}</LayoutContent>} />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      {topBar}
      <div className="min-h-0 flex-1">
        <Layout
          height="fill"
          start={
            isNarrow ? undefined : (
              <LayoutPanel hasDivider padding={0} width={232} label="设置分区">
                {navList}
              </LayoutPanel>
            )
          }
          content={
            <LayoutContent ref={contentRef} padding={4}>
              {/* 移动端详情视图:返回按钮 + 分区标题(桌面端分区内容自带标题,不重复) */}
              {isNarrow && (
                <Toolbar
                  label={`返回设置 — ${SECTION_TITLES[activeId]}`}
                  gap={2}
                  startContent={
                    <>
                      <Button
                        label="返回设置"
                        variant="ghost"
                        size="sm"
                        isIconOnly
                        icon={<Icon icon={ArrowLeft} size="sm" />}
                        onClick={() => setMobileView('nav')}
                      />
                      <Heading level={2}>{SECTION_TITLES[activeId]}</Heading>
                    </>
                  }
                />
              )}
              <VStack gap={4} width="100%" maxWidth={640}>
                {sections[activeId].node}
              </VStack>
            </LayoutContent>
          }
        />
      </div>
    </div>
  )
}
