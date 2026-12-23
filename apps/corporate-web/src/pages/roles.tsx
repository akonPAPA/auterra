import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, KeyRound, Search, ShieldAlert, ShieldCheck, UserCog, Users, X } from "lucide-react"
import { useDeferredValue, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, NotConfigured, Skeleton, type Tone } from "@/components/ui/feedback"
import { Field, Input, Select, Textarea } from "@/components/ui/form"
import { Sheet, Tabs } from "@/components/ui/overlay"
import { VirtualList } from "@/components/ui/virtual-list"
import { api, ApiError } from "@/lib/api"
import { useCursorList } from "@/lib/cursor"
import { useSession } from "@/lib/session"
import { cn, formatDateTime } from "@/lib/utils"

type MatrixRole = { id: string; title: string; description: string; privileged: boolean; scopes: string[] }
type Matrix = { roles: MatrixRole[]; scopes: { id: string; category: string; label: string }[]; categories: string[] }
type UserRow = { id: string; username: string; name: string | null; email: string | null; enabled: boolean; roles: string[] }
type RequestStatus = "PENDING" | "APPROVED" | "APPLIED" | "REJECTED" | "FAILED"
type ChangeRequest = {
  id: string; target_user_id: string; target_label: string; role: string; action: "GRANT" | "REVOKE"; status: RequestStatus
  reason: string; requested_by: string; decided_by: string | null; decision_reason: string | null; created_at: string; decided_at: string | null
}
type Tab = "matrix" | "users" | "requests"

function statusBadge(status: RequestStatus): [Tone, string] {
  switch (status) {
    case "PENDING": return ["warning", "Ждёт подтверждения"]
    case "APPROVED": return ["info", "Применяется"]
    case "APPLIED": return ["success", "Применено"]
    case "REJECTED": return ["neutral", "Отклонено"]
    case "FAILED": return ["danger", "Ошибка IdP"]
    default: {
      const never: never = status
      return ["neutral", never]
    }
  }
}

function useMatrix() {
  return useQuery({ queryKey: ["roles", "matrix"], queryFn: () => api.get<Matrix>("roles/matrix"), staleTime: 10 * 60_000 })
}

function stepUpTitle(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status === 403 ? "Нужна повторная аутентификация (step-up) или полномочие roles.manage" : fallback
}

