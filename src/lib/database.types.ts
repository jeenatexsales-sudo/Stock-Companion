export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      inventory_events: {
        Row: { user_id: string; request_id: string; action: string; created_at: string; details: Json };
        Insert: never; Update: never; Relationships: [];
      };
      inventory_packed_orders: {
        Row: { user_id:string; sub_order:string; daily_order_id:string };
        Insert: never; Update: never; Relationships: [];
      };
      catalog_products: {
        Row: { catalog_id: string; product_id: string; user_id: string };
        Insert: { catalog_id: string; product_id: string; user_id: string };
        Update: { catalog_id?: string; product_id?: string; user_id?: string };
        Relationships: [];
      };
      catalog_size_map: {
        Row: {
          id: string; catalog_id: string; product_size_id: string; catalog_size_label: string;
          user_id: string; created_at: string;
        };
        Insert: {
          id?: string; catalog_id: string; product_size_id: string; catalog_size_label: string;
          user_id: string; created_at?: string;
        };
        Update: {
          id?: string; catalog_id?: string; product_size_id?: string; catalog_size_label?: string;
          user_id?: string; created_at?: string;
        };
        Relationships: [];
      };
      catalogs: {
        Row: {
          created_at: string; description: string | null; id: string; name: string;
          product_id: string | null; sku: string | null; user_id: string;
        };
        Insert: {
          created_at?: string; description?: string | null; id?: string; name: string;
          product_id?: string | null; sku?: string | null; user_id: string;
        };
        Update: {
          created_at?: string; description?: string | null; id?: string; name?: string;
          product_id?: string | null; sku?: string | null; user_id?: string;
        };
        Relationships: [];
      };
      daily_order_items: {
        Row: { unit_cost:number|null; cost_complete:boolean|null; daily_order_id: string; id: string; product_size_id: string; qty: number; user_id: string };
        Insert: { daily_order_id: string; id?: string; product_size_id: string; qty: number; user_id: string };
        Update: { daily_order_id?: string; id?: string; product_size_id?: string; qty?: number; user_id?: string };
        Relationships: [];
      };
      daily_orders: {
        Row: {
          catalog_id: string | null; created_at: string; id: string; note: string | null;
          order_date: string; product_id: string; user_id: string;
        };
        Insert: {
          catalog_id?: string | null; created_at?: string; id?: string; note?: string | null;
          order_date?: string; product_id: string; user_id: string;
        };
        Update: {
          catalog_id?: string | null; created_at?: string; id?: string; note?: string | null;
          order_date?: string; product_id?: string; user_id?: string;
        };
        Relationships: [];
      };
      meesho_order_imports: {
        Row: {
          id: string; user_id: string; sub_order_no: string; status: string; order_date: string | null;
          sku: string | null; size: string | null; product_name: string | null; catalog_id: string | null;
          qty: number | null; listed_price: number | null; discounted_price: number | null; packet_id: string | null;
          created_at: string; updated_at: string; source_exported_at: string | null;
        };
        Insert: {
          id?: string; user_id: string; sub_order_no: string; status: string; order_date?: string | null;
          sku?: string | null; size?: string | null; product_name?: string | null; catalog_id?: string | null;
          qty?: number | null; listed_price?: number | null; discounted_price?: number | null; packet_id?: string | null;
          created_at?: string; updated_at?: string; source_exported_at?: string | null;
        };
        Update: {
          id?: string; user_id?: string; sub_order_no?: string; status?: string; order_date?: string | null;
          sku?: string | null; size?: string | null; product_name?: string | null; catalog_id?: string | null;
          qty?: number | null; listed_price?: number | null; discounted_price?: number | null; packet_id?: string | null;
          created_at?: string; updated_at?: string; source_exported_at?: string | null;
        };
        Relationships: [];
      };
      meesho_return_imports: {
        Row: {
          id: string; user_id: string; suborder_number: string; order_number: string | null; sku: string | null;
          size: string | null; product_name: string | null; qty: number | null; type_of_return: string | null;
          sub_type: string | null; return_reason: string | null; detailed_return_reason: string | null;
          dispatch_date: string | null; return_created_date: string | null; delivered_date: string | null;
          expected_delivery_date: string | null; transit_status: string; courier_partner: string | null;
          awb_number: string | null; created_at: string; updated_at: string; source_exported_at: string | null;
        };
        Insert: {
          id?: string; user_id: string; suborder_number: string; order_number?: string | null; sku?: string | null;
          size?: string | null; product_name?: string | null; qty?: number | null; type_of_return?: string | null;
          sub_type?: string | null; return_reason?: string | null; detailed_return_reason?: string | null;
          dispatch_date?: string | null; return_created_date?: string | null; delivered_date?: string | null;
          expected_delivery_date?: string | null; transit_status: string; courier_partner?: string | null;
          awb_number?: string | null; created_at?: string; updated_at?: string; source_exported_at?: string | null;
        };
        Update: {
          id?: string; user_id?: string; suborder_number?: string; order_number?: string | null; sku?: string | null;
          size?: string | null; product_name?: string | null; qty?: number | null; type_of_return?: string | null;
          sub_type?: string | null; return_reason?: string | null; detailed_return_reason?: string | null;
          dispatch_date?: string | null; return_created_date?: string | null; delivered_date?: string | null;
          expected_delivery_date?: string | null; transit_status?: string; courier_partner?: string | null;
          awb_number?: string | null; created_at?: string; updated_at?: string; source_exported_at?: string | null;
        };
        Relationships: [];
      };
      product_sizes: {
        Row: { previous_unit_cost: number|null;
          cost: number; created_at: string; id: string; packing_cost: number; product_id: string;
          size_label: string; sort_order: number; stock_qty: number; uploaded_qty: number; opening_qty: number; user_id: string;
        };
        Insert: {
          cost?: number; created_at?: string; id?: string; packing_cost?: number; product_id: string;
          size_label: string; sort_order?: number; stock_qty?: number; user_id: string;
        };
        Update: {
          cost?: number; created_at?: string; id?: string; packing_cost?: number; product_id?: string;
          size_label?: string; sort_order?: number; stock_qty?: number; user_id?: string;
        };
        Relationships: [];
      };
      production_plan_items: {
        Row: { produced_qty: number|null; id: string; plan_id: string; product_size_id: string; qty: number; user_id: string };
        Insert: { id?: string; plan_id: string; product_size_id: string; qty: number; user_id: string };
        Update: { id?: string; plan_id?: string; product_size_id?: string; qty?: number; user_id?: string };
        Relationships: [];
      };
      production_plans: {
        Row: {
          created_at: string; id: string; lot_no: string | null; note: string | null; product_id: string; status: string;
          target_date: string | null; updated_at: string; user_id: string;
        };
        Insert: {
          created_at?: string; id?: string; lot_no?: string | null; note?: string | null; product_id: string; status?: string;
          target_date?: string | null; updated_at?: string; user_id: string;
        };
        Update: {
          created_at?: string; id?: string; lot_no?: string | null; note?: string | null; product_id?: string; status?: string;
          target_date?: string | null; updated_at?: string; user_id?: string;
        };
        Relationships: [];
      };
      products: {
        Row: { archived_at: string|null;
          created_at: string; id: string; image_url: string | null; name: string; production_batch_qty: number | null;
          production_lead_days: number | null; sku: string | null; updated_at: string; user_id: string;
        };
        Insert: {
          created_at?: string; id?: string; image_url?: string | null; name: string; production_batch_qty?: number | null;
          production_lead_days?: number | null; sku?: string | null; updated_at?: string; user_id: string;
        };
        Update: { archived_at?:string|null;
          created_at?: string; id?: string; image_url?: string | null; name?: string; production_batch_qty?: number | null;
          production_lead_days?: number | null; sku?: string | null; updated_at?: string; user_id?: string;
        };
        Relationships: [];
      };
      restock_items: {
        Row: { unit_cost:number|null; cost_complete:boolean|null; id: string; product_size_id: string; qty: number; restock_id: string; user_id: string };
        Insert: { id?: string; product_size_id: string; qty: number; restock_id: string; user_id: string };
        Update: { id?: string; product_size_id?: string; qty?: number; restock_id?: string; user_id?: string };
        Relationships: [];
      };
      restocks: {
        Row: { review_pending:boolean|null; verified_by:string|null; source_ref:string|null; external_confirmed:boolean|null;
          catalog_id: string | null; created_at: string; id: string; lot_no: string | null; note: string | null;
          product_id: string; reason: string | null; restock_date: string; user_id: string;
        };
        Insert: {
          catalog_id?: string | null; created_at?: string; id?: string; lot_no?: string | null; note?: string | null;
          product_id: string; reason?: string | null; restock_date?: string; user_id: string;
        };
        Update: {
          catalog_id?: string | null; created_at?: string; id?: string; lot_no?: string | null; note?: string | null;
          product_id?: string; reason?: string | null; restock_date?: string; user_id?: string;
        };
        Relationships: [];
      };
      sku_usage: {
        Row: { last_used_at: string; product_id: string; use_count: number; user_id: string };
        Insert: { last_used_at?: string; product_id: string; use_count?: number; user_id: string };
        Update: { last_used_at?: string; product_id?: string; use_count?: number; user_id?: string };
        Relationships: [];
      };
      undo_log: {
        Row: {
          action_type: string; created_at: string; description: string | null; id: string;
          payload: Json; undone_at: string | null; user_id: string;
        };
        Insert: {
          action_type: string; created_at?: string; description?: string | null; id?: string;
          payload: Json; undone_at?: string | null; user_id: string;
        };
        Update: {
          action_type?: string; created_at?: string; description?: string | null; id?: string;
          payload?: Json; undone_at?: string | null; user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      inventory_checkpoint: { Args:Record<never,never>; Returns:Json };
      save_stock_product: { Args:{p_product:string|null;p_version:string|null;p_fields:Json;p_sizes:Json;p_expected:Json};Returns:string };
      stock_command: { Args:{ p_request:string; p_action:string; p_data:Json }; Returns:undefined };
      sc_import_info: { Args: Record<never,never>; Returns: Json };
      sc_return_summary: { Args: {p_from:string|null;p_to:string|null;p_skus:string[];p_sizes:string[]}; Returns: Json };
      sc_demand_summary: { Args: {p_today:string;p_include_last:boolean}; Returns: Json };
      sc_order_stage: { Args: {p_status:string}; Returns: number };
      sc_import_batch: { Args: {p_kind:string;p_rows:Json;p_owner:string}; Returns: Json };
      inventory_post: {
        Args: { p_request:string; p_kind:string; p_date:string; p_note:string|null; p_groups:Json; p_reason:string|null; p_lot:string|null };
        Returns: undefined;
      };
      inventory_revert: { Args: { p_kind:string; p_id:string }; Returns: undefined };
      post_product_restock: {
        Args: { p_request:string; p_product:string; p_date:string; p_items:Json; p_reason:string; p_lot:string|null; p_note:string|null };
        Returns: undefined;
      };
      inventory_transfer: {
        Args: { p_request:string; p_product:string; p_action:string; p_items:Json; p_note:string|null };
        Returns: undefined;
      };
      inventory_save_catalog: {
        Args: { p_id:string|null; p_expected:Json; p_catalog:Json; p_links:Json };
        Returns: string;
      };
      apply_daily_order: {
        Args: { p_catalog_id: string; p_items: Json; p_note: string; p_order_date: string };
        Returns: string;
      };
      apply_restock: {
        Args: {
          p_catalog_id: string; p_items: Json; p_note: string; p_restock_date: string;
          p_reason?: string | null; p_lot_no?: string | null;
        };
        Returns: string;
      };
      revert_daily_order: { Args: { p_order_id: string }; Returns: undefined };
      revert_restock: { Args: { p_restock_id: string }; Returns: undefined };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
