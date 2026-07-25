import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ComboboxInput } from "@/components/ui/combobox-input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Plus, Package, Tags, Trash2, Pencil, X, AlertTriangle, Boxes, Layers, ArrowLeftRight } from "lucide-react";
import { productsQuery, catalogsQuery, catalogSizeLabelsQuery, unitCost, type Product, type Catalog } from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { StatCard } from "@/components/StatCard";
import { formatMoney } from "@/lib/utils";

export default function InventoryPage() {
  return (
    <Tabs defaultValue="overview" className="w-full">
      <TabsList className="grid w-full grid-cols-3">
        <TabsTrigger value="overview"><Boxes className="mr-1.5 h-3.5 w-3.5" />Overview</TabsTrigger>
        <TabsTrigger value="products"><Package className="mr-1.5 h-3.5 w-3.5" />Products</TabsTrigger>
        <TabsTrigger value="catalogs"><Tags className="mr-1.5 h-3.5 w-3.5" />Catalogs</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="mt-4"><OverviewTab /></TabsContent>
      <TabsContent value="products" className="mt-4"><ProductsTab /></TabsContent>
      <TabsContent value="catalogs" className="mt-4"><CatalogsTab /></TabsContent>
    </Tabs>
  );
}

function OverviewTab() {
  const { data: products = [] } = useQuery(productsQuery());
  const { data: catalogs = [] } = useQuery(catalogsQuery());
  const [q, setQ] = useState("");

  const stats = useMemo(() => {
    let total = 0, low = 0, oos = 0, value = 0;
    for (const p of products) for (const s of p.product_sizes) {
      total += s.stock_qty;
      value += s.stock_qty * unitCost(s);
      if (s.stock_qty === 0) oos++; else if (s.stock_qty <= 2) low++;
    }
    return { total, low, oos, value };
  }, [products]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return products;
    return products.filter((p) => p.name.toLowerCase().includes(needle) || (p.sku ?? "").toLowerCase().includes(needle) || (p.catalogs ?? []).some((c) => (c.sku ?? "").toLowerCase().includes(needle)));
  }, [products, q]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <StatCard label="Products" value={products.length} tone="from-primary/15 to-primary/5" />
        <StatCard label="Catalogs" value={catalogs.length} tone="from-accent to-accent/40" />
        <StatCard label="Units in stock" value={stats.total} tone="from-success/20 to-success/5" />
        <StatCard label="Low / Out" value={`${stats.low} / ${stats.oos}`} tone="from-warning/25 to-warning/5" />
        <StatCard label="Inventory value" value={formatMoney(stats.value)} tone="from-primary/20 to-primary/5" />
      </div>

      <Input placeholder="Search products or SKUs…" value={q} onChange={(e) => setQ(e.target.value)} />

      {filtered.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <Layers className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No products yet</p>
          <p className="text-xs text-muted-foreground">Create a product, then add catalogs (SKUs) for it.</p>
        </div>
      )}

      <div className="space-y-2">{filtered.map((p) => <OverviewCard key={p.id} product={p} />)}</div>
    </div>
  );
}

