import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Archive, Bot, MessageSquarePlus, Pause, Play, Search, SendHorizontal } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { Badge, Dot, Empty, ErrorBox, Skeleton, Spinner, type Tone } from "@/components/ui/feedback"
import { Input, Select, Textarea } from "@/components/ui/form"
import { api, type Page } from "@/lib/api"
import { useCursorList } from "@/lib/cursor"
import { cn, formatDateTime, formatRelative, formatTime, initials } from "@/lib/utils"

type AgentStatus = "ACTIVE" | "IDLE" | "PAUSED" | "STOPPED"
type ConversationState = "OPEN" | "PAUSED" | "ARCHIVED"
type RosterItem = {
  agent_id: string; persona: string; position: string; department: string; status: AgentStatus; unread: number; active_runs: number
  conversation: { id: string; title: string; state: ConversationState } | null
  last_message: { sender_type: "USER" | "AGENT" | "SYSTEM"; preview: string; created_at: string } | null
  last_activity_at: string | null
}
type Conversation = { id: string; agent_id: string; title: string; state: ConversationState; updated_at: string; last_read_seq: number }
type Message = { id: string; seq: number; sender_type: "USER" | "AGENT" | "SYSTEM"; sender_id: string; content: string; citations: { memory_id: string }[]; created_at: string }
type SendResult = { run: { state: string; error_code: string | null } }

function agentStatus(status: AgentStatus): [Tone, string] {
  switch (status) {
    case "ACTIVE": return ["success", "Работает"]
    case "IDLE": return ["info", "На связи"]
    case "PAUSED": return ["warning", "На паузе"]
    case "STOPPED": return ["neutral", "Остановлен"]
    default: {
      const never: never = status
      return ["neutral", never]
    }
  }
}

const AVATAR_TONES = ["bg-orange-500/15 text-orange-700", "bg-sky-500/15 text-sky-700", "bg-emerald-500/15 text-emerald-700", "bg-violet-500/15 text-violet-700", "bg-rose-500/15 text-rose-700", "bg-amber-500/15 text-amber-700"]

function Avatar({ id, name, status }: { id: string; name: string; status?: AgentStatus }) {
  const tone = AVATAR_TONES[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length]
  return (
    <span className="relative shrink-0">
      <span className={cn("flex size-10 items-center justify-center rounded-full text-sm font-semibold", tone)}>{initials(name)}</span>
      {status ? <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-card p-0.5"><Dot tone={agentStatus(status)[0]} pulse={status === "ACTIVE"} /></span> : null}
    </span>
  )
}

function Roster({ items, selected, onSelect }: { items: RosterItem[]; selected: string | null; onSelect: (id: string) => void }) {
  const [q, setQ] = useState("")
  const needle = q.trim().toLowerCase()
  const shown = needle ? items.filter((r) => `${r.persona} ${r.position} ${r.department}`.toLowerCase().includes(needle)) : items
  return (
    <aside className="flex min-h-0 flex-col border-r">
      <div className="border-b p-3"><div className="relative"><Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" /><Input className="pl-8" placeholder="Сотрудник или отдел" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {shown.map((r) => (
          <button key={r.agent_id} type="button" onClick={() => onSelect(r.agent_id)}
            className={cn("flex w-full cursor-pointer items-center gap-3 border-b px-3 py-2.5 text-left transition-colors", r.agent_id === selected ? "bg-accent" : "hover:bg-muted/60")}>
            <Avatar id={r.agent_id} name={r.persona} status={r.status} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-medium">{r.persona}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{r.last_activity_at ? formatRelative(r.last_activity_at) : ""}</span>
              </span>
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-xs text-muted-foreground">
                  {r.last_message ? `${r.last_message.sender_type === "USER" ? "Вы: " : ""}${r.last_message.preview}` : r.position}
                </span>
                {r.unread ? <span className="shrink-0 rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">{r.unread}</span> : null}
              </span>
            </span>
          </button>
        ))}
        {!shown.length ? <div className="p-4"><Empty title="Никого не найдено" /></div> : null}
      </div>
    </aside>
  )
}

