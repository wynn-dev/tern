import { Outlet, createFileRoute } from "@tanstack/react-router"
import { BottomBar } from "@/components/bottom-bar"
import { CommandPalette } from "@/components/command-palette"
import { Masthead } from "@/components/masthead"

export const Route = createFileRoute("/_app")({ component: AppShell })

/**
 * Every signed-in page: the masthead on desktop, the bottom bar on a phone,
 * and ⌘K everywhere. Pages draw their own header (Page).
 */
function AppShell() {
  return (
    <div className="flex min-h-svh flex-col">
      <Masthead />
      <main className="flex flex-1 flex-col">
        <Outlet />
      </main>
      <BottomBar />
      <CommandPalette />
    </div>
  )
}
