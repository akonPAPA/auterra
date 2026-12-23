import { ShieldAlert, ShieldCheck } from "lucide-react"

import { Card, PageHeader } from "@/components/ui/card"
import { Badge, ErrorBox } from "@/components/ui/feedback"
import { VirtualList } from "@/components/ui/virtual-list"
import { useCursorList } from "@/lib/cursor"
import { formatDateTime } from "@/lib/utils"

type AuditEvent = { id: number; actor_id: string; action: string; resource_type: string | null; resource_id: string | null; outcome: string; created_at: string; entry_hash: string }

export default function AuditPage() {
  const list = useCursorList<AuditEvent>(["audit"], "audit/events", {}, { limit: 100 })
  const chainValid = (list.data?.pages[0] as { chain_valid?: boolean } | undefined)?.chain_valid
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Журнал аудита"
        description="Append-only журнал с hash-цепочкой. Записи нельзя изменить или удалить."
        actions={chainValid === undefined ? null : chainValid ? <Badge tone="success"><ShieldCheck className="size-3" /> Цепочка целостна</Badge> : <Badge tone="danger"><ShieldAlert className="size-3" /> Цепочка нарушена</Badge>}
      />
      {list.error ? <ErrorBox error={list.error} /> : null}
      <Card className="min-h-0 flex-1 overflow-hidden">
        <div className="grid grid-cols-[150px_140px_1fr_180px_110px] gap-3 border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground">
          <span>Время</span><span>Актор</span><span>Действие</span><span>Ресурс</span><span>Итог</span>
        </div>
        <VirtualList
          className="h-[calc(100vh-250px)] min-h-64"
          items={list.items}
          estimateSize={40}
          getKey={(e) => String(e.id)}
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          renderItem={(e) => (
            <div className="grid grid-cols-[150px_140px_1fr_180px_110px] items-center gap-3 border-b px-4 py-2 font-mono text-xs">
              <span className="text-muted-foreground">{formatDateTime(e.created_at)}</span>
              <span className="truncate">{e.actor_id}</span>
              <span className="truncate">{e.action}</span>
              <span className="truncate text-muted-foreground">{[e.resource_type, e.resource_id].filter(Boolean).join(" · ") || "—"}</span>
              <Badge tone={e.outcome === "SUCCESS" ? "success" : "danger"}>{e.outcome}</Badge>
            </div>
          )}
        />
      </Card>
    </div>
  )
}
