import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"

import { api } from "@/lib/api"

export type Preferences = {
  theme: "light" | "dark" | "system"
  density: "comfortable" | "compact"
  start_page: string
  sidebar_collapsed: boolean
  notifications: { tasks: boolean; approvals: boolean; automation_failures: boolean; agent_replies: boolean }
  version: number
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  density: "comfortable",
  start_page: "/",
  sidebar_collapsed: false,
  notifications: { tasks: true, approvals: true, automation_failures: true, agent_replies: true },
  version: 0,
}

export function usePreferences() {
  const client = useQueryClient()
  const { data } = useQuery({ queryKey: ["preferences"], queryFn: () => api.get<Preferences>("preferences/me"), staleTime: Infinity, retry: false })
  const preferences = { ...DEFAULT_PREFERENCES, ...data }
  const mutation = useMutation({
    mutationFn: (patch: Partial<Preferences>) => api.post<Preferences>("preferences/me", { ...patch, expected_version: preferences.version }),
    onMutate: (patch) => client.setQueryData<Preferences>(["preferences"], { ...preferences, ...patch }),
    onSuccess: (saved) => client.setQueryData(["preferences"], saved),
    onError: () => client.invalidateQueries({ queryKey: ["preferences"] }),
  })
  return { preferences, update: (patch: Partial<Preferences>) => mutation.mutate(patch), saving: mutation.isPending }
}

export function useApplyPreferences() {
  const { preferences } = usePreferences()
  useEffect(() => {
    const root = document.documentElement
    const dark = preferences.theme === "dark" || (preferences.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
    root.dataset.theme = dark ? "dark" : "light"
    root.dataset.density = preferences.density
  }, [preferences.theme, preferences.density])
}
