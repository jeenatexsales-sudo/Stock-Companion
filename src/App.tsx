import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { AppShell } from "@/components/AppShell";
import Landing from "@/pages/Landing";
import AuthPage from "@/pages/Auth";
import OrdersPage from "@/pages/orders/OrdersPage";
import RestockPage from "@/pages/restock/RestockPage";
import InventoryPage from "@/pages/inventory/InventoryPage";
import ReportsPage from "@/pages/reports/ReportsPage";
import LabelsPage from "@/pages/labels/LabelsPage";
import ProductionPlanningPage from "@/pages/planning/ProductionPlanningPage";
import DemandPage from "@/pages/demand/DemandPage";
import ReturnsPage from "@/pages/returns/ReturnsPage";
import { Package } from "lucide-react";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="grid min-h-svh place-items-center bg-background">
        <div className="grid h-12 w-12 animate-pulse place-items-center rounded-2xl bg-primary/15 text-primary">
          <Package className="h-5 w-5" />
        </div>
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;
  return <AppShell>{children}</AppShell>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/orders" element={<ProtectedLayout><OrdersPage /></ProtectedLayout>} />
          <Route path="/restock" element={<ProtectedLayout><RestockPage /></ProtectedLayout>} />
          <Route path="/inventory" element={<ProtectedLayout><InventoryPage /></ProtectedLayout>} />
          <Route path="/reports" element={<ProtectedLayout><ReportsPage /></ProtectedLayout>} />
          <Route path="/labels" element={<AppShell><LabelsPage /></AppShell>} />
          <Route path="/planning" element={<ProtectedLayout><ProductionPlanningPage /></ProtectedLayout>} />
          <Route path="/demand" element={<ProtectedLayout><DemandPage /></ProtectedLayout>} />
          <Route path="/returns" element={<ProtectedLayout><ReturnsPage /></ProtectedLayout>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-center" richColors closeButton />
    </QueryClientProvider>
  );
}
