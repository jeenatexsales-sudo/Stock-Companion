import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Layers, Plus, X } from "lucide-react";
import { autoSortSizes } from "@/lib/sizeOrder";
import type { MergeGroup, SkuInfo } from "@/lib/labelGroups";

interface Props { skus: SkuInfo[]; groups: MergeGroup[]; onChange: (groups: MergeGroup[]) => void; }

export function SkuMergeGroups({ skus, groups, onChange }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupName, setGroupName] = useState("");
  const grouped = useMemo(() => new Set(groups.flatMap((g) => g.skus)), [groups]);
  const ungrouped = skus.filter((s) => !grouped.has(s.sku));

  const toggle = (sku: string) => {
    const next = new Set(selected);
    if (next.has(sku)) next.delete(sku); else next.add(sku);
    setSelected(next);
  };

  const sizesBySku = useMemo(() => new Map(skus.map(s => [s.sku, s.sizes])), [skus]);

  const createGroup = () => {
    if (selected.size < 1) return;
    const skuList = Array.from(selected);
    onChange([...groups, { id: crypto.randomUUID(), name: groupName.trim() || skuList[0], skus: skuList }]);
    setSelected(new Set());
    setGroupName("");
  };

  const removeGroup = (id: string) => onChange(groups.filter((g) => g.id !== id));
  const renameGroup = (id: string, name: string) => onChange(groups.map((g) => (g.id === id ? { ...g, name } : g)));

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold"><Layers className="h-3.5 w-3.5" /> Merge duplicate SKUs</h4>
        <span className="text-[10px] text-muted-foreground">{skus.length} unique SKUs</span>
      </div>

      {ungrouped.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground">Select the SKUs for one product and give the group a name.</p>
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
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1 text-xs font-semibold">
              Group name
              <Input className="mt-1 font-normal" placeholder="e.g. Cotton shorts – Pack of 5"
                value={groupName} onChange={e=>setGroupName(e.target.value)}
                onKeyDown={e=>{if(e.key==="Enter" && !e.nativeEvent.isComposing) {e.preventDefault();createGroup();}}}/>
            </label>
            <Button onClick={createGroup} disabled={!selected.size}>
              <Plus className="h-4 w-4" /> Create group ({selected.size})
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Leave blank to use the first selected SKU.</p>
        </div>
      )}

      {groups.length > 0 && (
        <div className="space-y-2">
          {groups.map((g) => (
            <div key={g.id} className="rounded-lg border border-border bg-background p-2.5">
              <div className="mb-2 flex items-center gap-2">
                <label className="min-w-0 flex-1 text-xs font-semibold">
                  Group name
                  <Input value={g.name} placeholder={g.skus[0]} className="mt-1 h-9 bg-card font-medium"
                    onChange={e=>renameGroup(g.id,e.target.value)}
                    onBlur={e=>{const name=e.target.value.trim() || g.skus[0]; if(name!==g.name) renameGroup(g.id,name);}}
                    onKeyDown={e=>{if(e.key==="Enter") e.currentTarget.blur();}}/>
                </label>
                <Button size="icon" variant="ghost" aria-label={"Remove group "+g.name} onClick={() => removeGroup(g.id)}><X className="h-3.5 w-3.5" /></Button>
              </div>
              <div className="mb-2 flex flex-wrap gap-1">
                {g.skus.map((sku) => <span key={sku} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{sku}</span>)}
              </div>
              <SizePreview sizes={autoSortSizes(g.skus.flatMap(sku => sizesBySku.get(sku) ?? []))} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SizePreview({ sizes }: { sizes: string[] }) {
  if (!sizes.length) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">Print order · Smallest to largest</p>
      <ol aria-label="Size order" className="flex flex-wrap gap-1.5">
        {sizes.map(size => (
          <li key={size} className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium tabular-nums text-foreground">
            {size}
          </li>
        ))}
      </ol>
    </div>
  );
}
