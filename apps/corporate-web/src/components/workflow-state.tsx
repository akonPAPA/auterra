import { Badge, type Tone } from "@/components/ui/feedback"
import type { ExecutionStatus, WorkflowState } from "@/lib/automation"

export function WorkflowStateBadge({ state }: { state: WorkflowState }) {
  switch (state) {
    case "ACTIVE": return <Badge tone="success">Активен</Badge>
    case "INACTIVE": return <Badge>Выключен</Badge>
    case "QUARANTINED": return <Badge tone="danger">Карантин</Badge>
    case "UNREGISTERED": return <Badge tone="warning">Не утверждён</Badge>
    default: {
      const never: never = state
      return never
    }
  }
}

const EXECUTION: Record<ExecutionStatus, [Tone, string]> = {
  success: ["success", "Успешно"], error: ["danger", "Ошибка"], crashed: ["danger", "Сбой"], running: ["info", "Выполняется"],
  waiting: ["warning", "Ожидает"], canceled: ["neutral", "Отменено"], new: ["neutral", "В очереди"], unknown: ["neutral", "Неизвестно"],
}

export function ExecutionBadge({ status }: { status: ExecutionStatus }) {
  const [tone, label] = EXECUTION[status]
  return <Badge tone={tone}>{label}</Badge>
}
