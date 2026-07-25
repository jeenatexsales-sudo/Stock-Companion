export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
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
        Row: { daily_order_id: string; id: string; product_size_id: string; qty: number; user_id: string };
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
      product_sizes: {
        Row: {
          cost: number; created_at: string; id: string; packing_cost: number; product_id: string;
          size_label: string; sort_order: number; stock_qty: number; user_id: string;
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
        Row: { id: string; plan_id: string; product_size_id: string; qty: number; user_id: string };
        Insert: { id?: string; plan_id: string; product_size_id: string; qty: number; user_id: string };
        Update: { id?: string; plan_id?: string; product_size_id?: string; qty?: number; user_id?: string };
        Relationships: [];
      };
      production_plans: {
        Row: {
          created_at: string; id: string; note: string | null; product_id: string; status: string;
          target_date: string | null; updated_at: string; user_id: string;
        };
        Insert: {
          created_at?: string; id?: string; note?: string | null; product_id: string; status?: string;
          target_date?: string | null; updated_at?: string; user_id: string;
        };
        Update: {
          created_at?: string; id?: string; note?: string | null; product_id?: string; status?: string;
          target_date?: string | null; updated_at?: string; user_id?: string;
        };
        Relationships: [];
      };
      products: {
        Row: {
          created_at: string; id: string; image_url: string | null; name: string; production_batch_qty: number | null;
          production_lead_days: number | null; sku: string | null; updated_at: string; user_id: string;
        };
        Insert: {
          created_at?: string; id?: string; image_url?: string | null; name: string; production_batch_qty?: number | null;
          production_lead_days?: number | null; sku?: string | null; updated_at?: string; user_id: string;
        };
        Update: {
          created_at?: string; id?: string; image_url?: string | null; name?: string; production_batch_qty?: number | null;
          production_lead_days?: number | null; sku?: string | null; updated_at?: string; user_id?: string;
        };
        Relationships: [];
      };
      restock_items: {
        Row: { id: string; product_size_id: string; qty: number; restock_id: string; user_id: string };
        Insert: { id?: string; product_size_id: string; qty: number; restock_id: string; user_id: string };
        Update: { id?: string; product_size_id?: string; qty?: number; restock_id?: string; user_id?: string };
        Relationships: [];
      };
      restocks: {
        Row: {
          catalog_id: string | null; created_at: string; id: string; note: string | null;
          product_id: string; restock_date: string; user_id: string;
        };
        Insert: {
          catalog_id?: string | null; created_at?: string; id?: string; note?: string | null;
          product_id: string; restock_date?: string; user_id: string;
        };
        Update: {
          catalog_id?: string | null; created_at?: string; id?: string; note?: string | null;
          product_id?: string; restock_date?: string; user_id?: string;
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
      apply_daily_order: {
        Args: { p_catalog_id: string; p_items: Json; p_note: string; p_order_date: string };
        Returns: string;
      };
      apply_restock: {
        Args: { p_catalog_id: string; p_items: Json; p_note: string; p_restock_date: string };
        Returns: string;
      };
      revert_daily_order: { Args: { p_order_id: string }; Returns: undefined };
      revert_restock: { Args: { p_restock_id: string }; Returns: undefined };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
