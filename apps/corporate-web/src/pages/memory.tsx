import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BookOpen, Bot, Building2, Download, Pencil, RefreshCw, Save, Search, ShieldCheck, UserRound, Users, X } from "lucide-react"
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { Card, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, Skeleton } from "@/components/ui/feedback"
import { Input, Textarea } from "@/components/ui/form"
import { Tabs } from "@/components/ui/overlay"
import { api, ApiError } from "@/lib/api"
import { useSession } from "@/lib/session"
import { cn, formatDateTime } from "@/lib/utils"

type MemoryKind = "employee" | "user"
type MemoryAccess = "owner" | "team" | "admin"
type MemoryItem = {
  subject_id: string
  subject_name: string
  subject_kind: MemoryKind
  department_id: string | null
  content_hash: string
  revision: string
  version: number
  created_at: string
  updated_at: string
  file_modified_at: string
  updated_by: string
  updated_by_kind: "human" | "agent"
  relative_path: string
  external_edit: boolean
  preview: string
  access: MemoryAccess
  can_edit: boolean
  is_self: boolean
}
type MemoryDetail = MemoryItem & { content: string; raw_source: string }
type MemoryList = { items: MemoryItem[]; vault: string; can_manage: boolean }
type View = "mine" | "team"

const ACCESS_LABEL: Record<MemoryAccess, string> = { owner: "Личная", team: "Команда", admin: "Организация" }
const KIND_LABEL: Record<MemoryKind, string> = { employee: "Сотрудник", user: "Пользователь" }

function Byline({ note }: { note: Pick<MemoryItem, "updated_by_kind" | "external_edit"> }) {
  const agent = note.updated_by_kind === "agent"
  return (
    <span className="inline-flex items-center gap-1">
      {agent ? <Bot className="size-3" /> : <UserRound className="size-3" />}
      {agent ? "AI-агент" : note.external_edit ? "Obsidian" : "Человек"}
    </span>
  )
}

