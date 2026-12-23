// UI visibility only. Brain re-checks every scope server-side; hiding a link is never authorization.

export const ROLE_IDS = [
  "TRUSTED_ADMIN", "CEO", "DEPARTMENT_HEAD", "SECURITY", "AI_OPERATOR", "ACCOUNTANT",
  "HR", "SALES", "WAREHOUSE", "MARKETING", "SUPPORT", "EMPLOYEE",
] as const

export type RoleId = (typeof ROLE_IDS)[number]

export type Capability =
  | "studio" | "automation.manage" | "automation.read" | "roles.read" | "roles.manage" | "audit.read"
  | "analytics.read" | "integrations.manage" | "dashboards.manage" | "tasks.all" | "approvals" | "memory.manage"

export const ROLE_LABELS: Record<RoleId, string> = {
  TRUSTED_ADMIN: "Администратор платформы",
  CEO: "Собственник / CEO",
  DEPARTMENT_HEAD: "Руководитель отдела",
  SECURITY: "Безопасность",
  AI_OPERATOR: "AI-оператор",
  ACCOUNTANT: "Бухгалтерия",
  HR: "Персонал",
  SALES: "Продажи",
  WAREHOUSE: "Склад",
  MARKETING: "Маркетинг",
  SUPPORT: "Поддержка",
  EMPLOYEE: "Сотрудник",
}

const CAPABILITIES: Record<RoleId, Capability[]> = {
  TRUSTED_ADMIN: ["studio", "automation.manage", "automation.read", "roles.read", "roles.manage", "audit.read", "analytics.read", "integrations.manage", "dashboards.manage", "tasks.all", "approvals", "memory.manage"],
  CEO: ["studio", "automation.read", "roles.read", "audit.read", "analytics.read", "dashboards.manage", "tasks.all", "approvals", "memory.manage"],
  DEPARTMENT_HEAD: ["automation.read", "roles.read", "analytics.read", "tasks.all", "approvals", "memory.manage"],
  SECURITY: ["automation.read", "roles.read", "audit.read", "approvals"],
  AI_OPERATOR: ["studio", "automation.manage", "automation.read"],
  ACCOUNTANT: ["automation.read", "analytics.read", "approvals"],
  HR: ["roles.read", "tasks.all", "approvals"],
  SALES: [],
  WAREHOUSE: [],
  MARKETING: [],
  SUPPORT: [],
  EMPLOYEE: [],
}

export function isRoleId(value: string): value is RoleId {
  return (ROLE_IDS as readonly string[]).includes(value)
}

export function roleAccess(roles: string[]): { capabilities: Set<Capability>; primaryRole: RoleId } {
  const known = roles.filter(isRoleId)
  const capabilities = new Set<Capability>(known.flatMap((r) => CAPABILITIES[r]))
  const primaryRole = ROLE_IDS.find((r) => known.includes(r)) ?? "EMPLOYEE"
  return { capabilities, primaryRole }
}
