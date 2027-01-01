import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  FolderTree,
  Boxes,
  ShoppingBag,
  Users,
  Truck,
  ClipboardList,
  IndianRupee,
  Receipt,
  Ticket,
  BarChart3,
  UserCog,
  Globe,
  Building2,
  Mail,
  Megaphone,
  LogOut,
  Search,
  Bell,
  Menu,
  X,
  Plus,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Store,
  LifeBuoy,
  MapPin,
  ShoppingCart,
  Layers,
  Activity,
  ExternalLink,
  TrendingUp,
  AlertTriangle,
  Check,
  CheckCheck,
  Clock,
  Trash2,
  Plug,
  Snowflake,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';
import { getClarityDashboardUrl } from '../services/analytics/clarity';
import AdminQuickNotesPopover from './admin/AdminQuickNotesPopover';

interface AdminNavItem {
  to: string;
  label: string;
  icon: any;
  perm?: string;
  superAdminOnly?: boolean;
}

const NAV_ITEMS: AdminNavItem[] = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard' },
  { to: '/admin/orders', label: 'Orders', icon: ShoppingBag, perm: 'orders' },
  { to: '/admin/order-locations', label: 'Most Ordered State & City', icon: MapPin, perm: 'orders' },
  { to: '/admin/products', label: 'Products', icon: Package, perm: 'products' },
  { to: '/admin/categories', label: 'Categories', icon: FolderTree, perm: 'categories' },
  { to: '/admin/inventory', label: 'Inventory', icon: Boxes, perm: 'inventory' },
  { to: '/admin/customers', label: 'Customers', icon: Users, perm: 'customers' },
  { to: '/admin/abandoned-carts', label: 'Abandoned Carts', icon: ShoppingCart, perm: 'customers' },
  { to: '/admin/customer-segments', label: 'Customer Segments', icon: Layers, perm: 'customers' },
  { to: '/admin/suppliers', label: 'Suppliers', icon: Truck, perm: 'suppliers' },
  { to: '/admin/purchases', label: 'Purchases', icon: ClipboardList, perm: 'purchases' },
  { to: '/admin/sales', label: 'Sales & Revenue', icon: IndianRupee, perm: 'sales' },
  { to: '/admin/product-performance', label: 'Product Performance', icon: TrendingUp, perm: 'sales' },
  { to: '/admin/expenses', label: 'Expenses', icon: Receipt, perm: 'expenses' },
  { to: '/admin/operational-product-expenses', label: 'Operational Product Expences', icon: AlertTriangle, perm: 'expenses' },
  { to: '/admin/coupons', label: 'Coupons & Discounts', icon: Ticket, perm: 'coupons' },
  { to: '/admin/marketing', label: 'Marketing', icon: Megaphone, perm: 'marketing' },
  { to: '/admin/communications', label: 'Communications', icon: Mail, perm: 'communications' },
  { to: '/admin/support', label: 'Customer Service', icon: LifeBuoy, perm: 'support' },
  { to: '/admin/reports', label: 'Reports & Analytics', icon: BarChart3, perm: 'reports' },
  { to: '/admin/staff', label: 'Staff Management', icon: UserCog, superAdminOnly: true },
  { to: '/admin/settings/website', label: 'Website Settings', icon: Globe, perm: 'settings' },
  { to: '/admin/settings/business', label: 'Business Settings', icon: Building2, perm: 'settings' },
  { to: '/admin/connected-apps', label: 'Connected Apps & Credits', icon: Plug, perm: 'settings' },
];

