import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowDown, ArrowUp, Check, Monitor, Moon, RotateCcw, Save, Sun } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/card"
import { Badge, ErrorBox, Skeleton } from "@/components/ui/feedback"
import { Field, Input, Select, Switch } from "@/components/ui/form"
import { Tabs } from "@/components/ui/overlay"
import type { LayoutItem, WidgetId } from "@/components/widgets"
import { APPEARANCE_DEFAULTS, usePreferences, type Preferences } from "@/app/preferences"
import { api } from "@/lib/api"
import { ROLE_IDS, ROLE_LABELS, type RoleId } from "@/lib/roles"
import { useSession } from "@/lib/session"
import { cn, formatDateTime } from "@/lib/utils"

type Tab = "ui" | "notifications" | "org" | "templates" | "kpi"
type TenantSettings = {
  company_name: string; timezone: string; currency: string; locale: "ru-RU" | "kk-KZ" | "en-US"; work_days: number[]
  work_hours: { start: string; end: string }; task_default_due_days: number; version: number; updated_at: string | null; can_edit: boolean
}
type Template = { role: RoleId; source: "TENANT_TEMPLATE" | "DEFAULT"; layout: LayoutItem[]; available: WidgetId[] }
type CatalogItem = { id: WidgetId; title: string; w: number; h: number }
type KpiDef = { id: string; title: string; unit: string; direction: "up" | "down"; description: string }
type KpiValue = KpiDef & { target: number | null }

const START_PAGES: [string, string][] = [["/", "Дашборд"], ["/tasks", "Задачи"], ["/agents", "Агенты"], ["/approvals", "Согласования"], ["/documents", "Документы"], ["/memory", "Память"], ["/automation", "Центр автоматизации"]]
const ACCENTS = [
  ["#ea580c", "AUTERRA"], ["#d97706", "Янтарь"], ["#059669", "Изумруд"], ["#0d9488", "Бирюза"],
  ["#2563eb", "Синий"], ["#4f46e5", "Индиго"], ["#7c3aed", "Фиолетовый"], ["#e11d48", "Роза"], ["#475569", "Графит"],
] as const
const RADII: [Preferences["radius"], string][] = [["sharp", "Строгие"], ["soft", "Мягкие"], ["round", "Округлые"]]
const WIDTHS: [Preferences["content_width"], string][] = [["narrow", "Узкая"], ["wide", "Широкая"], ["full", "Во весь экран"]]
const BACKGROUNDS: [Preferences["background"], string][] = [["plain", "Однотонный"], ["tint", "Мягкое свечение"], ["grid", "Сетка"]]
const NOTIFY: [keyof Preferences["notifications"], string, string][] = [
  ["tasks", "Задачи", "Назначение, смена статуса, просрочка"], ["approvals", "Согласования", "Новые запросы на одобрение действий агентов"],
  ["automation_failures", "Сбои автоматизаций", "Ошибки сценариев и интеграций"], ["agent_replies", "Ответы агентов", "Новые сообщения в чатах с AI-сотрудниками"],
]
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]

