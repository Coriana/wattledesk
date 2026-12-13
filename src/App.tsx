import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { PermissionProvider } from "@/contexts/PermissionContext";
import { BrandingProvider } from "@/contexts/BrandingContext";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import ProtectedRoute from "@/components/ProtectedRoute";
import Account from "@/pages/Account";
import NotFound from "@/pages/NotFound";

const AppLayout = lazy(() => import('@/components/layout/AppLayout'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Clients = lazy(() => import('@/pages/Clients'));
const ClientDetail = lazy(() => import('@/pages/ClientDetail'));
const Contacts = lazy(() => import('@/pages/Contacts'));
const ContactDetail = lazy(() => import('@/pages/ContactDetail'));
const Jobs = lazy(() => import('@/pages/Jobs'));
const JobDetail = lazy(() => import('@/pages/JobDetail'));
const Invoices = lazy(() => import('@/pages/Invoices'));
const InvoiceDetail = lazy(() => import('@/pages/InvoiceDetail'));
const Payments = lazy(() => import('@/pages/Payments'));
const Inventory = lazy(() => import('@/pages/Inventory'));
const InventoryDetail = lazy(() => import('@/pages/InventoryDetail'));
const Assets = lazy(() => import('@/pages/Assets'));
const AssetDetail = lazy(() => import('@/pages/AssetDetail'));
const Issues = lazy(() => import('@/pages/Issues'));
const IssueDetail = lazy(() => import('@/pages/IssueDetail'));
const Vendors = lazy(() => import('@/pages/Vendors'));
const NewVendor = lazy(() => import('@/pages/NewVendor'));
const VendorDetail = lazy(() => import('@/pages/VendorDetail'));
const Reports = lazy(() => import('@/pages/Reports'));
const Settings = lazy(() => import('@/pages/Settings'));
const Team = lazy(() => import('@/pages/Team'));
const TeamMemberDetail = lazy(() => import('@/pages/TeamMemberDetail'));
const Roles = lazy(() => import('@/pages/Roles'));
const ApiKeys = lazy(() => import('@/pages/ApiKeys'));
const Banking = lazy(() => import('@/pages/Banking'));
const BankAccountDetail = lazy(() => import('@/pages/BankAccountDetail'));
const KnowledgeBase = lazy(() => import('@/pages/KnowledgeBase'));
const KBArticleDetail = lazy(() => import('@/pages/KBArticleDetail'));
const Locations = lazy(() => import('@/pages/Locations'));
const LocationDetail = lazy(() => import('@/pages/LocationDetail'));
const Docs = lazy(() => import('@/pages/Docs'));
const ActivityLog = lazy(() => import('@/pages/ActivityLog'));

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <TooltipProvider delayDuration={300}>
        <AuthProvider>
          <PermissionProvider>
            <BrandingProvider>
              <Toaster />
              <Sonner />
              <ConfirmProvider>
                <BrowserRouter>
                  <Suspense fallback={<p role="status" className="p-6 text-muted-foreground">Opening workspace…</p>}>
                    <AppRoutes />
                  </Suspense>
                </BrowserRouter>
              </ConfirmProvider>
            </BrandingProvider>
          </PermissionProvider>
        </AuthProvider>
      </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Account key="login" mode="login" />} />
      <Route path="/signup" element={<Account key="invite" mode="invite" />} />
      <Route path="/forgot-password" element={<Account key="recover" mode="recover" />} />
      <Route path="/reset-password" element={<Account key="reset" mode="reset" />} />
      <Route path="/" element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="contacts" element={<Contacts />} />
        <Route path="contacts/:id" element={<ContactDetail />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="jobs/:id" element={<JobDetail />} />
        <Route path="invoices" element={<Invoices />} />
        <Route path="invoices/:id" element={<InvoiceDetail />} />
        <Route path="payments" element={<Payments />} />
        <Route path="banking" element={<Banking />} />
        <Route path="banking/:id" element={<BankAccountDetail />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="inventory/:id" element={<InventoryDetail />} />
        <Route path="assets" element={<Assets />} />
        <Route path="assets/:id" element={<AssetDetail />} />
        <Route path="issues" element={<Issues />} />
        <Route path="issues/:id" element={<IssueDetail />} />
        <Route path="vendors" element={<Vendors />} />
        <Route path="vendors/new" element={<NewVendor />} />
        <Route path="vendors/:id" element={<VendorDetail />} />
        <Route path="reports" element={<Reports />} />
        <Route path="team" element={<Team />} />
        <Route path="team/:id" element={<TeamMemberDetail />} />
        <Route path="roles" element={<Roles />} />
        <Route path="api-keys" element={<ApiKeys />} />
        <Route path="settings" element={<Settings />} />
        <Route path="knowledge-base" element={<KnowledgeBase />} />
        <Route path="knowledge-base/:id" element={<KBArticleDetail />} />
        <Route path="locations" element={<Locations />} />
        <Route path="locations/:id" element={<LocationDetail />} />
        <Route path="docs" element={<Docs />} />
        <Route path="activity-log" element={<ActivityLog />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

export default App;
