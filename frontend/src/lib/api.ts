// API client:fetch 封装 + SSE 流式(question_delta 打字机 / 诊断进度 / 复盘报告)
const TOKEN_KEY = 'ia_token'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}
export function setToken(t: string | null): void {
  if (t) localStorage.setItem(TOKEN_KEY, t)
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  const t = getToken()
  if (t) h.Authorization = `Bearer ${t}`
  return h
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch('/api' + path, {
    method: opts.method ?? 'GET',
    headers: headers(),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`
    try {
      const d = (await res.json()) as { error?: string }
      if (d.error) msg = d.error
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, msg)
  }
  return res.json() as Promise<T>
}

export type SSEHandler = (data: never) => void

// POST + SSE 流式读取;handlers[event] 分发
export async function ssePost(
  path: string,
  body: unknown,
  handlers: Record<string, (data: any) => void>,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api' + path, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body ?? {}),
    signal,
  })
  if (!res.ok || !res.body) {
    let msg = `请求失败 (${res.status})`
    try {
      const d = (await res.json()) as { error?: string }
      if (d.error) msg = d.error
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, msg)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const dispatch = (e: string, d: string) => {
    const fn = handlers[e]
    if (fn && d) {
      try {
        fn(JSON.parse(d))
      } catch {
        /* 忽略坏 JSON */
      }
    }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      let e: string | null = null
      let d = ''
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) e = line.slice(7).trim()
        else if (line.startsWith('data: ')) d += line.slice(6).trim()
      }
      if (e && d) dispatch(e, d)
    }
  }
}
