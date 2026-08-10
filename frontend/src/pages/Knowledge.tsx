import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertTriangle, ArrowLeft, BookOpen, CheckCircle2, ChevronRight, Clock, Eye, FileText, FileUp,
  RefreshCw, RotateCcw, Search, Sparkles, Trash2, Upload,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { List, ListItem } from '@astryxdesign/core/List'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { VStack } from '@astryxdesign/core/Stack'
import { Toolbar } from '@astryxdesign/core/Toolbar'
import { Button as XButton } from '@astryxdesign/core/Button'
import { api, apiForm, ApiError } from '@/lib/api'
import type { KnowledgeDoc, KnowledgeDocDetail, KnowledgeListResponse, KnowledgeListStats, KnowledgeSearchHit, KnowledgeSourceType } from '@/lib/types'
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

// 文档列表分类筛选:全部 / 具体分类(筛选走服务端)
const SOURCE_FILTERS: Array<{ value: 'all' | KnowledgeSourceType; label: string }> = [
  { value: 'all', label: '全部' },
  ...SOURCE_TYPES.map((s) => ({ value: s.value, label: s.label })),
]

// 嵌入状态筛选(服务端 HAVING):ready=已嵌入,pending=嵌入中+未嵌入,empty=空文档
type StatusFilter = 'all' | 'ready' | 'pending' | 'empty'
const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'ready', label: '已嵌入' },
  { value: 'pending', label: '未就绪' },
  { value: 'empty', label: '空' },
]

const PAGE_SIZE = 20

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/** 知识库分区:左侧侧边栏入口 + 右侧内容面板(与记忆画像同构) */
type SectionId = 'overview' | 'documents' | 'upload' | 'search'

