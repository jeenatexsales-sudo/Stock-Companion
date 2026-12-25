import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useAuth } from "./use-auth";
import { demandSummaryQuery } from "@/lib/analyticsQueries";
import { productsQuery, catalogsQuery, lotReconciliationQuery } from "@/lib/queries";
import { forecastDemand } from "@/lib/demand";
import { stockAdvice } from "@/lib/stockReview";

export function useStockAdvice(today:string,safety=3){
  const {user}=useAuth();
  const orders=useQuery(demandSummaryQuery(user?.id,today,false));
  const products=useQuery(productsQuery());
  const catalogs=useQuery(catalogsQuery());
  const lots=useQuery(lotReconciliationQuery());
  const report=useMemo(()=>forecastDemand(orders.data??[],products.data??[],catalogs.data??[],today),
    [orders.data,products.data,catalogs.data,today]);
  const error=[orders,products,catalogs,lots].some(q=>q.isError);
  const pending=[orders,products,catalogs,lots].some(q=>q.isPending);
  const rows=useMemo(()=>error||pending?[]:stockAdvice(products.data??[],report,lots.data??[],today,safety),
    [products.data,report,lots.data,today,safety,error,pending]);
  return {error,pending,report,rows};
}
