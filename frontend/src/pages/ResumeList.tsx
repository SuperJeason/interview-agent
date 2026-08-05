import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Upload, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { api, ApiError } from '@/lib/api'
import type { ResumeListItem } from '@/lib/types'
import { toast } from 'sonner'

export default function ResumeList() {
  const [list, setList] = useState<ResumeListItem[]>([])
  const [text, setText] = useState('')
  const [jd, setJd] = useState('')
  const [filename, setFilename] = useState('resume.txt')
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()

  const loadList = useCallback(async () => {
    try {
      setList(await api<ResumeListItem[]>('/resumes'))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '加载失败')
    }
  }, [])

  useEffect(() => {
    loadList()
  }, [loadList])

  async function upload() {
    if (!text.trim()) {
      toast.error('请粘贴简历文本')
      return
    }
    setBusy(true)
    try {
      const d = await api<{ id: string }>('/resumes', {
        method: 'POST',
        body: { text, filename: filename || 'resume.txt', jd: jd || undefined },
      })
      toast.success('已上传,进入详情页开始诊断')
      setText('')
      setJd('')
      nav(`/resumes/${d.id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 py-4">
        <h1 className="text-lg font-semibold">简历诊断</h1>
        <p className="text-sm text-muted-foreground">上传简历 + 目标 JD,获取结构化诊断报告与改写建议</p>
      </div>
      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-4xl p-6">
          <div className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 text-base font-semibold">粘贴简历</h2>
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>文件名</Label>
                  <Input value={filename} onChange={(e) => setFilename(e.target.value)} />
                </div>
                <div className="flex items-end">
                  <Button onClick={upload} disabled={busy || !text.trim()}>
                    <Upload /> 上传并诊断
                  </Button>
                </div>
              </div>
              <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder="粘贴简历文本" />
              <div className="flex flex-col gap-1.5">
                <Label>目标 JD(可选,用于匹配度诊断)</Label>
                <Textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={3} placeholder="粘贴目标岗位 JD" />
              </div>
            </div>
          </div>

          <h2 className="mb-3 mt-6 flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <FileText className="size-4" />
            简历列表({list.length})
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {list.length === 0 && (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">还没有简历</p>
            )}
            {list.map((r) => (
              <button
                key={r.id}
                onClick={() => nav(`/resumes/${r.id}`)}
                className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/50"
              >
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold">{r.filename}</span>
                  <Badge variant="outline" className="text-[10px]">v{r.version}</Badge>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{new Date(r.createdAt).toLocaleString()}</span>
                  {r.hasReview ? <Badge className="text-[10px]">已诊断</Badge> : <Badge variant="outline" className="text-[10px]">未诊断</Badge>}
                  {r.hasJd && <span>· 含JD</span>}
                </div>
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
