import { Search } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router"

import { useSession } from "@/lib/session"
import { cn } from "@/lib/utils"
import { NAV_SECTIONS } from "./nav"

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const { can } = useSession()
  const [text, setText] = useState("")
  const [active, setActive] = useState(0)
  const items = useMemo(() => {
    const all = NAV_SECTIONS.flatMap((s) => s.items).filter((i) => !i.capability || can(i.capability))
    const q = text.trim().toLowerCase()
    return q ? all.filter((i) => `${i.label} ${i.keywords}`.toLowerCase().includes(q)) : all
  }, [text, can])

  useEffect(() => {
    if (open) {
      setText("")
      setActive(0)
    }
  }, [open])

  if (!open) return null
  const go = (to: string) => {
    navigate(to)
    onClose()
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[15vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-lg overflow-hidden rounded-xl border bg-card shadow-2xl" role="dialog" aria-label="Командная палитра">
        <div className="flex items-center gap-2 border-b px-4">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={text}
            onChange={(e) => { setText(e.target.value); setActive(0) }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)) }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
              if (e.key === "Enter" && items[active]) go(items[active].to)
              if (e.key === "Escape") onClose()
            }}
            placeholder="Перейти к разделу…"
            className="h-12 flex-1 bg-transparent text-sm outline-none"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {items.map((item, index) => (
            <li key={item.to}>
              <button
                type="button"
                onMouseEnter={() => setActive(index)}
                onClick={() => go(item.to)}
                className={cn("flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-left text-sm", index === active && "bg-muted")}
              >
                <item.icon className="size-4 text-muted-foreground" />
                {item.label}
              </button>
            </li>
          ))}
          {!items.length ? <li className="px-3 py-6 text-center text-sm text-muted-foreground">Ничего не найдено</li> : null}
        </ul>
      </div>
    </div>
  )
}
