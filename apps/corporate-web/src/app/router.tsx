import { Suspense } from "react"
import { createBrowserRouter } from "react-router"

import { Empty } from "@/components/ui/feedback"
import { PAGES } from "./pages"
import { PageFallback, Shell } from "./shell"

function NotFound() {
  return <Empty title="Раздел не найден">Проверьте адрес или воспользуйтесь поиском (Ctrl K).</Empty>
}

export const router = createBrowserRouter(
  [
    { path: "/studio", element: <Suspense fallback={<PageFallback />}><PAGES.studio /></Suspense> },
    {
      path: "/",
      element: <Shell />,
      children: [
        { index: true, element: <PAGES.dashboard /> },
        { path: "documents", element: <PAGES.documents /> },
        { path: "audit", element: <PAGES.audit /> },
        { path: "automation", element: <PAGES.automation /> },
        { path: "roles", element: <PAGES.roles /> },
        { path: "agents", element: <PAGES.agents /> },
        { path: "tasks", element: <PAGES.tasks /> },
        { path: "crm", element: <PAGES.crm /> },
        { path: "approvals", element: <PAGES.approvals /> },
        { path: "memory", element: <PAGES.memory /> },
        { path: "settings", element: <PAGES.settings /> },
        { path: "integrations", element: <PAGES.integrations /> },
        { path: "*", element: <NotFound /> },
      ],
    },
  ],
  { basename: "/app" },
)
