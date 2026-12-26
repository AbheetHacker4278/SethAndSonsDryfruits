import { useEffect, useState } from 'react';
import {
  Globe,
  Plus,
  Trash2,
  Save,
  Upload,
  Loader2,
  Menu,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Sparkles,
  Search,
  Snowflake,
  Sun,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import { AdminCard, LoadingSkeleton, ToastBanner } from '../../components/admin/AdminUI';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, ApiError, apiUpload } from '../../services/api';
import {
  DEFAULT_NAVBAR_ITEMS,
  isSafeNavPath,
  type NavbarIconKey,
  type NavbarItemConfig,
} from '../../../shared/navbarDefaults';

interface WebsiteSettings {
  logoUrl: string;
  faviconUrl: string;
  brandName: string;
  tagline: string;
  heroBanners: string[];
  featuredProductIds: string[];
  welcomeEnabled: boolean;
  welcomeEyebrow: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  welcomeCtaLabel: string;
  newlyLaunchedProductIds: string[];
  newlyAddedSectionEnabled: boolean;
  newlyAddedSectionTitle: string;
  newlyAddedProductIds: string[];
  seasonalTheme: 'normal' | 'christmas' | 'new_year_2027';
  navbarItems: NavbarItemConfig[];
  promotionalSections: Array<{ title: string; subtitle: string; active: boolean }>;
  footerAbout: string;
  contactPhone: string;
  contactEmail: string;
  dispatchLocation: string;
  socialLinks: {
    instagram: string;
    facebook: string;
    whatsapp: string;
  };
  shippingInfo: string;
  returnPolicy: string;
  privacyPolicy: string;
  termsAndConditions: string;
}