function InlineMarkdown({ text }: { text: string }) {
  const parts = text.split(/(\[\[[^\]]+\]\]|`[^`]+`|\*\*[^*]+\*\*)/g)
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("[[") && part.endsWith("]]")) {
          return <span key={index} className="rounded bg-accent px-1 text-accent-foreground">{part.slice(2, -2).split("|").pop()}</span>
        }
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>
        if (part.startsWith("`") && part.endsWith("`")) {
          return <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{part.slice(1, -1)}</code>
        }
        return <Fragment key={index}>{part}</Fragment>
      })}
    </>
  )
}

function MarkdownPreview({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, "\n").split("\n")
  const blocks: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i += 1; continue }
    if (line.startsWith("```")) {
      const code: string[] = []
      i += 1
      while (i < lines.length && !lines[i].startsWith("```")) { code.push(lines[i]); i += 1 }
      i += 1
      blocks.push(<pre key={`code-${blocks.length}`} className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed">{code.join("\n")}</pre>)
      continue
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line)
    if (heading) {
      const Tag = (`h${Math.min(heading[1].length + 1, 4)}`) as "h2" | "h3" | "h4"
      const cls = Tag === "h2" ? "mt-1 text-lg font-semibold" : Tag === "h3" ? "text-base font-semibold" : "text-sm font-semibold"
      blocks.push(<Tag key={`h-${blocks.length}`} className={cls}><InlineMarkdown text={heading[2]} /></Tag>)
      i += 1
      continue
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^[-*]\s+/, "")); i += 1 }
      blocks.push(<ul key={`ul-${blocks.length}`} className="list-disc space-y-1 pl-5">{items.map((item, n) => <li key={n}><InlineMarkdown text={item} /></li>)}</ul>)
      continue
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) { items.push(lines[i].replace(/^\d+\.\s+/, "")); i += 1 }
      blocks.push(<ol key={`ol-${blocks.length}`} className="list-decimal space-y-1 pl-5">{items.map((item, n) => <li key={n}><InlineMarkdown text={item} /></li>)}</ol>)
      continue
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^>\s?/, "")); i += 1 }
      blocks.push(<blockquote key={`quote-${blocks.length}`} className="border-l-2 border-primary pl-3 text-muted-foreground"><InlineMarkdown text={quote.join(" ")} /></blockquote>)
      continue
    }
    const paragraph: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s+|^[-*]\s+|^\d+\.\s+|^>\s?|^```/.test(lines[i])) { paragraph.push(lines[i]); i += 1 }
    blocks.push(<p key={`p-${blocks.length}`} className="whitespace-pre-line leading-relaxed"><InlineMarkdown text={paragraph.join("\n")} /></p>)
  }
  return <div className="space-y-3 text-sm">{blocks.length ? blocks : <p className="text-sm text-muted-foreground">Заметка пока пустая.</p>}</div>
}

function downloadMarkdown(note: MemoryDetail) {
  const blob = new Blob([note.raw_source], { type: "text/markdown;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = note.relative_path.split("/").pop() || `${note.subject_id}.md`
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function MemoryPage() {
  const session = useSession()
  const client = useQueryClient()
  const [view, setView] = useState<View>("mine")
  const [selected, setSelected] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [editRevision, setEditRevision] = useState<string | null>(null)

  const list = useQuery({ queryKey: ["memory", "list"], queryFn: () => api.get<MemoryList>("memory/people"), staleTime: 0, refetchOnWindowFocus: true })
  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const canManage = Boolean(list.data?.can_manage)
  const ownExists = items.some((item) => item.is_self)
  const available = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items
      .filter((item) => (view === "mine" ? item.is_self : !item.is_self))
      .filter((item) => !term || `${item.subject_name} ${item.subject_id} ${item.department_id ?? ""} ${item.relative_path}`.toLowerCase().includes(term))
      .sort((a, b) => Number(b.is_self) - Number(a.is_self) || b.file_modified_at.localeCompare(a.file_modified_at))
  }, [items, search, view])
  const selectedInList = Boolean(selected && items.some((item) => item.subject_id === selected))
  const detail = useQuery({
    queryKey: ["memory", "detail", selected],
    queryFn: () => api.get<MemoryDetail>(`memory/people/${encodeURIComponent(selected!)}`),
    enabled: selectedInList, staleTime: 0, refetchOnWindowFocus: true, retry: false,
  })

  useEffect(() => {
    const pool = view === "mine" ? items.filter((item) => item.is_self) : items.filter((item) => !item.is_self)
    if (selected && pool.some((item) => item.subject_id === selected)) return
    setSelected(view === "mine" ? session.principal.id : pool[0]?.subject_id ?? null)
  }, [view, items, selected, session.principal.id])

  useEffect(() => {
    setEditing(false)
    setDraft("")
    setEditRevision(null)
  }, [selected, view])

  const refresh = () => {
    void list.refetch()
    if (selectedInList) void detail.refetch()
  }

  const startEditing = () => {
    setDraft(detail.data?.content ?? "# Обо мне\n\n")
    setEditRevision(detail.data?.revision ?? null)
    setEditing(true)
  }

  const save = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Человек не выбран")
      if (!draft.trim()) throw new Error("Текст памяти не может быть пустым")
      const existing = detail.data
      return api.post<MemoryDetail>(`memory/people/${encodeURIComponent(selected)}`, {
        content: draft,
        // Keep the revision captured when editing began: refreshing the detail while
        // the editor is open must not silently bless an external change as our base.
        expected_revision: editRevision,
        ...(existing ? {} : { subject_name: session.principal.name || session.principal.email || session.principal.id }),
      })
    },
    onSuccess: (saved) => {
      client.setQueryData(["memory", "detail", saved.subject_id], saved)
      client.setQueryData<MemoryList>(["memory", "list"], (old) => {
        if (!old) return old
        const summary: MemoryItem = { ...saved }
        return { ...old, items: [...old.items.filter((item) => item.subject_id !== saved.subject_id), summary] }
      })
      void client.invalidateQueries({ queryKey: ["memory", "list"] })
      setEditRevision(null)
      setEditing(false)
    },
  })

  const reloadLatest = async () => {
    const fresh = await detail.refetch()
    void list.refetch()
    if (fresh.data) {
      setDraft(fresh.data.content)
      setEditRevision(fresh.data.revision)
      save.reset()
    }
  }

  const conflict = save.error instanceof ApiError && save.error.status === 409
  const teamTotal = items.filter((item) => !item.is_self).length
  const current = detail.data
  const showOwnEmpty = view === "mine" && !list.isLoading && !list.error && !ownExists
  const showDetailEditor = editing && (current || showOwnEmpty)

  return (
    <div>
      <PageHeader
        title="Память"
        description="Личные и командные заметки в формате Obsidian Markdown. Их можно читать и редактировать прямо здесь или в Obsidian — изменения синхронизируются через файл."
        actions={<Button variant="outline" onClick={refresh} disabled={list.isFetching || detail.isFetching}><RefreshCw className={cn((list.isFetching || detail.isFetching) && "animate-spin")} /> Обновить</Button>}
      />

      <div className="mb-4 flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-xs text-muted-foreground">
        <BookOpen className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="space-y-1">
          <div><span className="font-medium text-foreground">Obsidian vault «{list.data?.vault ?? "obsidian-vault"}».</span> Каждый человек — отдельный <code className="rounded bg-muted px-1">.md</code> с YAML frontmatter. Изменения из Obsidian подхватываются после «Обновить» или при возврате на вкладку.</div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span><UserRound className="mr-1 inline size-3" /> Своя память — у каждого.</span>
            {canManage ? <span><Users className="mr-1 inline size-3" /> Руководитель отдела видит память своего отдела.</span> : null}
            <span><ShieldCheck className="mr-1 inline size-3" /> Правила доступа проверяет сервер.</span>
          </div>
        </div>
      </div>

      {list.error ? <div className="mb-4"><ErrorBox error={list.error} title="Память недоступна" /></div> : null}

      <div className="grid gap-4 xl:grid-cols-[330px_minmax(0,1fr)]">
        <Card className="h-fit overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 pt-4 pb-3">
            <Tabs<View>
              value={view}
              onChange={(next) => { setSearch(""); setView(next) }}
              items={[{ id: "mine", label: "Моя" }, ...(canManage ? [{ id: "team" as const, label: "Команда", count: teamTotal }] : [])]}
            />
            <Badge tone="brand"><BookOpen className="size-3" /> .md</Badge>
          </div>
          <div className="border-b px-4 py-3">
            <div className="relative">
              <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input className="pl-9" placeholder="Имя, отдел или ID" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
          </div>
          <div className="max-h-[calc(100vh-410px)] min-h-56 overflow-y-auto">
            {list.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-16" /><Skeleton className="h-16" /></div> : null}
            {!list.isLoading && view === "team" && !canManage ? (
              <div className="p-4"><Empty title="Командная память недоступна"><p>Доступ к памяти сотрудников есть у руководителя отдела, CEO и администратора платформы.</p></Empty></div>
            ) : null}
            {!list.isLoading && !(view === "team" && !canManage) && available.length === 0 ? (
              <div className="p-4"><Empty title={view === "mine" ? "Личной заметки пока нет" : "Заметок команды пока нет"} icon={<Users className="size-6" />}>
                {view === "mine" ? "Создайте свою заметку — её можно будет дополнять вручную или через AI-агента." : canManage ? "AI-агент может создать память о сотруднике или пользователе; появившиеся заметки отобразятся здесь." : ""}
              </Empty></div>
            ) : null}
            {available.map((item) => (
              <button key={item.subject_id} type="button" onClick={() => setSelected(item.subject_id)}
                className={cn("flex w-full cursor-pointer flex-col gap-1.5 border-b px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-muted/60", selected === item.subject_id && "bg-accent/70 hover:bg-accent")}>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.subject_name}</span>
                  {item.external_edit ? <Badge tone="warning">Obsidian</Badge> : item.updated_by_kind === "agent" ? <Badge tone="info"><Bot className="size-3" /> агент</Badge> : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Badge>{KIND_LABEL[item.subject_kind]}</Badge>
                  <span>{ACCESS_LABEL[item.access]}</span>
                  {item.department_id ? <span>· {item.department_id}</span> : null}
                  <span className="ml-auto">{formatDateTime(item.file_modified_at)}</span>
                </div>
                <div className="line-clamp-2 text-xs text-muted-foreground">{item.preview || "Пустая заметка"}</div>
              </button>
            ))}
          </div>
        </Card>

        <Card className="min-h-[calc(100vh-300px)]">
          {!selectedInList && !showOwnEmpty && !list.isLoading ? (
            <div className="p-6"><Empty title={view === "team" ? "Выберите сотрудника" : "Личная память"} icon={<BookOpen className="size-6" />}>
              {view === "team" ? "Выберите заметку в списке слева или попросите AI-агента создать память о человеке." : "Здесь появится ваша Obsidian-заметка."}
            </Empty></div>
          ) : null}

          {showOwnEmpty && !editing ? (
            <div className="p-6">
              <Empty title="Личная память пока не создана" icon={<BookOpen className="size-6" />}>
                <p className="mb-4">Создайте свою заметку в формате Obsidian Markdown. Вы сможете редактировать её здесь или в файле <code className="rounded bg-muted px-1">.md</code> внутри vault, а AI-агент — дополнять её через инструмент памяти.</p>
                <Button onClick={startEditing}><Pencil /> Создать мою заметку</Button>
              </Empty>
            </div>
          ) : null}

          {detail.isLoading && selectedInList ? <div className="space-y-4 p-5"><Skeleton className="h-8 w-56" /><Skeleton className="h-16" /><Skeleton className="h-64" /></div> : null}
          {detail.error && !showOwnEmpty ? <div className="p-5"><ErrorBox error={detail.error} title="Заметка не загрузилась" /></div> : null}

          {showDetailEditor ? (
            <div className="flex h-full flex-col">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold">{current?.subject_name ?? session.principal.name ?? "Моя память"}</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">{current ? "Редактирование основной части заметки. YAML frontmatter сохранится автоматически." : "Новая Obsidian-заметка. Текст ниже — её основная часть; frontmatter создастся автоматически."}</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => { setEditing(false); setDraft(""); setEditRevision(null) }} disabled={save.isPending}><X /> Отмена</Button>
                  <Button onClick={() => save.mutate()} disabled={!draft.trim() || save.isPending}><Save /> {save.isPending ? "Сохранение…" : "Сохранить"}</Button>
                </div>
              </div>
              <div className="space-y-3 p-5">
                {conflict ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                    <span>Файл уже изменили в Obsidian или AI-агент. Чтобы не потерять чужую правку, загрузите актуальную версию.</span>
                    <Button size="sm" variant="outline" onClick={() => void reloadLatest()}><RefreshCw /> Загрузить актуальную</Button>
                  </div>
                ) : save.error ? <ErrorBox error={save.error} title="Память не сохранена" /> : null}
                <Textarea aria-label="Текст заметки памяти" className="min-h-[390px] resize-y font-mono text-[13px] leading-relaxed" value={draft} maxLength={180000}
                  onChange={(event) => setDraft(event.target.value)} placeholder="# Обо мне&#10;&#10;Факты, предпочтения, договорённости…" />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>Поддерживаются заголовки, списки, цитаты, код и wikilinks <code className="rounded bg-muted px-1">[[Имя]]</code>.</span>
                  <span>{draft.length.toLocaleString("ru-RU")} символов</span>
                </div>
              </div>
            </div>
          ) : null}

          {selectedInList && current && !editing ? (
            <div>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold">{current.subject_name}</h2>
                    <Badge tone="brand">{KIND_LABEL[current.subject_kind]}</Badge>
                    <Badge>{ACCESS_LABEL[current.access]}</Badge>
                    {current.external_edit ? <Badge tone="warning">Изменено в Obsidian</Badge> : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="font-mono">{current.subject_id}</span>
                    {current.department_id ? <span className="inline-flex items-center gap-1"><Building2 className="size-3" /> {current.department_id}</span> : <span>Без отдела</span>}
                    <span><Byline note={current} /> · {formatDateTime(current.updated_at)}</span>
                    <span>v{current.version} · {current.revision.slice(0, 8)}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => downloadMarkdown(current)}><Download /> Скачать .md</Button>
                  {current.can_edit ? <Button size="sm" onClick={startEditing}><Pencil /> Редактировать</Button> : null}
                </div>
              </div>
              <div className="space-y-4 px-5 py-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <span><BookOpen className="mr-1 inline size-3" /> Файл: <code className="font-mono text-foreground/80">{current.relative_path}</code></span>
                  <span>Изменён: {formatDateTime(current.file_modified_at)}</span>
                  {current.updated_by_kind === "agent" ? <span><Bot className="mr-1 inline size-3" /> Дополнено AI-агентом</span> : null}
                </div>
                <div className="max-w-3xl"><MarkdownPreview content={current.content} /></div>
              </div>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  )
}
