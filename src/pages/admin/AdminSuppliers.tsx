import { useEffect, useState } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  History,
  ShieldCheck,
  RefreshCw,
  FileText,
  Building2,
  MapPin,
  Calendar,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Sparkles,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import {
  AdminCard,
  AdminModal,
  ConfirmDialog,
  LoadingSkeleton,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { apiRequest, ApiError } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';
import { normalizeGstin, validateGstin } from '../../../shared/gstin';

interface GstConfigStatus {
  configured: boolean;
  host: string;
  docsUrl: string;
  rapidApiUrl: string;
}

const COMPLIANCE_STYLE: Record<string, { bg: string; text: string; border: string; label: string }> = {
  green: { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200', label: 'Green (Compliant)' },
  yellow: { bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', label: 'Yellow (Watch)' },
  orange: { bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200', label: 'Orange (Delayed)' },
  red: { bg: 'bg-red-50', text: 'text-red-700', border: 'border-red-200', label: 'Red (Non-Compliant)' },
  black: { bg: 'bg-neutral-900', text: 'text-white', border: 'border-neutral-700', label: 'Black (Suspended)' },
};

function formatDisplayDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function AdminSuppliers() {
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [gstConfig, setGstConfig] = useState<GstConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [historyData, setHistoryData] = useState<{ supplier: any; purchases: any[] } | null>(null);

  // GST Intelligence Modal State
  const [gstModalSupplier, setGstModalSupplier] = useState<any | null>(null);
  const [gstModalTab, setGstModalTab] = useState<'profile' | 'returns' | 'turnover'>('profile');
  const [gstSyncingId, setGstSyncingId] = useState<string | null>(null);
  const [gstModalNotice, setGstModalNotice] = useState<{
    type: 'ok' | 'warn' | 'err' | 'setup';
    text: string;
    retryAfterSeconds?: number | null;
    exhaustedPending?: boolean;
  } | null>(null);
  const [autoRetryCountdown, setAutoRetryCountdown] = useState<number | null>(null);
  const [autoRetryAttempt, setAutoRetryAttempt] = useState(0);
  const [lookupLoading, setLookupLoading] = useState(false);
  const MAX_AUTO_RETRIES = 3;

  const [form, setForm] = useState({
    supplierName: '',
    businessName: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    gstin: '',
    gstTurnoverSlab: '',
    paymentTerms: 'Net 15 Days',
    notes: '',
  });

  const liveGstinCheck = form.gstin.trim() ? validateGstin(form.gstin) : null;

  const load = async () => {
    setLoading(true);
    try {
      const [supRes, cfgRes] = await Promise.all([
        apiRequest<{ suppliers: any[] }>('/api/admin/suppliers'),
        apiRequest<GstConfigStatus>('/api/admin/suppliers/gst-config').catch(() => null),
      ]);
      const list = supRes.suppliers || [];
      setSuppliers(list);
      if (cfgRes) setGstConfig(cfgRes);
      setGstModalSupplier((curr: any) =>
        curr ? list.find(s => s.id === curr.id) || curr : null
      );
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load suppliers.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      supplierName: '',
      businessName: '',
      contactPerson: '',
      phone: '',
      email: '',
      address: '',
      gstin: '',
      gstTurnoverSlab: '',
      paymentTerms: 'Net 15 Days',
      notes: '',
    });
    setFormOpen(true);
  };

  const openEdit = (s: any) => {
    setEditingId(s.id);
    setForm({
      supplierName: s.supplierName || '',
      businessName: s.businessName || '',
      contactPerson: s.contactPerson || '',
      phone: s.phone || '',
      email: s.email || '',
      address: s.address || '',
      gstin: s.gstin || '',
      gstTurnoverSlab: s.gstTurnoverSlab || '',
      paymentTerms: s.paymentTerms || 'Net 15 Days',
      notes: s.notes || '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingId) {
        await apiRequest(`/api/admin/suppliers/${editingId}`, { method: 'PUT', body: form });
        setToast({ type: 'ok', text: 'Supplier updated.' });
      } else {
        await apiRequest('/api/admin/suppliers', { method: 'POST', body: form });
        setToast({ type: 'ok', text: 'Supplier added.' });
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Save failed.' });
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await apiRequest(`/api/admin/suppliers/${deleteId}`, { method: 'DELETE' });
      setToast({ type: 'ok', text: 'Supplier removed.' });
      setDeleteId(null);
      await load();
    } catch (err) {
      setDeleteId(null);
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Cannot delete supplier.' });
    }
  };

  const viewHistory = async (supplier: any) => {
    try {
      const res = await apiRequest<{ purchases: any[] }>(`/api/admin/suppliers/${supplier.id}/history`);
      setHistoryData({ supplier, purchases: res.purchases || [] });
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load supplier purchase history.',
      });
    }
  };

  const handleLookupInForm = async () => {
    const clean = normalizeGstin(form.gstin);
    const check = validateGstin(clean);
    if (!check.valid) {
      setToast({ type: 'err', text: check.error || 'Enter a valid 15-character GSTIN.' });
      return;
    }
    setLookupLoading(true);
    try {
      const res = await apiRequest<any>('/api/admin/suppliers/gst-lookup', {
        method: 'POST',
        body: { gstin: clean },
      });
      const profile = res?.profileResult?.data;
      if (profile) {
        setForm(prev => ({
          ...prev,
          gstin: profile.gstin || clean,
          businessName: prev.businessName.trim() || profile.tradeName || profile.legalName || '',
          supplierName: prev.supplierName.trim() || profile.tradeName || profile.legalName || '',
          address: prev.address.trim() || profile.principalPlaceOfBusiness || '',
        }));
        setToast({
          type: 'ok',
          text: `GSTIN verified: ${profile.legalName || profile.tradeName || clean} (${profile.registrationStatus || 'Fetched'}).`,
        });
      } else {
        const msg =
          res?.profileResult?.message ||
          'GST portal data is queued (`DATA_NOT_READY`). Try syncing again after cooldown.';
        setToast({ type: 'err', text: msg });
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'GST lookup failed.',
      });
    } finally {
      setLookupLoading(false);
    }
  };

  const openGstModal = (supplier: any) => {
    setGstModalSupplier(supplier);
    setGstModalTab('profile');
    setGstModalNotice(null);
    setAutoRetryCountdown(null);
    setAutoRetryAttempt(0);
  };

  useEffect(() => {
    if (!gstModalSupplier) {
      setAutoRetryCountdown(null);
      setAutoRetryAttempt(0);
      return;
    }
    if (autoRetryCountdown === null) return;
    if (autoRetryCountdown <= 0) {
      setAutoRetryCountdown(null);
      void handleSyncSupplierGst(gstModalSupplier, autoRetryAttempt);
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoRetryCountdown(prev => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRetryCountdown, gstModalSupplier]);

  const handleSyncSupplierGst = async (supplier: any, attemptNumber = 0) => {
    if (!supplier?.gstin?.trim()) {
      setGstModalNotice({
        type: 'err',
        text: 'Add a 15-character GSTIN to this supplier first before syncing.',
      });
      return;
    }
    if (attemptNumber === 0) {
      setAutoRetryCountdown(null);
      setAutoRetryAttempt(0);
    }
    setGstSyncingId(supplier.id);
    setGstModalNotice(null);
    try {
      const res = await apiRequest<any>(`/api/admin/suppliers/${supplier.id}/gst-sync`, {
        method: 'POST',
        body: { gstin: supplier.gstin },
      });
      if (res.supplier) {
        setSuppliers(prev =>
          prev.map(row => (row.id === res.supplier.id ? { ...row, ...res.supplier } : row))
        );
        setGstModalSupplier((curr: any) =>
          curr && curr.id === res.supplier.id ? { ...curr, ...res.supplier } : curr
        );
      }

      const anyPending = Boolean(res.profileResult?.pending || res.returnsResult?.pending);
      if (anyPending) {
        const waitSec = Math.max(
          5,
          Math.min(
            30,
            res.profileResult?.retryAfterSeconds || res.returnsResult?.retryAfterSeconds || 10
          )
        );
        if (attemptNumber < MAX_AUTO_RETRIES) {
          const nextAttempt = attemptNumber + 1;
          setAutoRetryAttempt(nextAttempt);
          setAutoRetryCountdown(waitSec);
          setGstModalNotice({
            type: 'warn',
            text:
              res.profileResult?.message ||
              res.returnsResult?.message ||
              'This GSTIN is valid, and Jamku is still fetching its live record from the GST portal.',
            retryAfterSeconds: waitSec,
            exhaustedPending: false,
          });
        } else {
          setAutoRetryCountdown(null);
          setAutoRetryAttempt(0);
          setGstModalNotice({
            type: 'warn',
            text: `${supplier.gstin} is valid, but Jamku's backend still hasn't received the record from the Indian GST portal after ${MAX_AUTO_RETRIES} automatic checks (202 DATA_NOT_READY). No daily quota was deducted.`,
            retryAfterSeconds: null,
            exhaustedPending: true,
          });
        }
      } else if (res.profileResult?.ok || res.returnsResult?.ok) {
        setAutoRetryCountdown(null);
        setAutoRetryAttempt(0);
        setGstModalNotice({
          type: 'ok',
          text: res.message || 'GST profile and return filings synced cleanly.',
        });
      } else {
        setAutoRetryCountdown(null);
        setAutoRetryAttempt(0);
        setGstModalNotice({
          type: 'err',
          text: res.message || 'Unable to sync GST details.',
        });
      }
    } catch (err) {
      setAutoRetryCountdown(null);
      setAutoRetryAttempt(0);
      if (
        err instanceof ApiError &&
        (err.code === 'GST_API_KEY_MISSING' || err.code === 'RAPIDAPI_NOT_SUBSCRIBED')
      ) {
        setGstModalNotice({
          type: 'setup',
          text: err.message,
        });
      } else {
        setGstModalNotice({
          type: 'err',
          text: err instanceof ApiError ? err.message : 'Unable to sync GST details right now.',
          retryAfterSeconds: err instanceof ApiError ? err.retryAfterSeconds ?? null : null,
        });
      }
    } finally {
      setGstSyncingId(null);
    }
  };

  const renderCompliancePill = (category?: string | null) => {
    if (!category) return null;
    const style = COMPLIANCE_STYLE[String(category).toLowerCase()] || {
      bg: 'bg-[#F8F6F0]',
      text: 'text-[#5C6058]',
      border: 'border-[#E9E4D9]',
      label: category,
    };
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${style.bg} ${style.text} ${style.border}`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
        <span>{style.label}</span>
      </span>
    );
  };

  const activeProfile = gstModalSupplier?.gstProfile;
  const activeReturns: any[] = Array.isArray(gstModalSupplier?.gstReturns)
    ? gstModalSupplier.gstReturns
    : [];
  const activeFreq: Record<string, string> = gstModalSupplier?.gstFilingFrequency || {};
  const activeOfflineCheck = gstModalSupplier?.gstin
    ? validateGstin(gstModalSupplier.gstin)
    : null;

  return (
    <AdminLayout
      title="Dry Fruit Suppliers"
      subtitle="Manage growers, mandi traders, live GSTIN profiles, return filing history, payment terms, and payables."
      actions={
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={gstConfig?.docsUrl || 'https://gst.jamku.app/apidocs'}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[11px] font-semibold border transition ${
              gstConfig?.configured
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
            }`}
            title="GST Return Status v2 API Documentation"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {gstConfig?.configured ? 'Jamku GST v2 API Ready' : 'Setup RapidAPI GST Key'}
            </span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#183D32] text-white cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#C8A96B]" />
            <span>Add Supplier</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        <AdminCard>
          {loading ? (
            <LoadingSkeleton rows={4} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                    <th className="py-3 pr-3">Supplier / Business</th>
                    <th className="py-3 pr-3">Contact</th>
                    <th className="py-3 pr-3">GSTIN &amp; Compliance</th>
                    <th className="py-3 pr-3">Returns</th>
                    <th className="py-3 pr-3">Terms</th>
                    <th className="py-3 pr-3">Total Volume</th>
                    <th className="py-3 pr-3">Outstanding</th>
                    <th className="py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E4D9]">
                  {suppliers.map(s => {
                    const prof = s.gstProfile;
                    const returnsCount = Array.isArray(s.gstReturns) ? s.gstReturns.length : 0;
                    const isSyncing = gstSyncingId === s.id;
                    return (
                      <tr key={s.id} className="hover:bg-[#FAF8F3]/60">
                        <td className="py-3 pr-3">
                          <div className="font-semibold text-[#183D32]">{s.supplierName}</div>
                          <div className="text-[11px] text-[#888B83]">
                            {prof?.legalName && prof.legalName !== s.businessName
                              ? `${s.businessName} • ${prof.legalName}`
                              : s.businessName}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div>{s.contactPerson}</div>
                          <div className="text-[11px] text-[#888B83]">{s.phone}</div>
                        </td>
                        <td className="py-3 pr-3">
                          {s.gstin ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => openGstModal(s)}
                                  className="font-mono text-[11px] font-semibold text-[#183D32] hover:underline cursor-pointer"
                                  title="Inspect full GST Profile & Return Filings"
                                >
                                  {s.gstin}
                                </button>
                                {s.gstChecksumValid === true && (
                                  <span className="px-1.5 py-0.2 rounded-full text-[9px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    Checksum OK
                                  </span>
                                )}
                                {s.gstChecksumValid === false && (
                                  <span className="px-1.5 py-0.2 rounded-full text-[9px] font-semibold bg-red-50 text-red-700 border border-red-200">
                                    Invalid Checksum
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-[#5C6058]">
                                {s.gstStateName && (
                                  <span>
                                    {s.gstStateCode} • {s.gstStateName}
                                  </span>
                                )}
                                {prof?.registrationStatus && (
                                  <span
                                    className={`px-1.5 py-0.2 rounded-full font-semibold ${
                                      String(prof.registrationStatus).toLowerCase() === 'active'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-red-50 text-red-700'
                                    }`}
                                  >
                                    {prof.registrationStatus}
                                  </span>
                                )}
                                {renderCompliancePill(prof?.complianceCategory)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#888B83]">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          {s.gstin ? (
                            <button
                              type="button"
                              onClick={() => openGstModal(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF3E3] hover:bg-[#F3E5C2] border border-[#E8D5A7] text-[#183D32] font-semibold text-[11px] cursor-pointer transition"
                            >
                              {isSyncing ? (
                                <RefreshCw className="w-3 h-3 animate-spin text-[#C8A96B]" />
                              ) : (
                                <FileText className="w-3 h-3 text-[#C8A96B]" />
                              )}
                              <span>
                                {returnsCount > 0
                                  ? `${returnsCount} Filing${returnsCount === 1 ? '' : 's'}`
                                  : prof
                                  ? 'GST Profile'
                                  : 'View GST'}
                              </span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#888B83]">No GSTIN</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">{s.paymentTerms}</td>
                        <td className="py-3 pr-3 font-semibold">{formatINR(s.totalVolume || 0)}</td>
                        <td className="py-3 pr-3 font-bold text-[#C65B50]">
                          {formatINR(s.outstandingBalance || 0)}
                        </td>
                        <td className="py-3">
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => openGstModal(s)}
                              className="p-1.5 rounded-lg hover:bg-[#F8F6F0] text-[#183D32] cursor-pointer"
                              title="GST Profile, Returns & Compliance"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-[#245746]" />
                            </button>
                            <button
                              onClick={() => viewHistory(s)}
                              className="p-1.5 rounded-lg hover:bg-[#F8F6F0] text-[#245746] cursor-pointer"
                              title="Purchase History"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEdit(s)}
                              className="p-1.5 rounded-lg hover:bg-[#F8F6F0] text-[#183D32] cursor-pointer"
                              title="Edit"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setDeleteId(s.id)}
                              className="p-1.5 rounded-lg hover:bg-[#FCECEB] text-[#C65B50] cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>

        {/* ADD / EDIT SUPPLIER MODAL */}
        <AdminModal
          open={formOpen}
          onClose={() => setFormOpen(false)}
          title={editingId ? 'Edit Supplier' : 'Add Dry Fruit Supplier'}
          maxWidth="max-w-xl"
        >
          <form onSubmit={handleSave} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={form.supplierName}
                onChange={e => setForm({ ...form, supplierName: e.target.value })}
                placeholder="Supplier Name *"
                className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
              <input
                type="text"
                value={form.businessName}
                onChange={e => setForm({ ...form, businessName: e.target.value })}
                placeholder="Business Name"
                className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
              <input
                type="text"
                value={form.contactPerson}
                onChange={e => setForm({ ...form, contactPerson: e.target.value })}
                placeholder="Contact Person"
                className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
              <input
                type="tel"
                required
                value={form.phone}
                onChange={e => setForm({ ...form, phone: e.target.value })}
                placeholder="Phone *"
                className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
              <input
                type="email"
                value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                placeholder="Email"
                className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
              <input
                type="text"
                value={form.gstTurnoverSlab}
                onChange={e => setForm({ ...form, gstTurnoverSlab: e.target.value })}
                placeholder="Declared Turnover Slab (Optional)"
                className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
            </div>

            <div className="p-3 rounded-2xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={form.gstin}
                  onChange={e => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                  placeholder="15-Char GSTIN (e.g. 01ACMPD4212H1ZA)"
                  maxLength={15}
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white border border-[#E9E4D9] font-mono uppercase"
                />
                <button
                  type="button"
                  disabled={lookupLoading || !liveGstinCheck?.valid}
                  onClick={() => void handleLookupInForm()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#183D32] text-white font-semibold text-[11px] cursor-pointer disabled:opacity-45"
                >
                  {lookupLoading ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#C8A96B]" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#C8A96B]" />
                  )}
                  <span>Verify &amp; Auto-Fill</span>
                </button>
              </div>
              {liveGstinCheck && (
                <div
                  className={`text-[11px] flex items-center gap-1.5 ${
                    liveGstinCheck.valid ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {liveGstinCheck.valid ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Valid GSTIN Checksum • PAN: <strong>{liveGstinCheck.pan}</strong> • State:{' '}
                        <strong>
                          {liveGstinCheck.stateCode} ({liveGstinCheck.stateName || 'India'})
                        </strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{liveGstinCheck.error}</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <input
              type="text"
              value={form.address}
              onChange={e => setForm({ ...form, address: e.target.value })}
              placeholder="Address"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <input
              type="text"
              value={form.paymentTerms}
              onChange={e => setForm({ ...form, paymentTerms: e.target.value })}
              placeholder="Payment Terms"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <textarea
              rows={2}
              value={form.notes}
              onChange={e => setForm({ ...form, notes: e.target.value })}
              placeholder="Notes"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer"
              >
                Save Supplier
              </button>
            </div>
          </form>
        </AdminModal>

        {/* FULL SUPPLIER GST INTELLIGENCE, RETURN FILINGS & TURNOVER MODAL */}
        <AdminModal
          open={Boolean(gstModalSupplier)}
          onClose={() => setGstModalSupplier(null)}
          title={`GST Profile & Return Filings — ${gstModalSupplier?.supplierName || ''}`}
          subtitle={
            gstModalSupplier?.gstin
              ? `GSTIN: ${gstModalSupplier.gstin}${gstModalSupplier.gstStateName ? ` • ${gstModalSupplier.gstStateName} (${gstModalSupplier.gstStateCode})` : ''}`
              : 'No GSTIN configured for this supplier'
          }
          maxWidth="max-w-3xl"
        >
          {gstModalSupplier && (
            <div className="space-y-4 text-xs">
              {/* Header Identity Strip & Live Sync Control */}
              <div className="p-4 rounded-2xl bg-[#183D32] text-white flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-[#C8A96B]">
                      {gstModalSupplier.gstin || 'NO GSTIN'}
                    </span>
                    {activeProfile?.registrationStatus && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          String(activeProfile.registrationStatus).toLowerCase() === 'active'
                            ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                            : 'bg-red-500/20 text-red-200 border border-red-400/40'
                        }`}
                      >
                        {activeProfile.registrationStatus}
                      </span>
                    )}
                    {renderCompliancePill(activeProfile?.complianceCategory)}
                  </div>
                  <div className="text-[11px] text-white/80 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      PAN:{' '}
                      <strong className="text-white font-mono">
                        {activeProfile?.pan || activeOfflineCheck?.pan || '—'}
                      </strong>
                    </span>
                    <span>
                      Checksum:{' '}
                      <strong className="text-white">
                        {activeOfflineCheck?.valid
                          ? 'Valid (Mod-36)'
                          : gstModalSupplier.gstin
                          ? 'Check Failed'
                          : 'N/A'}
                      </strong>
                    </span>
                    {gstModalSupplier.gstLastSyncedAt && (
                      <span>
                        Last Synced: {formatDisplayDate(gstModalSupplier.gstLastSyncedAt)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {gstModalSupplier.gstQuotaRemaining !== null &&
                    gstModalSupplier.gstQuotaRemaining !== undefined && (
                      <span className="text-[10px] px-2.5 py-1 rounded-full bg-white/10 text-white/90">
                        Quota: {gstModalSupplier.gstQuotaRemaining}/
                        {gstModalSupplier.gstQuotaLimit || '?'} ({gstModalSupplier.gstQuotaWindow || 'window'})
                      </span>
                    )}
                  <button
                    type="button"
                    disabled={
                      gstSyncingId === gstModalSupplier.id || !gstModalSupplier.gstin?.trim()
                    }
                    onClick={() => void handleSyncSupplierGst(gstModalSupplier)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C8A96B] hover:bg-[#d8bb80] text-[#183D32] font-bold text-xs cursor-pointer disabled:opacity-50 transition"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        gstSyncingId === gstModalSupplier.id ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {gstSyncingId === gstModalSupplier.id
                        ? 'Syncing GST...'
                        : 'Sync Live GST Data'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Notice / RapidAPI Key Setup / 202 Pending Callout */}
              {gstModalNotice && (
                <div
                  className={`p-3.5 rounded-2xl border space-y-2 ${
                    gstModalNotice.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : gstModalNotice.type === 'warn' || gstModalNotice.type === 'setup'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {gstModalNotice.type === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                    ) : gstModalNotice.type === 'warn' || gstModalNotice.type === 'setup' ? (
                      <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                    )}
                    <div className="space-y-1">
                      <div className="font-semibold">{gstModalNotice.text}</div>
                      {gstModalNotice.type === 'setup' && (
                        <ol className="list-decimal list-inside text-[11px] space-y-0.5 text-amber-900/90">
                          <li>
                            Subscribe (Free 100 req/day plan available) at{' '}
                            <a
                              href={
                                gstConfig?.rapidApiUrl ||
                                'https://rapidapi.com/adarshmadrecha/api/gst-return-status'
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline font-semibold"
                            >
                              GST Return Status on RapidAPI
                            </a>
                            .
                          </li>
                          <li>
                            Verify <code>RAPIDAPI_GST_KEY="your-key"</code> in{' '}
                            <code>.env.local</code> (and Render env variables), then click &ldquo;Sync
                            Live GST Data&rdquo;.
                          </li>
                        </ol>
                      )}
                      {autoRetryCountdown !== null && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] pt-0.5">
                          <span>
                            Auto-checking again in <strong>{autoRetryCountdown}s</strong> (attempt{' '}
                            {autoRetryAttempt}/{MAX_AUTO_RETRIES})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setAutoRetryCountdown(null);
                              setAutoRetryAttempt(0);
                            }}
                            className="underline font-semibold cursor-pointer hover:text-amber-700"
                          >
                            Stop Auto-Retry
                          </button>
                        </div>
                      )}
                      {gstModalNotice.exhaustedPending && (
                        <div className="flex flex-wrap items-center gap-3 text-[11px] pt-1">
                          <a
                            href="https://services.gst.gov.in/services/searchtp"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 underline font-semibold text-amber-900 hover:text-[#183D32]"
                          >
                            <span>Verify directly on Official GST Portal</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleSyncSupplierGst(gstModalSupplier, 0)}
                            className="underline font-semibold text-[#183D32] cursor-pointer"
                          >
                            Check Again Now
                          </button>
                        </div>
                      )}
                      {!autoRetryCountdown &&
                        !gstModalNotice.exhaustedPending &&
                        gstModalNotice.retryAfterSeconds && (
                          <div className="text-[11px]">
                            Recommended retry wait:{' '}
                            <strong>{gstModalNotice.retryAfterSeconds}s</strong>
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              )}

              {/* Modal Section Tabs */}
              <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E9E4D9] pb-2.5">
                {[
                  { id: 'profile', label: 'Profile & Compliance' },
                  { id: 'returns', label: `Return Filings (${activeReturns.length})` },
                  { id: 'turnover', label: 'Turnover & Procurement' },
                ].map(t => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setGstModalTab(t.id as any)}
                    className={`px-3.5 py-1.5 rounded-xl font-semibold text-xs cursor-pointer transition ${
                      gstModalTab === t.id
                        ? 'bg-[#183D32] text-white'
                        : 'bg-[#FAF8F3] text-[#5C6058] hover:bg-[#E9E4D9]/70'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: GST PROFILE & COMPLIANCE */}
              {gstModalTab === 'profile' && (
                <div className="space-y-4">
                  {!activeProfile ? (
                    <div className="p-6 rounded-2xl bg-[#FAF8F3] border border-[#E9E4D9] text-center space-y-2">
                      <Building2 className="w-8 h-8 text-[#C8A96B] mx-auto" />
                      <div className="font-semibold text-[#183D32]">
                        No Live GST Profile Synced Yet
                      </div>
                      <p className="text-[11px] text-[#5C6058] max-w-md mx-auto">
                        Click <strong>Sync Live GST Data</strong> above to fetch official GSTIN
                        registration identity, compliance category, jurisdiction, nature of
                        business, HSN codes, and return filing history via Jamku GST API v2.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                            Legal &amp; Trade Name
                          </div>
                          <div className="font-semibold text-[#183D32]">
                            {activeProfile.legalName || '—'}
                          </div>
                          <div className="text-[11px] text-[#5C6058]">
                            Trade Name: {activeProfile.tradeName || '—'}
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                            Registration &amp; Constitution
                          </div>
                          <div className="font-semibold text-[#183D32]">
                            {activeProfile.registrationType || '—'} •{' '}
                            {activeProfile.constitutionOfBusiness || '—'}
                          </div>
                          <div className="text-[11px] text-[#5C6058] flex items-center gap-1.5">
                            <Calendar className="w-3 h-3 text-[#C8A96B]" />
                            <span>
                              Registered: {formatDisplayDate(activeProfile.registrationDate)}
                              {activeProfile.cancellationDate
                                ? ` • Cancelled: ${formatDisplayDate(activeProfile.cancellationDate)}`
                                : ''}
                            </span>
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-[#C8A96B]" />
                            <span>Principal Place of Business</span>
                          </div>
                          <div className="text-[#252923] leading-relaxed">
                            {activeProfile.principalPlaceOfBusiness || '—'}
                          </div>
                          <div className="text-[11px] text-[#5C6058]">
                            Pincode: <strong className="font-mono">{activeProfile.pincode || '—'}</strong>
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                            Tax Jurisdiction
                          </div>
                          <div className="text-[#252923]">
                            Central: <strong>{activeProfile.jurisdiction?.central || '—'}</strong>
                          </div>
                          <div className="text-[11px] text-[#5C6058]">
                            State: <strong>{activeProfile.jurisdiction?.state || '—'}</strong>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-3 rounded-xl bg-white border border-[#E9E4D9] space-y-1.5">
                          <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                            Nature of Business
                          </div>
                          {Array.isArray(activeProfile.natureOfBusiness) &&
                          activeProfile.natureOfBusiness.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {activeProfile.natureOfBusiness.map((nba: string, idx: number) => (
                                <span
                                  key={`${nba}_${idx}`}
                                  className="px-2 py-0.5 rounded-full bg-[#FAF3E3] border border-[#E8D5A7] text-[#183D32] text-[11px] font-medium"
                                >
                                  {nba}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[#888B83]">None listed</div>
                          )}
                        </div>

                        <div className="p-3 rounded-xl bg-white border border-[#E9E4D9] space-y-1.5">
                          <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                            Registered HSN Codes
                          </div>
                          {activeProfile.hsn === null ? (
                            <div className="text-[11px] text-[#888B83]">
                              HSN list populates once Jamku&apos;s returns check has completed.
                            </div>
                          ) : Array.isArray(activeProfile.hsn) && activeProfile.hsn.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {activeProfile.hsn.map((code: string) => (
                                <span
                                  key={code}
                                  className="px-2 py-0.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] font-mono text-[11px] text-[#183D32]"
                                >
                                  {code}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] text-[#888B83]">No HSN codes reported</div>
                          )}
                        </div>
                      </div>

                      {activeProfile.meta && (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[11px] text-[#5C6058]">
                          <span>
                            Portal Markers — Profile:{' '}
                            <strong>{formatDisplayDate(activeProfile.meta.profileUpdatedAt)}</strong>{' '}
                            • Returns:{' '}
                            <strong>{formatDisplayDate(activeProfile.meta.returnsUpdatedAt)}</strong>
                          </span>
                          <span className="flex items-center gap-2">
                            {activeProfile.meta.stale && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold text-[10px]">
                                Stale (Refresh queued by Jamku)
                              </span>
                            )}
                            <span className="uppercase font-semibold">Plan: {activeProfile.meta.plan}</span>
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* TAB 2: RETURN FILINGS */}
              {gstModalTab === 'returns' && (
                <div className="space-y-4">
                  {Object.keys(activeFreq).length > 0 && (
                    <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-2">
                      <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                        Filing Frequency by Quarter
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(activeFreq)
                          .sort((a, b) => b[0].localeCompare(a[0]))
                          .map(([quarter, freq]) => (
                            <span
                              key={quarter}
                              className="px-2.5 py-1 rounded-lg bg-white border border-[#E9E4D9] text-[11px] font-medium text-[#183D32]"
                            >
                              <strong>{quarter}:</strong>{' '}
                              <span className="capitalize text-[#245746]">{String(freq)}</span>
                            </span>
                          ))}
                      </div>
                    </div>
                  )}

                  {activeReturns.length === 0 ? (
                    <div className="p-6 rounded-2xl bg-[#FAF8F3] border border-[#E9E4D9] text-center space-y-1.5">
                      <FileText className="w-7 h-7 text-[#C8A96B] mx-auto" />
                      <div className="font-semibold text-[#183D32]">No Return Filing Rows Stored Yet</div>
                      <p className="text-[11px] text-[#5C6058]">
                        Click <strong>Sync Live GST Data</strong> to load up to the latest 20 filed
                        GST returns (GSTR1, GSTR3B, CMP08) sorted newest first.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-[#E9E4D9] rounded-2xl">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="bg-[#FAF8F3] border-b border-[#E9E4D9] text-[#888B83] uppercase text-[10px]">
                            <th className="py-2.5 px-3">Return Type</th>
                            <th className="py-2.5 px-3">Financial Year</th>
                            <th className="py-2.5 px-3">Tax Period</th>
                            <th className="py-2.5 px-3">Filed On</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E9E4D9]">
                          {activeReturns.map((r: any, idx: number) => (
                            <tr
                              key={`${r.returnType}_${r.financialYear}_${r.taxPeriod}_${idx}`}
                              className="hover:bg-[#FAF8F3]/60"
                            >
                              <td className="py-2 px-3 font-semibold text-[#183D32]">
                                <span className="px-2 py-0.5 rounded-md bg-[#E7F3EE] text-[#183D32] text-[11px]">
                                  {r.returnType}
                                </span>
                              </td>
                              <td className="py-2 px-3 tabular-nums">{r.financialYear}</td>
                              <td className="py-2 px-3">{r.taxPeriod}</td>
                              <td className="py-2 px-3 tabular-nums text-[#5C6058]">
                                {formatDisplayDate(r.filedOn)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: TURNOVER & PROCUREMENT */}
              {gstModalTab === 'turnover' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3.5 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9]">
                      <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                        Our Purchase Volume
                      </div>
                      <div className="text-lg font-bold text-[#183D32] mt-1 tabular-nums">
                        {formatINR(gstModalSupplier.totalVolume || 0)}
                      </div>
                      <div className="text-[11px] text-[#5C6058]">
                        Across {gstModalSupplier.totalPurchases || 0} PO(s)
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9]">
                      <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                        Outstanding Payable
                      </div>
                      <div className="text-lg font-bold text-[#C65B50] mt-1 tabular-nums">
                        {formatINR(gstModalSupplier.outstandingBalance || 0)}
                      </div>
                      <div className="text-[11px] text-[#5C6058]">
                        Terms: {gstModalSupplier.paymentTerms}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9]">
                      <div className="text-[10px] uppercase tracking-wider text-[#888B83] font-semibold">
                        Declared Turnover Slab
                      </div>
                      <div className="text-sm font-bold text-[#183D32] mt-1.5">
                        {gstModalSupplier.gstTurnoverSlab || 'Not Recorded'}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setGstModalSupplier(null);
                          openEdit(gstModalSupplier);
                        }}
                        className="text-[11px] text-[#245746] hover:underline font-semibold mt-0.5 cursor-pointer"
                      >
                        Update in Edit Supplier →
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                      <span>Jamku GST API v2 Turnover Note</span>
                    </div>
                    <p>
                      Per{' '}
                      <a
                        href={gstConfig?.docsUrl || 'https://gst.jamku.app/apidocs'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-semibold"
                      >
                        gst.jamku.app/apidocs
                      </a>
                      , public <code>aggregateTurnover</code> (<code>aggreTurnOver</code>) and{' '}
                      <code>eInvoice.mandated</code> were removed in API v2 (reserved for upcoming v3
                      Pro). Use <strong>Profile &amp; Compliance</strong> and{' '}
                      <strong>Return Filings</strong> for live GST verification, and optionally
                      record the supplier&apos;s declared turnover slab above.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </AdminModal>

        <AdminModal
          open={Boolean(historyData)}
          onClose={() => setHistoryData(null)}
          title={`Purchase History — ${historyData?.supplier?.supplierName || ''}`}
        >
          {historyData && (
            <div className="space-y-2 text-xs">
              {historyData.purchases.length === 0 ? (
                <p className="text-[#888B83]">No purchases recorded for this supplier yet.</p>
              ) : (
                historyData.purchases.map((p: any) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] flex justify-between"
                  >
                    <span className="font-semibold">#{p.purchaseNumber}</span>
                    <span>{p.purchaseDate}</span>
                    <span className="capitalize">{p.paymentStatus}</span>
                    <span className="font-bold text-[#183D32]">{formatINR(p.totalAmount)}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </AdminModal>

        <ConfirmDialog
          open={Boolean(deleteId)}
          title="Delete Supplier"
          message="Remove this supplier from your vendor directory?"
          onConfirm={handleDelete}
          onCancel={() => setDeleteId(null)}
        />
      </div>
    </AdminLayout>
  );
}
