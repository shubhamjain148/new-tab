import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClientProvider } from "@tanstack/react-query"

import "./index.css"
import "./styles/tasks.css"
import "@wterm/react/css"
import { Tasks } from "@/pages/tasks/Tasks"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import { queryClient } from "@/lib/queryClient"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider defaultTheme="dark">
      <QueryClientProvider client={queryClient}>
        <Tasks />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
)