function InterfaceTab() {
  const { preferences: p, update, saving, error } = usePreferences()
  const [customColor, setCustomColor] = useState(p.accent_color)
  useEffect(() => setCustomColor(p.accent_color), [p.accent_color])
  const themes: [Preferences["theme"], string, typeof Sun][] = [["light", "Светлая", Sun], ["dark", "Тёмная", Moon], ["system", "Как в системе", Monitor]]
  const commitCustomColor = () => {
    if (/^#[0-9a-f]{6}$/i.test(customColor) && customColor.toLowerCase() !== p.accent_color) update({ accent_color: customColor })
  }
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Card>
        <CardContent className="space-y-6 pt-5">
          <div>
            <div className="mb-2 text-sm font-medium">Тема</div>
            <div className="grid max-w-xl grid-cols-3 gap-3">
              {themes.map(([id, label, Icon]) => (
                <button key={id} type="button" onClick={() => update({ theme: id })} className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-xl border p-4 text-sm transition-colors", p.theme === id ? "border-primary bg-accent" : "hover:bg-muted")}>
                  <Icon className="size-5" />{label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-sm font-medium">Акцентный цвет</div>
            <div className="flex flex-wrap items-center gap-2.5">
              {ACCENTS.map(([color, label]) => (
                <button key={color} type="button" title={label} aria-label={`Акцент: ${label}`} onClick={() => update({ accent_color: color })}
                  className={cn("flex size-9 cursor-pointer items-center justify-center rounded-full ring-offset-2 ring-offset-card transition-transform hover:scale-105", p.accent_color === color && "ring-2 ring-ring")}
                  style={{ backgroundColor: color }}>
                  {p.accent_color === color ? <Check className="size-4 text-white drop-shadow" /> : null}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input type="color" aria-label="Свой акцентный цвет" value={/^#[0-9a-f]{6}$/i.test(customColor) ? customColor : "#ea580c"}
                onChange={(e) => setCustomColor(e.target.value)} onBlur={commitCustomColor}
                className="h-9 w-14 cursor-pointer rounded-md border bg-card p-1" />
              <code className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">{customColor}</code>
              <Button size="xs" variant="outline" onClick={commitCustomColor} disabled={customColor.toLowerCase() === p.accent_color}>Применить цвет</Button>
              <span className="text-xs text-muted-foreground">или выберите готовый оттенок</span>
            </div>
          </div>

          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <Field label="Плотность"><Select value={p.density} onChange={(e) => update({ density: e.target.value as Preferences["density"] })}><option value="comfortable">Свободная</option><option value="compact">Компактная</option></Select></Field>
            <Field label="Стартовая страница"><Select value={p.start_page} onChange={(e) => update({ start_page: e.target.value })}>{START_PAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Скругление углов"><Select value={p.radius} onChange={(e) => update({ radius: e.target.value as Preferences["radius"] })}>{RADII.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Ширина рабочей области"><Select value={p.content_width} onChange={(e) => update({ content_width: e.target.value as Preferences["content_width"] })}>{WIDTHS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          </div>

          <div className="max-w-xl">
            <div className="mb-2 flex items-center justify-between text-sm"><span className="font-medium">Масштаб текста</span><span className="text-xs text-muted-foreground">{p.font_size} из 18</span></div>
            <input type="range" min={12} max={18} step={1} value={p.font_size} aria-label="Масштаб текста"
              onChange={(e) => update({ font_size: Number(e.target.value) })} className="w-full cursor-pointer accent-[var(--primary)]" />
            <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>Компактнее</span><span>Крупнее</span></div>
          </div>

          <div>
            <div className="mb-2 text-sm font-medium">Фон рабочей области</div>
            <div className="grid max-w-xl grid-cols-3 gap-2">
              {BACKGROUNDS.map(([id, label]) => (
                <button key={id} type="button" onClick={() => update({ background: id })}
                  className={cn("cursor-pointer rounded-lg border px-3 py-2 text-xs transition-colors", p.background === id ? "border-primary bg-accent text-accent-foreground" : "hover:bg-muted")}>{label}</button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-3 text-sm"><Switch label="Свёрнутое меню" checked={p.sidebar_collapsed} onChange={(v) => update({ sidebar_collapsed: v })} /> Свёрнутое боковое меню</label>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div className="text-xs text-muted-foreground">{saving ? "Сохранение…" : `Сохраняется автоматически · версия ${p.version}`}</div>
            <Button size="sm" variant="outline" onClick={() => update(APPEARANCE_DEFAULTS)}><RotateCcw /> Сбросить оформление</Button>
          </div>
          {error ? <ErrorBox error={error} title="Настройки не сохранены" /> : null}
        </CardContent>
      </Card>

      <Card className="h-fit xl:sticky xl:top-0">
        <CardHeader><CardTitle>Предпросмотр</CardTitle><Badge tone="brand">{saving ? "Сохраняем…" : "Live"}</Badge></CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border bg-background shadow-xs">
            <div className="flex items-center gap-2 bg-sidebar px-3 py-2 text-sidebar-foreground">
              <span className="size-5 rounded-md bg-primary" />
              <span className="text-xs font-semibold text-white">AUTERRA</span>
            </div>
            <div className="space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="h-2.5 w-24 rounded-full bg-foreground/80" />
                <span className="h-4 w-12 rounded-full bg-primary" />
              </div>
              <div className="rounded-lg border bg-card p-2.5">
                <div className="mb-1.5 h-2 w-16 rounded-full bg-foreground/65" />
                <div className="mb-2 h-1.5 w-full rounded-full bg-muted-foreground/25" />
                <div className="mb-2.5 h-1.5 w-3/4 rounded-full bg-muted-foreground/25" />
                <div className="flex gap-1.5">
                  <span className="h-5 w-14 rounded-md bg-primary" />
                  <span className="h-5 w-12 rounded-md border bg-card" />
                </div>
              </div>
              <div className="flex gap-1.5"><span className="h-5 w-16 rounded-full bg-accent" /><span className="h-5 w-12 rounded-full bg-accent" /></div>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Оформление применяется сразу на всех страницах портала и сохраняется за вашей учётной записью.</p>
        </CardContent>
      </Card>
    </div>
  )
}

function NotificationsTab() {
  const { preferences: p, update } = usePreferences()
  return (
    <Card>
      <CardContent className="divide-y pt-2">
        {NOTIFY.map(([key, title, hint]) => (
          <div key={key} className="flex items-center justify-between gap-4 py-3">
            <div><div className="text-sm font-medium">{title}</div><div className="text-xs text-muted-foreground">{hint}</div></div>
            <Switch label={title} checked={p.notifications[key]} onChange={(v) => update({ notifications: { ...p.notifications, [key]: v } })} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

function OrgTab() {
  const client = useQueryClient()
  const tenant = useQuery({ queryKey: ["settings", "tenant"], queryFn: () => api.get<TenantSettings>("settings/tenant") })
  const [draft, setDraft] = useState<Partial<TenantSettings>>({})
  const save = useMutation({
    mutationFn: () => api.post<TenantSettings>("settings/tenant", { ...draft, expected_version: tenant.data!.version }),
    onSuccess: (s) => { client.setQueryData(["settings", "tenant"], s); setDraft({}) },
  })
  if (tenant.isLoading) return <Skeleton className="h-72" />
  if (tenant.error) return <ErrorBox error={tenant.error} />
  const s = { ...tenant.data!, ...draft }
  const ro = !s.can_edit
  const set = (patch: Partial<TenantSettings>) => setDraft({ ...draft, ...patch })
  return (
    <Card>
      <CardHeader><CardTitle>Организация</CardTitle>{ro ? <Badge>Только просмотр — изменяет администратор платформы</Badge> : null}</CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Название компании"><Input disabled={ro} value={s.company_name} maxLength={120} onChange={(e) => set({ company_name: e.target.value })} /></Field>
          <Field label="Часовой пояс (IANA)"><Input disabled={ro} value={s.timezone} onChange={(e) => set({ timezone: e.target.value })} /></Field>
          <Field label="Валюта отчётов"><Input disabled={ro} value={s.currency} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} /></Field>
          <Field label="Язык"><Select disabled={ro} value={s.locale} onChange={(e) => set({ locale: e.target.value as TenantSettings["locale"] })}><option value="ru-RU">Русский</option><option value="kk-KZ">Қазақша</option><option value="en-US">English</option></Select></Field>
          <Field label="Рабочий день с"><Input disabled={ro} type="time" value={s.work_hours.start} onChange={(e) => set({ work_hours: { ...s.work_hours, start: e.target.value } })} /></Field>
          <Field label="до"><Input disabled={ro} type="time" value={s.work_hours.end} onChange={(e) => set({ work_hours: { ...s.work_hours, end: e.target.value } })} /></Field>
          <Field label="Срок задачи по умолчанию, дней"><Input disabled={ro} type="number" min={0} max={90} value={s.task_default_due_days} onChange={(e) => set({ task_default_due_days: Number(e.target.value) })} /></Field>
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Рабочие дни</div>
          <div className="flex gap-1.5">
            {WEEKDAYS.map((d, i) => {
              const on = s.work_days.includes(i + 1)
              return <button key={d} type="button" disabled={ro} onClick={() => set({ work_days: on ? s.work_days.filter((x) => x !== i + 1) : [...s.work_days, i + 1].sort() })}
                className={cn("size-9 cursor-pointer rounded-md border text-xs disabled:cursor-default", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>{d}</button>
            })}
          </div>
        </div>
        {!ro ? <Button disabled={!Object.keys(draft).length || save.isPending} onClick={() => save.mutate()}><Save /> Сохранить</Button> : null}
        {save.error ? <ErrorBox error={save.error} title="Настройки не сохранены" /> : null}
        <div className="text-xs text-muted-foreground">Версия {s.version}{s.updated_at ? ` · изменено ${formatDateTime(s.updated_at)}` : ""}</div>
      </CardContent>
    </Card>
  )
}

function TemplatesTab() {
  const client = useQueryClient()
  const templates = useQuery({ queryKey: ["dashboard", "templates"], queryFn: () => api.get<{ items: Template[] }>("dashboards/templates") })
  const catalog = useQuery({ queryKey: ["dashboard", "catalog"], queryFn: () => api.get<{ items: CatalogItem[] }>("dashboards/widgets") })
  const [role, setRole] = useState<RoleId>("EMPLOYEE")
  const [draft, setDraft] = useState<WidgetId[] | null>(null)
  const save = useMutation({
    mutationFn: (ids: WidgetId[]) => api.post(`dashboards/templates/${role}`, { layout: ids.map((w, i) => { const c = catalog.data?.items.find((x) => x.id === w); return { id: `${w}-${i + 1}`, widget: w, w: c?.w ?? 2, h: c?.h ?? 1 } }) }),
    onSuccess: () => { setDraft(null); void client.invalidateQueries({ queryKey: ["dashboard"] }) },
  })
  if (templates.isLoading || catalog.isLoading) return <Skeleton className="h-72" />
  if (templates.error) return <ErrorBox error={templates.error} />
  const tpl = templates.data!.items.find((t) => t.role === role)
  const ids = draft ?? (tpl?.layout.map((i) => i.widget) ?? [])
  const titles = new Map((catalog.data?.items ?? []).map((c) => [c.id, c.title]))
  const swap = (i: number, j: number) => { const next = [...ids]; [next[i], next[j]] = [next[j], next[i]]; setDraft(next) }
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <Card className="h-fit"><CardContent className="space-y-1 pt-3">
        {ROLE_IDS.map((r) => {
          const t = templates.data!.items.find((x) => x.role === r)
          return <button key={r} type="button" onClick={() => { setRole(r); setDraft(null) }} className={cn("flex w-full cursor-pointer items-center justify-between rounded-md px-3 py-2 text-left text-sm", r === role ? "bg-accent" : "hover:bg-muted")}>{ROLE_LABELS[r]}{t?.source === "TENANT_TEMPLATE" ? <Badge tone="brand">свой</Badge> : null}</button>
        })}
      </CardContent></Card>
      <Card>
        <CardHeader><CardTitle>Дашборд по умолчанию: {ROLE_LABELS[role]}</CardTitle><Badge>{tpl?.source === "TENANT_TEMPLATE" ? "Шаблон организации" : "Стандарт"}</Badge></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">Пользователи роли видят этот набор, пока не настроят свой дашборд. Сервер не даст добавить виджет, к данным которого у роли нет доступа.</p>
          <ol className="space-y-1.5">
            {ids.map((w, i) => (
              <li key={`${w}-${i}`} className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
                <span className="w-5 text-xs text-muted-foreground">{i + 1}</span><span className="flex-1">{titles.get(w) ?? w}</span>
                <Button size="icon-sm" variant="ghost" aria-label="Выше" disabled={i === 0} onClick={() => swap(i, i - 1)}><ArrowUp /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Ниже" disabled={i === ids.length - 1} onClick={() => swap(i, i + 1)}><ArrowDown /></Button>
                <Button size="xs" variant="ghost" onClick={() => setDraft(ids.filter((_, k) => k !== i))}>Убрать</Button>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-1.5">
            {(catalog.data?.items ?? []).filter((c) => !ids.includes(c.id) && (tpl?.available ?? []).includes(c.id)).map((c) => <Button key={c.id} size="xs" variant="outline" onClick={() => setDraft([...ids, c.id])}>+ {c.title}</Button>)}
          </div>
          <Button disabled={!draft || save.isPending} onClick={() => save.mutate(ids)}><Save /> Сохранить шаблон</Button>
          {save.error ? <ErrorBox error={save.error} title="Шаблон отклонён" /> : null}
        </CardContent>
      </Card>
    </div>
  )
}

function KpiTab() {
  const client = useQueryClient()
  const [period, setPeriod] = useState<"day" | "week" | "month">("week")
  const values = useQuery({ queryKey: ["kpi", "values", period], queryFn: () => api.get<{ items: KpiValue[] }>(`kpi/values?period=${period}`) })
  const [draft, setDraft] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: async () => { for (const [id, v] of Object.entries(draft)) await api.post(`kpi/targets/${id}`, { period, target: v.trim() === "" ? null : Number(v) }) },
    onSuccess: () => { setDraft({}); void client.invalidateQueries({ queryKey: ["kpi"] }); void client.invalidateQueries({ queryKey: ["widget"] }) },
  })
  if (values.error) return <ErrorBox error={values.error} />
  return (
    <Card>
      <CardHeader><CardTitle>Цели KPI</CardTitle>
        <Tabs<"day" | "week" | "month"> value={period} onChange={(p) => { setPeriod(p); setDraft({}) }} items={[{ id: "day", label: "День" }, { id: "week", label: "Неделя" }, { id: "month", label: "Месяц" }]} />
      </CardHeader>
      <CardContent>
        {values.isLoading ? <Skeleton className="h-48" /> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-2">Показатель</th><th>Лучше</th><th className="w-48">Цель</th></tr></thead>
            <tbody>
              {values.data!.items.map((k) => (
                <tr key={k.id} className="border-t">
                  <td className="py-2"><div className="font-medium">{k.title}</div><div className="text-xs text-muted-foreground">{k.description}</div></td>
                  <td className="text-xs">{k.direction === "up" ? "больше" : "меньше"}</td>
                  <td><Input type="number" min={0} placeholder="не задана" value={draft[k.id] ?? (k.target === null ? "" : String(k.target))} onChange={(e) => setDraft({ ...draft, [k.id]: e.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Button className="mt-4" disabled={!Object.keys(draft).length || save.isPending} onClick={() => save.mutate()}><Save /> Сохранить цели</Button>
        {save.error ? <div className="mt-3"><ErrorBox error={save.error} title="Цели не сохранены" /></div> : null}
      </CardContent>
    </Card>
  )
}

export default function SettingsPage() {
  const { can } = useSession()
  const [tab, setTab] = useState<Tab>("ui")
  const manage = can("dashboards.manage")
  const items: { id: Tab; label: string }[] = [{ id: "ui", label: "Интерфейс" }, { id: "notifications", label: "Уведомления" }, { id: "org", label: "Организация" }]
  if (manage) items.push({ id: "templates", label: "Дашборды ролей" }, { id: "kpi", label: "Цели KPI" })
  return (
    <div>
      <PageHeader title="Настройки" description="Личные настройки сохраняются на сервере и следуют за вами на любом устройстве. Настройки организации меняет администратор; изменения пишутся в журнал аудита." />
      <div className="mb-4"><Tabs<Tab> value={tab} onChange={setTab} items={items} /></div>
      {tab === "ui" ? <InterfaceTab /> : null}
      {tab === "notifications" ? <NotificationsTab /> : null}
      {tab === "org" ? <OrgTab /> : null}
      {tab === "templates" && manage ? <TemplatesTab /> : null}
      {tab === "kpi" && manage ? <KpiTab /> : null}
    </div>
  )
}
