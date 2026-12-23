// Mirrors Brain AutomationService DTOs (/v1/automation/*).

export type WorkflowState = "ACTIVE" | "INACTIVE" | "QUARANTINED" | "UNREGISTERED"

export type AutomationHealth = {
  status: "UP" | "DEGRADED" | "DOWN" | "NOT_CONFIGURED"
  detail: string | null
  failed_24h: number | null
  checked_at: string
}

export type AutomationWorkflow = {
  id: string
  name: string
  active: boolean
  state: WorkflowState
  template_key: string | null
  template_version: string | null
  expected_sha256: string | null
  actual_sha256: string | null
  updated_at: string | null
  tags: string[]
}

export type ExecutionStatus = "success" | "error" | "running" | "waiting" | "canceled" | "crashed" | "new" | "unknown"

export type AutomationExecution = {
  id: string
  workflow_id: string
  status: ExecutionStatus
  mode: string
  started_at: string | null
  stopped_at: string | null
  error: string | null
}

export type AutomationBinding = {
  id: string
  event: string
  workflow_id: string
  enabled: boolean
  created_at: string
  created_by: string
}
