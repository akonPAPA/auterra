import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { GripVertical, LayoutGrid, Minus, Plus, RotateCcw, Save, Trash2, X } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, PageHeader } from "@/components/ui/card"
import { Badge, ErrorBox, Skeleton } from "@/components/ui/feedback"
import { Select } from "@/components/ui/form"
import { Dialog } from "@/components/ui/overlay"
import { WidgetBody, type LayoutItem, type WidgetId, type WidgetOptions } from "@/components/widgets"
import { api } from "@/lib/api"
import { ROLE_LABELS, isRoleId } from "@/lib/roles"
import { cn } from "@/lib/utils"

type Dashboard = { role: string; source: "USER" | "TENANT_TEMPLATE" | "DEFAULT"; version: number; layout: LayoutItem[] }
type CatalogItem = { id: WidgetId; title: string; category: string; w: number; h: number; description: string }

const SOURCE_LABEL: Record<Dashboard["source"], string> = { USER: "Ваша раскладка", TENANT_TEMPLATE: "Шаблон организации", DEFAULT: "Стандарт роли" }
const ROW_HEIGHT = { 1: "row-span-1", 2: "row-span-2", 3: "row-span-3" } as const
const COL_SPAN = { 1: "md:col-span-1", 2: "md:col-span-2", 3: "md:col-span-3", 4: "md:col-span-4" } as const

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n))
}

