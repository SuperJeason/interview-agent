import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Sparkles, Server, MonitorSmartphone, Braces, Lightbulb } from 'lucide-react'
// XDS 着陆页组件(ai-chat-landing 模板骨架:问候 → 大输入框 → 岗位分类 → 建议卡片)
import { VStack, HStack } from '@astryxdesign/core/Stack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { Icon } from '@astryxdesign/core/Icon'
import { ChatComposer } from '@astryxdesign/core/Chat'
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton'
import { Grid } from '@astryxdesign/core/Grid'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { api, ApiError } from '@/lib/api'
import { ROLE_OPTIONS, loadPrefs } from '@/lib/prefs'
import type { InterviewListItem, InterviewState, ResumeListItem } from '@/lib/types'
import { toast } from 'sonner'

// =============================================================================
// 着陆页内容(ai-chat-landing 模板适配面试域)
// =============================================================================

// 岗位分类:与创建弹窗 ROLE_OPTIONS 的 value 对齐,点击切换下方建议卡片
const CATEGORIES = [
  { key: 'backend', label: '后端', icon: Server },
  { key: 'frontend', label: '前端', icon: MonitorSmartphone },
  { key: 'algo', label: '算法', icon: Braces },
  { key: 'product', label: '产品', icon: Lightbulb },
] as const

type RoleKey = (typeof CATEGORIES)[number]['key']

// 每个岗位两张场景卡:点击预填创建弹窗(岗位/职级/JD),可改后再创建
const SUGGESTIONS: Record<RoleKey, Array<{ title: string; desc: string; preset: { role: string; level: string; jd: string } }>> = {
  backend: [
    {
      title: '后端 P6 模拟面试',
      desc: '项目深挖 + 系统设计,逐题追问',
      preset: { role: 'backend', level: 'P6', jd: '重点考察项目深挖、系统设计、分布式基础' },
    },
    {
      title: '后端八股热身',
      desc: '缓存 / 消息队列 / 数据库高频题',
      preset: { role: 'backend', level: 'P5', jd: '高频基础题热身:缓存、消息队列、数据库' },
    },
  ],
  frontend: [
    {
      title: '前端 P6 模拟面试',
      desc: '框架原理 + 性能优化 + 项目深挖',
      preset: { role: 'frontend', level: 'P6', jd: '重点考察 React 原理、性能优化、项目深挖' },
    },
    {
      title: '前端手写题专场',
      desc: '防抖节流 / Promise / 组件封装',
      preset: { role: 'frontend', level: 'P5', jd: '手写题专场:防抖节流、Promise、组件封装' },
    },
  ],
  algo: [
    {
      title: '算法突击',
      desc: '高频 LeetCode 思路讲解 + 手撕',
      preset: { role: 'algo', level: 'P5', jd: '高频 LeetCode 题,先讲思路再手撕' },
    },
    {
      title: '系统设计入门',
      desc: '高并发场景逐步推导架构',
      preset: { role: 'algo', level: 'P6', jd: '系统设计入门:高并发场景逐步推导' },
    },
  ],
  product: [
    {
      title: '产品 Case 面',
      desc: '需求分析 + 数据 sense + 项目复盘',
      preset: { role: 'product', level: 'P6', jd: '重点考察需求分析、数据 sense、项目复盘' },
    },
    {
      title: '产品策略深挖',
      desc: '商业化 / 增长 / 优先级权衡',
      preset: { role: 'product', level: 'P7', jd: '策略深挖:商业化、增长、优先级权衡' },
    },
  ],
}

// 自由输入 → 创建参数:关键词猜岗位/职级,整句作为 JD 上下文(弹窗内可改,猜错无副作用)
function parseIntent(text: string, fallback: { role: string; level: string }): { role: string; level: string; jd: string } {
  const t = text.toLowerCase()
  let role = fallback.role
  if (/前端|frontend|fe\b/.test(t)) role = 'frontend'
  else if (/算法|algo|leetcode|手撕/.test(t)) role = 'algo'
  else if (/产品|product|\bpm\b/.test(t)) role = 'product'
  else if (/后端|backend|服务端|\bjava\b|\bgo\b|golang/.test(t)) role = 'backend'

  let level = fallback.level
  const code = t.match(/[ptl]\d{1,2}/)
  if (code) level = code[0].toUpperCase()
  else if (/资深|专家/.test(t)) level = 'P8'
  else if (/高级/.test(t)) level = 'P7'
  else if (/中级/.test(t)) level = 'P6'
  else if (/初级/.test(t)) level = 'P5'

  return { role, level, jd: text.length >= 10 ? text : '' }
}

