import { prepareProductImage } from "@/lib/productImage";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ComboboxInput } from "@/components/ui/combobox-input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Archive, ArchiveRestore, Plus, Package, Tags, Trash2, Pencil, X, Boxes, ArrowLeftRight, Store, Download } from "lucide-react";
import { productsQuery, catalogsQuery, catalogSizeLabelsQuery, type Product, type Catalog } from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { StockBalances } from "./StockBalances";
import { MeeshoPreview, downloadJson } from "./MeeshoPreview";
import type { InventoryFile } from "@/lib/meeshoInventory";
import { inventoryBackup } from "@/lib/inventoryBackup";
import { saveCatalog } from "@/lib/catalogSave";
import { sizeKey, splitEnabled, validateMappings } from "@/lib/inventory";
import { formatDateTimeIST } from "@/lib/utils";

export default function InventoryPage() {
  // Keep previews only for this visit to Inventory. Never write a workbook into the stock cache.
  const [file,setFile] = useState<InventoryFile|null>(null);
  return (
    <Tabs defaultValue="overview" className="inventory-page mx-auto w-full max-w-[1320px]">
      <div className="inventory-nav">
        <TabsList className="gap-2 rounded-none bg-transparent p-0 sm:gap-5">
          <TabsTrigger value="overview"><Boxes />Stock</TabsTrigger>
          <TabsTrigger value="meesho"><Store />Meesho</TabsTrigger>
          <TabsTrigger value="products"><Package />Products</TabsTrigger>
          <TabsTrigger value="catalogs"><Tags />Catalogs</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="overview" className="mt-4"><StockBalances /></TabsContent>
      <TabsContent value="meesho" className="mt-4"><MarketplaceTab file={file} setFile={setFile}/></TabsContent>
      <TabsContent value="products" className="mt-4"><ProductsTab /></TabsContent>
      <TabsContent value="catalogs" className="mt-4"><CatalogsTab /></TabsContent>
    </Tabs>
  );
}

function MarketplaceTab({file,setFile}:{file:InventoryFile|null; setFile:(v:InventoryFile|null)=>void}) {
  const catalogs = useQuery(catalogsQuery());
  const products = useQuery(productsQuery(true));
  const [saving,setSaving] = useState(false);
  async function saveBackup() {
    setSaving(true);
    try {
      const [stock,links] = await Promise.all([products.refetch({throwOnError:true}),catalogs.refetch({throwOnError:true})]);
      if (!stock.isSuccess || !links.isSuccess || stock.fetchStatus!=="idle" || links.fetchStatus!=="idle")
        throw Error("Could not refresh stock and links.");
      const saved = inventoryBackup(stock.data,links.data,new Date().toISOString());
      downloadJson("Stock-Companion-balances-"+saved.capturedAt.replace(/:/g,"-")+".json",saved);
      toast.success("Backup prepared for "+saved.counts.sizes+" sizes and "+saved.counts.mappings+" mappings.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Unable to create the backup."); }
    finally { setSaving(false); }
  }
  return <MeeshoPreview file={file} onFile={setFile} catalogs={catalogs.isSuccess ? catalogs.data : undefined}
    mappingNote={catalogs.isError ? "Catalog links unavailable. All variants need review." :
      catalogs.isPending ? "Loading saved links…" : "Compared with saved catalog and size links."}
    backup={<Button variant="outline" disabled={saving || !products.isSuccess || !catalogs.isSuccess} onClick={saveBackup}>
      <Download size={16}/>{saving ? "Checking…" : "Back up stock & links"}</Button>}/>;
}

