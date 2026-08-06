import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import rehypeHighlight from 'rehype-highlight'
import { cn } from '@/lib/utils'

// 只注册常见语言,砍掉 highlight.js 全量语言包体积(约 300KB)
const HLJS_SUBSET = [
  'javascript', 'typescript', 'jsx', 'tsx', 'python', 'bash', 'shell', 'json',
  'sql', 'go', 'rust', 'java', 'cpp', 'c', 'css', 'xml', 'markdown', 'yaml', 'plaintext',
]

/** 消息体 Markdown 渲染:GFM(表格/任务列表)+ 单换行保留 + 代码高亮(常见语言子集)。
 *  react-markdown 默认不渲染原始 HTML(安全);样式统一走 .markdown-body(index.css) */
export default function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn('markdown-body', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={[[rehypeHighlight, { subset: HLJS_SUBSET }]]}
        components={{
          // 链接新窗口打开(外部站),避免打断会话
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {c}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
