import React from "react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { TenantProvider } from "@/contexts/TenantContext";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
import FinanceDashboard from "./pages/FinanceDashboard";
import FinanceReports from "./pages/FinanceReports";
import FinancePayRates from "./pages/FinancePayRates";
import FinanceInvoiceUpload from "./pages/FinanceInvoiceUpload";
import FinanceInvoices from "./pages/FinanceInvoices";
import FinancePayslips from "./pages/FinancePayslips";
import FinancePayslipDetail from "./pages/FinancePayslipDetail";
import FinanceAdjustmentsReview from "./pages/FinanceAdjustmentsReview";
import FinanceInsights from "./pages/FinanceInsights";
import FinanceExpenses from "./pages/FinanceExpenses";
import FinanceSettings from "./pages/FinanceSettings";
import DriverPayslips from "./pages/DriverPayslips";
import HRDashboard from "./pages/HRDashboard";
import AdminDashboard from "./pages/AdminDashboard";
import AdminSelector from "./pages/AdminSelector";
import Onboarding from "./pages/Onboarding";
import NotFound from "./pages/NotFound";
import OnboardingLogin from "./pages/OnboardingLogin";
import CreateOnboardingAccount from "./pages/CreateOnboardingAccount";
import VerifyOnboardingEmail from "./pages/VerifyOnboardingEmail";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import ProfileScreen from "./pages/ProfileScreen";
import Inbox from "./pages/Inbox";
import AdminMessages from "./pages/AdminMessages";
import DriverIncidents from "./pages/DriverIncidents";
import AppLayout from "@/components/AppLayout";
import MasterAdminDashboard from "./pages/masteradmin/MasterAdminDashboard";
import TenantList from "./pages/masteradmin/TenantList";
import CreateTenant from "./pages/masteradmin/CreateTenant";
import TenantDetail from "./pages/masteradmin/TenantDetail";
import DataRequestGate from "./pages/DataRequestGate";
import DataRequest from "./pages/DataRequest";
import DataRequestsAdmin from "./pages/DataRequestsAdmin";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import TermsOfService from "./pages/TermsOfService";
import CookiePolicy from "./pages/CookiePolicy";
import Subscribe from "./pages/Subscribe";
import SubscribeSuccess from "./pages/SubscribeSuccess";
import Subscription from "./pages/Subscription";


const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TenantProvider>
      <TooltipProvider>
        <Toaster />
        <BrowserRouter>
          <AppLayout>
            <Routes>
            <Route path="/" element={<Login />} />
            <Route path="/login" element={<Login />} />
            <Route path="/subscribe" element={<Subscribe />} />
            <Route path="/subscribe/success" element={<SubscribeSuccess />} />
            <Route path="/subscription" element={<Subscription />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/onboarding-login" element={<OnboardingLogin />} />
            <Route path="/create-account" element={<CreateOnboardingAccount />} />
            <Route path="/verify-onboarding-email" element={<VerifyOnboardingEmail />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/terms-of-service" element={<TermsOfService />} />
            <Route path="/cookie-policy" element={<CookiePolicy />} />
            <Route path="/data-request" element={<DataRequestGate />} />
            <Route path="/data-request/form" element={<DataRequest />} />
            <Route path="/data-requests" element={<DataRequestsAdmin />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/my-incidents" element={<DriverIncidents />} />
            <Route path="/payslips" element={<DriverPayslips />} />
            <Route path="/payslips/:id" element={<FinancePayslipDetail />} />
            <Route path="/profile" element={<ProfileScreen />} />
            <Route path="/finance" element={<FinanceDashboard />} />
            <Route path="/finance/reports" element={<FinanceReports />} />
            <Route path="/finance/pay-rates" element={<FinancePayRates />} />
            <Route path="/finance/invoices/upload" element={<FinanceInvoiceUpload />} />
            <Route path="/finance/invoices" element={<FinanceInvoices />} />
            <Route path="/finance/payslips" element={<FinancePayslips />} />
            <Route path="/finance/payslips/:id" element={<FinancePayslipDetail />} />
            <Route path="/finance/adjustments" element={<FinanceAdjustmentsReview />} />
            <Route path="/finance/insights" element={<FinanceInsights />} />
            <Route path="/finance/expenses" element={<FinanceExpenses />} />
            <Route path="/finance/settings" element={<FinanceSettings />} />
            <Route path="/hr" element={<HRDashboard />} />
            <Route path="/admin" element={<AdminSelector />} />
            <Route path="/admin/control-panel" element={<AdminDashboard />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/admin/messages" element={<AdminMessages />} />
            {/* Master Admin Routes */}
            <Route path="/masteradmin" element={<MasterAdminDashboard />} />
            <Route path="/masteradmin/tenants" element={<TenantList />} />
            <Route path="/masteradmin/tenants/new" element={<CreateTenant />} />
            <Route path="/masteradmin/tenants/:id" element={<TenantDetail />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </AppLayout>
        </BrowserRouter>
      </TooltipProvider>
    </TenantProvider>
  </QueryClientProvider>
);

export default App;
