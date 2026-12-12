import { Link, useLocation } from "react-router-dom";
import { 
  Shield, 
  DollarSign, 
  Users, 
  Mail,
  Home,
  FileText,
  User,
  BarChart3,
  Receipt,
  Building2,
  LayoutDashboard,
  Scale
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";

interface NavItem {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
  roles?: string[];
}

interface SidebarProps {
  open?: boolean;
  onClose?: () => void;
}

const Sidebar = ({ open, onClose }: SidebarProps) => {
  const location = useLocation();
  const [userRoles, setUserRoles] = useState<string[]>([]);
  const { tenant, isMasterAdmin } = useTenant();

  useEffect(() => {
    const fetchUserRoles = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: roles } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id);

      if (roles) {
        setUserRoles(roles.map(r => r.role));
      }
    };

    fetchUserRoles();
  }, []);

  const masterAdminNavItems: NavItem[] = [
    {
      title: "Dashboard",
      icon: LayoutDashboard,
      href: "/masteradmin"
    },
    {
      title: "Tenants",
      icon: Building2,
      href: "/masteradmin/tenants"
    }
  ];

  const navItems: NavItem[] = [
    {
      title: "Admin",
      icon: Shield,
      href: "/admin",
      roles: ["admin"]
    },
    {
      title: "Finance",
      icon: DollarSign,
      href: "/finance",
      roles: ["admin", "finance"]
    },
    {
      title: "Expenses",
      icon: Receipt,
      href: "/finance/expenses",
      roles: ["admin", "finance"]
    },
    {
      title: "Insights",
      icon: BarChart3,
      href: "/finance/insights",
      roles: ["admin", "finance"]
    },
    {
      title: "HR",
      icon: Users,
      href: "/hr",
      roles: ["admin", "hr"]
    },
    {
      title: "Data Requests",
      icon: Scale,
      href: "/data-requests",
      roles: ["admin"]
    },
    {
      title: "Subscription",
      icon: DollarSign,
      href: "/subscription",
      roles: ["admin"]
    },
    {
      title: "Messages",
      icon: Mail,
      href: "/inbox"
    }
  ];

  const driverNavItems: NavItem[] = [
    {
      title: "Dashboard",
      icon: Home,
      href: "/dashboard"
    },
    {
      title: "Payslips",
      icon: FileText,
      href: "/payslips"
    },
    {
      title: "Profile",
      icon: User,
      href: "/profile"
    },
    {
      title: "Messages",
      icon: Mail,
      href: "/inbox"
    }
  ];

  const isMasterAdminRoute = location.pathname.startsWith("/masteradmin");

  let items: NavItem[];
  if (isMasterAdmin && isMasterAdminRoute) {
    items = masterAdminNavItems;
  } else {
    const isDriver = userRoles.includes("driver");
    items = isDriver ? driverNavItems : navItems.filter(item => 
      !item.roles || item.roles.some(role => userRoles.includes(role))
    );
  }

  const portalName = isMasterAdmin && isMasterAdminRoute
    ? "Master Admin"
    : tenant?.company_name?.trim() || "DSP Portal";

  return (
    <>
      {/* Backdrop below lg — drawer mode also covers zoomed “tablet” CSS widths */}
      {open && (
        <div
          className="fixed inset-0 bg-black z-[60] lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={cn(
          "fixed left-0 top-0 flex h-[100dvh] max-h-screen w-[min(16rem,85vw)] max-w-full flex-col border-r border-sidebar-border transition-transform duration-300 ease-in-out",
          "lg:translate-x-0 lg:z-30 lg:w-[min(16rem,40vw)]",
          open
            ? "translate-x-0 z-[70] shadow-[4px_0_24px_rgba(0,0,0,0.7)]"
            : "-translate-x-full pointer-events-none lg:pointer-events-auto lg:translate-x-0"
        )}
        style={{ backgroundColor: 'hsl(222, 47%, 5%)' }}
      >
        <div className="min-w-0 border-b border-sidebar-border p-4">
          <Link
            to={isMasterAdmin && isMasterAdminRoute ? "/masteradmin" : "/"}
            className="block break-words text-lg font-bold leading-snug text-sidebar-foreground"
          >
            {portalName}
          </Link>
        </div>
        
        <nav className="min-h-0 flex-1 space-y-1 overflow-x-hidden overflow-y-auto p-4">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.href || 
                            location.pathname.startsWith(item.href + "/");
            
            return (
              <Link
                key={item.href}
                to={item.href}
                onClick={onClose}
                className={cn(
                  "flex min-w-0 items-center gap-3 rounded-lg px-3 py-2.5 text-base font-semibold transition-all duration-200",
                  isActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-modern"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="min-w-0 break-words leading-snug">{item.title}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
    </>
  );
};

export default Sidebar;