export default function AdminLayout({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, publicSettings, refreshPublicSettings } = useAuth();
  const [togglingTheme, setTogglingTheme] = useState<'christmas' | 'new_year_2027' | null>(null);

  const canSwitchTheme =
    user?.adminRole === 'super_admin' ||
    (Array.isArray(user?.permissions) && user.permissions.includes('settings'));
  const isChristmasActive = publicSettings?.website?.seasonalTheme === 'christmas';
  const isNewYear2027Active = publicSettings?.website?.seasonalTheme === 'new_year_2027';

  const handleToggleSeasonalTheme = async (target: 'christmas' | 'new_year_2027' = 'christmas') => {
    if (togglingTheme) return;
    const isCurrentlyTarget = publicSettings?.website?.seasonalTheme === target;
    const nextTheme: 'normal' | 'christmas' | 'new_year_2027' = isCurrentlyTarget ? 'normal' : target;
    setTogglingTheme(target);
    try {
      await apiRequest('/api/admin/settings/website', {
        method: 'PUT',
        body: { seasonalTheme: nextTheme },
      });
      await refreshPublicSettings();
    } catch {
      // swallow silently; Admin Website Settings page surfaces full error feedback
    } finally {
      setTogglingTheme(null);
    }
  };

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [inventoryMenuOpen, setInventoryMenuOpen] = useState(() =>
    location.pathname.startsWith('/admin/inventory')
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');
  const [clearingNotifs, setClearingNotifs] = useState(false);
  const [stockAlerts, setStockAlerts] = useState<{
    outOfStockCount: number;
    lowStockCount: number;
    nonSuratOutOfStockCount?: number;
    outOfStockItems: Array<{ id: string; name: string; unit?: string; stock?: number }>;
    clearedAt?: string | null;
  } | null>(null);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{
        notifications: any[];
        unreadCount: number;
        stockAlerts?: {
          outOfStockCount: number;
          lowStockCount: number;
          nonSuratOutOfStockCount?: number;
          outOfStockItems: Array<{ id: string; name: string; unit?: string; stock?: number }>;
          clearedAt?: string | null;
        };
      }>('/api/admin/notifications');
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
      setStockAlerts(res.stockAlerts || null);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadNotifications();
    if (location.pathname.startsWith('/admin/inventory')) {
      setInventoryMenuOpen(true);
    }
  }, [location.pathname]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest(`/api/admin/search?q=${encodeURIComponent(q)}`)
        .then(setSearchResults)
        .catch(() => setSearchResults(null));
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/admin/notifications/read', { method: 'POST', body: {} });
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      setUnreadCount(0);
      await loadNotifications();
    } catch {
      // non-fatal notification action
    }
  };

  const handleMarkOneRead = async (id: string) => {
    try {
      await apiRequest('/api/admin/notifications/read', { method: 'POST', body: { id } });
      setNotifications(prev => prev.map(n => (n.id === id ? { ...n, isRead: true } : n)));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch {
      // ignore
    }
  };

  const handleClearAllNotifications = async () => {
    setClearingNotifs(true);
    try {
      const res = await apiRequest<{ clearedAt?: string }>('/api/admin/notifications', { method: 'DELETE' });
      setNotifications([]);
      setUnreadCount(0);
      setStockAlerts(prev => (prev ? { ...prev, clearedAt: res.clearedAt || new Date().toISOString() } : prev));
    } catch {
      // ignore
    } finally {
      setClearingNotifs(false);
    }
  };

  const formatNotifTime = (iso?: string) => {
    if (!iso) return '';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    const diffMs = Date.now() - dt.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  };

  const resolveNotificationLink = (n: any): string | null => {
    const et = String(n?.entityType || '').toLowerCase();
    const t = String(n?.type || '').toLowerCase();
    if (t.includes('non_surat') || et === 'non_surat_request') return '/admin/inventory/non-surat-requests';
    if (et === 'procurement' || t.includes('procurement')) return '/admin/inventory/procurement';
    if (et === 'non_surat_inventory') return '/admin/inventory/non-surat';
    if (et === 'inventory' || t.includes('stock')) return '/admin/products';
    if (et === 'purchase' || t.includes('supplier')) return '/admin/purchases';
    if (et === 'order' || t.includes('order')) return '/admin/orders';
    if (et === 'support' || et === 'ticket' || t.includes('support')) return '/admin/support';
    return null;
  };

  const displayedNotifications =
    notifFilter === 'unread' ? notifications.filter(n => !n.isRead) : notifications;

  const hasStockBanner = Boolean(
    stockAlerts &&
      !stockAlerts.clearedAt &&
      (stockAlerts.outOfStockCount > 0 || stockAlerts.lowStockCount > 0 || (stockAlerts.nonSuratOutOfStockCount || 0) > 0)
  );

  const handleLogout = async () => {
    await logout();
    navigate('/admin/login');
  };

  const canSee = (item: AdminNavItem) => {
    if (!user) return false;
    if (!user.adminRole || user.adminRole === 'super_admin') return true;
    if (item.superAdminOnly) return false;
    if (!item.perm) return true;
    return (user.permissions || []).includes(item.perm);
  };

  const visibleNav = NAV_ITEMS.filter(canSee);
  const todayLabel = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const initials = (user?.name || 'AS')
    .split(' ')
    .map((p: string) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#183D32] text-[#F8F6F0] select-none">
      {/* Brand Logo & Title */}
      <div className="px-4 py-5 border-b border-[#245746] flex items-center justify-between gap-2">
        <Link to="/admin/dashboard" className="flex items-center gap-2.5 overflow-hidden">
          <img
            src="/assets/seth_and_sons_logo-96.webp"
            alt="Seth And Sons DryFruits"
            width="36"
            height="36"
            className="h-9 w-9 rounded-full object-cover shrink-0 border border-[#C8A96B]/45"
            loading="lazy"
            decoding="async"
          />
          {!collapsed && (
            <div className="leading-tight truncate">
              <div className="font-admin-serif text-sm font-semibold text-[#F8F6F0] truncate">
                Seth And Sons
              </div>
              <div className="text-[10px] uppercase tracking-[0.2em] text-[#C8A96B]">
                DryFruits ERP
              </div>
            </div>
          )}
        </Link>

        <button
          type="button"
          onClick={() => setCollapsed(c => !c)}
          className="hidden lg:inline-flex p-1.5 rounded-lg text-[#C8A96B] hover:bg-[#245746] cursor-pointer"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      {/* Scrollable Nav Items */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleNav.map(item => {
          const Icon = item.icon;
          if (item.to === '/admin/inventory') {
            const invSubItems = [
              { to: '/admin/inventory', label: 'Inventory Overview' },
              { to: '/admin/inventory/surat', label: 'Surat Inventory' },
              { to: '/admin/inventory/non-surat', label: 'Non-Surat Inventory' },
              { to: '/admin/inventory/requests', label: 'Non-Surat Order Requests' },
              { to: '/admin/inventory/procurement', label: 'Procurement Management' },
              { to: '/admin/inventory/transactions', label: 'Inventory Transactions' },
            ];
            const invGroupActive = location.pathname.startsWith('/admin/inventory');
            return (
              <div key={item.to} className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    if (collapsed) {
                      navigate('/admin/inventory');
                      setMobileOpen(false);
                    } else {
                      setInventoryMenuOpen(o => !o);
                    }
                  }}
                  title={collapsed ? item.label : undefined}
                  aria-expanded={inventoryMenuOpen}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all cursor-pointer ${
                    invGroupActive
                      ? 'bg-[#245746] text-white shadow-sm border border-[#C8A96B]/40'
                      : 'text-[#D6E3DC] hover:bg-[#245746]/60 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${invGroupActive ? 'text-[#C8A96B]' : 'text-[#A8C2B7]'}`} />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && (
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 text-[#C8A96B] transition-transform ${
                        inventoryMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  )}
                </button>
                {!collapsed && inventoryMenuOpen && (
                  <div className="ml-4 pl-3 border-l border-[#2D6754] space-y-0.5 py-0.5">
                    {invSubItems.map(sub => {
                      const subActive = location.pathname === sub.to;
                      return (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          onClick={() => setMobileOpen(false)}
                          className={`block px-2.5 py-1.5 rounded-lg text-[12px] transition-colors truncate ${
                            subActive
                              ? 'bg-[#C8A96B]/20 text-[#F4D99B] font-semibold'
                              : 'text-[#C4D7CE] hover:bg-[#245746]/50 hover:text-white'
                          }`}
                        >
                          {sub.label}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          const active =
            location.pathname === item.to ||
            (item.to === '/admin/dashboard' && location.pathname === '/admin');

          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              title={collapsed ? item.label : undefined}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all ${
                active
                  ? 'bg-[#245746] text-white shadow-sm border border-[#C8A96B]/40'
                  : 'text-[#D6E3DC] hover:bg-[#245746]/60 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#C8A96B]' : 'text-[#A8C2B7]'}`} />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}

        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium text-[#F5C2BC] hover:bg-[#C65B50]/20 cursor-pointer mt-2"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Logout</span>}
        </button>
      </nav>

      {/* Bottom Luxury Brand Tagline */}
      {!collapsed && (
        <div className="p-4 border-t border-[#245746] text-center space-y-1">
          <div className="font-admin-serif italic text-xs text-[#C8A96B]">
            "A Legacy of Quality &amp; Taste"
          </div>
          <div className="text-[10px] text-[#A8C2B7]">Jammu Heritage Mandi</div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F6F0] text-[#252923] font-admin-sans flex">
      {/* Desktop Sticky Sidebar */}
      <aside
        className={`hidden lg:block sticky top-0 h-screen shrink-0 transition-all duration-200 z-30 shadow-xl ${
          collapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 h-full shadow-2xl">{SidebarContent}</div>
          <div className="flex-1 bg-black/40" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Luxury Header Bar */}
        <header className="sticky top-0 z-20 bg-[#F8F6F0]/95 backdrop-blur-md border-b border-[#E9E4D9] px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(o => !o)}
              className="lg:hidden p-2 rounded-xl bg-white border border-[#E9E4D9] text-[#183D32] cursor-pointer"
              aria-label="Open menu"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <div className="hidden sm:block text-xs text-[#888B83] whitespace-nowrap">
              {todayLabel}
            </div>
          </div>

          {/* Global Search */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#888B83] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search orders, customers, products, suppliers..."
              className="w-full pl-10 pr-4 py-2 rounded-full bg-white border border-[#E9E4D9] text-xs sm:text-sm text-[#252923] placeholder-[#888B83] focus:outline-none focus:border-[#183D32]"
            />

            {searchResults && (
              <div className="absolute left-0 right-0 mt-2 bg-white border border-[#E9E4D9] rounded-2xl shadow-2xl p-3 space-y-2 z-50 max-h-80 overflow-y-auto text-xs">
                {searchResults.orders?.length > 0 && (
                  <div>
                    <div className="text-[10px] uppercase text-[#888B83] font-semibold px-2 pb-1">Orders</div>
                    {searchResults.orders.map((o: any) => (
                      <button
                        key={o.id}
                        onClick={() => {
                          setSearchQuery('');
                          navigate('/admin/orders');
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#F8F6F0] flex justify-between cursor-pointer"
                      >
                        <span className="font-semibold text-[#183D32]">#{o.orderNumber}</span>
                        <span className="capitalize text-[#888B83]">{o.status}</span>
                      </button>
                    ))}
                  </div>
                )}
                {searchResults.products?.length > 0 && (
                  <div>
                    <div className="text-[10px] uppercase text-[#888B83] font-semibold px-2 pb-1">Products</div>
                    {searchResults.products.map((p: any) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setSearchQuery('');
                          navigate('/admin/products');
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#F8F6F0] flex justify-between cursor-pointer"
                      >
                        <span className="font-medium text-[#252923]">{p.name}</span>
                        <span className="text-[#888B83]">Stock: {p.stock}</span>
                      </button>
                    ))}
                  </div>
                )}
                {searchResults.customers?.length > 0 && (
                  <div>
                    <div className="text-[10px] uppercase text-[#888B83] font-semibold px-2 pb-1">Customers</div>
                    {searchResults.customers.map((c: any) => (
                      <button
                        key={c.id}
                        onClick={() => {
                          setSearchQuery('');
                          navigate('/admin/customers');
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#F8F6F0] flex justify-between cursor-pointer"
                      >
                        <span className="font-medium text-[#252923]">{c.name}</span>
                        <span className="text-[#888B83]">{c.email}</span>
                      </button>
                    ))}
                  </div>
                )}
                {!searchResults.orders?.length &&
                  !searchResults.products?.length &&
                  !searchResults.customers?.length &&
                  !searchResults.suppliers?.length && (
                    <div className="text-center py-3 text-[#888B83]">No matches found.</div>
                  )}
              </div>
            )}
          </div>

          {/* Right Controls: Seasonal Theme + Microsoft Clarity + Quick Action + Quick Notes + Notifications + Profile */}
          <div className="flex items-center gap-2.5">
            {canSwitchTheme && (
              <>
                <button
                  type="button"
                  disabled={togglingTheme !== null}
                  onClick={() => void handleToggleSeasonalTheme('christmas')}
                  title={
                    isChristmasActive
                      ? 'Switch Storefront back to Normal Theme'
                      : 'Switch Storefront to Christmas Theme'
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors shadow-2xs cursor-pointer disabled:opacity-60 ${
                    isChristmasActive
                      ? 'bg-[#183D32] border-[#C8A96B] text-[#FCE8B2] hover:bg-[#224F41]'
                      : 'bg-white border-[#E9E4D9] text-[#183D32] hover:border-[#C8A96B] hover:bg-[#FAF3E3]'
                  }`}
                >
                  {togglingTheme === 'christmas' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C8A96B]" aria-hidden="true" />
                  ) : (
                    <Snowflake
                      className={`w-3.5 h-3.5 ${
                        isChristmasActive ? 'text-[#F3CE7A]' : 'text-[#8F6C2B]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <span className="hidden lg:inline">
                    {isChristmasActive ? 'Christmas Theme: ON' : 'Christmas Theme'}
                  </span>
                  <span className="lg:hidden">{isChristmasActive ? 'Xmas ON' : 'Xmas'}</span>
                </button>

                <button
                  type="button"
                  disabled={togglingTheme !== null}
                  onClick={() => void handleToggleSeasonalTheme('new_year_2027')}
                  title={
                    isNewYear2027Active
                      ? 'Switch Storefront back to Normal Theme'
                      : 'Switch Storefront to New Year 2027 Accent'
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors shadow-2xs cursor-pointer disabled:opacity-60 ${
                    isNewYear2027Active
                      ? 'bg-[#203B25] border-[#DFC471] text-[#FCE59A] hover:bg-[#2B4E32]'
                      : 'bg-white border-[#E9E4D9] text-[#183D32] hover:border-[#C8A96B] hover:bg-[#FAF3E3]'
                  }`}
                >
                  {togglingTheme === 'new_year_2027' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#DFC471]" aria-hidden="true" />
                  ) : (
                    <Sparkles
                      className={`w-3.5 h-3.5 ${
                        isNewYear2027Active ? 'text-[#F5D384]' : 'text-[#8F6C2B]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <span className="hidden lg:inline">
                    {isNewYear2027Active ? 'New Year 2027: ON' : 'New Year 2027'}
                  </span>
                  <span className="lg:hidden">{isNewYear2027Active ? '2027 ON' : '2027'}</span>
                </button>
              </>
            )}

            {/* Direct Link to Microsoft Clarity Dashboard */}
            <a
              href={getClarityDashboardUrl()}
              target="_blank"
              rel="noopener noreferrer"
              title="Open Microsoft Clarity Analytics Dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-[#E9E4D9] text-[#183D32] hover:border-[#C8A96B] hover:bg-[#FAF3E3] transition-colors shadow-2xs"
            >
              <Activity className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
              <span className="hidden md:inline">Microsoft Clarity</span>
              <span className="md:hidden">Clarity</span>
              <ExternalLink className="w-3 h-3 text-[#888B83]" aria-hidden="true" />
            </a>

            {/* Quick Action */}
            <div className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  setNotesOpen(false);
                  setNotifOpen(false);
                  setProfileOpen(false);
                  setQuickAddOpen(o => !o);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#183D32] hover:bg-[#245746] text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Quick Action</span>
              </button>
              {quickAddOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-white border border-[#E9E4D9] rounded-xl shadow-xl py-1.5 z-40 text-xs">
                  <Link to="/admin/products" onClick={() => setQuickAddOpen(false)} className="block px-4 py-2 hover:bg-[#F8F6F0]">
                    + Add Product
                  </Link>
                  <Link to="/admin/purchases" onClick={() => setQuickAddOpen(false)} className="block px-4 py-2 hover:bg-[#F8F6F0]">
                    + New Purchase Order
                  </Link>
                  <Link to="/admin/expenses" onClick={() => setQuickAddOpen(false)} className="block px-4 py-2 hover:bg-[#F8F6F0]">
                    + Record Expense
                  </Link>
                  <Link to="/admin/coupons" onClick={() => setQuickAddOpen(false)} className="block px-4 py-2 hover:bg-[#F8F6F0]">
                    + Create Coupon
                  </Link>
                </div>
              )}
            </div>

            {/* Quick Notes (beside Notification Bell) */}
            <AdminQuickNotesPopover
              isOpen={notesOpen}
              onToggle={() => {
                setNotifOpen(false);
                setQuickAddOpen(false);
                setProfileOpen(false);
                setNotesOpen(o => !o);
              }}
              onClose={() => setNotesOpen(false)}
            />

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotesOpen(false);
                  setQuickAddOpen(false);
                  setProfileOpen(false);
                  setNotifOpen(o => !o);
                }}
                className="relative p-2 rounded-xl bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#FAF3E3] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
              >
                <Bell className="w-4 h-4" />
                {(unreadCount > 0 || hasStockBanner) && (
                  <span className="absolute -top-1 -right-1 min-w-[1rem] h-4 px-1 rounded-full bg-[#C65B50] text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount > 0 ? unreadCount : '!'}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[340px] sm:w-[400px] bg-white border border-[#E9E4D9] rounded-2xl shadow-2xl overflow-hidden z-50">
                  {/* Top Header */}
                  <div className="px-4 py-3 bg-[#183D32] text-[#F8F6F0] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#C8A96B]" />
                      <span className="font-admin-serif font-semibold text-sm">
                        Notifications
                      </span>
                      {unreadCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-[#C8A96B] text-[#183D32] text-[10px] font-bold">
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          title="Mark all notifications read"
                          className="inline-flex items-center gap-1 text-[11px] text-[#E6DFCE] hover:text-white cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5 text-[#C8A96B]" />
                          <span>Mark read</span>
                        </button>
                      )}
                      {(notifications.length > 0 || hasStockBanner) && (
                        <button
                          type="button"
                          disabled={clearingNotifs}
                          onClick={handleClearAllNotifications}
                          title="Clear all notifications"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#245746] hover:bg-[#9E3D33] text-[11px] font-medium text-white cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{clearingNotifs ? 'Clearing...' : 'Clear all'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Filter Tabs */}
                  <div className="px-4 py-2 bg-[#F8F6F0] border-b border-[#E9E4D9] flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setNotifFilter('all')}
                        className={`px-2.5 py-1 rounded-full font-semibold cursor-pointer ${
                          notifFilter === 'all'
                            ? 'bg-[#183D32] text-white'
                            : 'text-[#5C6058] hover:bg-[#E9E4D9]/70'
                        }`}
                      >
                        All ({notifications.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifFilter('unread')}
                        className={`px-2.5 py-1 rounded-full font-semibold cursor-pointer ${
                          notifFilter === 'unread'
                            ? 'bg-[#183D32] text-white'
                            : 'text-[#5C6058] hover:bg-[#E9E4D9]/70'
                        }`}
                      >
                        Unread ({unreadCount})
                      </button>
                    </div>
                    <span className="text-[#888B83] font-mono text-[10px]">
                      Click any alert to open
                    </span>
                  </div>

                  <div className="p-3.5 space-y-3">
                    {hasStockBanner && stockAlerts && (
                      <div className="p-3 rounded-xl bg-[#FCECEB] border border-[#F2C3BE] text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-[#9E3D33] flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Stock Alert: {stockAlerts.outOfStockCount} Surat OOS ·{' '}
                              {stockAlerts.nonSuratOutOfStockCount ?? 0} Non-Surat OOS
                            </span>
                          </div>
                        </div>
                        {stockAlerts.outOfStockItems.length > 0 && (
                          <div className="text-[11px] text-[#7A2E26] line-clamp-2">
                            At 0: {stockAlerts.outOfStockItems.slice(0, 3).map(i => i.name).join(', ')}
                            {stockAlerts.outOfStockCount > 3 ? ` +${stockAlerts.outOfStockCount - 3} more` : ''}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-3 pt-0.5">
                          <Link
                            to="/admin/products"
                            onClick={() => setNotifOpen(false)}
                            className="text-[11px] font-semibold text-[#183D32] underline"
                          >
                            Products Availability →
                          </Link>
                          <Link
                            to="/admin/purchases"
                            onClick={() => setNotifOpen(false)}
                            className="text-[11px] font-semibold text-[#8F6C2B] underline"
                          >
                            Restock via PO →
                          </Link>
                        </div>
                      </div>
                    )}

                    <div className="max-h-80 overflow-y-auto space-y-2 pr-0.5">
                      {displayedNotifications.length === 0 ? (
                        <div className="py-8 text-center space-y-1.5">
                          <div className="w-9 h-9 rounded-full bg-[#F8F6F0] border border-[#E9E4D9] text-[#245746] mx-auto flex items-center justify-center">
                            <CheckCheck className="w-4 h-4" />
                          </div>
                          <p className="text-xs font-semibold text-[#183D32]">
                            {notifFilter === 'unread' ? 'No unread notifications' : 'All caught up!'}
                          </p>
                          <p className="text-[11px] text-[#888B83]">
                            New orders, stock alerts, and requests will appear here.
                          </p>
                        </div>
                      ) : (
                        displayedNotifications.slice(0, 25).map(n => {
                          const targetLink = resolveNotificationLink(n);
                          const isCritical = n.severity === 'critical';
                          const isWarning = n.severity === 'warning';
                          return (
                            <div
                              key={n.id}
                              onClick={() => {
                                if (!n.isRead) void handleMarkOneRead(n.id);
                                if (targetLink) {
                                  setNotifOpen(false);
                                  navigate(targetLink);
                                }
                              }}
                              className={`group p-3 rounded-xl border text-xs transition-all ${
                                targetLink ? 'cursor-pointer hover:border-[#183D32]/40' : ''
                              } ${
                                n.isRead
                                  ? 'bg-[#F8F6F0]/55 border-[#E9E4D9]'
                                  : 'bg-[#FAF3E3] border-[#C8A96B]/60 shadow-2xs'
                              }`}
                            >
                              <div className="flex items-start gap-2.5">
                                <span
                                  className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                    isCritical
                                      ? 'bg-[#FCECEB] text-[#9E3D33]'
                                      : isWarning
                                      ? 'bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C]'
                                      : 'bg-[#E7F3EE] text-[#183D32]'
                                  }`}
                                >
                                  {isCritical ? (
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  ) : String(n.entityType) === 'order' ? (
                                    <ShoppingBag className="w-3.5 h-3.5" />
                                  ) : String(n.entityType) === 'procurement' ? (
                                    <Truck className="w-3.5 h-3.5" />
                                  ) : (
                                    <Bell className="w-3.5 h-3.5" />
                                  )}
                                </span>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-[#183D32] leading-snug">
                                      {n.title}
                                    </span>
                                    {!n.isRead && (
                                      <button
                                        type="button"
                                        title="Mark as read"
                                        onClick={e => {
                                          e.stopPropagation();
                                          void handleMarkOneRead(n.id);
                                        }}
                                        className="p-1 rounded-md hover:bg-white text-[#245746] shrink-0 cursor-pointer"
                                      >
                                        <Check className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                  <p className="text-[#5C6058] mt-0.5 leading-relaxed">
                                    {n.message}
                                  </p>
                                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#888B83]">
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="w-2.5 h-2.5" />
                                      <span>{formatNotifTime(n.createdAt)}</span>
                                    </span>
                                    {targetLink && (
                                      <span className="font-semibold text-[#245746] group-hover:underline">
                                        Open →
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Admin Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotesOpen(false);
                  setNotifOpen(false);
                  setQuickAddOpen(false);
                  setProfileOpen(o => !o);
                }}
                className="flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full bg-white border border-[#E9E4D9] hover:border-[#C8A96B] cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#183D32] text-[#C8A96B] text-xs font-bold flex items-center justify-center">
                  {initials}
                </span>
                <span className="hidden md:inline text-xs font-medium text-[#252923]">
                  {user?.adminRole === 'super_admin' ? 'Super Admin' : user?.name?.split(' ')[0] || 'Staff'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#888B83]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-[#E9E4D9] rounded-xl shadow-xl py-2 z-50 text-xs">
                  <div className="px-4 py-2 border-b border-[#E9E4D9]">
                    <div className="font-semibold text-[#183D32]">{user?.name}</div>
                    <div className="text-[#888B83] truncate">{user?.email}</div>
                  </div>
                  <a
                    href={
                      typeof window !== 'undefined' && window.location.port === '8000'
                        ? `${window.location.protocol}//${window.location.hostname}:3000/`
                        : '/'
                    }
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 px-4 py-2 hover:bg-[#F8F6F0]"
                  >
                    <Store className="w-3.5 h-3.5 text-[#245746]" />
                    <span>View Live Storefront</span>
                  </a>
                  <button
                    onClick={handleLogout}
                    className="w-full text-left flex items-center gap-2 px-4 py-2 text-[#C65B50] hover:bg-[#FCECEB] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Title & Main View */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1 className="font-admin-serif text-2xl sm:text-3xl font-semibold text-[#183D32]">
                {title}
              </h1>
              {subtitle && <p className="text-xs sm:text-sm text-[#888B83] mt-1">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
          </div>

          {children}
        </main>
      </div>
    </div>
  );
}
