import { useMutation, useQueryClient } from "@tanstack/react-query"
import { BadgeCheck, Check, X } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, PageHeader } from "@/components/ui/card"
import { Badge, Empty, ErrorBox, Skeleton, type Tone } from "@/components/ui/feedback"
import { Select } from "@/components/ui/form"
import { VirtualList } from "@/components/ui/virtual-list"
import { api, ApiError } from "@/lib/api"
import { useCursorList } from "@/lib/cursor"
import { useSession } from "@/lib/session"
import { formatDateTime, formatRelative } from "@/lib/utils"

type State = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "CANCELLED"
type Approval = { id: string; risk_class: "A0" | "A1" | "A2" | "A3"; required_count: number; approvals: number; state: State; requested_by: string; expires_at: string; created_at: string; tool_name: string; agent_id: string; run_id: string }

const RISK: Record<Approval["risk_class"], Tone> = { A0: "neutral", A1: "info", A2: "warning", A3: "danger" }
const STATE_LABEL: Record<State, string> = { PENDING: "Ожидают", APPROVED: "Одобрены", REJECTED: "Отклонены", EXPIRED: "Истекли", CANCELLED: "Отменены" }

export default function ApprovalsPage() {
  const { can, principal } = useSession()
  const client = useQueryClient()
  const [state, setState] = useState<State>("PENDING")
  const list = useCursorList<Approval>(["approvals"], "approvals", { state }, { limit: 50, refetchInterval: 20_000, enabled: can("approvals") })
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "APPROVE" | "REJECT" }) => api.post(`approvals/${id}/decide`, { decision }),
    onSettled: () => { void client.invalidateQueries({ queryKey: ["approvals"] }); void client.invalidateQueries({ queryKey: ["widget"] }) },
  })
  if (!can("approvals")) return <Empty title="Недостаточно полномочий">Раздел доступен согласующим ролям.</Empty>
  return (
    <div>
      <PageHeader title="Согласования" description="Действия AI-агентов с риском A2/A3 выполняются только после независимого согласования. Инициатор не может согласовать сам себя; для A3 нужны два разных согласующих и повторная аутентификация."
        actions={<Select className="w-44" value={state} onChange={(e) => setState(e.target.value as State)}>{(Object.keys(STATE_LABEL) as State[]).map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}</Select>} />
      {list.error ? <ErrorBox error={list.error} /> : null}
      {decide.error ? <div className="mb-3"><ErrorBox error={decide.error} title={decide.error instanceof ApiError && decide.error.status === 403 ? "Нужна повторная аутентификация или другой согласующий" : "Решение отклонено"} /></div> : null}
      <Card className="overflow-hidden">
        <VirtualList className="h-[calc(100vh-260px)] min-h-72" items={list.items} estimateSize={60} getKey={(a) => a.id}
          hasNextPage={list.hasNextPage} isFetchingNextPage={list.isFetchingNextPage} fetchNextPage={list.fetchNextPage}
          empty={list.isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : <div className="p-6"><Empty title="Нет согласований" icon={<BadgeCheck className="size-6" />} /></div>}
          renderItem={(a) => (
            <div className="flex items-center gap-3 border-b px-4 py-3 text-sm">
              <Badge tone={RISK[a.risk_class]}>{a.risk_class}</Badge>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium"><code>{a.tool_name}</code> · агент {a.agent_id}</div>
                <div className="text-xs text-muted-foreground">запросил {a.requested_by} · {formatDateTime(a.created_at)} · голосов {a.approvals}/{a.required_count} · истекает {formatRelative(a.expires_at)}</div>
              </div>
              {a.state === "PENDING" ? (a.requested_by === principal.id ? <span className="text-xs text-muted-foreground">Ваш запрос</span> : (
                <>
                  <Button size="xs" disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, decision: "APPROVE" })}><Check /> Одобрить</Button>
                  <Button size="xs" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, decision: "REJECT" })}><X /> Отклонить</Button>
                </>
              )) : <Badge>{STATE_LABEL[a.state]}</Badge>}
            </div>
          )} />
      </Card>
    </div>
  )
}
