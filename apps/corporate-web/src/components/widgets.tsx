import { useQuery } from "@tanstack/react-query"
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router"

import { Badge, Dot, Empty, ErrorBox, Skeleton, type Tone } from "@/components/ui/feedback"
import { api, query } from "@/lib/api"
import { cn, formatDateTime, formatMinor, formatRelative } from "@/lib/utils"

export type WidgetId =
  | "attention" | "kpi_cards" | "my_tasks" | "team_tasks" | "revenue_by_channel"
  | "approvals_pending" | "agents_activity" | "automation_health" | "audit_feed" | "role_requests"
export type WidgetOptions = { period?: "day" | "week" | "month"; kpis?: string[] }
export type LayoutItem = { id: string; widget: WidgetId; w: number; h: number; options: WidgetOptions }

type Kpi = { id: string; title: string; unit: "count" | "percent" | "hours" | "money"; direction: "up" | "down"; status: "OK" | "NO_DATA"; value: number | null; previous: number | null; currency: string | null; target: number | null; attainment: number | null }
type TaskRow = { id: string; title: string; status: string; priority: string; due_at: string | null; assignee_id: string | null }
type Envelope<T> = { widget: string; generated_at: string; data: T }

const STATUS_LABELS: Record<string, string> = { BACKLOG: "Бэклог", TODO: "К выполнению", IN_PROGRESS: "В работе", WAITING_APPROVAL: "Согласование", BLOCKED: "Блокер", DONE: "Готово", CANCELLED: "Отменено" }
const RUN_LABELS: Record<string, string> = { QUEUED: "В очереди", RUNNING: "Работают", WAITING_APPROVAL: "Ждут согласования", SUCCEEDED: "Успешно", FAILED: "Ошибка", CANCELLED: "Отменено", TIMED_OUT: "Таймаут" }

/** Fetch only once the widget scrolls into view: dashboards can hold many heavy widgets. */
function useVisible<T extends Element>() {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true) }, { rootMargin: "200px" })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])
  return { ref, visible }
}

function formatKpi(k: Pick<Kpi, "unit" | "currency">, value: number | null): string {
  if (value === null) return "—"
  switch (k.unit) {
    case "money": return formatMinor(value, k.currency ?? "KZT")
    case "percent": return `${value}%`
    case "hours": return `${value} ч`
    case "count": return new Intl.NumberFormat("ru-RU").format(value)
    default: {
      const never: never = k.unit
      return String(never)
    }
  }
}

function Trend({ k }: { k: Kpi }) {
  if (k.value === null || k.previous === null || k.value === k.previous) return <Minus className="size-3.5 text-muted-foreground" />
  const up = k.value > k.previous
  const good = up === (k.direction === "up")
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return <span className={cn("inline-flex items-center text-xs", good ? "text-emerald-600" : "text-red-600")}><Icon className="size-3.5" />{formatKpi(k, Math.abs(k.value - k.previous))}</span>
}

function KpiCards({ data }: { data: { period: string; items: Kpi[] } }) {
  return (
    <div className="grid h-full grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {data.items.map((k) => (
        <div key={k.id} className="flex flex-col justify-between rounded-lg border bg-background/60 p-3">
          <div className="text-xs text-muted-foreground">{k.title}</div>
          <div className="mt-1 flex items-baseline gap-2"><span className="text-xl font-semibold tabular-nums">{formatKpi(k, k.value)}</span><Trend k={k} /></div>
          {k.status === "NO_DATA" ? <div className="text-[11px] text-muted-foreground">нет данных</div> : k.target !== null ? (
            <div className="mt-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", (k.attainment ?? 0) >= 100 ? "bg-emerald-500" : "bg-primary")} style={{ width: `${Math.min(100, k.attainment ?? 0)}%` }} /></div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">цель {formatKpi(k, k.target)} · {k.attainment ?? 0}%</div>
            </div>
          ) : <div className="text-[11px] text-muted-foreground">цель не задана</div>}
        </div>
      ))}
    </div>
  )
}

