import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Bot, ClipboardList, Columns3, List, Plus, Search, UserRound, Workflow } from "lucide-react"
import { useDeferredValue, useState } from "react"
import { useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { Card, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, Skeleton, Spinner, type Tone } from "@/components/ui/feedback"
import { Field, Input, Select, Textarea } from "@/components/ui/form"
import { Dialog, Sheet, Tabs } from "@/components/ui/overlay"
import { VirtualList } from "@/components/ui/virtual-list"
import { api, ApiError, query } from "@/lib/api"
import { useCursorList } from "@/lib/cursor"
import { cn, formatDateTime, formatRelative } from "@/lib/utils"

const STATUSES = ["BACKLOG", "TODO", "IN_PROGRESS", "WAITING_APPROVAL", "BLOCKED", "DONE", "CANCELLED"] as const
type Status = (typeof STATUSES)[number]
type Priority = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
type SourceKind = "MANUAL" | "AGENT" | "AUTOMATION"
type View = "all" | "mine" | "created" | "overdue" | "agent" | "automation"
type Task = {
  id: string; title: string; description: string; status: Status; priority: Priority; due_at: string | null; assignee_id: string | null
  department_id: string | null; created_by: string; source_kind: SourceKind; version: number; created_at: string; updated_at: string; allowed_transitions?: Status[]
}
type Summary = { by_status: Record<Status, number>; total: number; transitions: Record<Status, Status[]> }
type TaskEvent = { id: number; actor_id: string; kind: string; detail: Record<string, unknown>; created_at: string }

const STATUS_LABEL: Record<Status, string> = { BACKLOG: "Бэклог", TODO: "К выполнению", IN_PROGRESS: "В работе", WAITING_APPROVAL: "Согласование", BLOCKED: "Блокер", DONE: "Готово", CANCELLED: "Отменено" }
const PRIORITY: Record<Priority, [Tone, string]> = { LOW: ["neutral", "Низкий"], MEDIUM: ["info", "Средний"], HIGH: ["warning", "Высокий"], CRITICAL: ["danger", "Критичный"] }
const VIEWS: { id: View; label: string }[] = [
  { id: "all", label: "Все" }, { id: "mine", label: "Мои" }, { id: "created", label: "Созданные мной" }, { id: "overdue", label: "Просроченные" },
  { id: "agent", label: "От агентов" }, { id: "automation", label: "От автоматизаций" },
]

function viewParams(view: View): { view?: string; source_kind?: SourceKind } {
  switch (view) {
    case "all": return {}
    case "mine": case "created": case "overdue": return { view }
    case "agent": return { source_kind: "AGENT" }
    case "automation": return { source_kind: "AUTOMATION" }
    default: {
      const never: never = view
      return never
    }
  }
}

function SourceIcon({ kind }: { kind: SourceKind }) {
  switch (kind) {
    case "MANUAL": return <UserRound className="size-3.5 text-muted-foreground" aria-label="вручную" />
    case "AGENT": return <Bot className="size-3.5 text-sky-600" aria-label="агент" />
    case "AUTOMATION": return <Workflow className="size-3.5 text-orange-600" aria-label="автоматизация" />
    default: {
      const never: never = kind
      return never
    }
  }
}

function Due({ task }: { task: Task }) {
  if (!task.due_at) return null
  const overdue = new Date(task.due_at).getTime() < Date.now() && task.status !== "DONE" && task.status !== "CANCELLED"
  return <span className={cn("text-xs", overdue ? "font-medium text-red-600" : "text-muted-foreground")} title={formatDateTime(task.due_at)}>{formatRelative(task.due_at)}</span>
}

function useRefresh() {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: ["tasks"] })
    void client.invalidateQueries({ queryKey: ["widget"] })
  }
}

