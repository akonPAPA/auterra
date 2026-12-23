import { lazy, type ComponentType } from "react"

type Loader = () => Promise<{ default: ComponentType }>

const loaders = {
  dashboard: () => import("@/pages/dashboard"),
  documents: () => import("@/pages/documents"),
  audit: () => import("@/pages/audit"),
  studio: () => import("@/pages/studio"),
  automation: () => import("@/pages/automation"),
  roles: () => import("@/pages/roles"),
  agents: () => import("@/pages/agents"),
  tasks: () => import("@/pages/tasks"),
  crm: () => import("@/pages/crm"),
  approvals: () => import("@/pages/approvals"),
  settings: () => import("@/pages/settings"),
  integrations: () => import("@/pages/integrations"),
  memory: () => import("@/pages/memory"),
} satisfies Record<string, Loader>

export type PageId = keyof typeof loaders

export const PAGES = {} as Record<PageId, ComponentType>
for (const id of Object.keys(loaders) as PageId[]) PAGES[id] = lazy(loaders[id])

const prefetched = new Set<string>()

/** Warm a route chunk before navigation (hover/focus on a nav link). */
export function prefetchPage(path: string) {
  const id = path.replace(/^\//, "").split("/")[0] || "dashboard"
  if (prefetched.has(id) || !(id in loaders)) return
  prefetched.add(id)
  void loaders[id as PageId]()
}
