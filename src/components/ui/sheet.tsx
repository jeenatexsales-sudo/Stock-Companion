import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

type SheetCtx = { onOpenChange: (v: boolean) => void };
const Ctx = React.createContext<SheetCtx | null>(null);

export function Sheet({ open, onOpenChange, children }: { open: boolean; onOpenChange: (v: boolean) => void; children: React.ReactNode }) {
  React.useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [open]);
  if (!open) return null;
  return <Ctx.Provider value={{ onOpenChange }}>{children}</Ctx.Provider>;
}

export function SheetContent({
  side = "bottom", className, children,
}: { side?: "bottom" | "right"; className?: string; children: React.ReactNode }) {
  const ctx = React.useContext(Ctx)!;
  return (
    <div className="fixed inset-0 z-50 flex">
      <div className="absolute inset-0 bg-foreground/30 backdrop-blur-[2px] animate-in fade-in" onClick={() => ctx.onOpenChange(false)} />
      <div
        className={cn(
          "relative flex flex-col bg-background shadow-2xl",
          side === "bottom"
            ? "mt-auto w-full max-h-[92svh] rounded-t-3xl border-t border-border animate-in slide-in-from-bottom duration-200"
            : "ml-auto h-full w-full max-w-md border-l border-border animate-in slide-in-from-right duration-200",
          "p-5 overflow-y-auto",
          className,
        )}
      >
        <button
          onClick={() => ctx.onOpenChange(false)}
          className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-accent/60"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
        {children}
      </div>
    </div>
  );
}

export function SheetHeader({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("mb-1", className)}>{children}</div>;
}

export function SheetTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h2 className={cn("font-serif text-lg font-semibold text-foreground", className)}>{children}</h2>;
}
