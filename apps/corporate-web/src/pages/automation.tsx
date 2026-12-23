import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Activity, Pause, Play, Rocket, ShieldCheck, Workflow } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/card"
import { Badge, Dot, Empty, ErrorBox, NotConfigured, Skeleton, type Tone } from "@/components/ui/feedback"
import { Field, Input, Select, Switch } from "@/components/ui/form"
import { Dialog, Tabs } from "@/components/ui/overlay"
import { VirtualList } from "@/components/ui/virtual-list"
import { ExecutionBadge, WorkflowStateBadge } from "@/components/workflow-state"
import { api, ApiError } from "@/lib/api"
import type { AutomationBinding, AutomationExecution, AutomationHealth, AutomationWorkflow, ExecutionStatus } from "@/lib/automation"
import { useCursorList } from "@/lib/cursor"
import { useSession } from "@/lib/session"
import { formatDateTime } from "@/lib/utils"

type Tab = "workflows" | "executions" | "errors" | "bindings"
type Plan = { workflow_id: string; name: string; sha256: string; action: "REGISTER" | "UPDATE" | "UNCHANGED"; webhook_path: string | null; violations: { node: string; type: string; rule: string }[] }

const EVENT_LABELS: Record<string, string> = {
  "task.created": "Создана задача", "task.overdue": "Задача просрочена", "document.uploaded": "Загружен документ", "integration.failed": "Сбой интеграции",
  "integration.received": "Входящее событие интеграции",
}
const RULE_LABELS: Record<string, string> = {
  FORBIDDEN_NODE: "Запрещённый узел (код, shell, SQL, файлы)", COMMUNITY_NODE: "Сторонний узел", HTTP_ONLY_TO_BRAIN_FACADE: "HTTP-запрос не к фасаду Brain",
}
const HEALTH: Record<AutomationHealth["status"], [Tone, string]> = { UP: ["success", "Работает"], DEGRADED: ["warning", "Есть ошибки"], DOWN: ["danger", "Недоступен"], NOT_CONFIGURED: ["neutral", "Не настроен"] }

function HealthCard() {
  const health = useQuery({ queryKey: ["automation", "health"], queryFn: () => api.get<AutomationHealth>("automation/health"), refetchInterval: 30_000 })
  if (health.isLoading) return <Skeleton className="h-24" />
  if (health.error) return <ErrorBox error={health.error} />
  const h = health.data!
  const [tone, label] = HEALTH[h.status]
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-6 pt-4">
        <div className="flex items-center gap-2 text-sm font-medium"><Dot tone={tone} pulse={h.status === "UP"} /> Движок автоматизаций: {label}</div>
        <div className="text-sm"><span className="text-muted-foreground">Ошибок за 24 ч: </span><b>{h.failed_24h ?? "—"}</b></div>
        {h.detail ? <div className="text-xs text-muted-foreground">{h.detail}</div> : null}
        <div className="ml-auto text-xs text-muted-foreground">Проверено {formatDateTime(h.checked_at)}</div>
      </CardContent>
      {h.status === "NOT_CONFIGURED" ? <div className="px-5 pb-4"><NotConfigured title="Движок не подключён">Задайте AUTERRA_N8N_URL и AUTERRA_N8N_API_KEY для Brain. Ключ хранится только на сервере.</NotConfigured></div> : null}
    </Card>
  )
}

