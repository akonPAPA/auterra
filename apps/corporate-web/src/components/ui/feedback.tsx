import { AlertTriangle, Inbox, Loader2 } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"

import { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "brand"

const tones: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  success: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  danger: "bg-red-500/12 text-red-700 dark:text-red-300",
  info: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
  brand: "bg-accent text-accent-foreground",
}

export function Badge({ tone = "neutral", className, ...props }: ComponentProps<"span"> & { tone?: Tone }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", tones[tone], className)} {...props} />
}

export function Dot({ tone = "neutral", pulse = false }: { tone?: Tone; pulse?: boolean }) {
  const color: Record<Tone, string> = { neutral: "bg-slate-400", success: "bg-emerald-500", warning: "bg-amber-500", danger: "bg-red-500", info: "bg-blue-500", brand: "bg-primary" }
  return (
    <span className="relative inline-flex size-2.5">
      {pulse ? <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", color[tone])} /> : null}
      <span className={cn("relative inline-flex size-2.5 rounded-full", color[tone])} />
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-muted", className)} />
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-4 animate-spin text-muted-foreground", className)} />
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center">
      <div className="text-muted-foreground">{icon ?? <Inbox className="size-6" />}</div>
      <div className="text-sm font-medium">{title}</div>
      {children ? <div className="max-w-md text-xs text-muted-foreground">{children}</div> : null}
    </div>
  )
}

export function ErrorBox({ error, title = "Не удалось загрузить данные" }: { error: unknown; title?: string }) {
  const message = error instanceof ApiError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : "Неизвестная ошибка"
  const forbidden = error instanceof ApiError && error.status === 403
  return (
    <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div>
        <div className="font-medium">{forbidden ? "Недостаточно полномочий" : title}</div>
        <div className="mt-0.5 text-xs opacity-80">{message}</div>
      </div>
    </div>
  )
}

export function NotConfigured({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      <div className="font-medium">{title}</div>
      {children ? <div className="mt-1 text-xs opacity-80">{children}</div> : null}
    </div>
  )
}