function MatrixTab() {
  const matrix = useMatrix()
  const [selected, setSelected] = useState<string | null>(null)
  if (matrix.isLoading) return <Skeleton className="h-96" />
  if (matrix.error) return <ErrorBox error={matrix.error} />
  const m = matrix.data!
  const role = m.roles.find((r) => r.id === selected) ?? null
  return (
    <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
      <Card className="h-fit">
        <CardHeader><CardTitle>Роли</CardTitle></CardHeader>
        <CardContent className="space-y-1 pb-3">
          {m.roles.map((r) => (
            <button key={r.id} type="button" onClick={() => setSelected(r.id === selected ? null : r.id)}
              className={cn("flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors", r.id === selected ? "bg-accent" : "hover:bg-muted")}>
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="block font-mono text-[11px] text-muted-foreground">{r.id}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {r.privileged ? <Badge tone="danger"><ShieldAlert className="size-3" /> привилег.</Badge> : null}
                <Badge>{r.scopes.length}</Badge>
              </span>
            </button>
          ))}
        </CardContent>
      </Card>
      <Card className="overflow-x-auto">
        <CardHeader>
          <CardTitle>{role ? `Полномочия: ${role.title}` : "Матрица полномочий"}</CardTitle>
          {role ? <p className="text-xs text-muted-foreground">{role.description}</p> : <p className="text-xs text-muted-foreground">Каталог ролей задаётся кодом и меняется только через ADR. Здесь меняются лишь назначения пользователей.</p>}
        </CardHeader>
        <CardContent>
          <table className="w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 bg-card p-2 text-left font-medium text-muted-foreground">Полномочие</th>
                {(role ? [role] : m.roles).map((r) => <th key={r.id} title={r.title} className="p-2 font-mono font-medium text-muted-foreground [writing-mode:vertical-rl]">{r.id}</th>)}
              </tr>
            </thead>
            <tbody>
              {m.categories.map((category) => (
                <CategoryRows key={category} category={category} scopes={m.scopes.filter((s) => s.category === category)} roles={role ? [role] : m.roles} />
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  )
}

function CategoryRows({ category, scopes, roles }: { category: string; scopes: Matrix["scopes"]; roles: MatrixRole[] }) {
  return (
    <>
      <tr><td colSpan={roles.length + 1} className="border-b bg-muted/50 px-2 py-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{category}</td></tr>
      {scopes.map((s) => (
        <tr key={s.id} className="hover:bg-muted/40">
          <td className="sticky left-0 border-b bg-card p-2"><div>{s.label}</div><div className="font-mono text-[10px] text-muted-foreground">{s.id}</div></td>
          {roles.map((r) => (
            <td key={r.id} className="border-b p-2 text-center">{r.scopes.includes(s.id) ? <Check className="mx-auto size-4 text-emerald-600" aria-label="есть" /> : <span className="text-muted-foreground/40">·</span>}</td>
          ))}
        </tr>
      ))}
    </>
  )
}

function UserSheet({ user, matrix, onClose }: { user: UserRow; matrix: Matrix; onClose: () => void }) {
  const client = useQueryClient()
  const [role, setRole] = useState("")
  const [reason, setReason] = useState("")
  const [result, setResult] = useState<string | null>(null)
  const change = useMutation({
    mutationFn: ({ grant }: { grant: boolean }) => api.post<{ status: "APPLIED" | "PENDING_APPROVAL" }>(grant ? "roles/assignments" : "roles/assignments/revoke", { user_id: user.id, role, reason }),
    onSuccess: (r) => {
      setResult(r.status === "APPLIED" ? "Изменение применено в Keycloak" : "Привилегированная роль: заявка создана, нужен второй администратор")
      setReason("")
      void client.invalidateQueries({ queryKey: ["roles"] })
    },
  })
  const has = user.roles.includes(role)
  const target = matrix.roles.find((r) => r.id === role)
  return (
    <Sheet open onClose={onClose} title={<span className="flex items-center gap-2"><UserCog className="size-4" /> {user.name ?? user.username}</span>}>
      <div className="space-y-5">
        <div className="text-sm">
          <div className="text-muted-foreground">{user.username}{user.email ? ` · ${user.email}` : ""}</div>
          <div className="mt-2 flex flex-wrap gap-1">{user.roles.length ? user.roles.map((r) => <Badge key={r} tone="brand">{matrix.roles.find((x) => x.id === r)?.title ?? r}</Badge>) : <span className="text-xs text-muted-foreground">Ролей нет</span>}</div>
        </div>
        <Field label="Роль">
          <Select value={role} onChange={(e) => { setRole(e.target.value); setResult(null) }}>
            <option value="">Выберите роль…</option>
            {matrix.roles.map((r) => <option key={r.id} value={r.id}>{r.title}{user.roles.includes(r.id) ? " (назначена)" : ""}</option>)}
          </Select>
        </Field>
        {target?.privileged && !has ? <NotConfigured title="Двухсторонний контроль">Выдача этой роли вступит в силу только после подтверждения другим администратором (не вами и не получателем), в течение 72 часов.</NotConfigured> : null}
        <Field label="Причина (попадёт в журнал аудита)"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} /></Field>
        <div className="flex gap-2">
          <Button disabled={!role || has || reason.trim().length < 3 || change.isPending} onClick={() => change.mutate({ grant: true })}><ShieldCheck /> Назначить</Button>
          <Button variant="outline" disabled={!role || !has || reason.trim().length < 3 || change.isPending} onClick={() => change.mutate({ grant: false })}><X /> Снять</Button>
        </div>
        {result ? <Badge tone="success">{result}</Badge> : null}
        {change.error ? <ErrorBox error={change.error} title={stepUpTitle(change.error, "Изменение отклонено")} /> : null}
      </div>
    </Sheet>
  )
}

function UsersTab({ manage }: { manage: boolean }) {
  const matrix = useMatrix()
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState("")
  const q = useDeferredValue(search.trim())
  const list = useCursorList<UserRow>(["roles", "assignments"], "roles/assignments", { q: q || undefined }, { limit: 50 })
  const [open, setOpen] = useState<UserRow | null>(null)
  const notConfigured = list.error instanceof ApiError && list.error.status === 503
  const titles = new Map((matrix.data?.roles ?? []).map((r) => [r.id, r.title]))
  const items = roleFilter ? list.items.filter((u) => u.roles.includes(roleFilter)) : list.items
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-72"><Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" /><Input className="pl-8" placeholder="Имя, логин или e-mail" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select className="w-60" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">Все роли (в загруженных)</option>
          {(matrix.data?.roles ?? []).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </Select>
      </div>
      {notConfigured ? <NotConfigured title="Управление пользователями не подключено">Задайте AUTERRA_KEYCLOAK_ADMIN_CLIENT_ID и секрет сервисного аккаунта Brain (view-users, manage-users). Секрет хранится только на сервере.</NotConfigured>
        : list.error ? <ErrorBox error={list.error} /> : null}
      <Card className="overflow-hidden">
        <VirtualList
          className="h-[calc(100vh-330px)] min-h-72"
          items={items}
          estimateSize={56}
          getKey={(u) => u.id}
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          empty={list.isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : <div className="p-6"><Empty title="Пользователи не найдены" icon={<Users className="size-6" />} /></div>}
          renderItem={(u) => (
            <div className="flex items-center gap-3 border-b px-4 py-2.5 text-sm">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold uppercase">{(u.name ?? u.username).slice(0, 2)}</div>
              <div className="w-56 min-w-0">
                <div className="truncate font-medium">{u.name ?? u.username}{u.enabled ? null : <Badge className="ml-2" tone="danger">отключён</Badge>}</div>
                <div className="truncate text-xs text-muted-foreground">{u.email ?? u.username}</div>
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap gap-1">{u.roles.map((r) => <Badge key={r} tone="brand">{titles.get(r) ?? r}</Badge>)}</div>
              {manage && matrix.data ? <Button size="xs" variant="outline" onClick={() => setOpen(u)}><KeyRound /> Роли</Button> : null}
            </div>
          )}
        />
      </Card>
      {open && matrix.data ? <UserSheet user={open} matrix={matrix.data} onClose={() => setOpen(null)} /> : null}
    </>
  )
}

function RequestsTab({ manage }: { manage: boolean }) {
  const client = useQueryClient()
  const { principal } = useSession()
  const [status, setStatus] = useState<RequestStatus | "">("PENDING")
  const list = useCursorList<ChangeRequest>(["roles", "requests"], "roles/requests", { status: status || undefined }, { limit: 50, refetchInterval: 30_000 })
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => api.post(`roles/requests/${id}/${approve ? "approve" : "reject"}`, { reason: "" }),
    onSettled: () => client.invalidateQueries({ queryKey: ["roles"] }),
  })
  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <Select className="w-56" value={status} onChange={(e) => setStatus(e.target.value as RequestStatus | "")}>
          <option value="PENDING">Ждут подтверждения</option>
          <option value="APPLIED">Применённые</option>
          <option value="REJECTED">Отклонённые</option>
          <option value="FAILED">С ошибкой</option>
          <option value="">Все</option>
        </Select>
      </div>
      {list.error ? <ErrorBox error={list.error} /> : null}
      {decide.error ? <div className="mb-3"><ErrorBox error={decide.error} title={stepUpTitle(decide.error, "Решение отклонено")} /></div> : null}
      <Card className="overflow-hidden">
        <VirtualList
          className="h-[calc(100vh-330px)] min-h-72"
          items={list.items}
          estimateSize={64}
          getKey={(r) => r.id}
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          empty={list.isLoading ? null : <div className="p-6"><Empty title="Заявок нет" icon={<ShieldCheck className="size-6" />} /></div>}
          renderItem={(r) => {
            const [tone, label] = statusBadge(r.status)
            const own = r.requested_by === principal.id || r.target_user_id === principal.id
            return (
              <div className="flex items-center gap-3 border-b px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><Badge tone={r.action === "GRANT" ? "info" : "neutral"}>{r.action === "GRANT" ? "Выдать" : "Снять"}</Badge><b className="font-mono text-xs">{r.role}</b> → <span className="truncate">{r.target_label}</span><Badge tone={tone}>{label}</Badge></div>
                  <div className="truncate text-xs text-muted-foreground">«{r.reason}» · запросил {r.requested_by} · {formatDateTime(r.created_at)}{r.decided_by ? ` · решил ${r.decided_by}` : ""}</div>
                </div>
                {manage && r.status === "PENDING" ? (
                  own ? <span className="text-xs text-muted-foreground">Нужен другой администратор</span> : (
                    <>
                      <Button size="xs" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true })}><Check /> Подтвердить</Button>
                      <Button size="xs" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: false })}><X /> Отклонить</Button>
                    </>
                  )
                ) : null}
              </div>
            )
          }}
        />
      </Card>
    </>
  )
}

export default function RolesPage() {
  const { can } = useSession()
  const [tab, setTab] = useState<Tab>("users")
  const manage = can("roles.manage")
  if (!can("roles.read")) return <Empty title="Недостаточно полномочий">Раздел доступен ролям с полномочием roles.read.</Empty>
  return (
    <div>
      <PageHeader title="Роли и полномочия" description="Назначение ролей сотрудникам через Keycloak: обязательная причина, повторная аутентификация, журнал аудита. Привилегированные роли выдаются только с подтверждением второго администратора; последнего администратора снять нельзя." />
      <div className="mb-4">
        <Tabs<Tab> value={tab} onChange={setTab} items={[{ id: "users", label: "Сотрудники" }, { id: "matrix", label: "Матрица полномочий" }, { id: "requests", label: "Заявки" }]} />
      </div>
      {tab === "users" ? <UsersTab manage={manage} /> : null}
      {tab === "matrix" ? <MatrixTab /> : null}
      {tab === "requests" ? <RequestsTab manage={manage} /> : null}
    </div>
  )
}