function CreateDialog({ onClose }: { onClose: () => void }) {
  const refresh = useRefresh()
  const [form, setForm] = useState({ title: "", description: "", priority: "MEDIUM" as Priority, due: "", assignee_id: "" })
  const create = useMutation({
    mutationFn: () => api.post<Task>("tasks", { title: form.title, description: form.description, priority: form.priority, due_at: form.due ? new Date(form.due).toISOString() : null, assignee_id: form.assignee_id.trim() || null }),
    onSuccess: () => { refresh(); onClose() },
  })
  return (
    <Dialog open onClose={onClose} title="Новая задача" footer={<Button disabled={!form.title.trim() || create.isPending} onClick={() => create.mutate()}><Plus /> Создать</Button>}>
      <div className="space-y-3">
        <Field label="Название"><Input value={form.title} maxLength={300} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Описание"><Textarea value={form.description} maxLength={20_000} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Приоритет"><Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}>{(Object.keys(PRIORITY) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY[p][1]}</option>)}</Select></Field>
          <Field label="Срок"><Input type="datetime-local" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></Field>
          <Field label="Исполнитель (ID)"><Input value={form.assignee_id} onChange={(e) => setForm({ ...form, assignee_id: e.target.value })} /></Field>
        </div>
        {create.error ? <ErrorBox error={create.error} title="Задача не создана" /> : null}
      </div>
    </Dialog>
  )
}

function TaskDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useRefresh()
  const task = useQuery({ queryKey: ["tasks", "one", id], queryFn: () => api.get<Task>(`tasks/${id}`) })
  const events = useQuery({ queryKey: ["tasks", "events", id], queryFn: () => api.get<{ items: TaskEvent[] }>(`tasks/${id}/events`) })
  const [note, setNote] = useState("")
  const [assignee, setAssignee] = useState("")
  const move = useMutation({
    mutationFn: (target: Status) => api.post(`tasks/${id}/status`, { target, expected_version: task.data!.version, note }),
    onSuccess: () => { setNote(""); refresh() },
  })
  const assign = useMutation({ mutationFn: () => api.post(`tasks/${id}/assign`, { assignee_id: assignee.trim(), expected_version: task.data!.version }), onSuccess: () => { setAssignee(""); refresh() } })
  const t = task.data
  return (
    <Sheet open onClose={onClose} title={t ? <span className="flex items-center gap-2"><SourceIcon kind={t.source_kind} /> {t.title}</span> : "Задача"}>
      {task.error ? <ErrorBox error={task.error} /> : !t ? <Skeleton className="h-64" /> : (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{STATUS_LABEL[t.status]}</Badge><Badge tone={PRIORITY[t.priority][0]}>{PRIORITY[t.priority][1]}</Badge><Due task={t} />
            <span className="text-xs text-muted-foreground">v{t.version} · создал {t.created_by} · {formatDateTime(t.created_at)}</span>
          </div>
          {t.description ? <p className="whitespace-pre-wrap text-muted-foreground">{t.description}</p> : null}
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <dt className="text-muted-foreground">Исполнитель</dt><dd>{t.assignee_id ?? "—"}</dd>
            <dt className="text-muted-foreground">Отдел</dt><dd>{t.department_id ?? "—"}</dd>
            <dt className="text-muted-foreground">Источник</dt><dd>{{ MANUAL: "Вручную", AGENT: "AI-агент", AUTOMATION: "Автоматизация" }[t.source_kind]}</dd>
          </dl>
          {t.allowed_transitions?.length ? (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="text-xs font-medium text-muted-foreground">Перевести в статус</div>
              <Input placeholder="Комментарий (необязательно)" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
              <div className="flex flex-wrap gap-2">{t.allowed_transitions.map((s) => <Button key={s} size="xs" variant={s === "DONE" ? "default" : "outline"} disabled={move.isPending} onClick={() => move.mutate(s)}>{STATUS_LABEL[s]}</Button>)}</div>
              {move.error ? <ErrorBox error={move.error} title={move.error instanceof ApiError && move.error.status === 409 ? "Задача изменилась — обновлено, повторите" : "Переход отклонён"} /> : null}
            </div>
          ) : <div className="text-xs text-muted-foreground">{t.status === "DONE" || t.status === "CANCELLED" ? "Задача закрыта — дальнейших переходов нет." : "Изменять задачу могут создатель, исполнитель или руководитель."}</div>}
          <div className="flex items-end gap-2">
            <Field label="Назначить исполнителя (ID)"><Input value={assignee} onChange={(e) => setAssignee(e.target.value)} /></Field>
            <Button size="sm" variant="outline" disabled={!assignee.trim() || assign.isPending} onClick={() => assign.mutate()}>Назначить</Button>
          </div>
          {assign.error ? <ErrorBox error={assign.error} title="Назначение отклонено" /> : null}
          <div>
            <div className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Хронология</div>
            {events.isLoading ? <Spinner /> : (
              <ol className="relative space-y-3 border-l pl-4">
                {(events.data?.items ?? []).map((e) => (
                  <li key={e.id} className="text-xs">
                    <span className="absolute -left-1.5 mt-1 size-3 rounded-full border-2 border-card bg-primary" />
                    <div className="font-medium">{e.kind === "created" ? "Создана" : e.kind === "assigned" ? `Назначена: ${String(e.detail.assignee_id)}` : e.kind === "status_changed" ? `${STATUS_LABEL[e.detail.from as Status] ?? e.detail.from} → ${STATUS_LABEL[e.detail.to as Status] ?? e.detail.to}` : e.kind}</div>
                    {e.detail.note ? <div className="text-muted-foreground">«{String(e.detail.note)}»</div> : null}
                    <div className="text-muted-foreground">{e.actor_id} · {formatDateTime(e.created_at)}</div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </Sheet>
  )
}

function TaskRowView({ t, onOpen }: { t: Task; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="grid w-full cursor-pointer grid-cols-[20px_1fr_120px_110px_130px_110px] items-center gap-3 border-b px-4 py-2.5 text-left text-sm hover:bg-muted/50">
      <SourceIcon kind={t.source_kind} />
      <span className="truncate font-medium">{t.title}</span>
      <Badge tone="brand" className="w-fit">{STATUS_LABEL[t.status]}</Badge>
      <Badge tone={PRIORITY[t.priority][0]} className="w-fit">{PRIORITY[t.priority][1]}</Badge>
      <span className="truncate text-xs text-muted-foreground">{t.assignee_id ?? "не назначена"}</span>
      <Due task={t} />
    </button>
  )
}

function KanbanColumn({ status, count, filters, dragging, allowed, onDragStart, onDragEnd, onDrop, onOpen }: {
  status: Status; count: number; filters: Record<string, string | undefined>; dragging: Task | null; allowed: boolean
  onDragStart: (t: Task) => void; onDragEnd: () => void; onDrop: (status: Status) => void; onOpen: (id: string) => void
}) {
  const list = useCursorList<Task>(["tasks", "list"], "tasks", { ...filters, status }, { limit: 25 })
  return (
    <div
      onDragOver={(e) => { if (allowed) e.preventDefault() }}
      onDrop={(e) => { e.preventDefault(); onDrop(status) }}
      className={cn("flex w-72 shrink-0 select-none flex-col rounded-xl border bg-muted/40", dragging && (allowed ? "border-primary ring-2 ring-primary/30" : "opacity-50"))}
    >
      <div className="flex items-center justify-between px-3 py-2 text-xs font-semibold">{STATUS_LABEL[status]} <Badge>{count}</Badge></div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {list.items.map((t) => (
          <div key={t.id} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; onDragStart(t) }} onDragEnd={onDragEnd} onClick={() => onOpen(t.id)} className="cursor-pointer rounded-lg border bg-card p-2.5 text-sm shadow-xs hover:border-primary/50">
            <div className="flex items-start gap-1.5"><SourceIcon kind={t.source_kind} /><span className="line-clamp-2 flex-1 font-medium">{t.title}</span></div>
            <div className="mt-1.5 flex items-center justify-between gap-2"><Badge tone={PRIORITY[t.priority][0]}>{PRIORITY[t.priority][1]}</Badge><Due task={t} /></div>
            {t.assignee_id ? <div className="mt-1 truncate text-[11px] text-muted-foreground">{t.assignee_id}</div> : null}
          </div>
        ))}
        {list.isLoading ? <Skeleton className="h-16" /> : null}
        {list.hasNextPage ? <Button size="xs" variant="ghost" className="w-full" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Ещё</Button> : null}
      </div>
    </div>
  )
}

export default function TasksPage() {
  const [params, setParams] = useSearchParams()
  const refresh = useRefresh()
  const [mode, setMode] = useState<"list" | "kanban">("kanban")
  const [view, setView] = useState<View>((params.get("view") as View) ?? "all")
  const [priority, setPriority] = useState<Priority | "">("")
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState(false)
  const [dragging, setDragging] = useState<Task | null>(null)
  const q = useDeferredValue(search.trim())
  const filters = { ...viewParams(view), priority: priority || undefined, q: q || undefined }
  const summary = useQuery({ queryKey: ["tasks", "summary", filters], queryFn: () => api.get<Summary>(`tasks/summary${query(filters)}`) })
  const list = useCursorList<Task>(["tasks", "list"], "tasks", { ...filters, status: params.get("status") ?? undefined }, { limit: 50, enabled: mode === "list" })
  const move = useMutation({ mutationFn: ({ t, target }: { t: Task; target: Status }) => api.post(`tasks/${t.id}/status`, { target, expected_version: t.version }), onSettled: refresh })
  const open = (id: string) => setParams((p) => { p.set("task", id); return p })
  const openId = params.get("task")
  const transitions = summary.data?.transitions
  const columns = STATUSES.filter((s) => s !== "CANCELLED" || (summary.data?.by_status.CANCELLED ?? 0) > 0)

  return (
    <div>
      <PageHeader title="Задачи" description="Задачи сотрудников, AI-агентов и автоматизаций. Переходы между статусами проверяются сервером по state machine; конфликт версий не перезаписывает чужие изменения."
        actions={<>
          <Tabs<"list" | "kanban"> value={mode} onChange={setMode} items={[{ id: "kanban", label: "Канбан" }, { id: "list", label: "Список" }]} />
          <Button onClick={() => setCreating(true)}><Plus /> Новая задача</Button>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs<View> value={view} onChange={setView} items={VIEWS.map((v) => ({ ...v, count: v.id === view ? summary.data?.total : undefined }))} />
        <div className="relative w-64"><Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" /><Input className="pl-8" placeholder="Поиск по названию" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select className="w-48" value={priority} onChange={(e) => setPriority(e.target.value as Priority | "")}>
          <option value="">Любой приоритет</option>
          {(Object.keys(PRIORITY) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY[p][1]}</option>)}
        </Select>
        {mode === "kanban" ? <Columns3 className="ml-auto size-4 text-muted-foreground" /> : <List className="ml-auto size-4 text-muted-foreground" />}
      </div>
      {move.error ? <div className="mb-3"><ErrorBox error={move.error} title="Перемещение отклонено" /></div> : null}
      {summary.error ? <ErrorBox error={summary.error} /> : mode === "kanban" ? (
        <div className="flex h-[calc(100vh-300px)] min-h-96 gap-3 overflow-x-auto pb-2">
          {columns.map((s) => (
            <KanbanColumn key={s} status={s} count={summary.data?.by_status[s] ?? 0} filters={filters} dragging={dragging}
              allowed={!!dragging && (transitions?.[dragging.status] ?? []).includes(s)} onDragStart={setDragging} onDragEnd={() => setDragging(null)} onOpen={open}
              onDrop={(target) => { if (dragging && dragging.status !== target && (transitions?.[dragging.status] ?? []).includes(target)) move.mutate({ t: dragging, target }); setDragging(null) }} />
          ))}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <VirtualList className="h-[calc(100vh-320px)] min-h-72" items={list.items} estimateSize={46} getKey={(t) => t.id}
            hasNextPage={list.hasNextPage} isFetchingNextPage={list.isFetchingNextPage} fetchNextPage={list.fetchNextPage}
            empty={list.isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : <div className="p-6"><Empty title="Задач нет" icon={<ClipboardList className="size-6" />} /></div>}
            renderItem={(t) => <TaskRowView t={t} onOpen={() => open(t.id)} />} />
        </Card>
      )}
      {creating ? <CreateDialog onClose={() => setCreating(false)} /> : null}
      {openId ? <TaskDrawer id={openId} onClose={() => setParams((p) => { p.delete("task"); return p })} /> : null}
    </div>
  )
}
