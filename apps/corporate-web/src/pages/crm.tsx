import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Building2, Handshake, Users } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, Skeleton, type Tone } from "@/components/ui/feedback"
import { Field, Input, Select } from "@/components/ui/form"
import { api, ApiError } from "@/lib/api"

type Lead = { id: string; name: string; contact: string; source: string; notes: string; status: string; version: number; created_at: string }
type Client = { id: string; name: string; contact: string; status: string; version: number; converted_from_lead_id: string | null; created_at: string }
type Deal = { id: string; title: string; amount_minor: number; currency: string; stage: string; version: number; created_at: string }

const LEAD_TONE: Record<string, Tone> = { NEW: "neutral", CONTACTED: "info", QUALIFIED: "brand", CONVERTED: "success", DISQUALIFIED: "danger" }
const NEXT_STAGE: Record<string, string | null> = { NEW: "QUALIFIED", QUALIFIED: "PROPOSAL", PROPOSAL: "NEGOTIATION", NEGOTIATION: "WON", WON: null, LOST: null }
const money = (minor: number, currency: string) => new Intl.NumberFormat("ru-RU").format(minor / 100) + " " + currency

export default function CrmPage() {
  const client = useQueryClient()
  const [leadName, setLeadName] = useState("")
  const [leadContact, setLeadContact] = useState("")
  const [leadSource, setLeadSource] = useState("manual")
  const [dealTitle, setDealTitle] = useState("")
  const [dealAmount, setDealAmount] = useState("0")
  const [error, setError] = useState<unknown>(null)
  const leads = useQuery({ queryKey: ["crm", "leads"], queryFn: () => api.get<{ items: Lead[] }>("crm/leads") })
  const clients = useQuery({ queryKey: ["crm", "clients"], queryFn: () => api.get<{ items: Client[] }>("crm/clients") })
  const deals = useQuery({ queryKey: ["crm", "deals"], queryFn: () => api.get<{ items: Deal[] }>("crm/deals") })
  const refresh = () => { void client.invalidateQueries({ queryKey: ["crm"] }); setError(null) }
  const fail = (e: unknown) => setError(e)
  const createLead = useMutation({ mutationFn: () => api.post<Lead>("crm/leads", { name: leadName, contact: leadContact, source: leadSource }), onSuccess: () => { setLeadName(""); setLeadContact(""); refresh() }, onError: fail })
  const leadAction = useMutation({ mutationFn: ({ id, target, version }: { id: string; target: string; version: number }) => api.post<Lead>(`crm/leads/${id}/status`, { target, expected_version: version }), onSuccess: refresh, onError: fail })
  const convertLead = useMutation({ mutationFn: ({ id, version }: { id: string; version: number }) => api.post(`crm/leads/${id}/convert`, { expected_version: version }), onSuccess: refresh, onError: fail })
  const clientToggle = useMutation({ mutationFn: ({ id, target, version }: { id: string; target: string; version: number }) => api.post(`crm/clients/${id}/status`, { target, expected_version: version }), onSuccess: refresh, onError: fail })
  const createDeal = useMutation({ mutationFn: () => api.post<Deal>("crm/deals", { title: dealTitle, amount_minor: Math.round(Number(dealAmount) * 100), currency: "KZT" }), onSuccess: () => { setDealTitle(""); setDealAmount("0"); refresh() }, onError: fail })
  const dealStage = useMutation({ mutationFn: ({ id, target, version }: { id: string; target: string; version: number }) => api.post<Deal>(`crm/deals/${id}/stage`, { target, expected_version: version }), onSuccess: refresh, onError: fail })
  const submitLead = (e: FormEvent) => { e.preventDefault(); if (leadName.trim()) createLead.mutate() }
  const submitDeal = (e: FormEvent) => { e.preventDefault(); if (dealTitle.trim()) createDeal.mutate() }
  return (
    <div>
      <PageHeader title="CRM" description="Лиды, клиенты и сделки в единой воронке вокруг автоматизаций n8n. Все действия идут через Brain с проверкой полномочий, оптимистической версией и аудитом." />
      {error ? <div className="mb-3"><ErrorBox error={error} title={error instanceof ApiError && error.status === 409 ? "Запись уже изменена — обновите список" : "Действие отклонено"} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Users className="size-4" /> Лиды</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={submitLead} className="mb-4 space-y-2">
              <Field label="Имя лида"><Input value={leadName} onChange={(e) => setLeadName(e.target.value)} placeholder="Компания или контакт" /></Field>
              <Field label="Контакт"><Input value={leadContact} onChange={(e) => setLeadContact(e.target.value)} placeholder="Телефон / email" /></Field>
              <Field label="Источник"><Select value={leadSource} onChange={(e) => setLeadSource(e.target.value)}><option value="manual">Вручную</option><option value="referral">Рекомендация</option><option value="website">Сайт</option><option value="marketplace">Маркетплейс</option><option value="whatsapp">WhatsApp</option></Select></Field>
              <Button type="submit" disabled={createLead.isPending}>Добавить лид</Button>
            </form>
            {leads.isLoading ? <Skeleton className="h-40" /> : leads.error ? <ErrorBox error={leads.error} /> : !leads.data?.items.length ? <Empty title="Лидов пока нет" /> : (
              <div className="space-y-2">{leads.data.items.map((l) => (
                <div key={l.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2"><b className="truncate">{l.name}</b><Badge tone={LEAD_TONE[l.status] ?? "neutral"}>{l.status}</Badge></div>
                  <div className="mt-1 text-xs text-muted-foreground">{l.contact || "без контакта"} · {l.source} · v{l.version}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {l.status === "NEW" ? <Button size="xs" variant="outline" onClick={() => leadAction.mutate({ id: l.id, target: "CONTACTED", version: l.version })}>Взят в работу</Button> : null}
                    {l.status === "CONTACTED" ? <Button size="xs" variant="outline" onClick={() => leadAction.mutate({ id: l.id, target: "QUALIFIED", version: l.version })}>Квалифицирован</Button> : null}
                    {l.status === "QUALIFIED" ? <Button size="xs" onClick={() => convertLead.mutate({ id: l.id, version: l.version })}>Создать клиента</Button> : null}
                    {l.status !== "CONVERTED" && l.status !== "DISQUALIFIED" ? <Button size="xs" variant="ghost" onClick={() => leadAction.mutate({ id: l.id, target: "DISQUALIFIED", version: l.version })}>Отклонить</Button> : null}
                  </div>
                </div>
              ))}</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Building2 className="size-4" /> Клиенты</CardTitle></CardHeader>
          <CardContent>
            {clients.isLoading ? <Skeleton className="h-40" /> : clients.error ? <ErrorBox error={clients.error} /> : !clients.data?.items.length ? <Empty title="Клиентов пока нет">Квалифицируйте лид и нажмите «Создать клиента».</Empty> : (
              <div className="space-y-2">{clients.data.items.map((c) => (
                <div key={c.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2"><b>{c.name}</b><Badge tone={c.status === "ACTIVE" ? "success" : "neutral"}>{c.status === "ACTIVE" ? "Активен" : "Неактивен"}</Badge></div>
                  <div className="mt-1 text-xs text-muted-foreground">{c.contact || "без контакта"} · v{c.version}</div>
                  <Button className="mt-2" size="xs" variant="outline" onClick={() => clientToggle.mutate({ id: c.id, target: c.status === "ACTIVE" ? "INACTIVE" : "ACTIVE", version: c.version })}>{c.status === "ACTIVE" ? "Деактивировать" : "Активировать"}</Button>
                </div>
              ))}</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Handshake className="size-4" /> Сделки</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={submitDeal} className="mb-4 space-y-2">
              <Field label="Название"><Input value={dealTitle} onChange={(e) => setDealTitle(e.target.value)} placeholder="Поставка / пилот" /></Field>
              <Field label="Сумма, KZT"><Input type="number" min="0" step="0.01" value={dealAmount} onChange={(e) => setDealAmount(e.target.value)} /></Field>
              <Button type="submit" disabled={createDeal.isPending}>Создать сделку</Button>
            </form>
            {deals.isLoading ? <Skeleton className="h-40" /> : deals.error ? <ErrorBox error={deals.error} /> : !deals.data?.items.length ? <Empty title="Сделок пока нет" /> : (
              <div className="space-y-2">{deals.data.items.map((d) => (
                <div key={d.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2"><b className="truncate">{d.title}</b><Badge tone={d.stage === "WON" ? "success" : d.stage === "LOST" ? "danger" : "info"}>{d.stage}</Badge></div>
                  <div className="mt-1 text-xs text-muted-foreground">{money(d.amount_minor, d.currency)} · v{d.version}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {NEXT_STAGE[d.stage] ? <Button size="xs" onClick={() => dealStage.mutate({ id: d.id, target: NEXT_STAGE[d.stage]!, version: d.version })}>→ {NEXT_STAGE[d.stage]}</Button> : null}
                    {d.stage !== "WON" && d.stage !== "LOST" ? <Button size="xs" variant="ghost" onClick={() => dealStage.mutate({ id: d.id, target: "LOST", version: d.version })}>Проиграна</Button> : null}
                  </div>
                </div>
              ))}</div>
            )}
          </CardContent>
        </Card>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Воронка лида: NEW → CONTACTED → QUALIFIED → CONVERTED. Воронка сделки: NEW → QUALIFIED → PROPOSAL → NEGOTIATION → WON/LOST. Невалидные переходы и устаревшие версии отклоняются сервером.</p>
    </div>
  )
}
