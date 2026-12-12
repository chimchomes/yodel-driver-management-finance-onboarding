import { useState } from "react";
import { useLocation } from "react-router-dom";
import Sidebar from "./Sidebar";
import HeaderBar from "./HeaderBar";
import LegalFooter from "./LegalFooter";
import { cn } from "@/lib/utils";

interface AppLayoutProps {
  children: React.ReactNode;
}

const AppLayout = ({ children }: AppLayoutProps) => {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  
  const noLayoutPages = [
    "/",
    "/login",
    "/subscribe",
    "/subscribe/success",
    "/onboarding",
    "/onboarding-login",
    "/create-account",
    "/verify-onboarding-email",
    "/forgot-password",
    "/reset-password",
    "/data-request",
    "/data-request/form",
    "/privacy-policy",
    "/terms-of-service",
    "/cookie-policy",
  ];
  
  const shouldShowLayout = !noLayoutPages.includes(location.pathname);

  if (!shouldShowLayout) {
    return (
      <div className="flex min-h-screen min-w-0 w-full flex-col">
        <div className="min-w-0 flex-1">{children}</div>
        <LegalFooter />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-screen min-w-0 w-full max-w-[100vw] overflow-x-hidden bg-background",
        sidebarOpen && "overflow-hidden max-h-screen lg:overflow-x-hidden lg:max-h-none"
      )}
    >
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex min-w-0 w-full flex-1 flex-col lg:ml-[min(16rem,40vw)]">
        <HeaderBar onToggleSidebar={() => setSidebarOpen((prev) => !prev)} />
        <main className="relative min-w-0 flex-1 overflow-x-hidden">
          <div className="pointer-events-none absolute inset-0 hex-pattern"></div>
          <div className="relative z-10 min-w-0 w-full max-w-full overflow-x-auto">
            {children}
          </div>
        </main>
        <LegalFooter />
      </div>
    </div>
  );
};

export default AppLayout;
