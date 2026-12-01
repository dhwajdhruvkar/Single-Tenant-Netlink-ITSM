import type { ReactNode } from "react";
import { isMaintenanceOn } from "@/platform/http/maintenance";
import { NotificationBell } from "@/ui/notifications/NotificationBell";

// Application shell. Navigation items are role-aware from Phase 3; for now it is a static frame.
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-gray-900">
      <header className="flex h-12 items-center border-b border-gray-200 bg-white px-4">
        <span className="text-sm font-semibold">Netlink ITSM</span>
        <span className="ml-auto"><NotificationBell /></span>
      </header>
      {isMaintenanceOn() ? <p role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">The system is in read-only maintenance. You can read tickets, but changes and sign-in are paused for a few minutes.</p> : null}
      <main className="mx-auto w-full max-w-6xl flex-1 p-6">{children}</main>
    </div>
  );
}
