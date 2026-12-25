import { useMemo, useState } from "react";
import { Search, Check, Tags } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { skuUsageQuery, type Catalog, type Product } from "@/lib/queries";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

type PickerProps = { value: string | null; onChange: (id: string) => void } & (
  | { products: Product[]; catalogs?: never }
  | { catalogs: Catalog[]; products?: never }
);

export function SkuPicker({ value, onChange, products, catalogs }: PickerProps) {
  const { data: usage = [] } = useQuery(skuUsageQuery());
  const [q, setQ] = useState("");

  const options = useMemo(() => products
    ? products.map((p) => ({
        id: p.id, productId: p.id, title: p.name, subtitle: p.sku,
        detail: p.product_sizes.map((size) => size.size_label).join(", "),
        search: [p.name, p.sku, ...(p.catalogs ?? []).map((c) => c.sku)],
      }))
    : catalogs.filter((c) => c.product_id).map((c) => ({
        id: c.id, productId: c.product_id!, title: c.sku ?? "—", subtitle: c.name,
        detail: c.product?.name ?? "no product",
        search: [c.sku, c.name, c.product?.name],
      })), [products, catalogs]);

  const sorted = useMemo(() => {
    const usageMap = new Map(usage.map((u: any) => [u.product_id, u.use_count]));
    return [...options].sort((a, b) => ((usageMap.get(b.productId) as number) ?? 0) - ((usageMap.get(a.productId) as number) ?? 0));
  }, [options, usage]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return sorted;
    return sorted.filter((option) => option.search.some((term) => term?.toLowerCase().includes(needle)));
  }, [sorted, q]);

  const freqProductIds = new Set(usage.slice(0, 5).map((u: any) => u.product_id));

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input placeholder={products ? "Search product or SKU…" : "Search catalog SKU or product…"} value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
      </div>
      <div className="max-h-72 overflow-y-auto rounded-xl border border-border bg-card">
        {filtered.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            {products
              ? (products.length === 0 ? "Create a product first" : "No matching products")
              : (options.length === 0 ? "Create a catalog and link it to a product first" : "No matching SKUs")}
          </p>
        )}
        {filtered.map((c) => {
          const isFreq = freqProductIds.has(c.productId) && !q;
          return (
            <button
              key={c.id} type="button" onClick={() => onChange(c.id)}
              className={`flex w-full items-center gap-3 border-b border-border/60 px-3 py-2.5 text-left last:border-b-0 hover:bg-accent/40 ${value === c.id ? "bg-accent/60" : ""}`}
            >
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Tags className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-mono text-xs font-semibold">{c.title}</span>
                  {isFreq && <Badge tone="primary">Frequent</Badge>}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {c.subtitle}{c.subtitle && c.detail ? " · " : ""}<span className="font-medium text-foreground/80">{c.detail}</span>
                </div>
              </div>
              {value === c.id && <Check className="h-4 w-4 shrink-0 text-primary" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