function Messages({ conversationId, agent }: { conversationId: string; agent: RosterItem }) {
  const client = useQueryClient()
  const bottom = useRef<HTMLDivElement>(null)
  const messages = useInfiniteQuery({
    queryKey: ["chat", conversationId, "messages"],
    queryFn: ({ pageParam }) => api.get<Page<Message>>(`conversations/${conversationId}/messages?limit=40${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    refetchInterval: agent.status === "ACTIVE" ? 4_000 : 15_000,
  })
  const items = [...(messages.data?.pages ?? [])].reverse().flatMap((p) => p.items)
  const lastSeq = items.at(-1)?.seq ?? 0
  const markRead = useMutation({
    mutationFn: (seq: number) => api.post(`conversations/${conversationId}/read`, { seq }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["agents", "roster"] }),
  })
  const { mutate: mark } = markRead
  useEffect(() => {
    if (lastSeq) mark(lastSeq)
  }, [lastSeq, mark])
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" })
  }, [lastSeq])
  if (messages.isLoading) return <div className="flex-1 p-6"><Skeleton className="h-64" /></div>
  if (messages.error) return <div className="flex-1 p-6"><ErrorBox error={messages.error} /></div>
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/30 px-6 py-4">
      {messages.hasNextPage ? (
        <div className="text-center"><Button size="xs" variant="outline" disabled={messages.isFetchingNextPage} onClick={() => void messages.fetchNextPage()}>{messages.isFetchingNextPage ? <Spinner /> : null} Ранее</Button></div>
      ) : null}
      {!items.length ? <Empty title="Сообщений пока нет" icon={<Bot className="size-6" />}>Напишите {agent.persona}: задачу, вопрос или поручение.</Empty> : null}
      {items.map((m) => {
        const mine = m.sender_type === "USER"
        return (
          <div key={m.id} className={cn("flex gap-2", mine ? "justify-end" : "justify-start")}>
            {!mine ? <Avatar id={agent.agent_id} name={m.sender_type === "SYSTEM" ? "Система" : agent.persona} /> : null}
            <div className={cn("max-w-[70%] rounded-2xl px-3.5 py-2 text-sm shadow-xs", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-card")}>
              <div className="whitespace-pre-wrap break-words">{m.content}</div>
              {m.citations.length ? <div className="mt-1 flex flex-wrap gap-1">{m.citations.map((c) => <Badge key={c.memory_id}>источник {c.memory_id.slice(-6)}</Badge>)}</div> : null}
              <div className={cn("mt-0.5 text-right text-[10px]", mine ? "text-primary-foreground/70" : "text-muted-foreground")} title={formatDateTime(m.created_at)}>{formatTime(m.created_at)}</div>
            </div>
          </div>
        )
      })}
      {agent.status === "ACTIVE" ? <div className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner /> {agent.persona} работает над задачей…</div> : null}
      <div ref={bottom} />
    </div>
  )
}

function ChatPane({ agent, chatId, onChat }: { agent: RosterItem; chatId: string | null; onChat: (id: string | null) => void }) {
  const client = useQueryClient()
  const chats = useCursorList<Conversation>(["chat", "list"], "conversations", { agent_id: agent.agent_id }, { limit: 50 })
  const current = chats.items.find((c) => c.id === chatId) ?? chats.items.find((c) => c.id === agent.conversation?.id) ?? chats.items[0] ?? null
  const [draft, setDraft] = useState("")
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["chat"] })
    void client.invalidateQueries({ queryKey: ["agents", "roster"] })
  }
  const create = useMutation({
    mutationFn: () => api.post<Conversation>("conversations", { agent_id: agent.agent_id, title: `Чат от ${new Date().toLocaleDateString("ru-RU")}` }),
    onSuccess: (c) => { onChat(c.id); refresh() },
  })
  const send = useMutation({
    mutationFn: (content: string) => api.post<SendResult>(`conversations/${current!.id}/messages`, { content }),
    onSuccess: () => { setDraft(""); refresh() },
  })
  const lifecycle = useMutation({
    mutationFn: (verb: "pause" | "resume" | "archive") => api.post<Conversation>(`conversations/${current!.id}/${verb}`),
    onSuccess: refresh,
  })
  const [tone, label] = agentStatus(agent.status)
  const writable = current?.state === "OPEN"
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <Avatar id={agent.agent_id} name={agent.persona} status={agent.status} />
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold">{agent.persona} <Badge tone={tone}>{label}</Badge></div>
          <div className="text-xs text-muted-foreground">{agent.position} · AI-сотрудник, отдел {agent.department}</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {chats.items.length > 1 ? (
            <Select className="h-8 w-52 text-xs" value={current?.id ?? ""} onChange={(e) => onChat(e.target.value)}>
              {chats.items.map((c) => <option key={c.id} value={c.id}>{c.title}{c.state === "OPEN" ? "" : c.state === "PAUSED" ? " (пауза)" : " (остановлен)"}</option>)}
            </Select>
          ) : null}
          <Button size="xs" variant="outline" disabled={create.isPending} onClick={() => create.mutate()}><MessageSquarePlus /> Новый чат</Button>
          {current?.state === "OPEN" ? <Button size="xs" variant="outline" disabled={lifecycle.isPending} onClick={() => lifecycle.mutate("pause")}><Pause /> Пауза</Button> : null}
          {current?.state === "PAUSED" ? <Button size="xs" disabled={lifecycle.isPending} onClick={() => lifecycle.mutate("resume")}><Play /> Возобновить</Button> : null}
          {current && current.state !== "ARCHIVED" ? <Button size="xs" variant="ghost" disabled={lifecycle.isPending} onClick={() => lifecycle.mutate("archive")}><Archive /> Остановить</Button> : null}
        </div>
      </header>
      {lifecycle.error ? <div className="p-3"><ErrorBox error={lifecycle.error} title="Действие отклонено" /></div> : null}
      {chats.isLoading ? <div className="flex-1 p-6"><Skeleton className="h-64" /></div>
        : current ? <Messages conversationId={current.id} agent={agent} />
        : <div className="flex flex-1 items-center justify-center p-6"><Empty title={`Начните чат с ${agent.persona}`} icon={<MessageSquarePlus className="size-6" />}><Button className="mt-3" onClick={() => create.mutate()}>Новый чат</Button></Empty></div>}
      {current ? (
        <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) send.mutate(draft) }}>
          <Textarea className="min-h-11 min-w-0 flex-1 resize-none" rows={2} maxLength={50_000} disabled={!writable || send.isPending} value={draft}
            placeholder={writable ? `Сообщение для ${agent.persona}… (Ctrl+Enter — отправить)` : current.state === "PAUSED" ? "Чат на паузе — возобновите, чтобы продолжить" : "Чат остановлен — начните новый"}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && draft.trim()) send.mutate(draft) }} />
          <Button type="submit" disabled={!writable || !draft.trim() || send.isPending}>{send.isPending ? <Spinner className="text-current" /> : <SendHorizontal />} Отправить</Button>
        </form>
      ) : null}
      {send.error ? <div className="px-3 pb-3"><ErrorBox error={send.error} title="Сообщение не отправлено" /></div> : null}
      {send.data && send.data.run.state !== "SUCCEEDED" ? <div className="px-3 pb-3 text-xs text-amber-700">Сообщение сохранено, ответ не получен: {send.data.run.error_code ?? send.data.run.state}</div> : null}
    </section>
  )
}

export default function AgentsPage() {
  const [params, setParams] = useSearchParams()
  const roster = useQuery({ queryKey: ["agents", "roster"], queryFn: () => api.get<{ items: RosterItem[] }>("agents/roster"), refetchInterval: 8_000 })
  const items = roster.data?.items ?? []
  const selectedId = params.get("agent") ?? items[0]?.agent_id ?? null
  const agent = items.find((r) => r.agent_id === selectedId) ?? null
  const select = (agentId: string, chat: string | null = null) => setParams(chat ? { agent: agentId, chat } : { agent: agentId }, { replace: true })
  if (roster.error) return <ErrorBox error={roster.error} />
  return (
    <div className="-m-5 grid h-[calc(100vh-56px)] lg:-m-7 grid-cols-[minmax(180px,36%)_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)] overflow-hidden bg-card [&>*]:min-w-0">
      {roster.isLoading ? <div className="p-3"><Skeleton className="h-96" /></div> : <Roster items={items} selected={selectedId} onSelect={(id) => select(id)} />}
      {agent ? <ChatPane key={agent.agent_id} agent={agent} chatId={params.get("chat")} onChat={(id) => select(agent.agent_id, id)} />
        : <div className="flex items-center justify-center"><Empty title="Выберите сотрудника" icon={<Bot className="size-6" />} /></div>}
    </div>
  )
}
