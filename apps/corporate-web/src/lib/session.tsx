import { useQuery } from "@tanstack/react-query"
import { createContext, use, type ReactNode } from "react"

import { ApiError, fetchSession, loginUrl, type Session } from "./api"
import { roleAccess, type Capability } from "./roles"

type SessionValue = Session & { can: (capability: Capability) => boolean; primaryRole: string }

const SessionContext = createContext<SessionValue | null>(null)

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const { data, error } = useQuery({ queryKey: ["session"], queryFn: fetchSession, staleTime: 5 * 60_000, retry: false })
  if (error instanceof ApiError && error.status === 401) {
    window.location.assign(loginUrl())
    return fallback
  }
  if (error) {
    return <div className="p-8 text-sm text-destructive">Портал недоступен: {error.message}</div>
  }
  if (!data) return fallback
  const access = roleAccess(data.principal.roles)
  const value: SessionValue = { ...data, can: (c) => access.capabilities.has(c), primaryRole: access.primaryRole }
  return <SessionContext value={value}>{children}</SessionContext>
}

export function useSession(): SessionValue {
  const value = use(SessionContext)
  if (!value) throw new Error("useSession outside SessionProvider")
  return value
}
