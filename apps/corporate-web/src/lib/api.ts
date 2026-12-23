export type ApiErrorBody = { error?: { code?: string; message?: string; details?: Record<string, unknown> } }

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>

  constructor(status: number, body: ApiErrorBody | null) {
    super(body?.error?.message ?? `HTTP ${status}`)
    this.status = status
    this.code = body?.error?.code ?? "HTTP_ERROR"
    this.details = body?.error?.details ?? {}
  }
}

export type Page<T> = { items: T[]; next_cursor: string | null }

export type Session = {
  principal: { id: string; name?: string | null; email?: string | null; roles: string[] }
  csrf_token: string
  expires_at: string
}

let csrfToken: string | null = null

export function setCsrfToken(token: string | null) {
  csrfToken = token
}

export function loginUrl(): string {
  const next = window.location.pathname + window.location.search
  return `/login?next=${encodeURIComponent(next)}`
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ""
}

async function parse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function fetchSession(): Promise<Session> {
  const response = await fetch("/api/session", { credentials: "same-origin", headers: { Accept: "application/json" } })
  const body = (await parse(response)) as Session | ApiErrorBody | null
  if (!response.ok) throw new ApiError(response.status, body as ApiErrorBody)
  setCsrfToken((body as Session).csrf_token)
  return body as Session
}

async function send<T>(method: "GET" | "POST", path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" }
  if (method === "POST") {
    headers["Content-Type"] = "application/json"
    if (csrfToken) headers["X-CSRF-Token"] = csrfToken
  }
  const response = await fetch(`/api/v1/${path}`, {
    method,
    credentials: "same-origin",
    headers,
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  })
  const data = await parse(response)
  if (response.ok) return data as T
  const error = new ApiError(response.status, data as ApiErrorBody)
  if (response.status === 401) {
    window.location.assign(loginUrl())
  } else if (response.status === 403 && error.code === "CSRF_REJECTED" && !retried) {
    await fetchSession()
    return send<T>(method, path, body, true)
  }
  throw error
}

export const api = {
  get: <T>(path: string) => send<T>("GET", path),
  post: <T>(path: string, body?: unknown) => send<T>("POST", path, body),
}
