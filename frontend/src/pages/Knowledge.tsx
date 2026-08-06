import { useCallback, useEffect, useState } from 'react'
import { BookOpen, Eye, FileText, FileUp, RefreshCw, RotateCcw, Search, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, apiForm, ApiError } from '@/lib/api'
import type { KnowledgeDoc, KnowledgeDocDetail, KnowledgeSearchHit, KnowledgeSourceType } from '@/lib/types'
import PageHeader from '@/components/app/PageHeader'
import ConfirmDialog from '@/components/app/ConfirmDialog'
import EmptyState from '@/components/app/EmptyState'
import { cn } from '@/lib/utils'

const SOURCE_TYPES: Array<{ value: KnowledgeSourceType; label: string; hint: string }> = [
  { value: 'company', label: '公司背景', hint: '目标公司技术栈/团队/产品' },
  { value: 'jd', label: '职位描述', hint: '意向岗位 JD' },
  { value: 'tech', label: '技术笔记', hint: '知识点/面经/文章' },
  { value: 'notes', label: '个人笔记', hint: '项目细节/个人沉淀' },
]

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

export default function Knowledge() {
  // ---- 文档列表 ----
  const [docs, setDocs] = useState<KnowledgeDoc[]>([])
  const [loading, setLoading] = useState(true)

  // ---- 上传表单 ----
  const [mode, setMode] = useState<'text' | 'file'>('text')
  const [title, setTitle] = useState('')
  const [sourceType, setSourceType] = useState<KnowledgeSourceType>('company')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  // ---- 删除 / 重嵌入 -------
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeDoc | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [reembedId, setReembedId] = useState<string | null>(null)

  // ---- 查看原文 / 分块 ----
  const [viewDoc, setViewDoc] = useState<KnowledgeDocDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  // ---- 检索测试 ----
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeSearchHit[]>([])
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)

  const load = useCallback(async () => {
    try {
      setDocs(await api<KnowledgeDoc[]>('/knowledge'))
    } catch (e) {
      toast.error(errMsg(e, '加载知识库失败'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // 有文档在异步向量化时,轮询刷新直到全部完成
  const hasPending = docs.some((d) => d.chunkCount > 0 && d.embeddedCount < d.chunkCount)
  useEffect(() => {
    if (!hasPending) return
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [hasPending, load])

  // ---- 上传 ----
  async function submitUpload() {
    if (!title.trim()) return toast.error('请填写文档标题')
    if (mode === 'text' && !text.trim()) return toast.error('请粘贴文档内容')
    if (mode === 'file' && !file) return toast.error('请选择文件')
    setUploading(true)
    try {
      if (mode === 'text') {
        await api('/knowledge', {
          method: 'POST',
          body: { title: title.trim(), source_type: sourceType, text },
        })
      } else {
        const fd = new FormData()
        fd.append('title', title.trim())
        fd.append('source_type', sourceType)
        fd.append('file', file!)
        await apiForm('/knowledge', fd)
      }
      toast.success('已上传,分块向量化后台进行中')
      setTitle('')
      setText('')
      setFile(null)
      await load()
    } catch (e) {
      toast.error(errMsg(e, '上传失败'))
    } finally {
      setUploading(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await api(`/knowledge/${deleteTarget.id}`, { method: 'DELETE' })
      toast.success('已删除')
      setDeleteTarget(null)
      await load()
    } catch (e) {
      toast.error(errMsg(e, '删除失败'))
    } finally {
      setDeleting(false)
    }
  }

  async function viewDetail(d: KnowledgeDoc) {
    setLoadingDetail(true)
    setViewDoc({ ...d, rawText: '', chunks: [] })
    try {
      setViewDoc(await api<KnowledgeDocDetail>(`/knowledge/${d.id}`))
    } catch (e) {
      toast.error(errMsg(e, '加载详情失败'))
      setViewDoc(null)
    } finally {
      setLoadingDetail(false)
    }
  }

  async function reembed(d: KnowledgeDoc) {
    setReembedId(d.id)
    try {
      await api(`/knowledge/${d.id}/reembed`, { method: 'POST' })
      toast.success('已重新入队,向量化后台进行中')
      await load()
    } catch (e) {
      toast.error(errMsg(e, '重试失败'))
    } finally {
      setReembedId(null)
    }
  }

  // ---- 检索测试 ----
  async function runSearch() {
    const q = query.trim()
    if (!q) return
    setSearching(true)
    try {
      const r = await api<{ count: number; hits: KnowledgeSearchHit[] }>('/knowledge/search', {
        method: 'POST',
        body: { query: q, top_k: 5 },
      })
      setHits(r.hits)
      setSearched(true)
    } catch (e) {
      toast.error(errMsg(e, '检索失败'))
    } finally {
      setSearching(false)
    }
  }

  function statusOf(d: KnowledgeDoc) {
    if (d.chunkCount === 0) return { label: '空', cls: 'bg-muted text-muted-foreground', pending: false }
    if (d.embeddedCount >= d.chunkCount)
      return { label: '已嵌入', cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', pending: false }
    if (d.embeddedCount === 0)
      return { label: '未嵌入', cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400', pending: false }
    return { label: `嵌入中 ${d.embeddedCount}/${d.chunkCount}`, cls: 'bg-sky-500/10 text-sky-600 dark:text-sky-400', pending: true }
  }

  const typeLabel = (t: KnowledgeSourceType) => SOURCE_TYPES.find((s) => s.value === t)?.label ?? t

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="知识库"
        desc="面试官背景知识:公司 / JD / 技术笔记。上传后自动分块向量化,面试时按需检索引用"
      >
        <Button variant="outline" size="sm" onClick={load} className="rounded-lg">
          <RefreshCw className={cn('size-3.5', hasPending && 'animate-spin')} />
          刷新
        </Button>
      </PageHeader>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
          {/* ---------- 上传 ---------- */}
          <div className="paper-card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Upload className="size-4 text-primary" />
              上传文档
            </h3>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="文档标题,如:字节跳动 技术栈"
                className="flex-1 rounded-lg"
              />
              <Select value={sourceType} onValueChange={(v) => setSourceType(v as KnowledgeSourceType)}>
                <SelectTrigger className="w-full rounded-lg sm:w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SOURCE_TYPES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {SOURCE_TYPES.find((s) => s.value === sourceType)?.hint}
            </p>

            <Tabs value={mode} onValueChange={(v) => setMode(v as 'text' | 'file')} className="mt-3">
              <TabsList className="rounded-lg">
                <TabsTrigger value="text" className="rounded-md">
                  <FileText className="size-3.5" /> 粘贴文本
                </TabsTrigger>
                <TabsTrigger value="file" className="rounded-md">
                  <FileUp className="size-3.5" /> 上传文件
                </TabsTrigger>
              </TabsList>

              <TabsContent value="text" className="mt-3">
                <Textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={'粘贴全文(Markdown 标题会自动分块,如:\n\n# Redis 持久化\nRDB 与 AOF 的区别…'}
                  className="min-h-36 rounded-lg font-mono text-[12.5px] leading-relaxed"
                />
              </TabsContent>

              <TabsContent value="file" className="mt-3">
                <label
                  htmlFor="kb-file"
                  className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-background/50 px-4 text-center transition-colors hover:border-primary/40 hover:bg-primary/[0.03]"
                >
                  <FileUp className="size-5 text-muted-foreground" />
                  <span className="text-[13px] font-medium">{file ? file.name : '点击选择文件'}</span>
                  <span className="text-[11px] text-muted-foreground">支持 .md / .txt / .pdf(PDF 自动提取文本)</span>
                </label>
                <input
                  id="kb-file"
                  type="file"
                  accept=".md,.txt,.pdf,text/plain,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null
                    setFile(f)
                    if (f && !title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ''))
                  }}
                />
              </TabsContent>
            </Tabs>

            <div className="mt-4 flex justify-end">
              <Button onClick={submitUpload} disabled={uploading} className="rounded-lg">
                {uploading ? (
                  <>
                    <RefreshCw className="size-4 animate-spin" /> 上传中…
                  </>
                ) : (
                  <>
                    <Upload className="size-4" /> 上传并向量化
                  </>
                )}
              </Button>
            </div>
          </div>

          {/* ---------- 文档列表 ---------- */}
          <div className="paper-card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="size-4 text-primary" />
              我的文档
              {docs.length > 0 && (
                <Badge variant="outline" className="ml-auto text-[10px]">
                  {docs.length} 篇
                </Badge>
              )}
            </h3>

            {loading && (
              <div className="flex flex-col gap-2">
                {[0, 1].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-xl bg-muted/60" />
                ))}
              </div>
            )}

            {!loading && docs.length === 0 && (
              <EmptyState
                icon={BookOpen}
                title="还没有知识文档"
                desc="上传公司背景、JD 或技术笔记,面试官会在会话初始化与每轮追问时检索引用它们"
              />
            )}

            {!loading && docs.length > 0 && (
              <div className="flex flex-col gap-2">
                {docs.map((d) => {
                  const st = statusOf(d)
                  return (
                    <div
                      key={d.id}
                      className="group flex items-center gap-3 rounded-xl border border-border/80 bg-background/50 p-3.5 transition-colors hover:border-primary/25"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-semibold">{d.title}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {typeLabel(d.sourceType)}
                          </Badge>
                          <span className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-medium', st.cls)}>{st.label}</span>
                        </div>
                        <p className="tnum mt-1 truncate text-[11px] text-muted-foreground">
                          {d.chunkCount} 块 · {new Date(d.createdAt).toLocaleString()}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="查看原文"
                          onClick={() => viewDetail(d)}
                          className="size-8 rounded-lg text-muted-foreground hover:text-primary"
                        >
                          <Eye className="size-3.5" />
                        </Button>
                        {st.pending && (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="重新入队向量化"
                            onClick={() => reembed(d)}
                            disabled={reembedId === d.id}
                            className="size-8 rounded-lg text-muted-foreground hover:text-primary"
                          >
                            <RotateCcw className={cn('size-3.5', reembedId === d.id && 'animate-spin')} />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          title="删除文档"
                          onClick={() => setDeleteTarget(d)}
                          className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* ---------- 检索测试(查看效果) ---------- */}
          <div className="paper-card p-5">
            <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold">
              <Search className="size-4 text-primary" />
              检索测试
            </h3>
            <p className="text-[11px] text-muted-foreground">
              输入一个面试问题,预览面试官会引用到的知识块(cosine 距离 &lt; 0.65 才命中)
            </p>

            <div className="mt-3 flex gap-2">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                placeholder="如:Redis 持久化怎么保证数据不丢"
                className="flex-1 rounded-lg"
              />
              <Button onClick={runSearch} disabled={searching} className="rounded-lg">
                {searching ? <RefreshCw className="size-4 animate-spin" /> : <Search className="size-4" />}
                检索
              </Button>
            </div>

            {searched && hits.length === 0 && (
              <p className="mt-3 rounded-xl border border-border/80 bg-background/50 px-4 py-3 text-[12.5px] text-muted-foreground">
                未命中:知识库中没有与这个问题相关的块(或在 0.65 阈值之外,宁缺毋滥)
              </p>
            )}

            {hits.length > 0 && (
              <div className="mt-3 flex flex-col gap-2">
                {hits.map((h, i) => (
                  <div key={i} className="rounded-xl border border-border/80 bg-background/50 p-3.5">
                    <div className="flex items-center gap-2 text-[11px]">
                      <Badge variant="secondary" className="text-[10px]">
                        {h.doc}#{h.chunk}
                      </Badge>
                      <span className="tnum text-muted-foreground">dist = {h.distance.toFixed(3)}</span>
                      <span
                        className={cn(
                          'ml-auto font-medium',
                          h.distance < 0.4 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground',
                        )}
                      >
                        {h.distance < 0.4 ? '强相关' : '相关'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/90">{h.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
            检索链路:问题嵌入 → pgvector cosine 检索(仅限自己的文档)→ 阈值 0.65 过滤 → 按 token 预算截断进 prompt。
            每轮面试是否实际引用了参考资料,会记录在「设置 → 知识库利用率」里。
          </p>
        </div>
      </ScrollArea>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="删除文档"
        description={
          <>
            确定删除「{deleteTarget?.title}」吗?分块与向量一并清除,已开始的面试不受影响(参考资料已注入当轮)。
          </>
        }
        loading={deleting}
        onConfirm={confirmDelete}
      />

      {/* 原文 / 分块查看弹窗 */}
      <Dialog open={viewDoc !== null} onOpenChange={(o) => !o && setViewDoc(null)}>
        <DialogContent className="flex max-h-[85vh] flex-col rounded-xl sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2 pr-6 text-[15px] font-semibold tracking-tight">
              <span className="min-w-0 flex-1 truncate">{viewDoc?.title}</span>
              {viewDoc && (
                <>
                  <Badge variant="outline" className="text-[10px]">{typeLabel(viewDoc.sourceType)}</Badge>
                  <span className="tnum text-[11px] font-normal text-muted-foreground">
                    {viewDoc.chunkCount} 块 · {new Date(viewDoc.createdAt).toLocaleString()}
                  </span>
                </>
              )}
            </DialogTitle>
          </DialogHeader>

          <Tabs defaultValue="raw" className="mt-1 flex min-h-0 flex-1 flex-col">
            <TabsList className="w-fit rounded-lg">
              <TabsTrigger value="raw" className="rounded-md">原文</TabsTrigger>
              <TabsTrigger value="chunks" className="rounded-md">分块 ({viewDoc?.chunkCount ?? 0})</TabsTrigger>
            </TabsList>

            <TabsContent value="raw" className="mt-3 min-h-0 flex-1">
              {loadingDetail ? (
                <div className="flex h-40 items-center justify-center text-[12px] text-muted-foreground">加载中…</div>
              ) : (
                <ScrollArea className="h-full max-h-[55vh] rounded-xl border border-border/80 bg-background/50 p-4">
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed">
                    {viewDoc?.rawText}
                  </pre>
                </ScrollArea>
              )}
            </TabsContent>

            <TabsContent value="chunks" className="mt-3 min-h-0 flex-1">
              {loadingDetail ? (
                <div className="flex h-40 items-center justify-center text-[12px] text-muted-foreground">加载中…</div>
              ) : (
                <ScrollArea className="h-full max-h-[55vh]">
                  <div className="flex flex-col gap-2">
                    {viewDoc?.chunks.map((ch) => (
                      <div key={ch.chunkIndex} className="rounded-xl border border-border/80 bg-background/50 p-3.5">
                        <div className="mb-1.5 flex items-center gap-2 text-[11px]">
                          <Badge variant="secondary" className="text-[10px]">#{ch.chunkIndex}</Badge>
                          <span className="tnum text-muted-foreground">{ch.text.length} 字</span>
                          <span
                            className={cn(
                              'ml-auto font-medium',
                              ch.embedded ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400',
                            )}
                          >
                            {ch.embedded ? '已嵌入' : '未嵌入'}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground/90">
                          {ch.text}
                        </p>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </div>
  )
}
