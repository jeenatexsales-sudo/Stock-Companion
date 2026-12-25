import { reconcileLots } from "./stockReview";
import { unitCost } from "./inventory";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { readPages } from "./pages";

export type ProductSize = {
  id: string;
  product_id: string;
  size_label: string;
  stock_qty: number;
  held_qty?: number;
  uploaded_qty?: number;
  opening_qty?: number;
  sort_order: number;
  cost: number;
  packing_cost: number;
};

export type Product = {
  updated_at?:string;
  archived_at?:string|null;
  id: string;
  name: string;
  sku: string | null;
  image_url: string | null;
  created_at: string;
  product_sizes: ProductSize[];
  catalogs?: { id: string; sku: string | null; name: string }[];
  production_lead_days: number | null;
  production_batch_qty: number | null;
};

export { unitCost };

export type CatalogSizeMapEntry = { id: string; catalog_size_label: string; product_size_id: string };

export type Catalog = {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  product_id: string | null;
  product?: { archived_at?:string|null; id: string; name: string; image_url: string | null; product_sizes: ProductSize[] } | null;
  size_map: CatalogSizeMapEntry[];
};

export const checkpointQuery=()=>queryOptions({
  queryKey:["inventory_events","checkpoint"], staleTime:60000,
  queryFn:async()=>{
    const {data,error}=await supabase.rpc("inventory_checkpoint");
    if(error)throw error;
    return data as {cutoff:string|null;start:string};
  },
});
export const pendingQuery=()=>queryOptions({
  queryKey:["restocks","pending"],refetchInterval:30000,
  queryFn:loadPending
});
const loadPending=()=>readPages((from,to)=>supabase.from("restocks")
    .select("id,product_id,restock_date,reason,lot_no,source_ref,external_confirmed,restock_items(product_size_id,qty)",{count:"exact"})
    .eq("review_pending",true).order("id").range(from,to)) as unknown as Promise<{
      id:string;product_id:string;restock_date:string;reason:string;lot_no:string|null;source_ref:string;external_confirmed:boolean;
      restock_items:{product_size_id:string;qty:number}[]}[]>;