function RegisterDialog({ workflow, onClose }: { workflow: AutomationWorkflow; onClose: () => void }) {
  const client = useQueryClient()
  const [key, setKey] = useState(workflow.template_key ?? (workflow.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || `wf-${workflow.id}`))
  const [version, setVersion] = useState(workflow.template_version ?? "1.0.0")
  const [plan, setPlan] = useState<Plan | null>(null)
  const review = useMutation({ mutationFn: () => api.post<{ plan: Plan }>(`automation/workflows/${workflow.id}/register`, { template_key: key, version, dry_run: true }), onSuccess: (r) => setPlan(r.plan) })
  const approve = useMutation({
    mutationFn: () => api.post(`automation/workflows/${workflow.id}/register`, { template_key: key, version, dry_run: false, approve_sha256: plan?.sha256 }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["automation"] }); onClose() },
  })
  const blocked = !plan || plan.violations.length > 0
  return (
    <Dialog open onClose={onClose} title={`Утверждение: ${workflow.name}`} description="Сначала проверка (dry-run): линтер политики и SHA-256 определения. Утверждается ровно проверенная версия; любое изменение потом отправит workflow в карантин."
      footer={<>
        <Button variant="outline" onClick={() => review.mutate()} disabled={review.isPending}>Проверить</Button>
        <Button onClick={() => approve.mutate()} disabled={blocked || approve.isPending}><ShieldCheck /> Утвердить версию</Button>
      </>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ключ шаблона"><Input value={key} onChange={(e) => { setKey(e.target.value); setPlan(null) }} /></Field>
        <Field label="Версия (semver)"><Input value={version} onChange={(e) => { setVersion(e.target.value); setPlan(null) }} /></Field>
      </div>
      {review.error ? <div className="mt-3"><ErrorBox error={review.error} title="Проверка не выполнена" /></div> : null}
      {plan ? (
        <div className="mt-4 space-y-2 rounded-lg border p-3 text-sm">
          <div className="flex items-center gap-2"><Badge tone={plan.action === "UNCHANGED" ? "neutral" : "info"}>{plan.action}</Badge> <span className="font-mono text-xs break-all">{plan.sha256}</span></div>
          <div className="text-xs text-muted-foreground">Триггер запуска: {plan.webhook_path ? <code>{plan.webhook_path}</code> : "нет (workflow нельзя запускать из AUTERRA)"}</div>
          {plan.violations.length ? (
            <ul className="space-y-1">
              {plan.violations.map((v) => <li key={v.node + v.rule} className="text-xs text-red-600"><b>{v.node}</b> · {RULE_LABELS[v.rule] ?? v.rule} <span className="opacity-70">({v.type})</span></li>)}
            </ul>
          ) : <div className="text-xs text-emerald-600">Нарушений политики нет</div>}
        </div>
      ) : null}
      {approve.error ? <div className="mt-3"><ErrorBox error={approve.error} title={approve.error instanceof ApiError && approve.error.status === 403 ? "Нужна повторная аутентификация (step-up)" : "Утверждение отклонено"} /></div> : null}
    </Dialog>
  )
}

function WorkflowsTab({ manage }: { manage: boolean }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const list = useCursorList<AutomationWorkflow>(["automation", "workflows"], "automation/workflows", {}, { limit: 50 })
  const [registering, setRegistering] = useState<AutomationWorkflow | null>(null)
  const action = useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: "activate" | "deactivate" | "run" }) => api.post(`automation/workflows/${id}/${verb}`, verb === "run" ? { input: {} } : {}),
    onSuccess: () => client.invalidateQueries({ queryKey: ["automation"] }),
  })
  return (
    <>
      {list.error ? <ErrorBox error={list.error} /> : null}
      {action.error ? <div className="mb-3"><ErrorBox error={action.error} title="Действие отклонено" /></div> : null}
      <Card className="overflow-hidden">
        <VirtualList
          className="h-[calc(100vh-380px)] min-h-72"
          items={list.items}
          estimateSize={60}
          getKey={(w) => w.id}
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          empty={list.isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : <div className="p-6"><Empty title="Workflow пока нет" icon={<Workflow className="size-6" />}>Создайте сценарий в AUTERRA Studio и утвердите его здесь.</Empty></div>}
          renderItem={(w) => (
            <div className="flex items-center gap-3 border-b px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="truncate font-medium">{w.name}</span><WorkflowStateBadge state={w.state} />{w.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>
                <div className="text-xs text-muted-foreground">{w.template_key ? `${w.template_key} v${w.template_version}` : "без утверждённой версии"} · изменён {w.updated_at ? formatDateTime(w.updated_at) : "—"}</div>
              </div>
              <Button size="xs" variant="ghost" onClick={() => navigate(`/studio?workflow=${encodeURIComponent(w.id)}`)}>Открыть в Studio</Button>
              {manage ? (
                <>
                  <Button size="xs" variant="outline" onClick={() => setRegistering(w)}><ShieldCheck /> Утвердить</Button>
                  {w.active
                    ? <Button size="xs" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ id: w.id, verb: "deactivate" })}><Pause /> Выключить</Button>
                    : <Button size="xs" disabled={action.isPending || w.state !== "INACTIVE"} onClick={() => action.mutate({ id: w.id, verb: "activate" })}><Rocket /> Включить</Button>}
                  <Button size="xs" variant="outline" disabled={action.isPending || w.state !== "ACTIVE"} onClick={() => action.mutate({ id: w.id, verb: "run" })}><Play /> Запуск</Button>
                </>
              ) : null}
            </div>
          )}
        />
      </Card>
      {registering ? <RegisterDialog workflow={registering} onClose={() => setRegistering(null)} /> : null}
    </>
  )
}