function Bars({ rows }: { rows: { label: string; value: number; display?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)))
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.label} className="text-xs">
          <div className="mb-0.5 flex justify-between"><span className="truncate">{r.label}</span><b className="tabular-nums">{r.display ?? r.value}</b></div>
          <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(100 * Math.abs(r.value)) / max}%` }} /></div>
        </div>
      ))}
    </div>
  )
}

function StatusChips({ counts, labels }: { counts: Record<string, number>; labels: Record<string, string> }) {
  const entries = Object.entries(counts)
  if (!entries.length) return <div className="text-xs text-muted-foreground">Пусто</div>
  return <div className="flex flex-wrap gap-1.5">{entries.map(([k, v]) => <Badge key={k}>{labels[k] ?? k}: <b>{v}</b></Badge>)}</div>
}

function TaskList({ items }: { items: TaskRow[] }) {
  const now = Date.now()
  return (
    <ul className="divide-y text-sm">
      {items.map((t) => {
        const overdue = t.due_at !== null && new Date(t.due_at).getTime() < now
        return (
          <li key={t.id} className="flex items-center gap-2 py-1.5">
            <Link to={`/tasks?task=${encodeURIComponent(t.id)}`} className="min-w-0 flex-1 truncate hover:underline">{t.title}</Link>
            {t.priority === "HIGH" || t.priority === "CRITICAL" ? <Badge tone="danger">{t.priority === "CRITICAL" ? "критично" : "важно"}</Badge> : null}
            <span className={cn("shrink-0 text-xs", overdue ? "font-medium text-red-600" : "text-muted-foreground")}>{t.due_at ? formatRelative(t.due_at) : "без срока"}</span>
          </li>
        )
      })}
    </ul>
  )
}

const HEALTH: Record<string, [Tone, string]> = { UP: ["success", "Работает"], DEGRADED: ["warning", "Есть ошибки"], DOWN: ["danger", "Недоступен"], NOT_CONFIGURED: ["neutral", "Не подключён"] }

function render(widget: WidgetId, data: any): ReactNode {
  switch (widget) {
    case "attention":
      return (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5">
          {(data.items as { key: string; label: string; count: number; href: string }[]).map((i) => (
            <li key={i.key}><Link to={i.href} className={cn("flex h-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs hover:bg-muted", i.count ? "border-amber-300 bg-amber-50/60 dark:bg-amber-950/20" : "")}><span className="leading-tight">{i.label}</span><b className="tabular-nums">{i.count}</b></Link></li>
          ))}
        </ul>
      )
    case "kpi_cards":
      return <KpiCards data={data} />
    case "my_tasks":
      return <div className="space-y-3"><StatusChips counts={data.by_status} labels={STATUS_LABELS} />{data.items.length ? <TaskList items={data.items} /> : <Empty title="Открытых задач нет" />}</div>
    case "team_tasks":
      return (
        <div className="space-y-3">
          <StatusChips counts={data.by_status} labels={STATUS_LABELS} />
          <div className="text-sm">Просрочено: <b className={data.overdue ? "text-red-600" : ""}>{data.overdue}</b></div>
          <Bars rows={(data.workload as { assignee_id: string; open: number }[]).map((w) => ({ label: w.assignee_id, value: w.open }))} />
        </div>
      )
    case "revenue_by_channel":
      return data.status === "NO_DATA" ? <Empty title="Нет подтверждённых продаж">Подключите 1С, Kaspi или маркетплейсы — выручка появится из проверенных событий.</Empty>
        : <Bars rows={(data.items as { channel: string; currency: string; amount_minor: number }[]).map((r) => ({ label: `${r.channel} · ${r.currency}`, value: r.amount_minor, display: formatMinor(r.amount_minor, r.currency) }))} />
    case "approvals_pending":
    case "role_requests":
      return (
        <div>
          <div className="mb-2 text-2xl font-semibold tabular-nums">{data.total}</div>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {(data.items as Record<string, string>[]).map((r) => <li key={r.id} className="truncate">{widget === "role_requests" ? `${r.action === "GRANT" ? "Выдать" : "Снять"} ${r.role} → ${r.target_label}` : `Риск ${r.risk_class}`} · {formatRelative(r.created_at)}</li>)}
          </ul>
          <Link to={widget === "role_requests" ? "/roles" : "/approvals"} className="mt-2 inline-block text-xs text-primary hover:underline">Открыть</Link>
        </div>
      )
    case "agents_activity":
      return (
        <div className="space-y-3">
          <StatusChips counts={data.by_state} labels={RUN_LABELS} />
          {data.agents.length ? <Bars rows={(data.agents as { persona: string; runs: number }[]).map((a) => ({ label: a.persona, value: a.runs }))} /> : <div className="text-xs text-muted-foreground">За сутки запусков не было</div>}
          <Link to="/agents" className="text-xs text-primary hover:underline">К чатам с агентами</Link>
        </div>
      )
    case "automation_health": {
      const [tone, label] = HEALTH[data.status] ?? ["neutral", data.status]
      return (
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2 font-medium"><Dot tone={tone} pulse={data.status === "UP"} /> {label}</div>
          <div className="text-muted-foreground">Ошибок за 24 ч: <b className="text-foreground">{data.failed_24h ?? "—"}</b></div>
          <Link to="/automation" className="text-xs text-primary hover:underline">Центр автоматизации</Link>
        </div>
      )
    }
    case "audit_feed":
      return (
        <ul className="divide-y text-xs">
          {(data.items as { id: number; action: string; actor_id: string; outcome: string; created_at: string }[]).map((e) => (
            <li key={e.id} className="flex items-center gap-2 py-1.5"><Badge tone={e.outcome === "SUCCESS" ? "neutral" : "danger"}>{e.outcome}</Badge><span className="min-w-0 flex-1 truncate font-mono">{e.action}</span><span className="text-muted-foreground" title={formatDateTime(e.created_at)}>{formatRelative(e.created_at)}</span></li>
          ))}
        </ul>
      )
    default: {
      const never: never = widget
      return never
    }
  }
}

export function WidgetBody({ item }: { item: LayoutItem }) {
  const { ref, visible } = useVisible<HTMLDivElement>()
  const params = { period: item.options.period, kpis: item.options.kpis?.join(",") }
  const data = useQuery({
    queryKey: ["widget", item.widget, params],
    queryFn: () => api.get<Envelope<unknown>>(`dashboards/widgets/${item.widget}/data${query(params)}`),
    enabled: visible,
    refetchInterval: 60_000,
  })
  return (
    <div ref={ref} className="h-full min-h-0 overflow-y-auto">
      {data.error ? <ErrorBox error={data.error} /> : data.data ? render(item.widget, data.data.data) : <Skeleton className="h-full min-h-20" />}
    </div>
  )
}
