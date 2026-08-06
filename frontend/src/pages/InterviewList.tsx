import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, MessagesSquare, FileText, History, ArrowRight } from 'lucide-react'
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
import type { InterviewListItem, InterviewState, ResumeListItem } from '@/lib/types'
import { toast } from 'sonner'
import Brand from '@/components/app/Brand'

const ROLE_OPTIONS = [
  { value: 'backend', label: '后端 backend' },
  { value: 'frontend', label: '前端 frontend' },
  { value: 'algo', label: '算法 algo' },
  { value: 'product', label: '产品 product' },
]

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

  // 表单
  const [fRole, setFRole] = useState('backend')
  const [fLevel, setFLevel] = useState('P6')
  const [fCompany, setFCompany] = useState('')
  const [fJd, setFJd] = useState('')
  const [fResume, setFResume] = useState('')
  const [fCarry, setFCarry] = useState(false)
  const didRedirectRef = useRef(false) // 直达最近一场只执行一次(入口行为);防创建成功后抢跳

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

  // 引导页(无会话或新建流程中)
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <Brand showText={false} className="scale-125" />
        <div>
          <h1 className="font-display text-[26px] font-semibold tracking-tight">开始你的面试练习</h1>
          <p className="mt-2 max-w-md text-[13px] leading-relaxed text-muted-foreground">
            AI 面试官按岗位与 JD 定制评分卡,一题一题追问,结束后生成复盘报告。
            左侧「会话」列表可随时回到任意一场。
          </p>
        </div>
        <Button size="lg" className="btn-seal rounded-xl bg-primary px-5 font-semibold hover:bg-primary/90" onClick={() => setOpen(true)}>
          <Plus className="size-4" strokeWidth={2.5} />
          新建面试
        </Button>
      </div>

      <div className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { icon: MessagesSquare, title: '模拟面试', desc: '按 JD 出题,逐题追问', to: '/interviews' },
          { icon: FileText, title: '简历诊断', desc: '逐条审查与改写建议', to: '/resumes' },
          { icon: History, title: '历史报告', desc: '复盘报告随时回看', to: '/history' },
        ].map((f) => (
          <button
            key={f.to}
            onClick={() => nav(f.to)}
            className="paper-card paper-card-hover group flex flex-col gap-2.5 rounded-xl p-4 text-left"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <f.icon className="size-4" />
            </span>
            <span className="text-sm font-semibold">{f.title}</span>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              {f.desc}
              <ArrowRight className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />
            </span>
          </button>
        ))}
      </div>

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
