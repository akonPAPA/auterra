import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef } from "react"

import { api } from "@/lib/api"

export type Preferences = {
  theme: "light" | "dark" | "system"
  density: "comfortable" | "compact"
  start_page: string
  sidebar_collapsed: boolean
  accent_color: string
  radius: "sharp" | "soft" | "round"
  font_size: number
  content_width: "narrow" | "wide" | "full"
  background: "plain" | "tint" | "grid"
  notifications: { tasks: boolean; approvals: boolean; automation_failures: boolean; agent_replies: boolean }
  version: number
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  density: "comfortable",
  start_page: "/",
  sidebar_collapsed: false,
  accent_color: "#ea580c",
  radius: "soft",
  font_size: 14,
  content_width: "wide",
  background: "plain",
  notifications: { tasks: true, approvals: true, automation_failures: true, agent_replies: true },
  version: 0,
}

export const APPEARANCE_DEFAULTS: Partial<Preferences> = {
  theme: "system",
  density: "comfortable",
  accent_color: "#ea580c",
  radius: "soft",
  font_size: 14,
  content_width: "wide",
  background: "plain",
}

export function usePreferences() {
  const client = useQueryClient()
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const { data } = useQuery({ queryKey: ["preferences"], queryFn: () => api.get<Preferences>("preferences/me"), staleTime: Infinity, retry: false })
  const preferences = { ...DEFAULT_PREFERENCES, ...data }
  const mutation = useMutation({
    mutationFn: (patch: Partial<Preferences>) => {
      // Serialize optimistic UI updates so rapid clicks do not race the version check.
      const task = queue.current.then(async () => {
        const current = client.getQueryData<Preferences>(["preferences"]) ?? preferences
        const saved = await api.post<Preferences>("preferences/me", { ...patch, expected_version: current.version })
        client.setQueryData(["preferences"], saved)
        return saved
      })
      queue.current = task.then(() => undefined, () => undefined)
      return task
    },
    onMutate: (patch) => {
      client.setQueryData<Preferences>(["preferences"], { ...preferences, ...patch })
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["preferences"] })
    },
  })
  return { preferences, update: (patch: Partial<Preferences>) => mutation.mutate(patch), saving: mutation.isPending, error: mutation.error }
}

function rgb(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex)
  const value = match ? match[1] : "ea580c"
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)]
}

function mix(hex: string, target: string, amount: number): string {
  const [r1, g1, b1] = rgb(hex)
  const [r2, g2, b2] = rgb(target)
  const channel = (a: number, b: number) => Math.round(a + (b - a) * amount).toString(16).padStart(2, "0")
  return `#${channel(r1, r2)}${channel(g1, g2)}${channel(b1, b2)}`
}

function applyAppearance(preferences: Preferences, dark: boolean) {
  const root = document.documentElement
  const accent = /^#[0-9a-f]{6}$/i.test(preferences.accent_color) ? preferences.accent_color.toLowerCase() : "#ea580c"
  root.dataset.theme = dark ? "dark" : "light"
  root.dataset.density = preferences.density
  root.dataset.background = preferences.background
  root.style.setProperty("--primary", accent)
  root.style.setProperty("--ring", accent)
  root.style.setProperty("--chart-1", accent)
  root.style.setProperty("--accent", mix(accent, dark ? "#111827" : "#ffffff", dark ? 0.82 : 0.9))
  root.style.setProperty("--accent-foreground", mix(accent, dark ? "#ffffff" : "#000000", dark ? 0.55 : 0.42))
  root.style.setProperty("--sidebar-active", mix(accent, dark ? "#070b16" : "#0f172a", 0.68))
  root.style.setProperty("--radius", ({ sharp: "0.35rem", soft: "0.7rem", round: "1.1rem" } as const)[preferences.radius] ?? "0.7rem")
  const scale = (preferences.font_size / 14) * (preferences.density === "compact" ? 0.93 : 1)
  root.style.fontSize = `${(16 * scale).toFixed(2)}px`
}

export function useApplyPreferences() {
  const { preferences } = usePreferences()
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const apply = () => {
      const dark = preferences.theme === "dark" || (preferences.theme === "system" && media.matches)
      applyAppearance(preferences, dark)
    }
    apply()
    media.addEventListener("change", apply)
    return () => media.removeEventListener("change", apply)
  }, [preferences.theme, preferences.density, preferences.accent_color, preferences.radius, preferences.font_size, preferences.content_width, preferences.background])
}