function ExecutionsTab({ onlyErrors }: { onlyErrors: boolean }) {
  const [status, setStatus] = useState<ExecutionStatus | "">("")
  const effective = onlyErrors ? "error" : status
  const list = useCursorList<AutomationExecution>(["automation", "executions"], "automation/executions", { status: effective || undefined }, { limit: 50, refetchInterval: 20_000 })
  const workflows = useCursorList<AutomationWorkflow>(["automation", "workflows"], "automation/workflows", {}, { limit: 50 })
  const names = new Map(workflows.items.map((w) => [w.id, w.name]))
  return (
    <>
      {!onlyErrors ? (
        <div className="mb-3 flex items-center gap-2">
          <Select className="w-52" value={status} onChange={(e) => setStatus(e.target.value as ExecutionStatus | "")}>
            <option value="">Все статусы</option>
            <option value="success">Успешно</option>
            <option value="error">Ошибка</option>
            <option value="running">Выполняется</option>
            <option value="waiting">Ожидает</option>
            <option value="canceled">Отменено</option>
          </Select>
        </div>
      ) : <p className="mb-3 text-xs text-muted-foreground">Тексты ошибок движка не передаются в CRM (могут содержать данные клиентов). Подробности — в Studio, у владельца workflow.</p>}
      {list.error ? <ErrorBox error={list.error} /> : null}
      <Card className="overflow-hidden">
        <div className="grid grid-cols-[100px_1fr_120px_160px_160px] gap-3 border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground">
          <span>№</span><span>Workflow</span><span>Статус</span><span>Начато</span><span>Завершено</span>
        </div>
        <VirtualList
          className="h-[calc(100vh-430px)] min-h-64"
          items={list.items}
          estimateSize={40}
          getKey={(e) => e.id}
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          empty={list.isLoading ? null : <div className="p-6"><Empty title={onlyErrors ? "Ошибок нет" : "Выполнений нет"} icon={<Activity className="size-6" />} /></div>}
          renderItem={(e) => (
            <div className="grid grid-cols-[100px_1fr_120px_160px_160px] items-center gap-3 border-b px-4 py-2 text-sm">
              <span className="font-mono text-xs">{e.id}</span>
              <Link className="truncate text-primary hover:underline" to={`/studio?workflow=${encodeURIComponent(e.workflow_id)}`}>{names.get(e.workflow_id) ?? e.workflow_id}</Link>
              <ExecutionBadge status={e.status} />
              <span className="text-xs text-muted-foreground">{e.started_at ? formatDateTime(e.started_at) : "—"}</span>
              <span className="text-xs text-muted-foreground">{e.stopped_at ? formatDateTime(e.stopped_at) : "—"}</span>
            </div>
          )}
        />
      </Card>
    </>
  )
}

