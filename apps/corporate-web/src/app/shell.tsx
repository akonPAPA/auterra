import { ChevronsLeft, ChevronsRight, LogOut, Search } from "lucide-react"
import { Suspense, useEffect, useState } from "react"
import { NavLink, Outlet, useLocation, useNavigate } from "react-router"

import { Skeleton } from "@/components/ui/feedback"
import { ROLE_LABELS, isRoleId } from "@/lib/roles"
import { useSession } from "@/lib/session"
import { cn, initials } from "@/lib/utils"
import { CommandPalette } from "./command-palette"
import { NAV_SECTIONS } from "./nav"
import { prefetchPage } from "./pages"
import { usePreferences } from "./preferences"

export function PageFallback() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-72" />
    </div>
  )
}

export function Shell() {
  const session = useSession()
  const { preferences, update } = usePreferences()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const collapsed = preferences.sidebar_collapsed
  const contentWidth = ({ narrow: "max-w-[1100px]", wide: "max-w-[1440px]", full: "max-w-none" } as const)[preferences.content_width] ?? "max-w-none"
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    // Honour the saved start page once per browser session, only when landing on the root.
    if (location.pathname !== "/" || preferences.version === 0 || preferences.start_page === "/" || sessionStorage.getItem("auterra.start-page")) return
    sessionStorage.setItem("auterra.start-page", "1")
    navigate(preferences.start_page, { replace: true })
  }, [location.pathname, preferences.version, preferences.start_page, navigate])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  const name = session.principal.name || session.principal.email || session.principal.id
  const roleLabel = isRoleId(session.primaryRole) ? ROLE_LABELS[session.primaryRole] : session.primaryRole

  return (
    <div className="flex h-full">
      <aside className={cn("flex shrink-0 flex-col bg-sidebar text-sidebar-foreground transition-[width] duration-200", collapsed ? "w-16" : "w-64")}>
        <div className="flex h-14 items-center gap-2.5 px-4">
          <img src="/app/favicon.svg" alt="" className="size-7" />
          {!collapsed ? <div className="leading-tight"><div className="text-sm font-semibold text-white">AUTERRA</div><div className="text-[10px] uppercase tracking-widest text-slate-400">Corporate OS</div></div> : null}
        </div>
        <nav className="scrollbar-thin flex-1 space-y-5 overflow-y-auto px-2 py-3">
          {NAV_SECTIONS.map((section) => {
            const items = section.items.filter((i) => !i.capability || session.can(i.capability))
            if (!items.length) return null
            return (
              <div key={section.title}>
                {!collapsed ? <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">{section.title}</div> : null}
                <ul className="space-y-0.5">
                  {items.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === "/"}
                        title={collapsed ? item.label : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        onMouseEnter={() => prefetchPage(item.to)}
                        onFocus={() => prefetchPage(item.to)}
                        className={({ isActive }) => cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-sidebar-active hover:text-white", isActive && "bg-sidebar-active font-medium text-white", collapsed && "justify-center px-0")}
                      >
                        <item.icon className="size-4 shrink-0" />
                        {!collapsed ? item.label : null}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </nav>
        <button type="button" onClick={() => update({ sidebar_collapsed: !collapsed })} className="flex h-10 cursor-pointer items-center justify-center border-t border-white/5 text-slate-400 hover:text-white" aria-label="Свернуть меню">
          {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
        </button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-5">
          <button type="button" onClick={() => setPaletteOpen(true)} className="flex h-9 w-full max-w-md cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground hover:border-ring">
            <Search className="size-4" />
            <span className="flex-1 text-left">Поиск раздела…</span>
            <kbd className="rounded border bg-muted px-1.5 text-[10px]">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right leading-tight sm:block">
              <div className="text-sm font-medium">{name}</div>
              <div className="text-[11px] text-muted-foreground">{roleLabel}</div>
            </div>
            <div className="flex size-9 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">{initials(name)}</div>
            <form method="post" action="/logout">
              <button type="submit" className="flex size-9 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Выйти" title="Выйти">
                <LogOut className="size-4" />
              </button>
            </form>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto p-5 lg:p-7">
          <div className={cn("mx-auto w-full", contentWidth)}>
            <Suspense key={location.pathname} fallback={<PageFallback />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}
