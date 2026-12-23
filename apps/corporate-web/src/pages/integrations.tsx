import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, KeyRound, PlugZap, RefreshCw, Settings2, XCircle } from "lucide-react"
import { useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, Skeleton, type Tone } from "@/components/ui/feedback"
import { Field, Input, Switch } from "@/components/ui/form"
import { Sheet } from "@/components/ui/overlay"
import { api, ApiError } from "@/lib/api"
import { useSession } from "@/lib/session"
import { formatDateTime, formatRelative } from "@/lib/utils"

type Status = "NOT_CONFIGURED" | "DISABLED" | "ENABLED" | "ERROR"
type Integration = {
  id: string; title: string; category: string; status: Status; inbound: boolean; version: number
  missing: string[]; config: Record<string, string>; config_fields: string[]; secrets: { name: string; present: boolean }[]
  commands: { name: string; title: string; writes: boolean }[]
  last_check_at: string | null; last_check_ok: boolean | null; last_success_at: string | null; last_error_code: string | null
  stats_24h: { succeeded: number; failed: number; queued: number; inbound: number; error_rate: number | null }
}

type PlatformItem = { id: string; status: string; detail: string }
const PLATFORM_LABELS: Record<string, string> = { brain: "Brain", inference: "AI-модель", telegram: "Telegram", n8n: "Сценарии", paperless: "Архив" }
const PLATFORM_TONES: Record<string, Tone> = { CONNECTED: "success", CONFIGURED: "success", ENABLED: "success", DISABLED: "warning", NOT_CONFIGURED: "neutral" }

const ERRORS: Record<string, string> = {
  AUTH_FAILED: "Провайдер отклонил учётные данные", TIMEOUT: "Провайдер не ответил вовремя", UNREACHABLE: "Нет связи с провайдером",
  UPSTREAM_5XX: "Ошибка на стороне провайдера", RATE_LIMITED: "Превышен лимит запросов", DISABLED: "Интеграция была выключена", PROVIDER_REJECTED: "Провайдер отклонил запрос",
}

function statusView(status: Status): { label: string; tone: Tone } {
  switch (status) {
    case "NOT_CONFIGURED": return { label: "Не настроена", tone: "neutral" }
    case "DISABLED": return { label: "Выключена", tone: "warning" }
    case "ENABLED": return { label: "Работает", tone: "success" }
    case "ERROR": return { label: "Ошибка", tone: "danger" }
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

const errorText = (code: string | null) => (code ? ERRORS[code] ?? code : null)
const envName = (id: string, secret: string) => `AUTERRA_INT_${id.toUpperCase()}_${secret.toUpperCase()}`
const FIELD_LABELS: Record<string, string> = { base_url: "Адрес сервера", account_id: "ID аккаунта", phone_number_id: "Phone number ID", host: "SMTP-сервер", port: "Порт", from_address: "Адрес отправителя", sender: "Имя отправителя" }

export default function IntegrationsPage() {
  const { can } = useSession()
  const manage = can("integrations.manage")
  const list = useQuery({ queryKey: ["integrations"], queryFn: () => api.get<{ items: Integration[] }>("integrations"), refetchInterval: 30_000 })
  const platform = useQuery({
    queryKey: ["integrations", "platform"], refetchInterval: 60_000,
    queryFn: () => api.get<{ items: (PlatformItem | Integration)[] }>("integrations/status").then((r) => r.items.filter((i): i is PlatformItem => !("category" in i))),
  })
  const [openId, setOpenId] = useState<string | null>(null)
  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const groups = useMemo(() => {
    const map = new Map<string, Integration[]>()
    for (const item of items) map.set(item.category, [...(map.get(item.category) ?? []), item])
    return [...map.entries()]
  }, [items])
  const open = items.find((i) => i.id === openId) ?? null

  return (
    <div>
      <PageHeader title="Интеграции" description="Внешние системы подключаются только после проверки связи и включения администратором. Секреты хранятся на сервере и сюда не попадают." />
      {list.error ? <ErrorBox error={list.error} /> : null}
      {platform.data?.length ? (
        <section className="mb-6">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Платформа</h2>
          <Card className="divide-y">
            {platform.data.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="w-28 font-medium">{PLATFORM_LABELS[p.id] ?? p.id}</span>
                <Badge tone={PLATFORM_TONES[p.status] ?? "neutral"}>{p.status}</Badge>
                <span className="truncate text-xs text-muted-foreground">{p.detail}</span>
              </div>
            ))}
          </Card>
        </section>
      ) : null}
      {list.isLoading ? <Skeleton className="h-64" /> : null}
      {!list.isLoading && items.length === 0 ? <Empty title="Интеграции недоступны" icon={<PlugZap className="size-6" />} /> : null}
      {groups.map(([category, group]) => (
        <section key={category} className="mb-6">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{category}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.map((item) => <IntegrationCard key={item.id} item={item} manage={manage} onOpen={() => setOpenId(item.id)} />)}
          </div>
        </section>
      ))}
      {open ? <Wizard key={`${open.id}:${open.version}`} item={open} onClose={() => setOpenId(null)} /> : null}
    </div>
  )
}

