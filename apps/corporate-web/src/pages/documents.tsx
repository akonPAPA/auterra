import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FileText, Search } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, type Tone } from "@/components/ui/feedback"
import { Input } from "@/components/ui/form"
import { VirtualList } from "@/components/ui/virtual-list"
import { api, query } from "@/lib/api"
import { useCursorList } from "@/lib/cursor"
import { formatDateTime } from "@/lib/utils"

type Doc = { id: string; filename: string; mime: string; status: string; classification: string; extraction_status: string; scope: string; current_version: number; updated_at: string }
type Hit = { id: string; filename: string; classification: string; score: number; snippet: string }

const STATUS_TONE: Record<string, Tone> = { PUBLISHED: "success", DRAFT: "info", QUARANTINED: "warning", REJECTED: "danger", RETIRED: "neutral" }

export default function DocumentsPage() {
  const client = useQueryClient()
  const [text, setText] = useState("")
  const [search, setSearch] = useState("")
  const list = useCursorList<Doc>(["documents"], "documents", {}, { limit: 40 })
  const hits = useQuery({ queryKey: ["documents", "search", search], queryFn: () => api.get<{ items: Hit[] }>("documents/search" + query({ q: search, limit: 20 })), enabled: search.length > 1 })
  const action = useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: "extract" | "publish" | "retire" }) => api.post(`documents/${id}/${verb}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ["documents"] }),
  })

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Документы" description="Опубликованные и рабочие документы. Доступ, классификация и карантин проверяются Brain на каждом запросе." />
      <form className="mb-4 flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(text.trim()) }}>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="SKU, номер счёта, текст документа" />
        <Button type="submit" variant="outline"><Search /> Найти</Button>
      </form>
      {search.length > 1 ? (
        <Card className="mb-4 p-4">
          <div className="mb-2 flex items-center justify-between text-sm font-medium">Результаты поиска «{search}» <Button size="xs" variant="ghost" onClick={() => { setSearch(""); setText("") }}>Сбросить</Button></div>
          {hits.error ? <ErrorBox error={hits.error} /> : null}
          <ul className="divide-y">
            {(hits.data?.items ?? []).map((h) => (
              <li key={h.id} className="py-2 text-sm"><span className="font-medium">{h.filename}</span> <Badge>{h.classification}</Badge><div className="text-xs text-muted-foreground">{h.snippet}</div></li>
            ))}
          </ul>
          {hits.data && !hits.data.items.length ? <p className="text-sm text-muted-foreground">Ничего не найдено</p> : null}
        </Card>
      ) : null}
      {list.error ? <ErrorBox error={list.error} /> : null}
      <Card className="min-h-0 flex-1 overflow-hidden">
        <div className="grid grid-cols-[1fr_120px_110px_130px_220px] gap-3 border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground">
          <span>Файл</span><span>Статус</span><span>Класс</span><span>Обновлён</span><span>Действия</span>
        </div>
        <VirtualList
          className="h-[calc(100vh-330px)] min-h-64"
          items={list.items}
          estimateSize={52}
          getKey={(d) => d.id}
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          empty={list.isLoading ? null : <div className="p-6"><Empty title="Документов пока нет" icon={<FileText className="size-6" />} /></div>}
          renderItem={(d) => (
            <div className="grid grid-cols-[1fr_120px_110px_130px_220px] items-center gap-3 border-b px-4 py-2.5 text-sm">
              <div className="min-w-0"><div className="truncate font-medium">{d.filename}</div><div className="text-xs text-muted-foreground">v{d.current_version} · {d.mime} · извлечение {d.extraction_status}</div></div>
              <Badge tone={STATUS_TONE[d.status] ?? "neutral"}>{d.status}</Badge>
              <span className="text-xs">{d.classification}</span>
              <span className="text-xs text-muted-foreground">{formatDateTime(d.updated_at)}</span>
              <div className="flex gap-1">
                {d.extraction_status !== "READY" && (d.status === "DRAFT" || d.status === "QUARANTINED") ? <Button size="xs" variant="outline" onClick={() => action.mutate({ id: d.id, verb: "extract" })}>Извлечь</Button> : null}
                {d.status === "DRAFT" ? <Button size="xs" variant="outline" onClick={() => action.mutate({ id: d.id, verb: "publish" })}>Опубликовать</Button> : null}
                {d.status === "DRAFT" || d.status === "PUBLISHED" ? <Button size="xs" variant="ghost" onClick={() => action.mutate({ id: d.id, verb: "retire" })}>В архив</Button> : null}
              </div>
            </div>
          )}
        />
      </Card>
      {action.error ? <div className="mt-3"><ErrorBox error={action.error} title="Действие отклонено" /></div> : null}
    </div>
  )
}
