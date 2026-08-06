// API client:fetch 封装 + SSE 流式(question_delta 打字机 / 诊断进度 / 复盘报告)
// 401 自动走 refresh token 轮换(单飞,重试一次),失败才清理会话跳登录
const TOKEN_KEY = 'ia_token'
const REFRESH_KEY = 'ia_refresh'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}
export function getRefreshToken(): string {
  return localStorage.getItem(REFRESH_KEY) ?? ''
}
/** 登录/注册成功后写入完整会话;t=null 时清空全部 */
export function setToken(t: string | null): void {
  if (t) localStorage.setItem(TOKEN_KEY, t)
  else {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(REFRESH_KEY)
  }
}
export function setSession(accessToken: string, refreshToken: string): void {
  localStorage.setItem(TOKEN_KEY, accessToken)
  localStorage.setItem(REFRESH_KEY, refreshToken)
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

// 单飞刷新:并发 401 只触发一次轮换
let refreshPromise: Promise<boolean> | null = null
async function tryRefresh(): Promise<boolean> {
  const rt = getRefreshToken()
  if (!rt) return false
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: rt }),
        })
        if (!res.ok) return false
        const d = (await res.json()) as { accessToken?: string; refreshToken?: string }
        if (!d.accessToken || !d.refreshToken) return false
        setSession(d.accessToken, d.refreshToken)
        return true
      } catch {
        return false
      } finally {
        // 让下一个 401 周期可以重新发起刷新
        setTimeout(() => {
          refreshPromise = null
        }, 0)
      }
    })()
  }
  return refreshPromise
}

function isAuthPath(path: string): boolean {
  return path === '/auth/login' || path === '/auth/refresh'
}

async function errorFrom(res: Response): Promise<ApiError> {
  let msg = `请求失败 (${res.status})`
  try {
    const d = (await res.json()) as { error?: string }
    if (d.error) msg = d.error
  } catch {
    /* ignore */
  }
  return new ApiError(res.status, msg)
}

// 统一请求:401 自动走 refresh token 轮换(单飞,重试一次),失败才清理会话跳登录
async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  let res = await fetch('/api' + path, init)
  if (res.status === 401 && !isAuthPath(path)) {
    const ok = await tryRefresh()
    if (ok) res = await fetch('/api' + path, init) // 重试一次
    else {
      setToken(null)
      if (!location.pathname.startsWith('/login')) location.href = '/login'
    }
  }
  return res
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await rawFetch(path, {
    method: opts.method ?? 'GET',
    headers: headers(),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
  if (!res.ok) throw await errorFrom(res)
  return res.json() as Promise<T>
}

// multipart 上传(文件类,如知识库 PDF/文本):不设 Content-Type,浏览器自动带 boundary
export async function apiForm<T = unknown>(path: string, form: FormData): Promise<T> {
  const res = await rawFetch(path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
    body: form,
  })
  if (!res.ok) throw await errorFrom(res)
  return res.json() as Promise<T>
}

export type SSEHandler = (data: never) => void

// POST + SSE 流式读取;handlers[event] 分发。401 时同样自动 refresh 后重试一次
export async function ssePost(
  path: string,
  body: unknown,
  handlers: Record<string, (data: any) => void>,
  signal?: AbortSignal,
): Promise<void> {
  const payload = JSON.stringify(body ?? {})
  const doFetch = (): Promise<Response> =>
    fetch('/api' + path, {
      method: 'POST',
      headers: headers(),
      body: payload,
      signal,
    })

  let res = await doFetch()
  if (res.status === 401 && !isAuthPath(path)) {
    const ok = await tryRefresh()
    if (ok) res = await doFetch()
    else {
      setToken(null)
      if (!location.pathname.startsWith('/login')) location.href = '/login'
    }
  }
  if (!res.ok || !res.body) throw await errorFrom(res)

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