function IntegrationCard({ item, manage, onOpen }: { item: Integration; manage: boolean; onOpen: () => void }) {
  const view = statusView(item.status)
  const { stats_24h: s } = item
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-medium">{item.title}</div>
          <div className="text-xs text-muted-foreground">{item.inbound ? "Входящие события и исходящие команды" : "Исходящие команды"}</div>
        </div>
        <Badge tone={view.tone}>{view.label}</Badge>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-muted-foreground">Успешно, 24ч</dt><dd className="font-medium">{s.succeeded}</dd></div>
        <div><dt className="text-muted-foreground">Ошибки</dt><dd className="font-medium">{s.failed}{s.error_rate !== null ? ` · ${Math.round(s.error_rate * 100)}%` : ""}</dd></div>
        <div><dt className="text-muted-foreground">Входящих</dt><dd className="font-medium">{item.inbound ? s.inbound : "—"}</dd></div>
      </dl>
      <div className="text-xs text-muted-foreground">
        {item.last_success_at ? <>Последняя синхронизация {formatRelative(item.last_success_at)}</> : "Синхронизаций ещё не было"}
        {item.last_error_code ? <div className="text-red-600 dark:text-red-400">{errorText(item.last_error_code)}</div> : null}
      </div>
      {manage ? <Button size="sm" variant="outline" className="mt-auto self-start" onClick={onOpen}><Settings2 /> Настроить</Button> : null}
    </Card>
  )
}