function OverviewCard({ product }: { product: Product }) {
  const total = product.product_sizes.reduce((s, x) => s + x.stock_qty, 0);
  const value = product.product_sizes.reduce((s, x) => s + x.stock_qty * unitCost(x), 0);
  const lowAny = product.product_sizes.some((s) => s.stock_qty > 0 && s.stock_qty <= 2);
  const oos = product.product_sizes.length > 0 && product.product_sizes.every((s) => s.stock_qty === 0);

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-warm">
      <div className="flex items-stretch">
        {product.image_url ? (
          <img src={product.image_url} alt={product.name} className="h-auto w-20 shrink-0 object-cover" />
        ) : (
          <div className="grid w-20 shrink-0 place-items-center bg-accent/60"><Package className="h-6 w-6 text-primary/70" /></div>
        )}
        <div className="min-w-0 flex-1 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{product.name}</div>
              <div className="mt-0.5 flex flex-wrap gap-1">
                {(product.catalogs ?? []).length === 0 ? (
                  <span className="text-[10px] text-muted-foreground">No catalogs linked</span>
                ) : (
                  product.catalogs!.slice(0, 4).map((c) => (
                    <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                      <Tags className="h-2.5 w-2.5" />{c.sku ?? "—"}
                    </span>
                  ))
                )}
                {(product.catalogs?.length ?? 0) > 4 && <span className="text-[10px] text-muted-foreground">+{product.catalogs!.length - 4}</span>}
              </div>
            </div>
            <div className="text-right">
              <div className={`text-2xl font-bold tabular-nums leading-none ${oos ? "text-destructive" : lowAny ? "text-warning" : "text-foreground"}`}>{total}</div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">in stock</div>
              {value > 0 && <div className="mt-0.5 text-[10px] font-medium text-primary">{formatMoney(value)}</div>}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {product.product_sizes.map((s) => (
              <span key={s.id} className={`inline-flex items-baseline gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${s.stock_qty === 0 ? "border-destructive/30 bg-destructive/10 text-destructive" : s.stock_qty <= 2 ? "border-warning/30 bg-warning/15" : "border-border bg-accent/40"}`}>
                <span className="text-[10px] uppercase opacity-70">{s.size_label}</span>
                <span className="font-bold tabular-nums">{s.stock_qty}</span>
              </span>
            ))}
          </div>
          {(lowAny || oos) && (
            <div className="mt-2 flex items-center gap-1 text-[10px] text-warning">
              <AlertTriangle className="h-3 w-3" /> {oos ? "Fully out of stock" : "Some sizes running low"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ProductsTab() {
  const { data: products = [] } = useQuery(productsQuery());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [search, setSearch] = useState("");
  const filtered = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Input placeholder="Search products…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button size="sm" className="shrink-0" onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1 h-4 w-4" />Add</Button>
      </div>

      {filtered.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <Package className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No products yet</p>
          <p className="text-xs text-muted-foreground">Tap Add to create your first product.</p>
        </div>
      )}

      <div className="space-y-2">
        {filtered.map((p) => <ProductCard key={p.id} product={p} onEdit={() => { setEditing(p); setOpen(true); }} />)}
      </div>

      <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditing(null); }}>
        <SheetContent side="right">
          <SheetHeader><SheetTitle>{editing ? "Edit product" : "New product"}</SheetTitle></SheetHeader>
          <ProductForm key={editing?.id ?? "new"} product={editing} onDone={() => { setOpen(false); setEditing(null); }} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ProductCard({ product, onEdit }: { product: Product; onEdit: () => void }) {
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("products").delete().eq("id", product.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["products"] }); qc.invalidateQueries({ queryKey: ["catalogs"] }); toast.success("Product deleted"); },
    onError: (e: any) => toast.error(e.message),
  });
  const total = product.product_sizes.reduce((s, x) => s + x.stock_qty, 0);

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-warm">
      <div className="flex items-start gap-3">
        {product.image_url ? (
          <img src={product.image_url} alt={product.name} className="h-14 w-14 shrink-0 rounded-xl border border-border object-cover" />
        ) : (
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-accent"><Package className="h-5 w-5 text-accent-foreground" /></div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{product.name}</div>
          <div className="text-[11px] text-muted-foreground">{(product.catalogs?.length ?? 0)} catalog{(product.catalogs?.length ?? 0) === 1 ? "" : "s"} · {total} in stock</div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {product.product_sizes.map((s) => (
              <span key={s.id} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${s.stock_qty === 0 ? "bg-destructive/10 text-destructive" : s.stock_qty <= 2 ? "bg-warning/15" : "bg-accent text-accent-foreground"}`}>{s.size_label}: {s.stock_qty}</span>
            ))}
            {product.product_sizes.length === 0 && <span className="text-[10px] text-muted-foreground">No sizes</span>}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button size="icon" variant="ghost" onClick={onEdit}><Pencil className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" className="text-destructive" onClick={() => { if (confirm(`Delete "${product.name}"? Catalogs, stock and history for this product will also be removed.`)) del.mutate(); }}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProductForm({ product, onDone }: { product: Product | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(product?.name ?? "");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState(product?.image_url ?? "");
  const [leadDays, setLeadDays] = useState(product?.production_lead_days?.toString() ?? "");
  const [batchQty, setBatchQty] = useState(product?.production_batch_qty?.toString() ?? "");
  const [sizes, setSizes] = useState<{ id?: string; size_label: string; stock_qty: number; cost: number; packing_cost: number }[]>(
    product ? product.product_sizes.map((s) => ({ id: s.id, size_label: s.size_label, stock_qty: s.stock_qty, cost: s.cost, packing_cost: s.packing_cost }))
      : [{ size_label: "S", stock_qty: 0, cost: 0, packing_cost: 0 }, { size_label: "M", stock_qty: 0, cost: 0, packing_cost: 0 }, { size_label: "L", stock_qty: 0, cost: 0, packing_cost: 0 }, { size_label: "XL", stock_qty: 0, cost: 0, packing_cost: 0 }],
  );

  const save = useMutation({
    mutationFn: async () => {
      const { data: userRes } = await supabase.auth.getUser();
      const userId = userRes.user?.id;
      if (!userId) throw new Error("Not signed in");
      let finalImageUrl: string | null = imageUrl || null;
      if (imageFile) {
        const path = `${userId}/${crypto.randomUUID()}-${imageFile.name}`;
        const { error: upErr } = await supabase.storage.from("product-images").upload(path, imageFile);
        if (upErr) throw upErr;
        const { data: signed } = await supabase.storage.from("product-images").createSignedUrl(path, 60 * 60 * 24 * 365 * 5);
        finalImageUrl = signed?.signedUrl ?? null;
      }
      const productPayload = {
        name, image_url: finalImageUrl,
        production_lead_days: leadDays.trim() ? Math.max(0, parseInt(leadDays, 10) || 0) : null,
        production_batch_qty: batchQty.trim() ? Math.max(0, parseInt(batchQty, 10) || 0) : null,
      };
      let productId = product?.id;
      if (productId) {
        const { error } = await supabase.from("products").update({ ...productPayload, updated_at: new Date().toISOString() }).eq("id", productId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("products").insert({ ...productPayload, sku: null, user_id: userId }).select("id").single();
        if (error) throw error;
        productId = data.id;
      }
      const existing = product?.product_sizes ?? [];
      const keepIds = sizes.filter((s) => s.id).map((s) => s.id!);
      const toDelete = existing.filter((e) => !keepIds.includes(e.id)).map((e) => e.id);
      if (toDelete.length) await supabase.from("product_sizes").delete().in("id", toDelete);
      for (let i = 0; i < sizes.length; i++) {
        const s = sizes[i];
        if (!s.size_label.trim()) continue;
        if (s.id) await supabase.from("product_sizes").update({ size_label: s.size_label, stock_qty: s.stock_qty, cost: s.cost, packing_cost: s.packing_cost, sort_order: i }).eq("id", s.id);
        else await supabase.from("product_sizes").insert({ product_id: productId!, user_id: userId, size_label: s.size_label, stock_qty: s.stock_qty, cost: s.cost, packing_cost: s.packing_cost, sort_order: i });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] }); qc.invalidateQueries({ queryKey: ["catalogs"] });
      toast.success(product ? "Product updated" : "Product added"); onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const updateSize = (i: number, patch: Partial<(typeof sizes)[number]>) => setSizes((prev) => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const numField = (v: number) => (v === 0 ? "" : v);
  const parseMoney = (v: string) => (v === "" ? 0 : Math.max(0, parseFloat(v) || 0));

  return (
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) { toast.error("Name is required"); return; } save.mutate(); }}>
      <div className="space-y-1.5">
        <Label htmlFor="pname">Product name</Label>
        <Input id="pname" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cotton Kurti" />
        <p className="text-[11px] text-muted-foreground">SKUs live on catalogs — you'll add one or more catalog SKUs after saving.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pimg">Image (optional)</Label>
        <Input id="pimg" type="file" accept="image/*" onChange={(e) => setImageFile(e.target.files?.[0] ?? null)} />
        {imageUrl && !imageFile && <img src={imageUrl} alt="" className="h-16 w-16 rounded-lg border border-border object-cover" />}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Sizes, stock & cost</Label>
          <Button type="button" size="sm" variant="outline" onClick={() => setSizes((s) => [...s, { size_label: "", stock_qty: 0, cost: 0, packing_cost: 0 }])}><Plus className="mr-1 h-3 w-3" /> Size</Button>
        </div>
        <div className="space-y-2">
          {sizes.map((s, i) => (
            <div key={i} className="space-y-1.5 rounded-xl border border-border p-2">
              <div className="grid grid-cols-[1fr_4.5rem_2.25rem] items-center gap-2">
                <Input placeholder="Size (e.g. S, M, L, 32)" value={s.size_label} onChange={(e) => updateSize(i, { size_label: e.target.value })} />
                <Input type="number" min={0} placeholder="Qty" value={numField(s.stock_qty)}
                  onChange={(e) => updateSize(i, { stock_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
                <Button type="button" size="icon" variant="ghost" onClick={() => setSizes((prev) => prev.filter((_, idx) => idx !== i))}><X className="h-4 w-4" /></Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[10px] font-normal text-muted-foreground">Cost / pc (₹)</Label>
                  <Input type="number" min={0} step="0.01" placeholder="0" className="h-8 text-xs" value={numField(s.cost)}
                    onChange={(e) => updateSize(i, { cost: parseMoney(e.target.value) })} />
                </div>
                <div>
                  <Label className="text-[10px] font-normal text-muted-foreground">Packing cost / pc (₹)</Label>
                  <Input type="number" min={0} step="0.01" placeholder="0" className="h-8 text-xs" value={numField(s.packing_cost)}
                    onChange={(e) => updateSize(i, { packing_cost: parseMoney(e.target.value) })} />
                </div>
              </div>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">Used to value your stock and cost your sales — total unit cost = cost + packing cost.</p>
      </div>

      <div className="space-y-2 rounded-xl border border-border bg-accent/30 p-3">
        <Label>Production info (optional)</Label>
        <p className="text-[11px] text-muted-foreground">Used by the Planning tab to time restock recommendations.</p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label className="text-[10px] font-normal text-muted-foreground">Lead time (days)</Label>
            <Input type="number" min={0} placeholder="e.g. 5" value={leadDays} onChange={(e) => setLeadDays(e.target.value)} />
          </div>
          <div>
            <Label className="text-[10px] font-normal text-muted-foreground">Units per batch</Label>
            <Input type="number" min={0} placeholder="e.g. 100" value={batchQty} onChange={(e) => setBatchQty(e.target.value)} />
          </div>
        </div>
      </div>

      <Button type="submit" className="w-full" disabled={save.isPending}>{save.isPending ? "Saving…" : product ? "Save changes" : "Add product"}</Button>
    </form>
  );
}

function CatalogsTab() {
  const qc = useQueryClient();
  const { data: catalogs = [] } = useQuery(catalogsQuery());
  const { data: products = [] } = useQuery(productsQuery());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Catalog | null>(null);
  const [search, setSearch] = useState("");
  const filtered = catalogs.filter((c) => (c.sku ?? "").toLowerCase().includes(search.toLowerCase()) || c.name.toLowerCase().includes(search.toLowerCase()) || (c.product?.name ?? "").toLowerCase().includes(search.toLowerCase()));

  const del = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.from("catalogs").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["catalogs"] }); qc.invalidateQueries({ queryKey: ["products"] }); },
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Input placeholder="Search catalog SKU…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button size="sm" className="shrink-0" onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1 h-4 w-4" />New</Button>
      </div>

      {products.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          Add a product first — catalogs are SKU listings linked to a product.
        </div>
      )}
      {filtered.length === 0 && products.length > 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <Tags className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No catalogs yet</p>
          <p className="text-xs text-muted-foreground">A catalog = a unique SKU listing for a product.</p>
        </div>
      )}

      <div className="space-y-2">
        {filtered.map((c) => (
          <div key={c.id} className="rounded-2xl border border-border bg-card p-3 shadow-warm">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Tags className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-mono text-sm font-semibold">{c.sku ?? "no SKU"}</span>
                  {!c.product_id && <span className="rounded-full bg-warning/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide">Unlinked</span>}
                  {c.size_map.length > 0 && (
                    <span className="flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-primary">
                      <ArrowLeftRight className="h-2.5 w-2.5" /> {c.size_map.length} mapped
                    </span>
                  )}
                </div>
                <div className="truncate text-xs font-medium">{c.name}</div>
                <div className="truncate text-[11px] text-muted-foreground">{c.product ? `Linked to ${c.product.name}` : "Not linked to a product"}</div>
                {c.description && <div className="mt-1 truncate text-[11px] text-muted-foreground">{c.description}</div>}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="icon" variant="ghost" onClick={() => { setEditing(c); setOpen(true); }}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="text-destructive" onClick={() => { if (confirm(`Delete catalog "${c.sku ?? c.name}"?`)) del.mutate(c.id); }}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditing(null); }}>
        <SheetContent side="right">
          <SheetHeader><SheetTitle>{editing ? "Edit catalog" : "New catalog"}</SheetTitle></SheetHeader>
          <CatalogForm key={editing?.id ?? "new"} catalog={editing} products={products} onDone={() => { setOpen(false); setEditing(null); }} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function CatalogForm({ catalog, products, onDone }: { catalog: Catalog | null; products: Product[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [sku, setSku] = useState(catalog?.sku ?? "");
  const [name, setName] = useState(catalog?.name ?? "");
  const [desc, setDesc] = useState(catalog?.description ?? "");
  const [productId, setProductId] = useState<string | null>(catalog?.product_id ?? null);
  const [sizeMap, setSizeMap] = useState<{ id?: string; label: string; productSizeId: string }[]>(
    (catalog?.size_map ?? []).map((m) => ({ id: m.id, label: m.catalog_size_label, productSizeId: m.product_size_id })),
  );
  const { data: savedSizeLabels = [] } = useQuery(catalogSizeLabelsQuery());

  const productSizes = products.find((p) => p.id === productId)?.product_sizes ?? [];
  const addMapRow = () => setSizeMap((rows) => [...rows, { label: "", productSizeId: "" }]);
  const updateMapRow = (i: number, patch: Partial<{ label: string; productSizeId: string }>) =>
    setSizeMap((rows) => rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const removeMapRow = (i: number) => setSizeMap((rows) => rows.filter((_, idx) => idx !== i));

  const save = useMutation({
    mutationFn: async () => {
      const { data: userRes } = await supabase.auth.getUser();
      const userId = userRes.user!.id;
      const payload = { sku: sku.trim() || null, name: name.trim() || sku.trim(), description: desc.trim() || null, product_id: productId };
      let catalogId = catalog?.id;
      if (catalog) { const { error } = await supabase.from("catalogs").update(payload).eq("id", catalog.id); if (error) throw error; }
      else {
        const { data, error } = await supabase.from("catalogs").insert({ ...payload, user_id: userId }).select("id").single();
        if (error) throw error;
        catalogId = data.id;
      }

      const existing = catalog?.size_map ?? [];
      const validRows = sizeMap.filter((r) => r.label.trim() && r.productSizeId);
      const keepIds = validRows.filter((r) => r.id).map((r) => r.id!);
      const toDelete = existing.filter((e) => !keepIds.includes(e.id)).map((e) => e.id);
      if (toDelete.length) {
        const { error } = await supabase.from("catalog_size_map").delete().in("id", toDelete);
        if (error) throw error;
      }

      for (const row of validRows.filter((r) => r.id)) {
        const { error } = await supabase.from("catalog_size_map")
          .update({ catalog_size_label: row.label.trim(), product_size_id: row.productSizeId })
          .eq("id", row.id);
        if (error) throw error;
      }

      const toInsert = validRows.filter((r) => !r.id).map((r) => ({
        catalog_id: catalogId!, product_size_id: r.productSizeId, catalog_size_label: r.label.trim(), user_id: userId,
      }));
      if (toInsert.length) {
        const { error } = await supabase.from("catalog_size_map").insert(toInsert);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["catalogs"] }); qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["catalog_size_labels"] });
      toast.success(catalog ? "Catalog updated" : "Catalog created"); onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (!sku.trim()) { toast.error("Catalog SKU is required"); return; } if (!productId) { toast.error("Link this catalog to a product"); return; } save.mutate(); }}>
      <div className="space-y-1.5"><Label>Catalog SKU</Label><Input required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="e.g. KUR-RED-001" className="font-mono" /></div>
      <div className="space-y-1.5"><Label>Catalog name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional — defaults to SKU" /></div>
      <div className="space-y-1.5">
        <Label>Linked product</Label>
        <Select required value={productId ?? ""} onChange={(e) => setProductId(e.target.value || null)}>
          <option value="" disabled>Select a product…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <p className="text-[11px] text-muted-foreground">One product can have many catalogs. Stock is shared across them.</p>
      </div>
      <div className="space-y-1.5"><Label>Description</Label><Textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Optional notes…" /></div>

      {productId && productSizes.length > 0 && (
        <div className="space-y-2 rounded-xl border border-border bg-accent/30 p-3">
          <Label className="flex items-center gap-1.5"><ArrowLeftRight className="h-3.5 w-3.5" /> Size mapping (optional)</Label>
          <p className="text-[11px] text-muted-foreground">
            If this catalog's sizes are named differently online (e.g. "1-2 Years", "28") than your stock sizes ({productSizes.map((s) => s.size_label).join(", ")}), map each one here. This is what lets manual order entry and shipping-label imports understand online sizes correctly.
          </p>
          <div className="space-y-2">
            {sizeMap.map((row, i) => (
              <div key={row.id ?? `new-${i}`} className="flex items-center gap-2">
                <ComboboxInput
                  placeholder="e.g. 1-2 Years"
                  value={row.label}
                  onChange={(v) => updateMapRow(i, { label: v })}
                  options={savedSizeLabels}
                  className="flex-1"
                />
                <Select value={row.productSizeId} onChange={(e) => updateMapRow(i, { productSizeId: e.target.value })} className="w-28 shrink-0">
                  <option value="" disabled>Stock size…</option>
                  {productSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label}</option>)}
                </Select>
                <Button type="button" size="icon" variant="ghost" className="shrink-0" onClick={() => removeMapRow(i)}><X className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
          <Button type="button" size="sm" variant="outline" onClick={addMapRow}><Plus className="mr-1 h-3.5 w-3.5" /> Add size mapping</Button>
        </div>
      )}

      <Button type="submit" className="w-full" disabled={save.isPending}>{save.isPending ? "Saving…" : catalog ? "Save changes" : "Create catalog"}</Button>
    </form>
  );
}
