import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StrictMode, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider } from "react-router"

import { ApiError } from "@/lib/api"
import { SessionProvider } from "@/lib/session"
import { useApplyPreferences } from "./app/preferences"
import { router } from "./app/router"
import "./styles.css"

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
  },
})

function Boot() {
  return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Загрузка AUTERRA…</div>
}

function Preferences({ children }: { children: ReactNode }) {
  useApplyPreferences()
  return children
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider fallback={<Boot />}>
        <Preferences>
          <RouterProvider router={router} />
        </Preferences>
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
)
