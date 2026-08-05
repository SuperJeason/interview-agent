import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { api, ApiError } from '@/lib/api'
import type { InterviewListItem, ResumeListItem } from '@/lib/types'
import { toast } from 'sonner'

export default function InterviewList() {
  const [list, setList] = useState<InterviewListItem[]>([])
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [resumes, setResumes] = useState<ResumeListItem[]>([])
  const nav = useNavigate()

  // 表单
  const [fRole, setFRole] = useState('backend')
  const [fLevel, setFLevel] = useState('P6')
  const [fCompany, setFCompany] = useState('')
  const [fJd, setFJd] = useState('')
  const [fResume, setFResume] = useState('')
  const [fCarry, setFCarry] = useState(false)

  const loadList = useCallback(async () => {
    try {
      setList(await api<InterviewListItem[]>('/interviews'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载列表失败')
    }
  }, [])

  useEffect(() => {
    loadList()
    api<ResumeListItem[]>('/resumes').then(setResumes).catch(() => {})
  }, [loadList])

  async function create() {
    setCreating(true)
    try {
      const d = await api<{ id: string }>('/interviews', {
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
      toast.success('面试已创建,评分卡已按岗位定制')
      nav(`/interviews/${d.id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '创建失败')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <div>
          <h1 className="text-lg font-semibold">模拟面试</h1>
          <p className="text-sm text-muted-foreground">选择一场面试继续,或新建一场</p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus /> 新建面试
        </Button>
      </div>
      <ScrollArea className="flex-1">
        <div className="grid grid-cols-1 gap-3 p-6 md:grid-cols-2 xl:grid-cols-3">
          {list.length === 0 && (
            <p className="col-span-full py-16 text-center text-sm text-muted-foreground">
              还没有面试。点右上角"新建面试"开始第一场陪练。
            </p>
          )}
          {list.map((iv) => (
            <button
              key={iv.id}
              onClick={() => nav(`/interviews/${iv.id}`)}
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/50"
            >
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{iv.role || '未知岗位'}</span>
                <span className="text-xs text-muted-foreground">{iv.level}</span>
                <Badge variant={iv.status === 'finished' ? 'secondary' : 'default'} className="ml-auto">
                  {iv.status === 'finished' ? '已结束' : '进行中'}
                </Badge>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{iv.roundCount} 轮</span>
                {iv.company && <span>· {iv.company}</span>}
              </div>
              <span className="text-xs text-muted-foreground">{new Date(iv.createdAt).toLocaleString()}</span>
            </button>
          ))}
        </div>
      </ScrollArea>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建面试</DialogTitle>
            <DialogDescription>评分卡按岗位 + JD 定制,可携带简历与诊断结果</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label>岗位</Label>
                <select value={fRole} onChange={(e) => setFRole(e.target.value)} className="rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <option value="backend">后端 backend</option>
                  <option value="frontend">前端 frontend</option>
                  <option value="algo">算法 algo</option>
                  <option value="product">产品 product</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>职级</Label>
                <Input value={fLevel} onChange={(e) => setFLevel(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>公司(可选)</Label>
              <Input value={fCompany} onChange={(e) => setFCompany(e.target.value)} placeholder="如:字节跳动" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>JD(可选,影响评分卡与出题)</Label>
              <Textarea value={fJd} onChange={(e) => setFJd(e.target.value)} rows={4} placeholder="粘贴目标岗位 JD" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>简历(可选,追问素材)</Label>
              <select value={fResume} onChange={(e) => setFResume(e.target.value)} className="rounded-md border border-input bg-background px-3 py-2 text-sm">
                <option value="">不使用简历</option>
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.filename} v{r.version}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={fCarry} onChange={(e) => setFCarry(e.target.checked)} />
              携带简历诊断(优先考察短板)
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={create} disabled={creating}>{creating ? '生成评分卡中…' : '开始面试'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