function ProductsTab() {
  const {data:all=[]}=useQuery(productsQuery(true));
  const [archived,setArchived]=useState(false);
  const products=all.filter(p=>!!p.archived_at===archived);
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

      {(archived||all.some(p=>p.archived_at)) && <button className="text-xs underline" onClick={()=>setArchived(!archived)}>{archived?"Show active products":"Show archived products"}</button>}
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
      const { error } = await supabase.from("products").update({archived_at:product.archived_at?null:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",product.id).select("id").single();
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["products"] }); qc.invalidateQueries({ queryKey: ["catalogs"] }); toast.success(product.archived_at?"Product restored":"Product archived"); },
    onError: (e: any) => toast.error(e.message),
  });
  const total = product.product_sizes.reduce((s, x) => s + x.stock_qty, 0);

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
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
              <span key={s.id} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${s.stock_qty === 0 ? "bg-destructive/10 text-destructive" : "bg-accent text-accent-foreground"}`}>{s.size_label}: {s.stock_qty}</span>
            ))}
            {product.product_sizes.length === 0 && <span className="text-[10px] text-muted-foreground">No sizes</span>}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button size="icon" variant="ghost" disabled={!!product.archived_at} onClick={onEdit}><Pencil className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" disabled={del.isPending} aria-label={product.archived_at?"Restore product":"Archive product"} onClick={() => { if(confirm((product.archived_at?"Restore ":"Archive ")+product.name+"? All mappings and history are retained.")) del.mutate(); }}>
            {product.archived_at?<ArchiveRestore className="h-4 w-4"/>:<Archive className="h-4 w-4"/>}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProductForm({ product, onDone }: { product: Product | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(product?.name ?? "");
  const {data:catalogs=[]} = useQuery(catalogsQuery());
  const inUse = (id?:string) => !!id && (catalogs.some(c=>c.size_map.some(m=>m.product_size_id===id)) ||
    !!product?.product_sizes.find(s=>s.id===id)?.stock_qty);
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
      if (!sizes.length || sizes.some(s=>!s.size_label.trim() || !Number.isSafeInteger(s.stock_qty) || s.stock_qty<0)) throw new Error("Complete all sizes and quantities");
      if (new Set(sizes.map(s=>sizeKey(s.size_label))).size !== sizes.length) throw new Error("Each product size must be unique");
      let finalImageUrl: string | null = imageUrl || null;
      if (imageFile) {
        const upload=await prepareProductImage(imageFile);
        const path = `${userId}/${crypto.randomUUID()}-${upload.name}`;
        const { error: upErr } = await supabase.storage.from("product-images").upload(path, upload);
        if (upErr) throw upErr;
        const { data: signed, error: signError } = await supabase.storage.from("product-images").createSignedUrl(path, 60 * 60 * 24 * 365 * 5);
        if (signError || !signed?.signedUrl) throw signError ?? Error("Unable to link the uploaded photo.");
        finalImageUrl = signed.signedUrl;
      }
      const productPayload = {
        name, image_url: finalImageUrl,
        production_lead_days: leadDays.trim() ? Math.max(0, parseInt(leadDays, 10) || 0) : null,
        production_batch_qty: batchQty.trim() ? Math.max(0, parseInt(batchQty, 10) || 0) : null,
      };
      const expected=(product?.product_sizes??[]).map(({id,size_label,cost,packing_cost,sort_order})=>({
        id,size_label,cost,packing_cost,sort_order
      })).sort((a,b)=>a.id<b.id?-1:1);
      const {error}=await supabase.rpc("save_stock_product",{
        p_product:product?.id??null,p_version:product?.updated_at??null,p_fields:productPayload,p_expected:expected,
        p_sizes:sizes.map(({id,size_label,cost,packing_cost},sort_order)=>({id,size_label:size_label.trim(),cost,packing_cost,sort_order}))
      });
      if(error)throw error;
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
        {sizes.length>1 && <details className="text-xs">
          <summary className="cursor-pointer py-2">Copy costs from size {sizes[0].size_label}</summary>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={()=>setSizes(rows=>rows.map(r=>({...r,cost:r.cost||rows[0].cost,packing_cost:r.packing_cost||rows[0].packing_cost})))}>Fill missing costs</Button>
            <Button type="button" variant="outline" size="sm" onClick={()=>{if(confirm("Replace both costs on every size in this draft?"))setSizes(rows=>rows.map(r=>({...r,cost:rows[0].cost,packing_cost:rows[0].packing_cost})))}}>Apply to all sizes</Button>
          </div>
        </details>}
        <div className="space-y-2">
          {sizes.map((s, i) => (
            <div key={i} className="space-y-1.5 rounded-xl border border-border p-2">
              <div className="grid grid-cols-[1fr_4.5rem_2.25rem] items-center gap-2">
                <Input required readOnly={inUse(s.id)} placeholder="Size (e.g. S, M, L, 32)" value={s.size_label} onChange={(e) => updateSize(i, { size_label: e.target.value })} />
                <Input type="number" readOnly aria-label="Physical total" value={s.stock_qty} title="Use Restock for new units"/>
                <Button type="button" size="icon" variant="ghost" disabled={inUse(s.id)} aria-label="Remove size" onClick={() => setSizes((prev) => prev.filter((_, idx) => idx !== i))}><X className="h-4 w-4" /></Button>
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
        <p className="text-[11px] text-muted-foreground">Use Restock to receive units after saving. Mapped sizes are protected. Unit cost includes packing.</p>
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
          <div key={c.id} className="rounded-2xl border border-border bg-card p-3 shadow-surface">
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
                <Button size="icon" variant="ghost" aria-label={"Edit "+c.sku} onClick={() => { setEditing(c); setOpen(true); }}><Pencil className="h-4 w-4" /></Button>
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
  const [reviewed,setReviewed]=useState(false);
  const [saveError,setSaveError]=useState("");
  const { data: savedSizeLabels = [] } = useQuery(catalogSizeLabelsQuery());

  const productSizes = products.find((p) => p.id === productId)?.product_sizes ?? [];
  const invalid = validateMappings(sizeMap,productSizes);
  const links = sizeMap.filter(r=>r.label.trim() && r.productSizeId).map(r=>({id:r.id, catalog_size_label:r.label.trim(), product_size_id:r.productSizeId}));
  const oldLinks=catalog?.size_map??[];
  const changed = !!catalog && (catalog.product_id!==productId || oldLinks.length!==links.length ||
    links.some(m=>!oldLinks.some(old=>old.id===m.id && m.catalog_size_label===old.catalog_size_label && old.product_size_id===m.product_size_id)));
  const addMapRow = () => setSizeMap((rows) => [...rows, { label: "", productSizeId: "" }]);
  const updateMapRow = (i: number, patch: Partial<{ label: string; productSizeId: string }>) =>
    setSizeMap((rows) => rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const removeMapRow = (i: number) => setSizeMap((rows) => rows.filter((_, idx) => idx !== i));

  const save = useMutation({
    mutationFn: async () => {
      if (invalid) throw new Error(invalid);
      if (changed && !reviewed) throw new Error("Confirm the mapping changes before saving.");
      const payload = {sku:sku.trim(),name:name.trim()||sku.trim(),description:desc.trim()||null,product_id:productId};
      await saveCatalog(catalog,payload,links,productSizes);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["catalogs"] }); qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["catalog_size_labels"] });
      qc.invalidateQueries({queryKey:["inventory_events"]});
      toast.success(catalog ? "Catalog updated" : "Catalog created"); onDone();
    },
    onError: (e: any) => { setSaveError(e.message); void qc.invalidateQueries({queryKey:["catalogs"]}); },
  });

  return (
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (!sku.trim()) { toast.error("Catalog SKU is required"); return; } if (!productId) { toast.error("Link this catalog to a product"); return; } save.mutate(); }}>
      <div className="space-y-1.5"><Label>Catalog SKU</Label><Input required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="e.g. KUR-RED-001" className="font-mono" /></div>
      <div className="space-y-1.5"><Label>Catalog name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional — defaults to SKU" /></div>
      <div className="space-y-1.5">
        <Label>Linked product</Label>
        <Select required value={productId ?? ""} onChange={(e) => {
          if (sizeMap.length && !confirm("Changing products clears this draft’s size links. Review them before saving.")) return;
          setProductId(e.target.value||null); setSizeMap([]); setReviewed(false);
        }}>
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
                  onChange={(v) => {setReviewed(false);updateMapRow(i, { label: v });}}
                  options={savedSizeLabels}
                  className="flex-1"
                />
                <Select aria-label={"Stock size for "+row.label}
                  value={productSizes.some(s=>s.id===row.productSizeId)?row.productSizeId:""}
                  onChange={(e) => {setReviewed(false);updateMapRow(i, { productSizeId: e.target.value });}} className="w-28 shrink-0">
                  <option value="" disabled>Stock size…</option>
                  {productSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label}</option>)}
                </Select>
                <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label={"Remove "+row.label} onClick={() => {setReviewed(false);removeMapRow(i);}}><X className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
          <Button type="button" size="sm" variant="outline" onClick={()=>{setReviewed(false);addMapRow();}}><Plus className="mr-1 h-3.5 w-3.5" /> Add size mapping</Button>
        </div>
      )}

      {invalid && <p role="alert" className="text-xs text-destructive">{invalid}</p>}
      {changed && !invalid && <div className="space-y-2 rounded-xl border border-indigo-300 bg-indigo-50 p-3 text-xs text-indigo-950">
        <b>Check size changes</b>
        {oldLinks.map(old=>{
          const next=links.find(m=>m.id===old.id);
          if (next && next.catalog_size_label===old.catalog_size_label && next.product_size_id===old.product_size_id) return null;
          const before=catalog?.product?.product_sizes.find(s=>s.id===old.product_size_id)?.size_label??"missing";
          const after=next?productSizes.find(s=>s.id===next.product_size_id)?.size_label:"removed";
          return <div key={old.id}>{old.catalog_size_label} · {before} → {next && next.catalog_size_label!==old.catalog_size_label?next.catalog_size_label+" · ":""}{after}</div>;
        })}
        {links.filter(m=>!m.id).map(m=><div key={m.catalog_size_label}>Add {m.catalog_size_label} → {productSizes.find(s=>s.id===m.product_size_id)?.size_label}</div>)}
        <label className="flex items-center gap-2"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I verified these changes.</label>
      </div>}
      {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
      <Button type="submit" className="w-full" disabled={save.isPending || !!invalid || (changed&&!reviewed)}>{save.isPending ? "Saving…" : catalog ? "Save changes" : "Create catalog"}</Button>
      {catalog && productSizes.some(splitEnabled) && <MappingHistory id={catalog.id}/>}
    </form>
  );
}

function MappingHistory({id}:{id:string}) {
  const [open,setOpen]=useState(false);
  const {data,isError}=useQuery({
    queryKey:["inventory_events","catalog",id], enabled:open,
    queryFn:async()=>{
      const {data,error}=await supabase.from("inventory_events").select("request_id,created_at,details")
        .eq("action","catalog").eq("details->>catalog_id",id).order("created_at",{ascending:false}).limit(20);
      if (error) throw error;
      return data;
    }
  });
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="text-xs">
    <summary className="cursor-pointer font-medium">Size mapping history</summary>
    {isError?"Could not load changes.":!data?"Loading…":!data.length?"No changes recorded since tracking started.":data.map(e=>{
      type Link = {catalog_size_label:string;product_size_id:string};
      const d=e.details as {baseline?:boolean;before:{links:Link[]}|null;links:Link[];sizes:Record<string,string>};
      const describe=(rows:Link[])=>rows.map(m=>m.catalog_size_label+" → "+(d.sizes[m.product_size_id]??"Unknown")).join(", ")||"None";
      return <div key={e.request_id} className="mt-2 space-y-1 rounded-xl bg-accent p-3 leading-relaxed">
        <b>{formatDateTimeIST(e.created_at)} IST</b>
        {!d.baseline && <p>Before · {describe(d.before?.links??[])}</p>}<p>{d.baseline?"Starting links":"Saved"} · {describe(d.links)}</p>
      </div>;
    })}
  </details>;
}