/** 文档嵌入状态(列表行展示 + 前端展示判定共用) */
function statusOf(d: KnowledgeDoc): { kind: StatusFilter; label: string; cls: string; pending: boolean } {
  if (d.chunkCount === 0) return { kind: 'empty', label: '空', cls: 'bg-muted text-muted-foreground', pending: false }
  if (d.embeddedCount >= d.chunkCount)
    return { kind: 'ready', label: '已嵌入', cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', pending: false }
  if (d.embeddedCount === 0)
    return { kind: 'pending', label: '未嵌入', cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400', pending: false }
  return { kind: 'pending', label: `嵌入中 ${d.embeddedCount}/${d.chunkCount}`, cls: 'bg-sky-500/10 text-sky-600 dark:text-sky-400', pending: true }
}

const typeLabel = (t: KnowledgeSourceType) => SOURCE_TYPES.find((s) => s.value === t)?.label ?? t

/** 区块标题行:图标 + 标题 + 计数 + 右侧插槽 */
function SectionHeader({
  icon: Icon, title, count, iconCls, right,
}: {
  icon: LucideIcon
  title: string
  count?: number
  iconCls?: string
  right?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Icon className={`size-4 ${iconCls ?? 'text-primary'}`} />
      <h3 className="text-sm font-semibold">{title}</h3>
      {count !== undefined && count > 0 && (
        <Badge variant="outline" className="tnum text-[10px]">{count}</Badge>
      )}
      {right && <div className="ml-auto">{right}</div>}
    </div>
  )
}

/** 筛选小胶囊(分类/状态共用) */
function FilterChip({
  active, onClick, children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'h-7 shrink-0 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors',
        active
          ? 'border-primary/40 bg-primary/10 text-primary'
          : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/25 hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

// =============================================================================
// 分区内容(每个分区一张 paper-card)
// =============================================================================

/** 概览:统计块 + 分类分布 + 最近上传 + 快捷入口(数据来自服务端 stats/latest,与分页解耦) */
function OverviewSection({
  stats, latest, onNavigate, onOpenDoc, onFilterSource, onFilterStatus,
}: {
  stats: KnowledgeListStats | null
  latest: KnowledgeDoc[]
  onNavigate: (id: SectionId) => void
  onOpenDoc: (d: KnowledgeDoc) => void
  onFilterSource: (t: 'all' | KnowledgeSourceType) => void
  onFilterStatus: (s: StatusFilter) => void
}) {
  if (!stats) {
    return (
      <section className="paper-card p-5">
        <div className="h-24 animate-pulse rounded-xl bg-muted/60" />
      </section>
    )
  }

  if (stats.docs === 0) {
    return (
      <section className="paper-card p-5">
        <EmptyState
          icon={BookOpen}
          title="还没有知识文档"
          desc="上传公司背景、JD 或技术笔记,面试官会在会话初始化与每轮追问时检索引用它们"
        >
          <Button className="mt-4 rounded-lg" onClick={() => onNavigate('upload')}>
            <Upload className="size-4" /> 上传第一篇文档
          </Button>
        </EmptyState>
      </section>
    )
  }

  const tiles: Array<{
    icon: LucideIcon
    label: string
    value: string
    iconCls: string
    disabled?: boolean
    onClick: () => void
  }> = [
    { icon: BookOpen, label: '文档总数', value: String(stats.docs), iconCls: 'bg-primary/10 text-primary', onClick: () => onNavigate('documents') },
    { icon: FileText, label: '分块总数', value: String(stats.chunks), iconCls: 'bg-secondary text-secondary-foreground', onClick: () => onNavigate('documents') },
    { icon: CheckCircle2, label: '已嵌入块', value: `${stats.embedded}/${stats.chunks}`, iconCls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', onClick: () => onNavigate('documents') },
    {
      icon: AlertTriangle, label: '待处理文档', value: String(stats.pendingDocs),
      iconCls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
      disabled: stats.pendingDocs === 0,
      onClick: () => { onFilterStatus('pending'); onNavigate('documents') },
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      {/* 统计块:点击直达文档列表(待处理直达未就绪筛选) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={t.onClick}
            disabled={t.disabled}
            className="paper-card paper-card-hover flex min-w-0 items-center gap-3 p-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none"
          >
            <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${t.iconCls}`}>
              <t.icon className="size-4" strokeWidth={1.9} />
            </span>
            <span className="min-w-0">
              <span className="tnum block text-lg leading-none font-semibold tracking-tight">{t.value}</span>
              <span className="mt-1 block truncate text-[11px] text-muted-foreground">{t.label}</span>
            </span>
          </button>
        ))}
      </div>

      {/* 分类分布:点击直达对应分类的文档列表 */}
      <section className="paper-card p-5">
        <SectionHeader icon={BookOpen} title="分类分布" />
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {SOURCE_TYPES.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => onFilterSource(s.value)}
              title={s.hint}
              className="paper-card-hover flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/50 px-3 py-2.5 text-left outline-none transition-colors hover:border-primary/25 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="truncate text-[12.5px] font-medium">{s.label}</span>
              <span className="tnum shrink-0 text-[11px] font-semibold text-muted-foreground">{stats.byType[s.value]}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 最近上传:点击查看原文/分块 */}
      <section className="paper-card p-5">
        <SectionHeader
          icon={Clock}
          title="最近上传"
          right={
            stats.docs > latest.length && (
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className="text-[11px] font-medium text-primary hover:underline"
              >
                查看全部 {stats.docs} 篇
              </button>
            )
          }
        />
        <ul className="mt-2 flex flex-col">
          {latest.map((d) => {
            const st = statusOf(d)
            return (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => onOpenDoc(d)}
                  className="flex w-full items-center gap-3 rounded-xl border-b border-border/60 px-1 py-2.5 text-left outline-none transition-colors last:border-b-0 hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <FileText className="size-3.5 shrink-0 text-primary/70" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{d.title}</span>
                    <span className="tnum mt-0.5 block text-[10.5px] text-muted-foreground/70">
                      {typeLabel(d.sourceType)} · {d.chunkCount} 块 · {new Date(d.createdAt).toLocaleString()}
                    </span>
                  </span>
                  <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium', st.cls)}>{st.label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      {/* 快捷入口 */}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onNavigate('upload')} className="rounded-lg">
          <Upload className="size-4" /> 上传文档
        </Button>
        <Button variant="outline" onClick={() => onNavigate('search')} className="rounded-lg">
          <Search className="size-4" /> 检索测试
        </Button>
      </div>
    </div>
  )
}

/** 我的文档:服务端分页 + 分类/状态/标题筛选,数据再多也只渲染当前页 */
function DocumentsSection({
  items, total, page, pageSize, loading, emptyDocs,
  source, status, query,
  onSourceChange, onStatusChange, onQueryChange, onPageChange,
  onView, onReembed, onDelete, reembedId,
}: {
  items: KnowledgeDoc[]
  total: number
  page: number
  pageSize: number
  loading: boolean
  emptyDocs: boolean // 全库无文档(区别于筛选无结果)
  source: 'all' | KnowledgeSourceType
  status: StatusFilter
  query: string
  onSourceChange: (v: 'all' | KnowledgeSourceType) => void
  onStatusChange: (v: StatusFilter) => void
  onQueryChange: (v: string) => void
  onPageChange: (v: number) => void
  onView: (d: KnowledgeDoc) => void
  onReembed: (d: KnowledgeDoc) => void
  onDelete: (d: KnowledgeDoc) => void
  reembedId: string | null
}) {
  const hasFilters = source !== 'all' || status !== 'all' || query.trim() !== ''
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const filteredOut = !loading && !emptyDocs && hasFilters && total === 0

  return (
    <section className="paper-card p-5">
      <SectionHeader
        icon={BookOpen}
        title="我的文档"
        count={total}
        right={
          total > 0 && pageCount > 1 ? (
            <span className="tnum text-[11px] text-muted-foreground">第 {page + 1}/{pageCount} 页</span>
          ) : undefined
        }
      />

      {/* 筛选条:分类 + 状态 + 标题搜索(改动即重新拉取,筛选在服务端执行) */}
      <div className="mt-3 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {SOURCE_FILTERS.map((f) => (
            <FilterChip key={f.value} active={source === f.value} onClick={() => onSourceChange(f.value)}>
              {f.label}
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((f) => (
            <FilterChip key={f.value} active={status === f.value} onClick={() => onStatusChange(f.value)}>
              {f.label}
            </FilterChip>
          ))}
          <div className="relative ml-auto w-full sm:w-52">
            <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
            <Input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="按标题搜索…"
              className="h-7 rounded-lg pr-3 pl-8 text-xs"
            />
          </div>
        </div>
      </div>

      <div className="mt-3">
        {loading && (
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted/60" />
            ))}
          </div>
        )}

        {!loading && emptyDocs && (
          <EmptyState icon={BookOpen} title="还没有知识文档" desc="去「上传文档」添加第一份资料,面试官会在面试时检索引用它们" />
        )}

        {filteredOut && (
          <EmptyState icon={Search} title="没有匹配的文档" desc="换个关键词,或放宽分类 / 状态筛选" />
        )}

        {!loading && items.length > 0 && (
          <div className="flex flex-col gap-2">
            {items.map((d) => {
              const st = statusOf(d)
              return (
                <div
                  key={d.id}
                  className="group flex items-center gap-3 rounded-xl border border-border/80 bg-background/50 p-3.5 transition-colors hover:border-primary/25"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold">{d.title}</span>
                      <Badge variant="outline" className="text-[10px]">{typeLabel(d.sourceType)}</Badge>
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
                      onClick={() => onView(d)}
                      className="size-8 rounded-lg text-muted-foreground hover:text-primary"
                    >
                      <Eye className="size-3.5" />
                    </Button>
                    {st.pending && (
                      <Button
                        variant="ghost"
                        size="icon"
                        title="重新入队向量化"
                        onClick={() => onReembed(d)}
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
                      onClick={() => onDelete(d)}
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

        {/* 分页:页数多时才显示 */}
        {!loading && total > 0 && pageCount > 1 && (
          <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-3">
            <span className="tnum text-[11px] text-muted-foreground">共 {total} 篇</span>
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 rounded-lg text-[11px]"
                disabled={page === 0}
                onClick={() => onPageChange(page - 1)}
              >
                上一页
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 rounded-lg text-[11px]"
                disabled={page >= pageCount - 1}
                onClick={() => onPageChange(page + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/** 上传文档:粘贴文本 / 上传文件 */
function UploadSection({
  mode, title, sourceType, text, file, uploading,
  onModeChange, onTitleChange, onSourceTypeChange, onTextChange, onFileChange, onSubmit,
}: {
  mode: 'text' | 'file'
  title: string
  sourceType: KnowledgeSourceType
  text: string
  file: File | null
  uploading: boolean
  onModeChange: (v: 'text' | 'file') => void
  onTitleChange: (v: string) => void
  onSourceTypeChange: (v: KnowledgeSourceType) => void
  onTextChange: (v: string) => void
  onFileChange: (f: File | null) => void
  onSubmit: () => void
}) {
  return (
    <section className="paper-card p-5">
      <SectionHeader icon={Upload} title="上传文档" />
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        上传后自动分块向量化,面试时按需检索引用;嵌入在后台进行,列表会实时刷新状态。
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Input
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="文档标题,如:字节跳动 技术栈"
          className="flex-1 rounded-lg"
        />
        <Select value={sourceType} onValueChange={(v) => onSourceTypeChange(v as KnowledgeSourceType)}>
          <SelectTrigger className="w-full rounded-lg sm:w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SOURCE_TYPES.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {SOURCE_TYPES.find((s) => s.value === sourceType)?.hint}
      </p>

      <Tabs value={mode} onValueChange={(v) => onModeChange(v as 'text' | 'file')} className="mt-3">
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
            onChange={(e) => onTextChange(e.target.value)}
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
              onFileChange(f)
              if (f && !title.trim()) onTitleChange(f.name.replace(/\.[^.]+$/, ''))
            }}
          />
        </TabsContent>
      </Tabs>

      <div className="mt-4 flex justify-end">
        <Button onClick={onSubmit} disabled={uploading} className="rounded-lg">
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
    </section>
  )
}

/** 检索测试:预览面试官会引用到的知识块 */
function SearchSection({
  query, hits, searched, searching,
  onQueryChange, onSearch,
}: {
  query: string
  hits: KnowledgeSearchHit[]
  searched: boolean
  searching: boolean
  onQueryChange: (v: string) => void
  onSearch: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <section className="paper-card p-5">
        <SectionHeader icon={Search} title="检索测试" />
        <p className="mt-1 text-[11px] text-muted-foreground">
          输入一个面试问题,预览面试官会引用到的知识块(cosine 距离 &lt; 0.65 才命中)
        </p>

        <div className="mt-3 flex gap-2">
          <Input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onSearch()}
            placeholder="如:Redis 持久化怎么保证数据不丢"
            className="flex-1 rounded-lg"
          />
          <Button onClick={onSearch} disabled={searching} className="rounded-lg">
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
                  <Badge variant="secondary" className="text-[10px]">{h.doc}#{h.chunk}</Badge>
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
      </section>

      <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
        检索链路:问题嵌入 → pgvector cosine 检索(仅限自己的文档)→ 阈值 0.65 过滤 → 按 token 预算截断进 prompt。
        每轮面试是否实际引用了参考资料,会记录在「设置 → 知识库利用率」里。
      </p>
    </div>
  )
}

// =============================================================================
// 页面:PageHeader + 左侧知识库分区导航 + 右侧内容
// =============================================================================

export default function Knowledge() {
  // ---- 文档列表(服务端分页) ----
  const [items, setItems] = useState<KnowledgeDoc[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loadingItems, setLoadingItems] = useState(true)
  // 全库统计 + 最近上传(概览分区用,与分页/筛选解耦)
  const [stats, setStats] = useState<KnowledgeListStats | null>(null)
  const [latest, setLatest] = useState<KnowledgeDoc[]>([])

  // ---- 文档列表筛选(服务端执行) ----
  const [sourceFilter, setSourceFilter] = useState<'all' | KnowledgeSourceType>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [titleQuery, setTitleQuery] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')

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

  // ---- 分区导航:桌面双栏,移动端钻取 ----
  const isNarrow = useMediaQuery('(max-width: 767px)')
  const [activeId, setActiveId] = useState<SectionId>('overview')
  const [mobileView, setMobileView] = useState<'nav' | 'detail'>('nav')
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [activeId])

  // ---- 拉取当前页(依赖分页 + 筛选;筛选变化由 setPage(0) 触发重新拉取) ----
  const loadList = useCallback(async () => {
    setLoadingItems(true)
    try {
      const params = new URLSearchParams({
        offset: String(page * PAGE_SIZE),
        limit: String(PAGE_SIZE),
      })
      if (sourceFilter !== 'all') params.set('source_type', sourceFilter)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (debouncedQ) params.set('q', debouncedQ)
      const r = await api<KnowledgeListResponse>(`/knowledge?${params.toString()}`)
      setItems(r.items)
      setTotal(r.total)
      setStats(r.stats) // 全库统计随任意列表响应返回(不受筛选影响)
    } catch (e) {
      toast.error(errMsg(e, '加载知识库失败'))
    } finally {
      setLoadingItems(false)
    }
  }, [page, sourceFilter, statusFilter, debouncedQ])

  useEffect(() => {
    loadList()
  }, [loadList])

  // 概览「最近上传」:独立拉第一页 4 条(与当前分页/筛选解耦)
  const loadLatest = useCallback(async () => {
    try {
      const r = await api<KnowledgeListResponse>('/knowledge?limit=4&offset=0')
      setLatest(r.items)
      setStats((prev) => prev ?? r.stats) // 首屏兜底:列表响应前先把统计带上
    } catch {
      /* 静默,概览不阻塞 */
    }
  }, [])

  useEffect(() => {
    loadLatest()
  }, [loadLatest])

  // 标题搜索防抖:300ms 后触发拉取并回到第一页
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(titleQuery.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(t)
  }, [titleQuery])

  // 有文档在异步向量化时,轮询刷新直到全部完成(依据全库 pendingDocs,与所在分页无关)
  const hasPending = (stats?.pendingDocs ?? 0) > 0
  useEffect(() => {
    if (!hasPending) return
    const t = setInterval(() => {
      loadList()
      loadLatest()
    }, 4000)
    return () => clearInterval(t)
  }, [hasPending, loadList, loadLatest])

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
      await Promise.all([loadList(), loadLatest()])
      selectSection('documents') // 跳回列表看新文档的嵌入状态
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
      await Promise.all([loadList(), loadLatest()])
      // 删的是当前页最后一条 → 回退一页,避免停在空页
      if (items.length === 1 && page > 0) setPage(page - 1)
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
      await Promise.all([loadList(), loadLatest()])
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

  const selectSection = (id: SectionId) => {
    setActiveId(id)
    setMobileView('detail')
  }

  // 筛选变化:重置到第一页(服务端重新拉取)
  const handleSourceChange = (v: 'all' | KnowledgeSourceType) => {
    setSourceFilter(v)
    setPage(0)
  }
  const handleStatusChange = (v: StatusFilter) => {
    setStatusFilter(v)
    setPage(0)
  }

  // ---- 分区定义(侧边栏入口 + 内容) ----
  const sections: Record<SectionId, { label: string; icon: LucideIcon; count?: number; node: ReactNode }> = {
    overview: {
      label: '概览', icon: Sparkles,
      node: (
        <OverviewSection
          stats={stats}
          latest={latest}
          onNavigate={selectSection}
          onOpenDoc={viewDetail}
          onFilterSource={handleSourceChange}
          onFilterStatus={handleStatusChange}
        />
      ),
    },
    documents: {
      label: '我的文档', icon: BookOpen, count: stats?.docs ?? total,
      node: (
        <DocumentsSection
          items={items}
          total={total}
          page={page}
          pageSize={PAGE_SIZE}
          loading={loadingItems}
          emptyDocs={(stats?.docs ?? 0) === 0}
          source={sourceFilter}
          status={statusFilter}
          query={titleQuery}
          onSourceChange={handleSourceChange}
          onStatusChange={handleStatusChange}
          onQueryChange={setTitleQuery}
          onPageChange={setPage}
          onView={viewDetail}
          onReembed={reembed}
          onDelete={setDeleteTarget}
          reembedId={reembedId}
        />
      ),
    },
    upload: {
      label: '上传文档', icon: Upload,
      node: (
        <UploadSection
          mode={mode}
          title={title}
          sourceType={sourceType}
          text={text}
          file={file}
          uploading={uploading}
          onModeChange={setMode}
          onTitleChange={setTitle}
          onSourceTypeChange={setSourceType}
          onTextChange={setText}
          onFileChange={setFile}
          onSubmit={submitUpload}
        />
      ),
    },
    search: {
      label: '检索测试', icon: Search,
      node: (
        <SearchSection
          query={query}
          hits={hits}
          searched={searched}
          searching={searching}
          onQueryChange={setQuery}
          onSearch={runSearch}
        />
      ),
    },
  }

  const SECTION_TITLES: Record<SectionId, string> = {
    overview: '概览',
    documents: '我的文档',
    upload: '上传文档',
    search: '检索测试',
  }

  // 左侧分区导航(桌面端侧栏 / 移动端导航视图共用)
  const navList = (
    <VStack
      gap={4}
      style={{ paddingBlock: 'var(--spacing-4)', paddingInline: 'var(--spacing-3)' }}
    >
      <Heading level={3} style={{ marginInline: 'var(--spacing-4)' }}>知识库</Heading>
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
                ) : s.count != null && s.count > 0 ? (
                  <Badge variant="outline" className="tnum text-[10px]">{s.count}</Badge>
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

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="知识库"
        desc="面试官背景知识:公司 / JD / 技术笔记。上传后自动分块向量化,面试时按需检索引用"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => { loadList(); loadLatest() }}
          className="rounded-lg"
        >
          <RefreshCw className={cn('size-3.5', hasPending && 'animate-spin')} />
          刷新
        </Button>
      </PageHeader>

      {isNarrow && mobileView === 'nav' ? (
        /* 移动端:导航视图(全宽列表,无侧栏) */
        <div className="min-h-0 flex-1">
          <Layout height="fill" content={<LayoutContent padding={2}>{navList}</LayoutContent>} />
        </div>
      ) : (
        /* 桌面端:左侧 232px 知识库分区侧栏 + 右侧内容;移动端详情视图 */
        <div className="min-h-0 flex-1">
          <Layout
            height="fill"
            start={
              isNarrow ? undefined : (
                <LayoutPanel hasDivider padding={0} width={232} label="知识库分区">
                  {navList}
                </LayoutPanel>
              )
            }
            content={
              <LayoutContent ref={contentRef} padding={4}>
                {/* 移动端详情视图:返回按钮 + 分区标题 */}
                {isNarrow && (
                  <Toolbar
                    label={`返回知识库 — ${SECTION_TITLES[activeId]}`}
                    gap={2}
                    startContent={
                      <>
                        <XButton
                          label="返回知识库"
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
                <div key={activeId} className="animate-in-up">
                  <VStack gap={4} width="100%" maxWidth={720}>
                    {sections[activeId].node}
                  </VStack>
                </div>
              </LayoutContent>
            }
          />
        </div>
      )}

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
