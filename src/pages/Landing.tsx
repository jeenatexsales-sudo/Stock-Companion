import { Link } from "react-router-dom";
import { TrendingUp, Package, ShoppingBag, ArrowDownToLine, Crop, Factory, Undo2, ArrowRight, BarChart3 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

const features = [
  { icon: ShoppingBag, title: "Daily orders", desc: "Log orders by SKU and size — stock decreases automatically." },
  { icon: ArrowDownToLine, title: "Restock", desc: "Add new stock per size with the same fast workflow." },
  { icon: Package, title: "Inventory", desc: "Products, sizes, and catalogs in one place — with per-size cost and stock value." },
  { icon: BarChart3, title: "Reports", desc: "See what's actually selling, by SKU and size, over any range — with cost." },
  { icon: Crop, title: "Label cropper", desc: "Upload shipping label PDFs, manual crop, A4 or thermal output." },
  { icon: TrendingUp, title: "Demand analysis", desc: "Forecast orders by product and stock size from your Meesho exports." },
  { icon: Factory, title: "Production planning", desc: "Sales-driven restock recommendations and editable production plans." },
  { icon: Undo2, title: "One-tap undo", desc: "Made a mistake? Roll back any order or restock." },
];

export default function Landing() {
  return (
    <div className="min-h-svh bg-background">
      <header className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-2">
          <div className="grid h-8 w-8 place-items-center rounded-xl bg-primary text-primary-foreground shadow-surface">
            <Package className="h-4 w-4" />
          </div>
          <span className="font-serif text-base font-semibold">Stock Companion</span>
        </div>
        <Link to="/auth" className={buttonVariants({ size: "sm", className: "touch-target" })}>Sign in</Link>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-20 pt-10">
        <span className="inline-flex items-center rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
          Built for small e-commerce sellers
        </span>
        <h1 className="mt-4 text-balance font-serif text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Manage stock, orders & shipping labels — from your phone.
        </h1>
        <p className="mt-4 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground">
          A focused inventory tool for small e-commerce sellers. Log daily orders by SKU and size,
          restock in seconds, crop shipping labels, and undo anything that goes wrong.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link to="/auth" className={buttonVariants({ size: "lg" })}>Get started <ArrowRight className="ml-1 h-4 w-4" /></Link>
          <span className="text-xs text-muted-foreground">Free · sign in with Google or email</span>
        </div>

        <div className="mt-14 grid gap-3 sm:grid-cols-2">
          {features.map((f) => (
            <div key={f.title} className="rounded-2xl border border-border bg-card p-4 shadow-surface transition-transform hover:-translate-y-0.5">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-accent-foreground">
                <f.icon className="h-4 w-4" />
              </div>
              <h3 className="mt-3 text-sm font-semibold">{f.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{f.desc}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
