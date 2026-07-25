import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Layers, Plus, X, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { autoSortSizes, saveManualOrder, resolveSizeOrder } from "@/lib/sizeOrder";

export interface SkuInfo { sku: string; count: number; sizes: string[]; }
export interface MergeGroup { id: string; name: string; skus: string[]; sizeOrder: string[]; }

interface Props { skus: SkuInfo[]; groups: MergeGroup[]; onChange: (groups: MergeGroup[]) => void; }

export function SkuMergeGroups({ skus, groups, onChange }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const grouped = useMemo(() => new Set(groups.flatMap((g) => g.skus)), [groups]);
  const ungrouped = skus.filter((s) => !grouped.has(s.sku));

  const toggle = (sku: string) => {
    const next = new Set(selected);
    if (next.has(sku)) next.delete(sku); else next.add(sku);
    setSelected(next);
  };

  const sizesFor = (skuList: string[]) => {
    const bag: string[] = [];
    for (const s of skus) if (skuList.includes(s.sku)) bag.push(...s.sizes.filter(Boolean));
    return Array.from(new Set(bag));
  };

  const createGroup = () => {
    if (selected.size < 1) return;
    const skuList = Array.from(selected);
    const order = resolveSizeOrder(sizesFor(skuList));
    onChange([...groups, { id: crypto.randomUUID(), name: `Group ${groups.length + 1}`, skus: skuList, sizeOrder: order }]);
    setSelected(new Set());
  };

  const removeGroup = (id: string) => onChange(groups.filter((g) => g.id !== id));
  const renameGroup = (id: string, name: string) => onChange(groups.map((g) => (g.id === id ? { ...g, name } : g)));

  const moveSize = (groupId: string, from: number, to: number) => {
    onChange(groups.map((g) => {
      if (g.id !== groupId) return g;
      const arr = [...g.sizeOrder];
      const [it] = arr.splice(from, 1);
      arr.splice(to, 0, it);
      saveManualOrder(arr);
      return { ...g, sizeOrder: arr };
    }));
  };

  const resetSizeOrder = (groupId: string) =>
    onChange(groups.map((g) => (g.id !== groupId ? g : { ...g, sizeOrder: autoSortSizes(g.sizeOrder) })));

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold"><Layers className="h-3.5 w-3.5" /> Merge duplicate SKUs</h4>
        <span className="text-[10px] text-muted-foreground">{skus.length} unique SKUs</span>
      </div>

      {ungrouped.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground">Tick SKUs that are the same product, then Create group. Ungrouped SKUs each become their own group at process time.</p>
          <div className="flex flex-wrap gap-1.5">
            {ungrouped.map((s) => {
              const on = selected.has(s.sku);
              return (
                <button key={s.sku} onClick={() => toggle(s.sku)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40"}`}>
                  {s.sku} <span className="opacity-60">×{s.count}</span>
                </button>
              );
            })}
          </div>
          <Button size="sm" onClick={createGroup} disabled={selected.size < 1}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Create group ({selected.size})
          </Button>
        </div>
      )}

      {groups.length > 0 && (
        <div className="space-y-2">
          {groups.map((g) => (
            <div key={g.id} className="rounded-lg border border-border bg-background p-2.5">
              <div className="mb-2 flex items-center gap-2">
                <Input value={g.name} onChange={(e) => renameGroup(g.id, e.target.value)} className="h-7 text-xs" />
                <Button size="icon" variant="ghost" onClick={() => resetSizeOrder(g.id)} title="Reset size order"><RotateCcw className="h-3.5 w-3.5" /></Button>
                <Button size="icon" variant="ghost" onClick={() => removeGroup(g.id)}><X className="h-3.5 w-3.5" /></Button>
              </div>
              <div className="mb-2 flex flex-wrap gap-1">
                {g.skus.map((sku) => <span key={sku} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{sku}</span>)}
              </div>
              {g.sizeOrder.length > 0 && (
                <div>
                  <p className="mb-1 text-[10px] text-muted-foreground">Size order (tap arrows to reorder — saved for next time)</p>
                  <SizeReorder sizes={g.sizeOrder} onMove={(f, t) => moveSize(g.id, f, t)} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SizeReorder({ sizes, onMove }: { sizes: string[]; onMove: (from: number, to: number) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {sizes.map((s, i) => (
        <div key={s + i} className="flex h-11 items-center gap-0.5 rounded-md border border-border bg-card pl-1 pr-2 text-xs font-medium">
          <button onClick={() => i > 0 && onMove(i, i - 1)} disabled={i === 0} className="flex h-9 w-7 items-center justify-center rounded hover:bg-muted disabled:opacity-30" aria-label="Move left">
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[2rem] text-center">{s}</span>
          <button onClick={() => i < sizes.length - 1 && onMove(i, i + 1)} disabled={i === sizes.length - 1} className="flex h-9 w-7 items-center justify-center rounded hover:bg-muted disabled:opacity-30" aria-label="Move right">
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