export const productsQuery = (includeArchived=false) =>
  queryOptions({
    queryKey: ["products",includeArchived],
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<Product[]> => {
      const { data, error } = await supabase
        .from("products")
        .select(
          "id, name, sku, image_url, created_at, updated_at, archived_at, production_lead_days, production_batch_qty, product_sizes(*), catalogs!catalogs_product_id_fkey(id, sku, name)",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      const held=new Map<string,number>();
      const receipts=await loadPending();
      for(const r of receipts)for(const i of r.restock_items)held.set(i.product_size_id,(held.get(i.product_size_id)??0)+i.qty);
      return (data ?? []).filter((p:any)=>includeArchived || !p.archived_at).map((p: any) => ({
        ...p,
        product_sizes: (p.product_sizes ?? []).map((s:ProductSize)=>({...s,held_qty:held.get(s.id)??0})).sort((a: ProductSize, b: ProductSize) => a.sort_order - b.sort_order),
      }));
    },
  });

export const catalogsQuery = () =>
  queryOptions({
    queryKey: ["catalogs"],
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<Catalog[]> => {
      const { data, error } = await supabase
        .from("catalogs")
        .select(
          "id, name, description, sku, product_id, product:products!catalogs_product_id_fkey(id, name, archived_at, image_url, product_sizes(*)), size_map:catalog_size_map(id, catalog_size_label, product_size_id)",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((c: any) => ({
        ...c,
        product: c.product
          ? { ...c.product, product_sizes: (c.product.product_sizes ?? []).sort((a: ProductSize, b: ProductSize) => a.sort_order - b.sort_order) }
          : null,
        size_map: [...(c.size_map ?? [])].sort((a, b) =>
          a.catalog_size_label.localeCompare(b.catalog_size_label, "en", {numeric:true}) || a.id.localeCompare(b.id)),
      })) as Catalog[];
    },
  });

export type DailyOrderRow = {
  id: string;
  order_date: string;
  note: string | null;
  created_at: string;
  product: { id: string; name: string; sku: string | null };
  catalog: { id: string; name: string; sku: string | null } | null;
  daily_order_items: { id: string; qty: number; product_size_id: string; product_sizes: { size_label: string } }[];
};

export const dailyOrdersQuery = (date: string) =>
  queryOptions({
    queryKey: ["daily_orders", date],
    queryFn: async (): Promise<DailyOrderRow[]> => {
      const data = await readPages((from,to)=>supabase
        .from("daily_orders")
        .select(
          "id, order_date, note, created_at, product:products(id,name,sku), catalog:catalogs(id,name,sku), daily_order_items(id, qty, product_size_id, product_sizes(size_label))", { count:"exact" },
        )
        .eq("order_date", date)
        .order("created_at", { ascending: false })
        .order("id").range(from,to));
      return (data ?? []) as any;
    },
  });

export type RestockReason = "cancelled_order" | "new_production" | "return_repack";
export const RESTOCK_REASONS: { value: RestockReason; label: string }[] = [
  { value: "cancelled_order", label: "Cancelled order" },
  { value: "new_production", label: "New production" },
  { value: "return_repack", label: "Customer return (repacked)" },
];

export type RestockRow = {
  id: string;
  restock_date: string;
  note: string | null;
  created_at: string;
  reason: RestockReason | null;
  lot_no: string | null;
  product: { id: string; name: string; sku: string | null };
  catalog: { id: string; name: string; sku: string | null } | null;
  restock_items: { id: string; qty: number; product_size_id: string; product_sizes: { size_label: string } }[];
};

export const restocksQuery = (date: string) =>
  queryOptions({
    queryKey: ["restocks", date],
    queryFn: async (): Promise<RestockRow[]> => {
      const data = await readPages((from,to)=>supabase
        .from("restocks")
        .select(
          "id, restock_date, note, created_at, reason, lot_no, source_ref, review_pending, verified_by, product:products(id,name,sku), catalog:catalogs(id,name,sku), restock_items(id, qty, product_size_id, product_sizes(size_label))", { count:"exact" },
        )
        .eq("restock_date", date)
        .order("created_at", { ascending: false })
        .order("id").range(from,to));
      return (data ?? []) as any;
    },
  });

export const catalogSizeLabelsQuery = () =>
  queryOptions({
    queryKey: ["catalog_size_labels"],
    staleTime: 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.from("catalog_size_map").select("catalog_size_label");
      if (error) throw error;
      const set = new Set((data ?? []).map((r) => r.catalog_size_label.trim()).filter(Boolean));
      return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    },
  });

export const skuUsageQuery = () =>
  queryOptions({
    queryKey: ["sku_usage"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sku_usage")
        .select("product_id, use_count, last_used_at")
        .order("use_count", { ascending: false })
        .limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });

export const undoLogQuery = () =>
  queryOptions({
    queryKey: ["undo_log"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("undo_log")
        .select("id, action_type, description, payload, created_at, undone_at")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

export type ReportRange = { from: string; to: string };

export type ReportEntryRow = {
  id: string;
  date: string;
  created_at: string;
  note: string | null;
  reason: RestockReason | null;
  lot_no: string | null;
  product: { id: string; name: string; sku: string | null };
  catalog: { id: string; name: string; sku: string | null } | null;
  items: { qty: number; product_size_id: string; size_label: string; estimated:boolean; incomplete:boolean; unitCost: number }[];
};

export const salesReportQuery = (range: ReportRange) =>
  queryOptions({
    queryKey: ["report", "sales", range.from, range.to],
    queryFn: async (): Promise<ReportEntryRow[]> => {
      const data = await readPages((from,to)=>supabase
        .from("daily_orders")
        .select(
          "id, order_date, note, created_at, product:products(id,name,sku), catalog:catalogs(id,name,sku), daily_order_items(qty, product_size_id, unit_cost, cost_complete, product_sizes(size_label, cost, packing_cost, previous_unit_cost))", { count:"exact" },
        )
        .gte("order_date", range.from)
        .lte("order_date", range.to)
        .order("order_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id").range(from,to));
      return (data ?? []).map((r: any) => ({
        id: r.id, date: r.order_date, created_at: r.created_at, note: r.note, reason: null, lot_no: null,
        product: r.product, catalog: r.catalog,
        items: (r.daily_order_items ?? []).map((it: any) => ({
          qty: it.qty, product_size_id: it.product_size_id, size_label: it.product_sizes?.size_label ?? "?",
          estimated:it.unit_cost==null, incomplete:it.cost_complete===false,
          unitCost: Number(it.unit_cost ?? it.product_sizes?.previous_unit_cost ?? unitCost(it.product_sizes ?? {})),
        })),
      }));
    },
  });

export const restockReportQuery = (range: ReportRange) =>
  queryOptions({
    queryKey: ["report", "restocks", range.from, range.to],
    queryFn: async (): Promise<ReportEntryRow[]> => {
      const data = await readPages((from,to)=>supabase
        .from("restocks")
        .select(
          "id, restock_date, note, created_at, reason, lot_no, product:products(id,name,sku), catalog:catalogs(id,name,sku), restock_items(qty, product_size_id, unit_cost, cost_complete, product_sizes(size_label, cost, packing_cost, previous_unit_cost))", { count:"exact" },
        )
        .gte("restock_date", range.from)
        .lte("restock_date", range.to)
        .order("restock_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id").range(from,to));
      return (data ?? []).map((r: any) => ({
        id: r.id, date: r.restock_date, created_at: r.created_at, note: r.note, reason: r.reason, lot_no: r.lot_no,
        product: r.product, catalog: r.catalog,
        items: (r.restock_items ?? []).map((it: any) => ({
          qty: it.qty, product_size_id: it.product_size_id, size_label: it.product_sizes?.size_label ?? "?",
          estimated:it.unit_cost==null, incomplete:it.cost_complete===false,
          unitCost: Number(it.unit_cost ?? it.product_sizes?.previous_unit_cost ?? unitCost(it.product_sizes ?? {})),
        })),
      }));
    },
  });

export type ProductionPlanItem = { produced_qty?:number|null; id: string; product_size_id: string; qty: number; size_label: string };
export type ProductionPlanStatus = "planned" | "in_progress" | "delayed" | "completed" | "cancelled";
export type ProductionPlan = {
  id: string;
  product_id: string;
  status: ProductionPlanStatus;
  target_date: string | null;
  note: string | null;
  lot_no: string | null;
  created_at: string;
  updated_at: string;
  product: { id: string; name: string; image_url: string | null; production_lead_days: number | null; production_batch_qty: number | null } | null;
  items: ProductionPlanItem[];
};

export const productionPlansQuery = () =>
  queryOptions({
    queryKey: ["production_plans"],refetchInterval:30000,
    queryFn: loadPlans,
  });
async function loadPlans():Promise<ProductionPlan[]> {
      const data = await readPages((from,to)=>supabase
        .from("production_plans")
        .select(
          "id, product_id, status, target_date, note, lot_no, created_at, updated_at, product:products(id, name, image_url, production_lead_days, production_batch_qty), items:production_plan_items(id, product_size_id, produced_qty, qty, product_sizes(size_label))", { count:"exact" },
        )
        .order("created_at", { ascending: false })
        .order("id").range(from,to));
      return (data ?? []).map((p: any) => ({
        ...p,
        items: (p.items ?? []).map((it: any) => ({ id: it.id, product_size_id: it.product_size_id, produced_qty:it.produced_qty, qty: it.qty, size_label: it.product_sizes?.size_label ?? "?" })),
      }));
}
export const lotReconciliationQuery=()=>queryOptions({
  queryKey:["lot_reconciliation"],refetchInterval:30000,
  queryFn:async()=>{
    const [plans,receipts]=await Promise.all([loadPlans(), readPages((from,to)=>supabase.from("restocks")
      .select("id,product_id,lot_no,review_pending,product:products(name),restock_items(product_size_id,qty,product_sizes(size_label))",{count:"exact"})
      .eq("reason","new_production").order("id").range(from,to))]);
    return reconcileLots(plans,receipts as unknown as Parameters<typeof reconcileLots>[1]);
  }
});