function Wizard({ item, onClose }: { item: Integration; onClose: () => void }) {
  const client = useQueryClient()
  const [config, setConfig] = useState<Record<string, string>>(item.config)
  const refresh = () => client.invalidateQueries({ queryKey: ["integrations"] })
  const save = useMutation({ mutationFn: () => api.post<Integration>(`integrations/${item.id}/config`, { config, expected_version: item.version }), onSettled: refresh })
  const check = useMutation({ mutationFn: () => api.post<{ ok: boolean; error_code: string | null; checked_at: string }>(`integrations/${item.id}/check`), onSettled: refresh })
  const toggle = useMutation({ mutationFn: (on: boolean) => api.post<Integration>(`integrations/${item.id}/${on ? "enable" : "disable"}`), onSettled: refresh })
  const pull = item.commands.find((c) => c.name === "orders.pull")
  const sync = useMutation({
    mutationFn: () => api.post(`integrations/${item.id}/commands`, { command: "orders.pull", args: { since: new Date(Date.now() - 2 * 86_400_000).toISOString() }, idempotency_key: crypto.randomUUID() }),
    onSettled: refresh,
  })
  const secretsReady = item.secrets.every((s) => s.present)
  const dirty = item.config_fields.some((f) => (config[f] ?? "") !== (item.config[f] ?? ""))
  const error = save.error ?? check.error ?? toggle.error ?? sync.error

  return (
    <Sheet open onClose={onClose} title={item.title}>
      <div className="space-y-6 text-sm">
        {error ? <ErrorBox error={error} title={error instanceof ApiError && error.status === 403 ? "Нужна повторная аутентификация администратора" : "Действие отклонено"} /> : null}
        <section>
          <h3 className="mb-2 font-medium">1. Секреты на сервере</h3>
          <p className="mb-2 text-xs text-muted-foreground">Задаются переменными окружения Brain. Значения никогда не передаются в браузер.</p>
          <ul className="space-y-1">
            {item.secrets.map((s) => (
              <li key={s.name} className="flex items-center gap-2">
                {s.present ? <CheckCircle2 className="size-4 text-emerald-600" /> : <KeyRound className="size-4 text-muted-foreground" />}
                <code className="text-xs">{envName(item.id, s.name)}</code>
                <span className="text-xs text-muted-foreground">{s.present ? "задан" : "не задан"}</span>
              </li>
            ))}
          </ul>
        </section>
        {item.config_fields.length ? (
          <section>
            <h3 className="mb-2 font-medium">2. Параметры подключения</h3>
            <div className="space-y-3">
              {item.config_fields.map((f) => (
                <Field key={f} label={FIELD_LABELS[f] ?? f}>
                  <Input value={config[f] ?? ""} maxLength={300} onChange={(e) => setConfig({ ...config, [f]: e.target.value })} />
                </Field>
              ))}
              <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Сохранить</Button>
              <p className="text-xs text-muted-foreground">После изменения параметров интеграция выключается до новой проверки связи.</p>
            </div>
          </section>
        ) : null}
        <section>
          <h3 className="mb-2 font-medium">{item.config_fields.length ? "3" : "2"}. Проверка связи</h3>
          <div className="flex items-center gap-3">
            <Button size="sm" variant="outline" disabled={!secretsReady || dirty || check.isPending} onClick={() => check.mutate()}><RefreshCw /> Проверить связь</Button>
            {item.last_check_at ? (
              <span className="flex items-center gap-1 text-xs">
                {item.last_check_ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-red-600" />}
                {formatDateTime(item.last_check_at)}
                {!item.last_check_ok && item.last_error_code ? ` · ${errorText(item.last_error_code)}` : ""}
              </span>
            ) : <span className="text-xs text-muted-foreground">Проверки не было</span>}
          </div>
          {item.missing.length ? <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Не хватает: {item.missing.join(", ")}</p> : null}
        </section>
        <section>
          <h3 className="mb-2 font-medium">{item.config_fields.length ? "4" : "3"}. Включение</h3>
          <Switch checked={item.status === "ENABLED"} disabled={toggle.isPending || (item.status !== "ENABLED" && !item.last_check_ok)}
            onChange={(on) => toggle.mutate(on)} label={item.status === "ENABLED" ? "Интеграция работает" : "Включить интеграцию"} />
          {pull && item.status === "ENABLED" ? (
            <Button size="sm" variant="outline" className="mt-3" disabled={sync.isPending} onClick={() => sync.mutate()}><RefreshCw /> Синхронизировать заказы сейчас</Button>
          ) : null}
        </section>
        <section>
          <h3 className="mb-2 font-medium">Возможности</h3>
          <ul className="space-y-1 text-xs">
            {item.commands.map((c) => <li key={c.name}><code>{c.name}</code> — {c.title}{c.writes ? " (изменяет данные во внешней системе)" : ""}</li>)}
            {item.inbound ? <li>Входящий webhook: <code>/v1/integrations/{item.id}/webhook</code> (подпись обязательна)</li> : null}
          </ul>
        </section>
      </div>
    </Sheet>
  )
}
