import { useMemo, useState } from "react";
import { Search, Check, Tags } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { catalogsQuery, skuUsageQuery, type Catalog } from "@/lib/queries";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export function CatalogPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const { data: catalogs = [] } = useQuery(catalogsQuery());
  const { data: usage = [] } = useQuery(skuUsageQuery());
  const [q, setQ] = useState("");

  const linked = useMemo(() => catalogs.filter((c) => c.product_id), [catalogs]);

  const sorted = useMemo(() => {
    const usageMap = new Map(usage.map((u: any) => [u.product_id, u.use_count]));
    return [...linked].sort((a, b) => ((usageMap.get(b.product_id!) as number) ?? 0) - ((usageMap.get(a.product_id!) as number) ?? 0));
  }, [linked, usage]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return sorted;
    return sorted.filter(
      (c) => (c.sku ?? "").toLowerCase().includes(needle) || c.name.toLowerCase().includes(needle) || (c.product?.name ?? "").toLowerCase().includes(needle),
    );
  }, [sorted, q]);

  const freqProductIds = new Set(usage.slice(0, 5).map((u: any) => u.product_id));

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input placeholder="Search catalog SKU or product…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
      </div>
      <div className="max-h-72 overflow-y-auto rounded-xl border border-border bg-card">
        {filtered.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            {linked.length === 0 ? "Create a catalog and link it to a product first" : "No matching SKUs"}
          </p>
        )}
        {filtered.map((c: Catalog) => {
          const isFreq = c.product_id && freqProductIds.has(c.product_id) && !q;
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
                  <span className="truncate font-mono text-xs font-semibold">{c.sku ?? "—"}</span>
                  {isFreq && <Badge tone="primary">Frequent</Badge>}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {c.name} · <span className="font-medium text-foreground/80">{c.product?.name ?? "no product"}</span>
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