// 会话入口页:有会话 → 直达最近一场(侧边栏承担列表);无会话 → 引导新建。
// ?new=1(侧边栏「新建面试」)→ 打开创建弹窗。
export default function InterviewList() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [resumes, setResumes] = useState<ResumeListItem[]>([])
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()

  // 表单(默认值来自设置页的「面试偏好」,可临时修改)
  const [prefs] = useState(loadPrefs)
  const [fRole, setFRole] = useState(prefs.role)
  const [fLevel, setFLevel] = useState(prefs.level)
  const [fCompany, setFCompany] = useState('')
  const [fJd, setFJd] = useState('')
  const [fResume, setFResume] = useState('')
  const [fCarry, setFCarry] = useState(prefs.carry)
  const didRedirectRef = useRef(false) // 直达最近一场只执行一次(入口行为);防创建成功后抢跳

  // 着陆页:输入框受控值 + 岗位分类(选择后显示该岗位的建议卡片)
  const [prompt, setPrompt] = useState('')
  const [category, setCategory] = useState<string | null>(null)

  // 自由输入提交:解析岗位/职级 → 预填创建弹窗(保留简历/携带诊断等选项,可改后创建)
  function handleSubmit(raw: string) {
    const text = raw.trim()
    if (!text) return
    const parsed = parseIntent(text, { role: prefs.role, level: prefs.level })
    setFRole(parsed.role)
    setFLevel(parsed.level)
    setFJd(parsed.jd)
    setPrompt('')
    setOpen(true)
  }

  // 建议卡片点击:直接用场景预设预填弹窗
  function applyPreset(preset: { role: string; level: string; jd: string }) {
    setFRole(preset.role)
    setFLevel(preset.level)
    setFJd(preset.jd)
    setOpen(true)
  }

  const load = useCallback(async () => {
    try {
      setList(await api<InterviewListItem[]>('/interviews'))
    } catch {
      /* 静默 */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    api<ResumeListItem[]>('/resumes').then(setResumes).catch(() => {})
  }, [load])

  // ?new=1 → 打开创建弹窗(不重定向)。
  // 同时钉死 didRedirectRef:入口直达已被「新建流程」让位,创建成功/取消后都不再抢跳。
  useEffect(() => {
    if (params.get('new') === '1') {
      didRedirectRef.current = true
      setOpen(true)
      setParams({}, { replace: true })
    }
  }, [params, setParams])

  // 有会话且未在新建流程 → 直达最近一场(进行中优先)。仅入口时执行一次:
  // 创建/返回等后续 open 变化不得抢跳(否则会顶掉新建会话的跳转)
  useEffect(() => {
    if (didRedirectRef.current) return
    if (loading || open) return
    if (list.length === 0) return
    didRedirectRef.current = true
    const target = list.find((s) => s.status === 'in_progress') ?? list[0]!
    nav(`/interviews/${target.id}`, { replace: true })
  }, [loading, list, open, nav])

  async function create() {
    setCreating(true)
    didRedirectRef.current = true // 新建流程接管跳转:入口直达从此失效(防 setOpen(false) 后抢跳到最近会话)
    try {
      const d = await api<{ id: string; state: InterviewState }>('/interviews', {
        method: 'POST',
        body: {
          role: fRole,
          level: fLevel,
          company: fCompany || undefined,
          jd: fJd || undefined,
          resume_id: fResume || undefined,
          carry_review: fCarry,
        },
      })
      setOpen(false)
      toast.success('面试已创建,评分卡定制中')
      // 侧边栏乐观插入新会话(避免跳转后列表刷新延迟,造成「会话才产生」的错觉)
      window.dispatchEvent(
        new CustomEvent('interview:created', {
          detail: {
            id: d.id,
            role: fRole,
            level: fLevel,
            company: fCompany || '',
            status: 'in_progress',
            roundCount: 1,
            createdAt: new Date().toISOString(),
          },
        }),
      )
      // 创建响应自带完整首题 state:随路由带过去预填渲染,跳转即见首题,免二次请求空窗
      nav(`/interviews/${d.id}`, { state: { initial: d.state } })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '创建失败')
    } finally {
      setCreating(false)
    }
  }

  // 引导页(无会话或新建流程中):ai-chat-landing 形态——问候 → 大输入框 → 岗位分类 → 建议卡片
  const name = localStorage.getItem('ia_username')?.trim()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-10 overflow-y-auto px-6 py-10">
      <VStack gap={2} hAlign="center">
        <HStack gap={2} vAlign="center">
          <Icon icon={Sparkles} size="md" color="accent" />
          <Text type="large" as="h2">{name ? `Hi, ${name}` : '你好'}</Text>
        </HStack>
        <Text type="display-2" as="h1" justify="center">今天想练什么?</Text>
        <Text type="supporting" color="secondary" justify="center" style={{ maxWidth: 480 }}>
          AI 面试官按岗位与 JD 定制评分卡,一题一题追问,结束后生成复盘报告。
        </Text>
      </VStack>

      {/* 大输入框:直接描述目标岗位,提交后预填创建弹窗 */}
      <div style={{ width: '100%', maxWidth: 680 }}>
        <ChatComposer
          value={prompt}
          onChange={setPrompt}
          onSubmit={handleSubmit}
          placeholder="如:帮我模拟一场后端 P6 面试"
        />
      </div>

      {/* 岗位分类 + 建议卡片:点击卡片预填创建弹窗 */}
      <VStack gap={5} hAlign="center" style={{ width: '100%', maxWidth: 680 }}>
        <ToggleButtonGroup label="面试方向" value={category} onChange={setCategory} size="lg">
          {CATEGORIES.map((c) => (
            <ToggleButton key={c.key} value={c.key} label={c.label} icon={<Icon icon={c.icon} size="sm" />} />
          ))}
        </ToggleButtonGroup>

        {category && (
          <Grid columns={{ minWidth: 280 }} gap={3} style={{ width: '100%' }}>
            {SUGGESTIONS[category as RoleKey].map((s) => (
              <ClickableCard
                key={s.title}
                label={s.title}
                variant="muted"
                padding={3}
                onClick={() => applyPreset(s.preset)}
              >
                <VStack gap={0.5}>
                  <Heading level={4}>{s.title}</Heading>
                  <Text type="body" color="secondary" size="xsm">{s.desc}</Text>
                </VStack>
              </ClickableCard>
            ))}
          </Grid>
        )}
      </VStack>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-xl">
          <DialogHeader>
            <DialogTitle className="tracking-tight">新建面试</DialogTitle>
            <DialogDescription>评分卡按岗位 + JD 定制,可携带简历与诊断结果</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label className="text-[13px]">岗位</Label>
                <Select value={fRole} onValueChange={setFRole}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_OPTIONS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label className="text-[13px]">职级</Label>
                <Input value={fLevel} onChange={(e) => setFLevel(e.target.value)} className="h-9 rounded-lg" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-[13px]">公司(可选)</Label>
              <Input value={fCompany} onChange={(e) => setFCompany(e.target.value)} placeholder="如:字节跳动" className="h-9 rounded-lg" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-[13px]">JD(可选,影响评分卡与出题)</Label>
              <Textarea value={fJd} onChange={(e) => setFJd(e.target.value)} rows={4} placeholder="粘贴目标岗位 JD" className="rounded-lg" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-[13px]">简历(可选,追问素材)</Label>
              <Select value={fResume || 'none'} onValueChange={(v) => setFResume(v === 'none' ? '' : v)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="不使用简历" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不使用简历</SelectItem>
                  {resumes.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.filename} v{r.version}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox checked={fCarry} onCheckedChange={(c) => setFCarry(!!c)} />
              携带简历诊断(优先考察短板)
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} className="rounded-lg">取消</Button>
            <Button onClick={create} disabled={creating} className="btn-seal rounded-lg bg-primary hover:bg-primary/90">
              {creating ? '创建中…' : '开始面试'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
