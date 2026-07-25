import { Link, useLocation } from "react-router-dom";
import { Package, ShoppingBag, ArrowDownToLine, Crop, Factory, BarChart3, History as HistoryIcon, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { useState, type ReactNode } from "react";
import { UndoHistorySheet } from "./UndoHistorySheet";

const tabs = [
  { to: "/orders", label: "Orders", icon: ShoppingBag },
  { to: "/restock", label: "Restock", icon: ArrowDownToLine },
  { to: "/inventory", label: "Inventory", icon: Package },
  { to: "/reports", label: "Reports", icon: BarChart3 },
  { to: "/labels", label: "Labels", icon: Crop },
  { to: "/planning", label: "Planning", icon: Factory },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const { pathname } = useLocation();
  const active = tabs.find((t) => pathname.startsWith(t.to));
  const title = active?.label ?? "Stock Companion";

  return (
    <div className="flex min-h-svh bg-background">
      <DesktopSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-border bg-background/90 px-4 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-warm">
              <Package className="h-4 w-4" />
            </div>
            <h1 className="truncate font-serif text-base font-semibold">{title}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="icon" onClick={() => setHistoryOpen(true)} aria-label="History">
              <HistoryIcon className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost" size="icon" aria-label="Sign out"
              onClick={async () => { await supabase.auth.signOut(); window.location.href = "/auth"; }}
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-4 pb-24 md:pb-4">{children}</main>

        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur safe-bottom md:hidden">
          <ul className="grid grid-cols-6">
            {tabs.map((t) => {
              const isActive = pathname.startsWith(t.to);
              const Icon = t.icon;
              return (
                <li key={t.to}>
                  <Link
                    to={t.to}
                    className={`flex flex-col items-center gap-0.5 py-2 text-[9px] font-medium transition-colors ${isActive ? "text-primary" : "text-muted-foreground"}`}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                    {t.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <UndoHistorySheet open={historyOpen} onOpenChange={setHistoryOpen} />
      </div>
    </div>
  );
}

function DesktopSidebar() {
  const { pathname } = useLocation();
  return (
    <aside className="hidden w-60 shrink-0 border-r border-border bg-card md:flex md:flex-col">
      <div className="flex h-14 items-center gap-2 border-b border-border px-4">
        <div className="grid h-8 w-8 place-items-center rounded-xl bg-primary text-primary-foreground shadow-warm">
          <Package className="h-4 w-4" />
        </div>
        <span className="font-serif text-base font-bold tracking-tight">Stock Companion</span>
      </div>
      <ul className="flex-1 space-y-0.5 p-2">
        {tabs.map((t) => {
          const isActive = pathname.startsWith(t.to);
          const Icon = t.icon;
          return (
            <li key={t.to}>
              <Link
                to={t.to}
                className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${isActive ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"}`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
