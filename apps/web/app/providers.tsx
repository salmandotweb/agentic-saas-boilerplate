"use client"

import { TooltipProvider } from "@acme/ui/components/tooltip"
import { QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "next-themes"
import { useState } from "react"

import { makeQueryClient } from "@/lib/query-client"

/**
 * Every client-side context the whole app needs, in one place, mounted by the
 * root layout. Anything narrower than "the whole app" belongs in its own
 * layout instead.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  // `useState` and not a module constant: on the server one client per render,
  // in the browser one client for the life of the tab.
  const [queryClient] = useState(makeQueryClient)

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <QueryClientProvider client={queryClient}>
        {/* One provider for every tooltip in the app: it is what shares the
            open delay, so moving between two triggers does not re-wait. */}
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
