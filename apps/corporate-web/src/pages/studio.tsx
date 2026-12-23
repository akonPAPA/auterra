import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ExternalLink, Maximize2, Pause, Play, RefreshCw, Rocket, Workflow } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { Dot, Empty, ErrorBox, type Tone } from "@/components/ui/feedback"
import { WorkflowStateBadge } from "@/components/workflow-state"
import { api } from "@/lib/api"
import type { AutomationHealth, AutomationWorkflow } from "@/lib/automation"
import { useSession } from "@/lib/session"

const HEALTH_TONE: Record<AutomationHealth["status"], Tone> = { UP: "success", DEGRADED: "warning", DOWN: "danger", NOT_CONFIGURED: "neutral" }
const HEALTH_LABEL: Record<AutomationHealth["status"], string> = { UP: "Работает", DEGRADED: "С ошибками", DOWN: "Недоступен", NOT_CONFIGURED: "Не настроен" }

function workflowIdFrom(path: string): string | null {
  const match = /^\/studio\/workflow\/([A-Za-z0-9_-]+)/.exec(path)
  return match && match[1] !== "new" ? match[1] : null
}

export default function StudioPage() {
  const { can } = useSession()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [params] = useSearchParams()
  const frame = useRef<HTMLIFrameElement>(null)
  const [src] = useState(() => (params.get("workflow") ? `/studio/workflow/${encodeURIComponent(params.get("workflow")!)}` : "/studio/"))
  const [workflowId, setWorkflowId] = useState<string | null>(() => params.get("workflow"))
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const timer = window.setInterval(() => {
      try {
        const path = frame.current?.contentWindow?.location.pathname
        if (path) setWorkflowId(workflowIdFrom(path))
      } catch {
        setWorkflowId(null)
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const health = useQuery({ queryKey: ["automation", "health"], queryFn: () => api.get<AutomationHealth>("automation/health"), refetchInterval: 30_000, enabled: can("studio") })
  const workflow = useQuery({ queryKey: ["automation", "workflow", workflowId], queryFn: () => api.get<AutomationWorkflow>(`automation/workflows/${workflowId}`), enabled: !!workflowId && can("studio"), refetchInterval: 15_000 })
  const action = useMutation({
    mutationFn: (verb: "activate" | "deactivate" | "run") => api.post<{ status?: string; execution_id?: string }>(`automation/workflows/${workflowId}/${verb}`, {}),
    onSuccess: (result, verb) => {
      setNotice(verb === "run" ? `Запуск принят${result.execution_id ? ` · выполнение ${result.execution_id}` : ""}` : verb === "activate" ? "Workflow включён" : "Workflow выключен")
      void client.invalidateQueries({ queryKey: ["automation"] })
    },
  })

  if (!can("studio")) {
    return (
      <div className="flex h-screen items-center justify-center p-6">
        <Empty title="Студия автоматизаций недоступна" icon={<Workflow className="size-6" />}>
          Доступ есть у ролей CEO, AI-оператор и администратор платформы. <Link className="text-primary underline" to="/">На главную</Link>
        </Empty>
      </div>
    )
  }

  const status = health.data?.status ?? (health.error ? "DOWN" : "NOT_CONFIGURED")
  const wf = workflow.data
  return (
    <div className="flex h-screen flex-col bg-[#080d18]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 bg-[#0d1627]/95 px-3 text-sidebar-foreground shadow-[0_10px_35px_rgba(0,0,0,.22)] backdrop-blur">
        <Button size="sm" variant="ghost" className="text-sidebar-foreground hover:bg-white/10" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/automation"))}><ArrowLeft /> Назад</Button>
        <div className="flex items-center gap-2.5 border-l border-white/10 pl-3">
          <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-orange-400 to-orange-600 text-white shadow-lg shadow-orange-950/30"><Workflow className="size-4" /></span>
          <span className="flex flex-col leading-tight"><span className="text-sm font-bold tracking-tight">AUTERRA Studio</span><span className="text-[10px] uppercase tracking-[.16em] text-slate-400">Automation workspace</span></span>
        </div>
        <div className="flex items-center gap-1.5 pl-2 text-xs opacity-80" title={health.data?.detail ?? undefined}><Dot tone={HEALTH_TONE[status]} pulse={status === "UP"} /> {HEALTH_LABEL[status]}</div>
        {wf ? (
          <div className="ml-4 flex min-w-0 items-center gap-2 border-l border-white/10 pl-4 text-sm">
            <span className="truncate font-medium" title={wf.name}>{wf.name}</span>
            <WorkflowStateBadge state={wf.state} />
            {wf.state !== "QUARANTINED" ? (
              <>
                {wf.active
                  ? <Button size="xs" variant="secondary" disabled={action.isPending} onClick={() => action.mutate("deactivate")}><Pause /> Выключить</Button>
                  : <Button size="xs" disabled={action.isPending || wf.state === "UNREGISTERED"} onClick={() => action.mutate("activate")}><Rocket /> Включить</Button>}
                <Button size="xs" variant="secondary" disabled={action.isPending || !wf.active} onClick={() => action.mutate("run")}><Play /> Запустить</Button>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          {notice ? <span className="mr-2 text-xs text-emerald-300">{notice}</span> : null}
          <Button size="sm" variant="ghost" className="text-sidebar-foreground hover:bg-white/10" onClick={() => navigate("/automation")}>Центр автоматизации</Button>
          <Button size="icon-sm" variant="ghost" className="text-sidebar-foreground hover:bg-white/10" title="Перезагрузить" onClick={() => frame.current?.contentWindow?.location.reload()}><RefreshCw /></Button>
          <Button size="icon-sm" variant="ghost" className="text-sidebar-foreground hover:bg-white/10" title="Открыть в новой вкладке" onClick={() => window.open(frame.current?.contentWindow?.location.pathname ?? "/studio/", "_blank", "noopener")}><ExternalLink /></Button>
          <Button size="icon-sm" variant="ghost" className="text-sidebar-foreground hover:bg-white/10" title="Полный экран" onClick={() => void document.documentElement.requestFullscreen?.()}><Maximize2 /></Button>
        </div>
      </header>
      {action.error ? <div className="border-b p-2"><ErrorBox error={action.error} title="Действие отклонено" /></div> : null}
      {health.data?.status === "NOT_CONFIGURED" ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Empty title="Движок автоматизаций не подключён" icon={<Workflow className="size-6" />}>
            Администратор платформы должен задать адрес движка и ключ API на сервере. <Link className="text-primary underline" to="/automation">Центр автоматизации</Link>
          </Empty>
        </div>
      ) : (
        <div className="relative min-h-0 flex-1">
          <iframe ref={frame} title="AUTERRA Studio" src={src} onLoad={() => setLoading(false)} className="h-full w-full border-0 bg-[#0a1120]" />
          {loading ? <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0a1120]"><div className="flex flex-col items-center gap-3 text-slate-400"><span className="size-8 animate-spin rounded-full border-2 border-orange-400/30 border-t-orange-400" /><span className="text-xs uppercase tracking-[.2em]">Opening AUTERRA Studio</span></div></div> : null}
        </div>
      )}
    </div>
  )
}
