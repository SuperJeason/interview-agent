// 本地偏好:设置页写入,新建面试弹窗读取预填(localStorage,无需服务端)
export const PREFS_KEY = 'ia_prefs'
export const USERNAME_KEY = 'ia_username' // 与 Layout 侧边栏共享的会话用户名缓存

export const ROLE_OPTIONS = [
  { value: 'backend', label: '后端 backend' },
  { value: 'frontend', label: '前端 frontend' },
  { value: 'algo', label: '算法 algo' },
  { value: 'product', label: '产品 product' },
]

export interface InterviewPrefs {
  role: string
  level: string
  carry: boolean
}

export const DEFAULT_PREFS: InterviewPrefs = { role: 'backend', level: 'P6', carry: false }

/** 读取偏好,字段缺失/损坏时逐个回退默认值 */
export function loadPrefs(): InterviewPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const p = JSON.parse(raw) as Partial<InterviewPrefs>
    return {
      role: typeof p.role === 'string' && ROLE_OPTIONS.some((o) => o.value === p.role) ? p.role : DEFAULT_PREFS.role,
      level: typeof p.level === 'string' && p.level.length > 0 ? p.level : DEFAULT_PREFS.level,
      carry: typeof p.carry === 'boolean' ? p.carry : DEFAULT_PREFS.carry,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function savePrefs(p: InterviewPrefs): void {
  localStorage.setItem(PREFS_KEY, JSON.stringify(p))
}