export default function AdminWebsiteSettings() {
  const { refreshPublicSettings } = useAuth();
  const [settings, setSettings] = useState<WebsiteSettings | null>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'logoUrl' | 'faviconUrl' | null>(null);
  const [newBanner, setNewBanner] = useState('');
  const [newNavLabel, setNewNavLabel] = useState('');
  const [newNavPath, setNewNavPath] = useState('');
  const [newNavIcon, setNewNavIcon] = useState<NavbarIconKey>('link');
  const [newNavNewTab, setNewNavNewTab] = useState(false);
  const [launchSearch, setLaunchSearch] = useState('');
  const [newlyAddedSearch, setNewlyAddedSearch] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadSettings = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [webRes, prodRes] = await Promise.all([
        apiRequest<{ settings: WebsiteSettings }>('/api/admin/settings/website'),
        apiRequest<{ products: any[] }>('/api/admin/erp/products'),
      ]);
      const ws = webRes.settings;
      setSettings({
        ...ws,
        heroBanners: Array.isArray(ws.heroBanners) ? ws.heroBanners : [],
        featuredProductIds: Array.isArray(ws.featuredProductIds) ? ws.featuredProductIds : [],
        welcomeEnabled: typeof ws.welcomeEnabled === 'boolean' ? ws.welcomeEnabled : true,
        welcomeEyebrow: ws.welcomeEyebrow ?? 'New Launch • Royal Harvest Reserve',
        welcomeTitle: ws.welcomeTitle || 'Welcome to Seth And Sons DryFruits',
        welcomeSubtitle:
          ws.welcomeSubtitle ??
          'Discover our latest hand-graded Jammu & Kashmir harvest, curated fresh for discerning tables.',
        welcomeCtaLabel: ws.welcomeCtaLabel || 'Enter Website',
        newlyLaunchedProductIds: Array.isArray(ws.newlyLaunchedProductIds)
          ? ws.newlyLaunchedProductIds
          : [],
        newlyAddedSectionEnabled:
          typeof ws.newlyAddedSectionEnabled === 'boolean' ? ws.newlyAddedSectionEnabled : true,
        newlyAddedSectionTitle: ws.newlyAddedSectionTitle || 'Newly Added Products',
        newlyAddedProductIds: Array.isArray(ws.newlyAddedProductIds)
          ? ws.newlyAddedProductIds
          : [],
        seasonalTheme:
          ws.seasonalTheme === 'christmas'
            ? 'christmas'
            : ws.seasonalTheme === 'new_year_2027'
              ? 'new_year_2027'
              : 'normal',
        navbarItems: Array.isArray(ws.navbarItems)
          ? ws.navbarItems
          : DEFAULT_NAVBAR_ITEMS.map(item => ({ ...item })),
        promotionalSections: Array.isArray(ws.promotionalSections) ? ws.promotionalSections : [],
        socialLinks: {
          instagram: ws.socialLinks?.instagram || '',
          facebook: ws.socialLinks?.facebook || '',
          whatsapp: ws.socialLinks?.whatsapp || '',
        },
      });
      setProducts(prodRes.products || []);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to load website settings.';
      setLoadError(msg);
      setToast({ type: 'err', text: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const persistWebsiteSettings = async (nextSettings: WebsiteSettings, successMsg?: string) => {
    setSaving(true);
    setToast(null);
    try {
      const res = await apiRequest<{ settings: WebsiteSettings; message?: string }>('/api/admin/settings/website', {
        method: 'PUT',
        body: nextSettings,
      });
      setSettings({
        ...res.settings,
        welcomeEnabled:
          typeof res.settings.welcomeEnabled === 'boolean'
            ? res.settings.welcomeEnabled
            : nextSettings.welcomeEnabled,
        welcomeEyebrow: res.settings.welcomeEyebrow ?? nextSettings.welcomeEyebrow,
        welcomeTitle: res.settings.welcomeTitle ?? nextSettings.welcomeTitle,
        welcomeSubtitle: res.settings.welcomeSubtitle ?? nextSettings.welcomeSubtitle,
        welcomeCtaLabel: res.settings.welcomeCtaLabel ?? nextSettings.welcomeCtaLabel,
        newlyLaunchedProductIds: Array.isArray(res.settings.newlyLaunchedProductIds)
          ? res.settings.newlyLaunchedProductIds
          : nextSettings.newlyLaunchedProductIds,
        newlyAddedSectionEnabled:
          typeof res.settings.newlyAddedSectionEnabled === 'boolean'
            ? res.settings.newlyAddedSectionEnabled
            : nextSettings.newlyAddedSectionEnabled,
        newlyAddedSectionTitle:
          res.settings.newlyAddedSectionTitle ?? nextSettings.newlyAddedSectionTitle,
        newlyAddedProductIds: Array.isArray(res.settings.newlyAddedProductIds)
          ? res.settings.newlyAddedProductIds
          : nextSettings.newlyAddedProductIds,
        seasonalTheme:
          res.settings.seasonalTheme === 'christmas'
            ? 'christmas'
            : res.settings.seasonalTheme === 'new_year_2027'
              ? 'new_year_2027'
              : 'normal',
        navbarItems: Array.isArray(res.settings.navbarItems)
          ? res.settings.navbarItems
          : nextSettings.navbarItems,
      });
      await refreshPublicSettings();
      setToast({ type: 'ok', text: successMsg || res.message || 'Storefront website settings saved.' });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    await persistWebsiteSettings(settings);
  };

  const handleAddNavbarItem = () => {
    if (!settings) return;
    const label = newNavLabel.trim();
    const path = newNavPath.trim();
    if (!label) {
      setToast({ type: 'err', text: 'Please enter a navbar link label.' });
      return;
    }
    if (!isSafeNavPath(path)) {
      setToast({ type: 'err', text: 'Path must start with /, #, http://, or https://' });
      return;
    }
    const slugBase = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'link';
    const newItem: NavbarItemConfig = {
      id: `${slugBase}-${Date.now()}`,
      label,
      path,
      visible: true,
      openInNewTab: newNavNewTab,
      icon: newNavIcon,
    };
    setSettings({
      ...settings,
      navbarItems: [...settings.navbarItems, newItem],
    });
    setNewNavLabel('');
    setNewNavPath('');
    setNewNavIcon('link');
    setNewNavNewTab(false);
    setToast({ type: 'ok', text: `Added "${label}" to Navbar list. Click Update Navbar or Save Website Settings to publish.` });
  };

  const handleUpdateNavbarItem = (idx: number, patch: Partial<NavbarItemConfig>) => {
    if (!settings) return;
    const next = [...settings.navbarItems];
    next[idx] = { ...next[idx], ...patch };
    setSettings({ ...settings, navbarItems: next });
  };

  const handleMoveNavbarItem = (idx: number, direction: -1 | 1) => {
    if (!settings) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= settings.navbarItems.length) return;
    const next = [...settings.navbarItems];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    setSettings({ ...settings, navbarItems: next });
  };

  const handleRemoveNavbarItem = (idx: number) => {
    if (!settings) return;
    setSettings({
      ...settings,
      navbarItems: settings.navbarItems.filter((_, i) => i !== idx),
    });
  };

  const handleUploadAsset = async (
    field: 'logoUrl' | 'faviconUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !settings) return;
    const fd = new FormData();
    fd.append('image', file);
    setUploadingField(field);
    try {
      const res = await apiUpload<{ imageUrl: string }>('/api/admin/products/upload-image', fd);
      setSettings(prev => (prev ? { ...prev, [field]: res.imageUrl } : prev));
      setToast({ type: 'ok', text: 'Brand asset uploaded. Click Save Website Settings to publish.' });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Upload failed.' });
    } finally {
      setUploadingField(null);
    }
  };

  return (
    <AdminLayout
      title="Website & Storefront Settings"
      subtitle="Control storefront branding, hero banners, featured collections, contact details, social links, and store policies."
    >
      <div className="space-y-6">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {loading ? (
          <LoadingSkeleton rows={6} />
        ) : !settings ? (
          <AdminCard className="text-center py-10 space-y-3">
            <p className="text-sm text-[#5C6058]">{loadError || 'Unable to load website settings.'}</p>
            <button
              type="button"
              onClick={() => void loadSettings()}
              className="px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold cursor-pointer hover:bg-[#245746]"
            >
              Retry
            </button>
          </AdminCard>
        ) : (
          <form onSubmit={handleSave} className="space-y-6 text-xs">
            {/* Storefront Seasonal Theme Switcher (One-Click Normal ↔ Christmas) */}
            <AdminCard className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-[#183D32]">
                  <span
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                      settings.seasonalTheme === 'christmas'
                        ? 'bg-[#183D32] border-[#C8A96B] text-[#F5D384]'
                        : settings.seasonalTheme === 'new_year_2027'
                          ? 'bg-[#203B25] border-[#DFC471] text-[#FCE59A]'
                          : 'bg-[#FAF3E3] border-[#E8D5A7] text-[#8F6C2B]'
                    }`}
                  >
                    {settings.seasonalTheme === 'christmas' ? (
                      <Snowflake className="w-4 h-4" />
                    ) : settings.seasonalTheme === 'new_year_2027' ? (
                      <Sparkles className="w-4 h-4" />
                    ) : (
                      <Sun className="w-4 h-4" />
                    )}
                  </span>
                  <div>
                    <h2 className="font-admin-serif text-xl font-semibold">
                      Storefront Seasonal Theme
                    </h2>
                    <p className="text-[11px] text-[#5C6058]">
                      Switch the Customer Home Page hero between Normal, Christmas, and minimal New Year 2027 sparkles.
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${
                    settings.seasonalTheme === 'christmas'
                      ? 'bg-[#183D32] text-[#FCE8B2] border-[#C8A96B]'
                      : settings.seasonalTheme === 'new_year_2027'
                        ? 'bg-[#203B25] text-[#FCE59A] border-[#DFC471]'
                        : 'bg-[#FAF8F5] text-[#5C6058] border-[#E9E4D9]'
                  }`}
                >
                  {settings.seasonalTheme === 'christmas' ? (
                    <>
                      <Snowflake className="w-3 h-3 text-[#F3CE7A]" />
                      <span>Christmas Theme Active</span>
                    </>
                  ) : settings.seasonalTheme === 'new_year_2027' ? (
                    <>
                      <Sparkles className="w-3 h-3 text-[#F5D384]" />
                      <span>New Year 2027 Active</span>
                    </>
                  ) : (
                    <>
                      <Sun className="w-3 h-3 text-[#8F6C2B]" />
                      <span>Normal Theme Active</span>
                    </>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (settings.seasonalTheme === 'normal') return;
                    const next = { ...settings, seasonalTheme: 'normal' as const };
                    setSettings(next);
                    void persistWebsiteSettings(next, 'Switched storefront back to Normal Theme.');
                  }}
                  className={`flex items-center justify-between gap-3 p-4 rounded-2xl border text-left transition cursor-pointer disabled:opacity-60 ${
                    settings.seasonalTheme === 'normal'
                      ? 'bg-[#FAF6EC] border-2 border-[#183D32] shadow-xs'
                      : 'bg-[#F8F6F0] border-[#E9E4D9] hover:border-[#C8A96B]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-white border border-[#E8D5A7] flex items-center justify-center text-[#8F6C2B] shrink-0">
                      <Sun className="w-5 h-5" />
                    </span>
                    <div>
                      <div className="font-semibold text-sm text-[#183D32]">Normal Theme</div>
                      <div className="text-[11px] text-[#5C6058]">
                        Classic Kashmir alpine hero &amp; clean editorial canvas
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                      settings.seasonalTheme === 'normal'
                        ? 'bg-[#183D32] text-white'
                        : 'bg-white border border-[#E9E4D9] text-[#5C6058]'
                    }`}
                  >
                    {settings.seasonalTheme === 'normal' ? 'Active' : 'Switch'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (settings.seasonalTheme === 'christmas') return;
                    const next = { ...settings, seasonalTheme: 'christmas' as const };
                    setSettings(next);
                    void persistWebsiteSettings(next, 'Christmas Theme is now live on the storefront!');
                  }}
                  className={`flex items-center justify-between gap-3 p-4 rounded-2xl border text-left transition cursor-pointer disabled:opacity-60 ${
                    settings.seasonalTheme === 'christmas'
                      ? 'bg-[#183D32] border-2 border-[#C8A96B] text-white shadow-sm'
                      : 'bg-[#F8F6F0] border-[#E9E4D9] hover:border-[#C8A96B]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                        settings.seasonalTheme === 'christmas'
                          ? 'bg-white/10 border-[#C8A96B]/60 text-[#F5D384]'
                          : 'bg-[#183D32] border-[#183D32] text-[#F5D384]'
                      }`}
                    >
                      <Snowflake className="w-5 h-5" />
                    </span>
                    <div>
                      <div
                        className={`font-semibold text-sm ${
                          settings.seasonalTheme === 'christmas' ? 'text-white' : 'text-[#183D32]'
                        }`}
                      >
                        Christmas Theme
                      </div>
                      <div
                        className={`text-[11px] ${
                          settings.seasonalTheme === 'christmas' ? 'text-white/80' : 'text-[#5C6058]'
                        }`}
                      >
                        Pine garnish, kraft gifts, gold ornaments, saffron bowl &amp; fairy lights
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                      settings.seasonalTheme === 'christmas'
                        ? 'bg-[#C8A96B] text-[#183D32]'
                        : 'bg-[#183D32] text-white'
                    }`}
                  >
                    {settings.seasonalTheme === 'christmas' ? 'Active' : 'Switch'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const nextTheme =
                      settings.seasonalTheme === 'new_year_2027' ? 'normal' : 'new_year_2027';
                    const next = { ...settings, seasonalTheme: nextTheme as WebsiteSettings['seasonalTheme'] };
                    setSettings(next);
                    void persistWebsiteSettings(
                      next,
                      nextTheme === 'new_year_2027'
                        ? 'Minimal New Year 2027 sparkles are now live!'
                        : 'Switched storefront back to Normal Theme.'
                    );
                  }}
                  className={`flex items-center justify-between gap-3 p-4 rounded-2xl border text-left transition cursor-pointer disabled:opacity-60 ${
                    settings.seasonalTheme === 'new_year_2027'
                      ? 'bg-[#203B25] border-2 border-[#DFC471] text-white shadow-sm'
                      : 'bg-[#F8F6F0] border-[#E9E4D9] hover:border-[#C8A96B]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                        settings.seasonalTheme === 'new_year_2027'
                          ? 'bg-[#DFC471]/20 border-[#DFC471]/70 text-[#FCE59A]'
                          : 'bg-[#8F6C2B] border-[#8F6C2B] text-[#FFF4D2]'
                      }`}
                    >
                      <Sparkles className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <div
                        className={`font-semibold text-sm ${
                          settings.seasonalTheme === 'new_year_2027' ? 'text-[#FCE59A]' : 'text-[#183D32]'
                        }`}
                      >
                        New Year 2027
                      </div>
                      <div
                        className={`text-[11px] ${
                          settings.seasonalTheme === 'new_year_2027' ? 'text-white/80' : 'text-[#5C6058]'
                        }`}
                      >
                        Subtle gold sparkle accents &amp; minimal greeting pill
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                      settings.seasonalTheme === 'new_year_2027'
                        ? 'bg-[#DFC471] text-[#183D32]'
                        : 'bg-[#8F6C2B] text-white'
                    }`}
                  >
                    {settings.seasonalTheme === 'new_year_2027' ? 'Active' : 'Switch'}
                  </span>
                </button>
              </div>
            </AdminCard>

            {/* Brand & Identity */}
            <AdminCard className="space-y-4">
              <div className="flex items-center gap-2 text-[#183D32]">
                <Globe className="w-5 h-5 text-[#C8A96B]" />
                <h2 className="font-admin-serif text-xl font-semibold">Brand Identity &amp; Assets</h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Brand Display Name</label>
                  <input
                    value={settings.brandName}
                    onChange={e => setSettings({ ...settings, brandName: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Heritage Tagline</label>
                  <input
                    value={settings.tagline}
                    onChange={e => setSettings({ ...settings, tagline: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>

                <div>
                  <label className="block font-medium text-[#252923] mb-1">Logo URL</label>
                  <div className="flex gap-2 items-center">
                    {settings.logoUrl && (
                      <img
                        src={settings.logoUrl}
                        alt="Logo preview"
                        className="w-10 h-10 rounded-lg object-contain bg-[#150d09] border border-[#E9E4D9] p-1 shrink-0"
                      />
                    )}
                    <input
                      value={settings.logoUrl}
                      onChange={e => setSettings({ ...settings, logoUrl: e.target.value })}
                      className="flex-1 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                    />
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FAF3E3] border border-[#E8D5A7] text-[#8F6C2B] cursor-pointer shrink-0">
                      {uploadingField === 'logoUrl' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>{uploadingField === 'logoUrl' ? 'Uploading...' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingField !== null}
                        className="hidden"
                        onChange={e => void handleUploadAsset('logoUrl', e)}
                      />
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-[#252923] mb-1">Favicon URL</label>
                  <div className="flex gap-2 items-center">
                    {settings.faviconUrl && (
                      <img
                        src={settings.faviconUrl}
                        alt="Favicon preview"
                        className="w-10 h-10 rounded-lg object-contain bg-[#150d09] border border-[#E9E4D9] p-1 shrink-0"
                      />
                    )}
                    <input
                      value={settings.faviconUrl}
                      onChange={e => setSettings({ ...settings, faviconUrl: e.target.value })}
                      className="flex-1 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                    />
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FAF3E3] border border-[#E8D5A7] text-[#8F6C2B] cursor-pointer shrink-0">
                      {uploadingField === 'faviconUrl' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>{uploadingField === 'faviconUrl' ? 'Uploading...' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingField !== null}
                        className="hidden"
                        onChange={e => void handleUploadAsset('faviconUrl', e)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#252923] mb-1">Footer Heritage Bio</label>
                <textarea
                  rows={2}
                  value={settings.footerAbout}
                  onChange={e => setSettings({ ...settings, footerAbout: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                />
              </div>
            </AdminCard>

            {/* User Storefront Navbar Manager (Add, Hide, Remove, Edit, Update) */}
            <AdminCard className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[#183D32]">
                  <Menu className="w-5 h-5 text-[#C8A96B]" />
                  <div>
                    <h2 className="font-admin-serif text-xl font-semibold">User Navbar Navigation Links</h2>
                    <p className="text-[11px] text-[#5C6058]">
                      Add, edit, hide/show, reorder, or remove navigation links shown in the Customer Storefront Navbar.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        navbarItems: DEFAULT_NAVBAR_ITEMS.map(item => ({ ...item })),
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F8F6F0] hover:bg-[#EFECE4] text-[#5C6058] border border-[#E9E4D9] font-medium cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restore Defaults</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void persistWebsiteSettings(settings, 'User Navbar links updated live.')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-[#C8A96B]" />
                    <span>{saving ? 'Updating...' : 'Update Navbar'}</span>
                  </button>
                </div>
              </div>

              {/* Existing Navbar Links */}
              <div className="space-y-2.5">
                {settings.navbarItems.length === 0 ? (
                  <p className="text-xs text-[#5C6058] italic py-3 text-center bg-[#F8F6F0] rounded-xl border border-[#E9E4D9]">
                    No navbar items configured. Add a link below or click Restore Defaults.
                  </p>
                ) : (
                  settings.navbarItems.map((item, idx) => (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl border grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center ${
                        item.visible !== false
                          ? 'bg-[#F8F6F0] border-[#E9E4D9]'
                          : 'bg-[#F4F1EA]/60 border-dashed border-[#D3CBB8] opacity-80'
                      }`}
                    >
                      <div className="lg:col-span-3">
                        <label className="block text-[10px] uppercase tracking-wider text-[#5C6058] mb-0.5">
                          Link Label
                        </label>
                        <input
                          value={item.label}
                          onChange={e => handleUpdateNavbarItem(idx, { label: e.target.value })}
                          placeholder="e.g. Catalog"
                          className="w-full px-3 py-1.5 rounded-lg border border-[#E9E4D9] bg-white text-[#252923] font-medium"
                        />
                      </div>

                      <div className="lg:col-span-4">
                        <label className="block text-[10px] uppercase tracking-wider text-[#5C6058] mb-0.5">
                          Path / URL
                        </label>
                        <input
                          value={item.path}
                          onChange={e => handleUpdateNavbarItem(idx, { path: e.target.value })}
                          placeholder="/catalog or https://..."
                          className="w-full px-3 py-1.5 rounded-lg border border-[#E9E4D9] bg-white text-[#252923] font-mono text-[11px]"
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <label className="block text-[10px] uppercase tracking-wider text-[#5C6058] mb-0.5">
                          Mobile Icon
                        </label>
                        <select
                          value={item.icon || 'link'}
                          onChange={e =>
                            handleUpdateNavbarItem(idx, { icon: e.target.value as NavbarIconKey })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-white text-[#252923]"
                        >
                          <option value="home">Home</option>
                          <option value="catalog">Catalog Grid</option>
                          <option value="gift">Gift / Custom</option>
                          <option value="shield">Shield / Story</option>
                          <option value="clock">Orders / Clock</option>
                          <option value="headphones">Support</option>
                          <option value="link">Link / External</option>
                        </select>
                      </div>

                      <div className="lg:col-span-3 flex flex-wrap items-center justify-end gap-1.5 pt-1 lg:pt-4">
                        <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E9E4D9] text-[11px] text-[#5C6058] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(item.openInNewTab)}
                            onChange={e =>
                              handleUpdateNavbarItem(idx, { openInNewTab: e.target.checked })
                            }
                            className="accent-[#183D32]"
                          />
                          <span>New Tab</span>
                        </label>

                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateNavbarItem(idx, { visible: item.visible === false })
                          }
                          aria-label={item.visible !== false ? `Hide ${item.label}` : `Show ${item.label}`}
                          title={item.visible !== false ? 'Visible to users — click to hide' : 'Hidden from users — click to show'}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            item.visible !== false
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          {item.visible !== false ? (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Visible</span>
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Hidden</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveNavbarItem(idx, -1)}
                          aria-label={`Move ${item.label} up`}
                          className="p-1.5 rounded-lg border border-[#E9E4D9] bg-white text-[#5C6058] hover:text-[#183D32] disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={idx === settings.navbarItems.length - 1}
                          onClick={() => handleMoveNavbarItem(idx, 1)}
                          aria-label={`Move ${item.label} down`}
                          className="p-1.5 rounded-lg border border-[#E9E4D9] bg-white text-[#5C6058] hover:text-[#183D32] disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRemoveNavbarItem(idx)}
                          aria-label={`Remove ${item.label}`}
                          className="p-1.5 rounded-lg text-[#C65B50] hover:bg-[#FCECEB] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Add New Navbar Link */}
              <div className="pt-2 border-t border-[#E9E4D9]">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#183D32] mb-2">
                  Add New Navbar Option
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <input
                    value={newNavLabel}
                    onChange={e => setNewNavLabel(e.target.value)}
                    placeholder="Label (e.g. Corporate Gifting)"
                    className="sm:col-span-3 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                  <input
                    value={newNavPath}
                    onChange={e => setNewNavPath(e.target.value)}
                    placeholder="Route or URL (e.g. /catalog?category=mix)"
                    className="sm:col-span-4 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] font-mono text-[11px]"
                  />
                  <select
                    value={newNavIcon}
                    onChange={e => setNewNavIcon(e.target.value as NavbarIconKey)}
                    className="sm:col-span-2 px-2.5 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  >
                    <option value="link">Link / External</option>
                    <option value="home">Home</option>
                    <option value="catalog">Catalog Grid</option>
                    <option value="gift">Gift / Custom</option>
                    <option value="shield">Shield / Story</option>
                    <option value="clock">Orders / Clock</option>
                    <option value="headphones">Support</option>
                  </select>
                  <label className="sm:col-span-1 flex items-center gap-1 text-[11px] text-[#5C6058] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newNavNewTab}
                      onChange={e => setNewNavNewTab(e.target.checked)}
                      className="accent-[#183D32]"
                    />
                    <span>Tab</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleAddNavbarItem}
                    className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] font-medium cursor-pointer hover:bg-[#F3E7C8]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Link</span>
                  </button>
                </div>
              </div>
            </AdminCard>

            {/* Hero Banners & Featured Products */}
            <AdminCard className="space-y-4">
              <h2 className="font-admin-serif text-xl font-semibold text-[#183D32]">
                Hero Media &amp; Featured Harvests
              </h2>

              <div className="space-y-2">
                <label className="block font-medium text-[#252923]">Hero Banner / Video URLs</label>
                {settings.heroBanners.map((b, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      value={b}
                      onChange={e => {
                        const next = [...settings.heroBanners];
                        next[idx] = e.target.value;
                        setSettings({ ...settings, heroBanners: next });
                      }}
                      className="flex-1 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setSettings({
                          ...settings,
                          heroBanners: settings.heroBanners.filter((_, i) => i !== idx),
                        })
                      }
                      className="p-2 rounded-xl text-[#C65B50] hover:bg-[#FCECEB] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <div className="flex gap-2 pt-1">
                  <input
                    value={newBanner}
                    onChange={e => setNewBanner(e.target.value)}
                    placeholder="Add banner image or MP4 asset path..."
                    className="flex-1 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newBanner.trim()) return;
                      setSettings({
                        ...settings,
                        heroBanners: [...settings.heroBanners, newBanner.trim()],
                      });
                      setNewBanner('');
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Banner</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#252923] mb-1.5">Featured Storefront Products</label>
                <div className="flex flex-wrap gap-2">
                  {products.map(p => {
                    const checked = settings.featuredProductIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setSettings({
                            ...settings,
                            featuredProductIds: checked
                              ? settings.featuredProductIds.filter(x => x !== p.id)
                              : [...settings.featuredProductIds, p.id],
                          })
                        }
                        className={`px-3 py-1.5 rounded-full border cursor-pointer font-medium ${
                          checked
                            ? 'bg-[#183D32] text-white border-[#183D32]'
                            : 'bg-[#F8F6F0] text-[#5C6058] border-[#E9E4D9]'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </AdminCard>

            {/* Home Hero Section & Newly Launched Product Showcase */}
            <AdminCard className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[#183D32]">
                  <Sparkles className="w-5 h-5 text-[#C8A96B]" />
                  <div>
                    <h2 className="font-admin-serif text-xl font-semibold">
                      Home Hero Section &amp; Newly Launched Product
                    </h2>
                    <p className="text-[11px] text-[#7B7E76]">
                      Displayed right in the Home Page Hero section, spotlighting your selected Newly Launched product.
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] cursor-pointer font-semibold text-[#183D32]">
                  <input
                    type="checkbox"
                    checked={settings.welcomeEnabled}
                    onChange={e => setSettings({ ...settings, welcomeEnabled: e.target.checked })}
                    className="accent-[#183D32] rounded"
                  />
                  <span>Show Newly Launched Spotlight in Hero</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Hero Eyebrow Badge</label>
                  <input
                    value={settings.welcomeEyebrow}
                    onChange={e => setSettings({ ...settings, welcomeEyebrow: e.target.value })}
                    placeholder="New Launch • Royal Harvest Reserve"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Hero Headline</label>
                  <input
                    value={settings.welcomeTitle}
                    onChange={e => setSettings({ ...settings, welcomeTitle: e.target.value })}
                    placeholder="Welcome to Seth And Sons DryFruits"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-medium text-[#252923] mb-1">Hero Message / Subtitle</label>
                  <input
                    value={settings.welcomeSubtitle}
                    onChange={e => setSettings({ ...settings, welcomeSubtitle: e.target.value })}
                    placeholder="Handpicked with care. Graded with precision. Bringing you nature's most treasured gifts."
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Primary Newly Launched Product</label>
                  <select
                    aria-label="Primary Newly Launched Product"
                    value={settings.newlyLaunchedProductIds[0] || ''}
                    onChange={e => {
                      const val = e.target.value;
                      if (!val) {
                        setSettings({ ...settings, newlyLaunchedProductIds: [] });
                      } else {
                        const rest = settings.newlyLaunchedProductIds.filter(id => id !== val);
                        setSettings({ ...settings, newlyLaunchedProductIds: [val, ...rest].slice(0, 6) });
                      }
                    }}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  >
                    <option value="">Auto-pick Latest Published Product</option>
                    {products
                      .filter(p => p.status === 'published')
                      .map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku || p.id})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Primary Hero Button Label</label>
                  <input
                    value={settings.welcomeCtaLabel}
                    onChange={e => setSettings({ ...settings, welcomeCtaLabel: e.target.value })}
                    placeholder="Explore Collection"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
              </div>

              {/* Multi-Product Selection & Preview */}
              <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#183D32]">
                      Select Newly Launched Product(s) ({settings.newlyLaunchedProductIds.length} selected)
                    </div>
                    <div className="text-[11px] text-[#7B7E76]">
                      Click any published product below to spotlight it as a Newly Launched arrival inside the Home Hero section.
                    </div>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={launchSearch}
                      onChange={e => setLaunchSearch(e.target.value)}
                      placeholder="Filter products..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto pr-1">
                  {products
                    .filter(p => p.status === 'published')
                    .filter(p => {
                      const q = launchSearch.trim().toLowerCase();
                      if (!q) return true;
                      return `${p.name} ${p.sku || ''}`.toLowerCase().includes(q);
                    })
                    .map(p => {
                      const selectedIdx = settings.newlyLaunchedProductIds.indexOf(p.id);
                      const checked = selectedIdx >= 0;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              newlyLaunchedProductIds: checked
                                ? settings.newlyLaunchedProductIds.filter(x => x !== p.id)
                                : [...settings.newlyLaunchedProductIds, p.id].slice(0, 12),
                            })
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border cursor-pointer font-medium transition-colors ${
                            checked
                              ? 'bg-[#183D32] text-white border-[#183D32]'
                              : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:border-[#C8A96B]'
                          }`}
                        >
                          {p.image && (
                            <img
                              src={p.image}
                              alt=""
                              className="w-4 h-4 rounded-full object-cover shrink-0"
                            />
                          )}
                          <span>{p.name}</span>
                          {selectedIdx === 0 && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#C8A96B] text-[#150d09] font-bold">
                              Primary
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>

                {settings.newlyLaunchedProductIds.length > 0 && (
                  <div className="pt-2 border-t border-[#E9E4D9] flex flex-wrap gap-2.5">
                    {settings.newlyLaunchedProductIds
                      .map(id => products.find(p => p.id === id))
                      .filter(Boolean)
                      .map((p: any) => (
                        <div
                          key={p.id}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white border border-[#DFC996]"
                        >
                          <img
                            src={p.image}
                            alt={p.name}
                            className="w-10 h-10 rounded-lg object-cover border border-[#E9E4D9] shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#183D32] truncate max-w-[180px]">{p.name}</div>
                            <div className="text-[10px] text-[#7B7E76]">
                              {p.sku || p.id} • 40%: ₹{p.price}
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </AdminCard>

            {/* Newly Added Products Carousel Strip (Below Hero Grid) */}
            <AdminCard className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[#183D32]">
                  <Sparkles className="w-5 h-5 text-[#C8A96B]" />
                  <div>
                    <h2 className="font-admin-serif text-xl font-semibold">
                      Newly Added Products Carousel
                    </h2>
                    <p className="text-[11px] text-[#7B7E76]">
                      Controls the horizontal product strip shown directly beneath the Home Hero section (desktop 6-card carousel, mobile swipe strip).
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] cursor-pointer font-semibold text-[#183D32]">
                    <input
                      type="checkbox"
                      checked={settings.newlyAddedSectionEnabled}
                      onChange={e =>
                        setSettings({ ...settings, newlyAddedSectionEnabled: e.target.checked })
                      }
                      className="accent-[#183D32] rounded"
                    />
                    <span>Show Carousel on Home</span>
                  </label>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void persistWebsiteSettings(
                        settings,
                        'Newly Added Products carousel updated live on the Home page.'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-[#C8A96B]" />
                    <span>{saving ? 'Saving...' : 'Save Section'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Section Title</label>
                  <input
                    value={settings.newlyAddedSectionTitle}
                    onChange={e =>
                      setSettings({ ...settings, newlyAddedSectionTitle: e.target.value })
                    }
                    placeholder="Newly Added Products"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div className="flex items-end">
                  <div className="text-[11px] text-[#5C6058] bg-[#FAF3E3] border border-[#E8D5A7] rounded-xl px-3.5 py-2.5 w-full">
                    Leave empty to auto-display your Hero Spotlight / latest published products. Select up to <strong>12 products</strong> to control the exact carousel order.
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#183D32]">
                    Select &amp; Order Carousel Products ({settings.newlyAddedProductIds.length}/12 selected)
                  </div>
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    {settings.newlyAddedProductIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSettings({ ...settings, newlyAddedProductIds: [] })}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#C65B50] hover:bg-[#FCECEB] border border-[#F2C3BE] bg-white cursor-pointer shrink-0"
                      >
                        Clear All
                      </button>
                    )}
                    <div className="relative flex-1 sm:w-64">
                      <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={newlyAddedSearch}
                        onChange={e => setNewlyAddedSearch(e.target.value)}
                        placeholder="Search published products..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pr-1">
                  {products
                    .filter(p => p.status === 'published')
                    .filter(p => {
                      const q = newlyAddedSearch.trim().toLowerCase();
                      if (!q) return true;
                      return `${p.name} ${p.sku || ''}`.toLowerCase().includes(q);
                    })
                    .map(p => {
                      const selectedIdx = settings.newlyAddedProductIds.indexOf(p.id);
                      const checked = selectedIdx >= 0;
                      const limitReached = !checked && settings.newlyAddedProductIds.length >= 12;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={limitReached}
                          onClick={() =>
                            setSettings({
                              ...settings,
                              newlyAddedProductIds: checked
                                ? settings.newlyAddedProductIds.filter(x => x !== p.id)
                                : [...settings.newlyAddedProductIds, p.id].slice(0, 12),
                            })
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border font-medium transition-colors ${
                            checked
                              ? 'bg-[#183D32] text-white border-[#183D32] cursor-pointer'
                              : limitReached
                                ? 'bg-[#EFECE4] text-[#9A9E96] border-[#E9E4D9] cursor-not-allowed'
                                : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:border-[#C8A96B] cursor-pointer'
                          }`}
                        >
                          {p.image && (
                            <img
                              src={p.image}
                              alt=""
                              className="w-4 h-4 rounded-full object-cover shrink-0"
                            />
                          )}
                          <span>{p.name}</span>
                          {checked && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#C8A96B] text-[#150d09] font-bold">
                              #{selectedIdx + 1}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>

                {settings.newlyAddedProductIds.length > 0 && (
                  <div className="pt-2.5 border-t border-[#E9E4D9] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {settings.newlyAddedProductIds
                      .map((id, idx) => ({ id, idx, product: products.find(p => p.id === id) }))
                      .filter(entry => Boolean(entry.product))
                      .map(({ id, idx, product: p }) => (
                        <div
                          key={id}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white border border-[#DFC996]"
                        >
                          <span className="text-[10px] font-bold text-[#8F6C2B] tabular-nums w-5 shrink-0">
                            {idx + 1}.
                          </span>
                          <img
                            src={p.image}
                            alt={p.name}
                            className="w-9 h-9 rounded-lg object-cover border border-[#E9E4D9] shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-[#183D32] truncate text-[11.5px]">{p.name}</div>
                            <div className="text-[10px] text-[#7B7E76] truncate">
                              {p.sku || p.id} • ₹{p.price}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              aria-label={`Move ${p.name} earlier`}
                              onClick={() => {
                                const next = [...settings.newlyAddedProductIds];
                                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                setSettings({ ...settings, newlyAddedProductIds: next });
                              }}
                              className="p-1 rounded-md hover:bg-[#F8F6F0] text-[#5C6058] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === settings.newlyAddedProductIds.length - 1}
                              aria-label={`Move ${p.name} later`}
                              onClick={() => {
                                const next = [...settings.newlyAddedProductIds];
                                [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                setSettings({ ...settings, newlyAddedProductIds: next });
                              }}
                              className="p-1 rounded-md hover:bg-[#F8F6F0] text-[#5C6058] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${p.name} from carousel`}
                              onClick={() =>
                                setSettings({
                                  ...settings,
                                  newlyAddedProductIds: settings.newlyAddedProductIds.filter(x => x !== id),
                                })
                              }
                              className="p-1 rounded-md hover:bg-[#FCECEB] text-[#C65B50] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </AdminCard>

            {/* Promotional Sections */}
            <AdminCard className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-admin-serif text-xl font-semibold text-[#183D32]">
                  Promotional Callout Sections
                </h2>
                <button
                  type="button"
                  onClick={() =>
                    setSettings({
                      ...settings,
                      promotionalSections: [
                        ...settings.promotionalSections,
                        { title: '', subtitle: '', active: true },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Section</span>
                </button>
              </div>
              {settings.promotionalSections.map((sec, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      value={sec.title}
                      onChange={e => {
                        const next = [...settings.promotionalSections];
                        next[idx] = { ...sec, title: e.target.value };
                        setSettings({ ...settings, promotionalSections: next });
                      }}
                      placeholder="Section heading"
                      className="flex-1 px-3 py-2 rounded-lg border border-[#E9E4D9] bg-white font-semibold"
                    />
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sec.active}
                        onChange={e => {
                          const next = [...settings.promotionalSections];
                          next[idx] = { ...sec, active: e.target.checked };
                          setSettings({ ...settings, promotionalSections: next });
                        }}
                        className="accent-[#183D32]"
                      />
                      <span>Active</span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setSettings({
                          ...settings,
                          promotionalSections: settings.promotionalSections.filter((_, i) => i !== idx),
                        })
                      }
                      className="p-1.5 text-[#C65B50] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <input
                    value={sec.subtitle}
                    onChange={e => {
                      const next = [...settings.promotionalSections];
                      next[idx] = { ...sec, subtitle: e.target.value };
                      setSettings({ ...settings, promotionalSections: next });
                    }}
                    placeholder="Section subtitle / copy"
                    className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-white"
                  />
                </div>
              ))}
            </AdminCard>

            {/* Contact, Social & Policies */}
            <AdminCard className="space-y-4">
              <h2 className="font-admin-serif text-xl font-semibold text-[#183D32]">
                Contact, Social Channels &amp; Legal Policies
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Concierge Phone</label>
                  <input
                    value={settings.contactPhone}
                    onChange={e => setSettings({ ...settings, contactPhone: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Support Email</label>
                  <input
                    value={settings.contactEmail}
                    onChange={e => setSettings({ ...settings, contactEmail: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Dispatch Location</label>
                  <input
                    value={settings.dispatchLocation}
                    onChange={e => setSettings({ ...settings, dispatchLocation: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>

                <div>
                  <label className="block font-medium text-[#252923] mb-1">Instagram URL</label>
                  <input
                    value={settings.socialLinks.instagram}
                    onChange={e =>
                      setSettings({
                        ...settings,
                        socialLinks: { ...settings.socialLinks, instagram: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Facebook URL</label>
                  <input
                    value={settings.socialLinks.facebook}
                    onChange={e =>
                      setSettings({
                        ...settings,
                        socialLinks: { ...settings.socialLinks, facebook: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">WhatsApp Number</label>
                  <input
                    value={settings.socialLinks.whatsapp}
                    onChange={e =>
                      setSettings({
                        ...settings,
                        socialLinks: { ...settings.socialLinks, whatsapp: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Shipping Information</label>
                  <textarea
                    rows={3}
                    value={settings.shippingInfo}
                    onChange={e => setSettings({ ...settings, shippingInfo: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Return &amp; Refund Policy</label>
                  <textarea
                    rows={3}
                    value={settings.returnPolicy}
                    onChange={e => setSettings({ ...settings, returnPolicy: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Privacy Policy</label>
                  <textarea
                    rows={3}
                    value={settings.privacyPolicy}
                    onChange={e => setSettings({ ...settings, privacyPolicy: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#252923] mb-1">Terms &amp; Conditions</label>
                  <textarea
                    rows={3}
                    value={settings.termsAndConditions}
                    onChange={e => setSettings({ ...settings, termsAndConditions: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                  />
                </div>
              </div>
            </AdminCard>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4 text-[#C8A96B]" />
                <span>{saving ? 'Saving...' : 'Save Website Settings'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </AdminLayout>
  );
}