function AddWidgetDialog({ catalog, onAdd, onClose }: { catalog: CatalogItem[]; onAdd: (w: CatalogItem) => void; onClose: () => void }) {
  const categories = [...new Set(catalog.map((c) => c.category))]
  return (
    <Dialog open onClose={onClose} title="Добавить виджет" description="Доступны только виджеты, разрешённые вашей роли." className="max-w-2xl">
      <div className="space-y-4">
        {categories.map((cat) => (
          <div key={cat}>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{cat}</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {catalog.filter((c) => c.category === cat).map((c) => (
                <button key={c.id} type="button" onClick={() => onAdd(c)} className="cursor-pointer rounded-lg border p-3 text-left transition-colors hover:border-primary hover:bg-accent/40">
                  <div className="text-sm font-medium">{c.title}</div>
                  <div className="text-xs text-muted-foreground">{c.description}</div>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  )
}

export default function DashboardPage() {
  const client = useQueryClient()
  const dashboard = useQuery({ queryKey: ["dashboard", "me"], queryFn: () => api.get<Dashboard>("dashboards/me") })
  const catalog = useQuery({ queryKey: ["dashboard", "catalog"], queryFn: () => api.get<{ items: CatalogItem[] }>("dashboards/widgets"), staleTime: 10 * 60_000 })
  const [draft, setDraft] = useState<LayoutItem[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const done = (d: Dashboard) => { client.setQueryData(["dashboard", "me"], d); setDraft(null) }
  const save = useMutation({ mutationFn: (layout: LayoutItem[]) => api.post<Dashboard>("dashboards/me", { layout, expected_version: dashboard.data?.version ?? 0 }), onSuccess: done })
  const reset = useMutation({ mutationFn: () => api.post<Dashboard>("dashboards/me/reset"), onSuccess: done })

  if (dashboard.isLoading) return <Skeleton className="h-96" />
  if (dashboard.error) return <ErrorBox error={dashboard.error} />
  const d = dashboard.data!
  const editing = draft !== null
  const layout = draft ?? d.layout
  const titles = new Map((catalog.data?.items ?? []).map((c) => [c.id, c.title]))
  const roleLabel = isRoleId(d.role) ? ROLE_LABELS[d.role] : d.role

  const patch = (id: string, change: Partial<LayoutItem>) => setDraft(layout.map((i) => (i.id === id ? { ...i, ...change } : i)))
  const move = (from: string, to: string) => {
    const next = [...layout]
    const a = next.findIndex((i) => i.id === from)
    const b = next.findIndex((i) => i.id === to)
    if (a < 0 || b < 0 || a === b) return
    next.splice(b, 0, next.splice(a, 1)[0])
    setDraft(next)
  }
  const add = (c: CatalogItem) => {
    let n = 1
    while (layout.some((i) => i.id === `${c.id}-${n}`)) n += 1
    setDraft([...layout, { id: `${c.id}-${n}`, widget: c.id, w: c.w, h: c.h, options: {} }])
    setAdding(false)
  }

  return (
    <div>
      <PageHeader
        title="Дашборд"
        description={`${roleLabel} · ${SOURCE_LABEL[d.source]}. Виджеты подгружаются по мере прокрутки; данные проверяются по вашим полномочиям на сервере.`}
        actions={editing ? (
          <>
            <Button variant="outline" onClick={() => setAdding(true)}><Plus /> Добавить виджет</Button>
            <Button variant="ghost" onClick={() => setDraft(null)}><X /> Отмена</Button>
            <Button disabled={save.isPending} onClick={() => save.mutate(layout)}><Save /> Сохранить</Button>
          </>
        ) : (
          <>
            {d.source === "USER" ? <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}><RotateCcw /> Сбросить к шаблону</Button> : null}
            <Button variant="outline" onClick={() => setDraft(d.layout)}><LayoutGrid /> Настроить</Button>
          </>
        )}
      />
      {save.error ? <div className="mb-3"><ErrorBox error={save.error} title="Раскладка не сохранена" /></div> : null}
      <div className="grid auto-rows-[170px] grid-cols-1 gap-4 md:grid-cols-4">
        {layout.map((item) => (
          <Card
            key={item.id}
            draggable={editing}
            onDragStart={(e) => { e.dataTransfer.setData("text/plain", item.id); e.dataTransfer.effectAllowed = "move"; setDragId(item.id) }}
            onDragEnd={() => setDragId(null)}
            onDragOver={(e) => { if (editing) e.preventDefault() }}
            onDrop={(e) => { e.preventDefault(); if (dragId) move(dragId, item.id); setDragId(null) }}
            className={cn("flex min-h-0 flex-col overflow-hidden", COL_SPAN[clamp(item.w, 1, 4) as 1 | 2 | 3 | 4], ROW_HEIGHT[clamp(item.h, 1, 3) as 1 | 2 | 3], editing && "ring-1 ring-dashed ring-primary/40", dragId === item.id && "opacity-50")}
          >
            <div className="flex items-center gap-2 px-4 pt-3 pb-2">
              {editing ? <GripVertical className="size-4 cursor-grab text-muted-foreground" /> : null}
              <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{titles.get(item.widget) ?? item.widget}</h3>
              {item.widget === "kpi_cards" ? (
                <Select className="h-7 w-28 text-xs" value={item.options.period ?? "week"} onChange={(e) => {
                  const options: WidgetOptions = { ...item.options, period: e.target.value as WidgetOptions["period"] }
                  if (editing) patch(item.id, { options })
                  else save.mutate(layout.map((i) => (i.id === item.id ? { ...i, options } : i)))
                }}>
                  <option value="day">День</option><option value="week">Неделя</option><option value="month">Месяц</option>
                </Select>
              ) : null}
              {editing ? (
                <span className="flex items-center gap-0.5">
                  <Badge>{item.w}×{item.h}</Badge>
                  <Button size="icon-sm" variant="ghost" aria-label="Уже" onClick={() => patch(item.id, { w: clamp(item.w - 1, 1, 4) })}><Minus /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Шире" onClick={() => patch(item.id, { w: clamp(item.w + 1, 1, 4) })}><Plus /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Выше/ниже" onClick={() => patch(item.id, { h: item.h >= 3 ? 1 : item.h + 1 })}><LayoutGrid /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Удалить" onClick={() => setDraft(layout.filter((i) => i.id !== item.id))}><Trash2 /></Button>
                </span>
              ) : null}
            </div>
            <div className="min-h-0 flex-1 px-4 pb-3"><WidgetBody item={item} /></div>
          </Card>
        ))}
      </div>
      {editing && !layout.length ? <div className="mt-4 text-center text-sm text-muted-foreground">Дашборд пуст — добавьте виджеты.</div> : null}
      {adding && catalog.data ? <AddWidgetDialog catalog={catalog.data.items} onAdd={add} onClose={() => setAdding(false)} /> : null}
    </div>
  )
}
