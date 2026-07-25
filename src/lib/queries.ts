import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";

export type ProductSize = {
  id: string;
  product_id: string;
  size_label: string;
  stock_qty: number;
  sort_order: number;
  cost: number;
  packing_cost: number;
};

export type Product = {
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

export function unitCost(s: { cost: number; packing_cost: number }): number {
  return (s.cost ?? 0) + (s.packing_cost ?? 0);
}

export type CatalogSizeMapEntry = { id: string; catalog_size_label: string; product_size_id: string };

export type Catalog = {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  product_id: string | null;
  product?: { id: string; name: string; image_url: string | null; product_sizes: ProductSize[] } | null;
  size_map: CatalogSizeMapEntry[];
};

export function findCatalogForSku(catalogs: Catalog[], sku: string): Catalog | undefined {
  const q = sku.trim().toLowerCase();
  if (!q) return undefined;
  let c = catalogs.find((c) => (c.sku ?? "").trim().toLowerCase() === q);
  if (c) return c;
  c = catalogs.find((c) => (c.product?.name ?? "").trim().toLowerCase() === q);
  return c;
}

export const productsQuery = () =>
  queryOptions({
    queryKey: ["products"],
    staleTime: 30_000,
    queryFn: async (): Promise<Product[]> => {
      const { data, error } = await supabase
        .from("products")
        .select(
          "id, name, sku, image_url, created_at, production_lead_days, production_batch_qty, product_sizes(id, product_id, size_label, stock_qty, sort_order, cost, packing_cost), catalogs!catalogs_product_id_fkey(id, sku, name)",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((p: any) => ({
        ...p,
        product_sizes: (p.product_sizes ?? []).sort((a: ProductSize, b: ProductSize) => a.sort_order - b.sort_order),
      }));
    },
  });

export const catalogsQuery = () =>
  queryOptions({
    queryKey: ["catalogs"],
    staleTime: 30_000,
    queryFn: async (): Promise<Catalog[]> => {
      const { data, error } = await supabase
        .from("catalogs")
        .select(
          "id, name, description, sku, product_id, product:products!catalogs_product_id_fkey(id, name, image_url, product_sizes(id, product_id, size_label, stock_qty, sort_order, cost, packing_cost)), size_map:catalog_size_map(id, catalog_size_label, product_size_id)",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((c: any) => ({
        ...c,
        product: c.product
          ? { ...c.product, product_sizes: (c.product.product_sizes ?? []).sort((a: ProductSize, b: ProductSize) => a.sort_order - b.sort_order) }
          : null,
        size_map: c.size_map ?? [],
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
      const { data, error } = await supabase
        .from("daily_orders")
        .select(
          "id, order_date, note, created_at, product:products(id,name,sku), catalog:catalogs(id,name,sku), daily_order_items(id, qty, product_size_id, product_sizes(size_label))",
        )
        .eq("order_date", date)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as any;
    },
  });

export type RestockRow = {
  id: string;
  restock_date: string;
  note: string | null;
  created_at: string;
  product: { id: string; name: string; sku: string | null };
  catalog: { id: string; name: string; sku: string | null } | null;
  restock_items: { id: string; qty: number; product_size_id: string; product_sizes: { size_label: string } }[];
};

export const restocksQuery = (date: string) =>
  queryOptions({
    queryKey: ["restocks", date],
    queryFn: async (): Promise<RestockRow[]> => {
      const { data, error } = await supabase
        .from("restocks")
        .select(
          "id, restock_date, note, created_at, product:products(id,name,sku), catalog:catalogs(id,name,sku), restock_items(id, qty, product_size_id, product_sizes(size_label))",
        )
        .eq("restock_date", date)
        .order("created_at", { ascending: false });
      if (error) throw error;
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
  product: { id: string; name: string; sku: string | null };
  catalog: { id: string; name: string; sku: string | null } | null;
  items: { qty: number; product_size_id: string; size_label: string; unitCost: number }[];
};

export const salesReportQuery = (range: ReportRange) =>
  queryOptions({
    queryKey: ["report", "sales", range.from, range.to],
    queryFn: async (): Promise<ReportEntryRow[]> => {
      const { data, error } = await supabase
        .from("daily_orders")
        .select(
          "id, order_date, note, created_at, product:products(id,name,sku), catalog:catalogs(id,name,sku), daily_order_items(qty, product_size_id, product_sizes(size_label, cost, packing_cost))",
        )
        .gte("order_date", range.from)
        .lte("order_date", range.to)
        .order("order_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        id: r.id, date: r.order_date, created_at: r.created_at, note: r.note,
        product: r.product, catalog: r.catalog,
        items: (r.daily_order_items ?? []).map((it: any) => ({
          qty: it.qty, product_size_id: it.product_size_id, size_label: it.product_sizes?.size_label ?? "?",
          unitCost: (it.product_sizes?.cost ?? 0) + (it.product_sizes?.packing_cost ?? 0),
        })),
      }));
    },
  });

export const restockReportQuery = (range: ReportRange) =>
  queryOptions({
    queryKey: ["report", "restocks", range.from, range.to],
    queryFn: async (): Promise<ReportEntryRow[]> => {
      const { data, error } = await supabase
        .from("restocks")
        .select(
          "id, restock_date, note, created_at, product:products(id,name,sku), catalog:catalogs(id,name,sku), restock_items(qty, product_size_id, product_sizes(size_label, cost, packing_cost))",
        )
        .gte("restock_date", range.from)
        .lte("restock_date", range.to)
        .order("restock_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        id: r.id, date: r.restock_date, created_at: r.created_at, note: r.note,
        product: r.product, catalog: r.catalog,
        items: (r.restock_items ?? []).map((it: any) => ({
          qty: it.qty, product_size_id: it.product_size_id, size_label: it.product_sizes?.size_label ?? "?",
          unitCost: (it.product_sizes?.cost ?? 0) + (it.product_sizes?.packing_cost ?? 0),
        })),
      }));
    },
  });

export type ProductionPlanItem = { id: string; product_size_id: string; qty: number; size_label: string };
export type ProductionPlanStatus = "planned" | "in_progress" | "delayed" | "completed" | "cancelled";
export type ProductionPlan = {
  id: string;
  product_id: string;
  status: ProductionPlanStatus;
  target_date: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  product: { id: string; name: string; image_url: string | null; production_lead_days: number | null; production_batch_qty: number | null } | null;
  items: ProductionPlanItem[];
};

export const productionPlansQuery = () =>
  queryOptions({
    queryKey: ["production_plans"],
    queryFn: async (): Promise<ProductionPlan[]> => {
      const { data, error } = await supabase
        .from("production_plans")
        .select(
          "id, product_id, status, target_date, note, created_at, updated_at, product:products(id, name, image_url, production_lead_days, production_batch_qty), items:production_plan_items(id, product_size_id, qty, product_sizes(size_label))",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((p: any) => ({
        ...p,
        items: (p.items ?? []).map((it: any) => ({ id: it.id, product_size_id: it.product_size_id, qty: it.qty, size_label: it.product_sizes?.size_label ?? "?" })),
      }));
    },
  });

// Units sold per product_size_id in the last `days` days — the demand signal the planning
// tab uses to estimate how fast each size is moving.
export const salesVelocityQuery = (days: number) =>
  queryOptions({
    queryKey: ["sales_velocity", days],
    staleTime: 60_000,
    queryFn: async (): Promise<Record<string, number>> => {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const cutoffStr = cutoff.toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("daily_order_items")
        .select("qty, product_size_id, daily_orders!inner(order_date)")
        .gte("daily_orders.order_date", cutoffStr);
      if (error) throw error;
      const totals: Record<string, number> = {};
      for (const r of (data ?? []) as any[]) totals[r.product_size_id] = (totals[r.product_size_id] ?? 0) + r.qty;
      return totals;
    },
  });