function BindingsTab({ manage }: { manage: boolean }) {
  const client = useQueryClient()
  const bindings = useQuery({ queryKey: ["automation", "bindings"], queryFn: () => api.get<{ items: AutomationBinding[]; events: string[] }>("automation/bindings") })
  const workflows = useCursorList<AutomationWorkflow>(["automation", "workflows"], "automation/workflows", {}, { limit: 50 })
  const registered = workflows.items.filter((w) => w.state === "ACTIVE" || w.state === "INACTIVE")
  const names = new Map(workflows.items.map((w) => [w.id, w.name]))
  const [event, setEvent] = useState("task.created")
  const [workflowId, setWorkflowId] = useState("")
  const bind = useMutation({
    mutationFn: (body: { event: string; workflow_id: string; enabled: boolean }) => api.post("automation/bindings", body),
    onSuccess: () => client.invalidateQueries({ queryKey: ["automation", "bindings"] }),
  })
  if (bindings.error) return <ErrorBox error={bindings.error} />
  const events = bindings.data?.events ?? Object.keys(EVENT_LABELS)
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader><CardTitle>События CRM → сценарии</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {events.map((ev) => {
            const rows = (bindings.data?.items ?? []).filter((b) => b.event === ev)
            return (
              <div key={ev}>
                <div className="mb-1 text-xs font-semibold text-muted-foreground uppercase">{EVENT_LABELS[ev] ?? ev} <code className="font-normal normal-case">{ev}</code></div>
                {rows.length ? rows.map((b) => (
                  <div key={b.id} className="flex items-center justify-between border-b py-2 text-sm last:border-0">
                    <span>{names.get(b.workflow_id) ?? b.workflow_id}</span>
                    <Switch label="Включено" checked={b.enabled} disabled={!manage || bind.isPending} onChange={(enabled) => bind.mutate({ event: b.event, workflow_id: b.workflow_id, enabled })} />
                  </div>
                )) : <div className="text-xs text-muted-foreground">Не назначено</div>}
              </div>
            )
          })}
        </CardContent>
      </Card>
      {manage ? (
        <Card>
          <CardHeader><CardTitle>Новая привязка</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="Событие"><Select value={event} onChange={(e) => setEvent(e.target.value)}>{events.map((ev) => <option key={ev} value={ev}>{EVENT_LABELS[ev] ?? ev}</option>)}</Select></Field>
            <Field label="Утверждённый workflow" hint="Доступны только утверждённые workflow с триггером AUTERRA.">
              <Select value={workflowId} onChange={(e) => setWorkflowId(e.target.value)}>
                <option value="">Выберите…</option>
                {registered.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <Button className="w-full" disabled={!workflowId || bind.isPending} onClick={() => bind.mutate({ event, workflow_id: workflowId, enabled: true })}>Привязать</Button>
            {bind.error ? <ErrorBox error={bind.error} title="Привязка отклонена" /> : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}

export default function AutomationPage() {
  const { can } = useSession()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>("workflows")
  const manage = can("automation.manage")
  const reconcile = useMutation({ mutationFn: () => api.post<{ quarantined: string[] }>("automation/reconcile"), onSuccess: () => client.invalidateQueries({ queryKey: ["automation"] }) })
  return (
    <div>
      <PageHeader
        title="Центр автоматизации"
        description="Сценарии CRM на движке автоматизаций: утверждение версий по SHA-256, включение, запуск, история выполнений и привязка событий. Изменённые после утверждения сценарии уходят в карантин."
        actions={<>
          {manage ? <Button variant="outline" disabled={reconcile.isPending} onClick={() => reconcile.mutate()}><ShieldCheck /> Сверить версии</Button> : null}
          {can("studio") ? <Button onClick={() => navigate("/studio")}><Workflow /> Открыть Studio</Button> : null}
        </>}
      />
      <div className="mb-4"><HealthCard /></div>
      {reconcile.data ? <div className="mb-3 text-sm">{reconcile.data.quarantined.length ? <Badge tone="danger">В карантине: {reconcile.data.quarantined.join(", ")}</Badge> : <Badge tone="success">Все утверждённые версии совпадают</Badge>}</div> : null}
      {reconcile.error ? <div className="mb-3"><ErrorBox error={reconcile.error} title="Сверка не выполнена" /></div> : null}
      <div className="mb-3">
        <Tabs<Tab> value={tab} onChange={setTab} items={[{ id: "workflows", label: "Сценарии" }, { id: "executions", label: "Выполнения" }, { id: "errors", label: "Ошибки" }, { id: "bindings", label: "События" }]} />
      </div>
      {tab === "workflows" ? <WorkflowsTab manage={manage} /> : null}
      {tab === "executions" ? <ExecutionsTab onlyErrors={false} /> : null}
      {tab === "errors" ? <ExecutionsTab onlyErrors /> : null}
      {tab === "bindings" ? <BindingsTab manage={manage} /> : null}
    </div>
  )
}
