import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Upload,
  CheckCircle2,
  IndianRupee,
  Eye,
  Edit3,
  Trash2,
  RotateCcw,
  Search,
  X,
  AlertTriangle,
  FileText,
  Boxes,
  ClipboardList,
  Truck,
  Warehouse,
  GitMerge,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import { AdminPdfViewerModal, toAdminMediaUrl } from '../../components/admin/AdminPdfViewerModal';
import {
  PurchaseTrackingModal,
  PurchaseTrackingTableCell,
  PurchaseTrackingTimelineCard,
  type TrackingModalTarget,
} from '../../components/admin/PurchaseTrackingModal';
import {
  PURCHASE_COURIER_PARTNERS,
  resolveCourierMeta,
} from '../../../shared/courierTracking';
import {
  AdminCard,
  AdminModal,
  ConfirmDialog,
  EmptyState,
  LoadingSkeleton,
  PaginationBar,
  StatusBadge,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { apiRequest, ApiError, apiUpload } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

interface PurchaseShippingEntry {
  purchaseNumber: string;
  supplierName?: string | null;
  amount: number;
  sourceType?: 'purchase' | 'procurement';
}

const getPoShippingBreakdown = (po?: any): PurchaseShippingEntry[] => {
  if (!po) return [];
  if (Array.isArray(po.shippingBreakdown) && po.shippingBreakdown.length > 0) {
    return po.shippingBreakdown.map((e: any) => ({
      purchaseNumber: String(e?.purchaseNumber || po.purchaseNumber || ''),
      supplierName: e?.supplierName ? String(e.supplierName) : po.supplierName || null,
      amount: Number(Math.max(0, Number(e?.amount || 0)).toFixed(2)),
      sourceType: e?.sourceType === 'procurement' ? 'procurement' : 'purchase',
    }));
  }
  return [
    {
      purchaseNumber: String(po.purchaseNumber || ''),
      supplierName: po.supplierName || null,
      amount: Number(Math.max(0, Number(po.additionalExpenses || 0)).toFixed(2)),
      sourceType: 'purchase',
    },
  ];
};

interface PurchaseInvoiceEntry {
  url: string;
  label: string;
  purchaseNumber?: string | null;
  supplierName?: string | null;
  uploadedAt?: string | null;
}

const getPoInvoices = (po?: any): PurchaseInvoiceEntry[] => {
  if (!po) return [];
  const out: PurchaseInvoiceEntry[] = [];
  const seen = new Set<string>();
  const pushOne = (raw: any) => {
    const url = typeof raw === 'string' ? raw.trim() : String(raw?.url || '').trim();
    if (!url || seen.has(url)) return;
    seen.add(url);
    const poNum = (typeof raw === 'object' && raw?.purchaseNumber) || po.purchaseNumber || null;
    const supName = (typeof raw === 'object' && raw?.supplierName) || po.supplierName || null;
    const rawLabel = typeof raw === 'object' && raw?.label ? String(raw.label).trim() : '';
    const defaultLabel = poNum
      ? supName
        ? `${poNum} (${supName})`
        : poNum
      : 'Purchase Invoice';
    out.push({
      url,
      label: rawLabel || defaultLabel,
      purchaseNumber: poNum,
      supplierName: supName,
      uploadedAt: (typeof raw === 'object' && raw?.uploadedAt) || null,
    });
  };
  if (Array.isArray(po.invoiceFiles)) {
    for (const entry of po.invoiceFiles) pushOne(entry);
  }
  if (po.invoiceFile) pushOne(po.invoiceFile);
  return out;
};

interface PurchaseLineDraft {
  categoryId?: string;
  productId: string;
  quantity: number;
  purchasePrice: number;
  gstRate: number;
  batchNumber: string;
  expiryDate: string;
  inventoryType?: 'SURAT' | 'NON_SURAT' | null;
  sourceRef?: string | null;
  sourceSupplierName?: string | null;
}

const makeMergeKey = (rowKind: 'purchase' | 'procurement', id: string) =>
  `${rowKind === 'procurement' ? 'proc' : 'po'}:${id}`;

const getNormalizedMergeStatus = (row: any): 'received' | 'ordered' | 'partial' | 'cancelled' => {
  if (row.rowKind === 'procurement') {
    const st = String(row.status || 'PENDING').toUpperCase();
    if (st === 'CANCELLED') return 'cancelled';
    if (st === 'PARTIALLY_RECEIVED') return 'partial';
    return st === 'RECEIVED' ? 'received' : 'ordered';
  }
  const st = String(row.status || 'ordered');
  if (st === 'cancelled') return 'cancelled';
  return st === 'received' ? 'received' : 'ordered';
};

const getProductCategoryKey = (p?: any): string =>
  String(p?.categoryId || p?.category || '').trim();

export default function AdminPurchases() {
  const [purchases, setPurchases] = useState<any[]>([]);
  const [nonSuratProcurements, setNonSuratProcurements] = useState<any[]>([]);
  const [warehouseSummary, setWarehouseSummary] = useState<{
    suratCount: number;
    suratSpend: number;
    nonSuratPoCount: number;
    nonSuratPoSpend: number;
    nonSuratProcurementCount: number;
    nonSuratProcurementSpend: number;
    mergedNonSuratCount?: number;
    mergedNonSuratSpend?: number;
    nonSuratStandaloneCount?: number;
    nonSuratCount: number;
    nonSuratSpend: number;
    totalCombinedCount: number;
    totalCombinedSpend: number;
  } | null>(null);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingInvoice, setUploadingInvoice] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [liveMsg, setLiveMsg] = useState('');

  // Filters & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState<'all' | 'SURAT' | 'NON_SURAT'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ordered' | 'received'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'paid' | 'partial' | 'pending'>('all');
  const [trackingFilter, setTrackingFilter] = useState<'all' | 'missing' | 'in_transit' | 'delivered'>('all');
  const [page, setPage] = useState(1);
  const perPage = 10;

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPoId, setEditingPoId] = useState<string | null>(null);
  const [viewPo, setViewPo] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [billPreview, setBillPreview] = useState<{
    title: string;
    subtitle: string;
    url: string;
    documents?: Array<{ url: string; label: string; subtitle?: string }>;
    activeIndex?: number;
  } | null>(null);
  const [trackingTarget, setTrackingTarget] = useState<TrackingModalTarget | null>(null);

  // Merge Multiple Purchases & Non-Surat Procurements (Zero Inventory Impact)
  const [selectedMergeKeys, setSelectedMergeKeys] = useState<string[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergePrimaryKey, setMergePrimaryKey] = useState('');
  const [mergeDate, setMergeDate] = useState('');
  const [mergeNotes, setMergeNotes] = useState('');
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  // PO Form State
  const [supplierId, setSupplierId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [additionalExpenses, setAdditionalExpenses] = useState('0');
  const [shippingBreakdownDraft, setShippingBreakdownDraft] = useState<PurchaseShippingEntry[]>([]);
  const [paymentStatus, setPaymentStatus] = useState<'pending' | 'partial' | 'paid'>('paid');
  const [paidAmount, setPaidAmount] = useState('0');
  const [receiveImmediately, setReceiveImmediately] = useState(true);
  const [syncInventoryOnEdit, setSyncInventoryOnEdit] = useState(false);
  const [inventoryType, setInventoryType] = useState<'SURAT' | 'NON_SURAT'>('SURAT');
  const [invoiceFiles, setInvoiceFiles] = useState<PurchaseInvoiceEntry[]>([]);
  const [cloudInvoicesOpen, setCloudInvoicesOpen] = useState(false);
  const [cloudInvoicesLoading, setCloudInvoicesLoading] = useState(false);
  const [cloudInvoices, setCloudInvoices] = useState<
    Array<{
      url: string;
      publicId: string;
      fileName: string;
      format: string;
      bytes: number;
      createdAt: string;
      linkedPurchaseNumbers: string[];
      isUnlinked: boolean;
    }>
  >([]);
  const [notes, setNotes] = useState('');
  const [poCourierPartner, setPoCourierPartner] = useState('');
  const [poCustomCourier, setPoCustomCourier] = useState('');
  const [poTrackingNumber, setPoTrackingNumber] = useState('');
  const [lineItems, setLineItems] = useState<PurchaseLineDraft[]>([]);

  const load = async () => {
    setLoading(true);
    try {
      const [poRes, supRes, prodRes, catRes] = await Promise.all([
        apiRequest<{ purchases: any[]; nonSuratProcurements?: any[]; warehouseSummary?: any }>('/api/admin/purchases'),
        apiRequest<{ suppliers: any[] }>('/api/admin/suppliers'),
        apiRequest<{ products: any[] }>('/api/admin/erp/products'),
        apiRequest<{ categories: any[] }>('/api/admin/categories').catch(() => ({ categories: [] })),
      ]);
      setPurchases(poRes.purchases || []);
      setNonSuratProcurements(poRes.nonSuratProcurements || []);
      setWarehouseSummary(poRes.warehouseSummary || null);
      setSuppliers(supRes.suppliers || []);
      setProducts(prodRes.products || []);
      setCategories(catRes.categories || []);
      if (!supplierId && supRes.suppliers?.length) setSupplierId(supRes.suppliers[0].id);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load purchase orders.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, warehouseFilter, statusFilter, paymentFilter, trackingFilter]);

  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const availableCategories = useMemo(() => {
    const counts = new Map<string, number>();
    const byId = new Map<string, { id: string; name: string; count: number }>();

    for (const p of products) {
      const key = getProductCategoryKey(p);
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    for (const c of categories) {
      const key = String(c?.id || '').trim();
      if (!key) continue;
      byId.set(key, {
        id: key,
        name: String(c?.name || key),
        count: counts.get(key) || 0,
      });
    }

    for (const p of products) {
      const key = getProductCategoryKey(p);
      if (!key || byId.has(key)) continue;
      byId.set(key, {
        id: key,
        name: String(p?.categoryName || p?.category || key),
        count: counts.get(key) || 0,
      });
    }

    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, products]);

  const zeroOrLowProducts = useMemo(() => {
    return products
      .filter(p => Number(p.stock || 0) <= 0 || Number(p.stock || 0) <= Number(p.minStockAlert ?? 5))
      .sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0));
  }, [products]);

  const zeroStockCount = useMemo(
    () => products.filter(p => Number(p.stock || 0) <= 0).length,
    [products]
  );

  const summaryStats = useMemo(() => {
    const suratPos = purchases.filter(po => (po.inventoryType || 'SURAT') === 'SURAT');
    const nonSuratPos = purchases.filter(po => po.inventoryType === 'NON_SURAT');
    const fallbackSuratSpend = suratPos.reduce((s, po) => s + Number(po.totalAmount || 0), 0);
    const fallbackNonSuratPoSpend = nonSuratPos.reduce((s, po) => s + Number(po.totalAmount || 0), 0);
    const fallbackNonSuratProcSpend = nonSuratProcurements.reduce((s, pr) => s + Number(pr.totalCost || 0), 0);

    const pendingPayable = purchases.reduce(
      (s, po) => s + Math.max(0, Number(po.totalAmount || 0) - Number(po.paidAmount || 0)),
      0
    );
    const pendingReceipt =
      purchases.filter(po => po.status === 'ordered').length +
      nonSuratProcurements.filter(pr => ['DRAFT', 'PENDING', 'ORDERED', 'PARTIALLY_RECEIVED'].includes(pr.status)).length;

    const suratCount = warehouseSummary?.suratCount ?? suratPos.length;
    const suratSpend = warehouseSummary?.suratSpend ?? fallbackSuratSpend;
    const mergedNonSuratCount = warehouseSummary?.mergedNonSuratCount ?? 0;
    const mergedNonSuratSpend = warehouseSummary?.mergedNonSuratSpend ?? 0;
    const nonSuratStandaloneCount =
      warehouseSummary?.nonSuratStandaloneCount ?? (nonSuratPos.length + nonSuratProcurements.length);
    const nonSuratCount = warehouseSummary?.nonSuratCount ?? nonSuratStandaloneCount;
    const nonSuratSpend =
      warehouseSummary?.nonSuratSpend ?? (fallbackNonSuratPoSpend + fallbackNonSuratProcSpend);
    const totalCombinedCount = warehouseSummary?.totalCombinedCount ?? (suratCount + nonSuratStandaloneCount);
    const totalCombinedSpend = warehouseSummary?.totalCombinedSpend ?? (suratSpend + nonSuratSpend);

    return {
      totalCount: purchases.length,
      totalCombinedCount,
      totalCombinedSpend,
      suratCount,
      suratSpend,
      nonSuratCount,
      nonSuratStandaloneCount,
      mergedNonSuratCount,
      mergedNonSuratSpend,
      nonSuratSpend,
      pendingPayable,
      pendingReceipt,
    };
  }, [purchases, nonSuratProcurements, warehouseSummary]);

  const combinedRows = useMemo(() => {
    const poRows = purchases.map(po => ({
      ...po,
      rowKind: 'purchase' as const,
      inventoryType: (po.inventoryType || 'SURAT') as 'SURAT' | 'NON_SURAT',
      sortDate: String(po.createdAt || po.purchaseDate || ''),
    }));
    const procRows = nonSuratProcurements.map(pr => {
      const qty = Number(pr.purchaseQuantity || 0);
      const total = Number(pr.totalCost || 0);
      const ship = Number(pr.shippingCharges || 0);
      const storedSub = Number(pr.itemSubtotal ?? NaN);
      const subtotal =
        Number.isFinite(storedSub) && storedSub > 0 && Math.abs(storedSub + ship - total) <= 0.05
          ? storedSub
          : Math.max(0, total - ship);
      const unitRate =
        qty > 0 && Number(pr.purchaseCost || 0) > 0
          ? Number(pr.purchaseCost)
          : qty > 0
            ? Number((subtotal / qty).toFixed(2))
            : 0;
      return {
        ...pr,
        rowKind: 'procurement' as const,
        inventoryType: 'NON_SURAT' as const,
        purchaseNumber: pr.procurementNumber,
        purchaseDate: (pr.createdAt || '').slice(0, 10),
        subtotal,
        gstAmount: 0,
        additionalExpenses: ship,
        totalAmount: total,
        paidAmount: total,
        paymentStatus: 'paid',
        normalizedStatus: pr.status === 'RECEIVED' ? 'received' : 'ordered',
        items: [
          {
            id: `proc_item_${pr.id}`,
            productId: pr.productId,
            productName: pr.productName,
            quantity: qty,
            unit: pr.unit || 'kg',
            purchasePrice: unitRate,
            gstRate: 0,
            totalCost: subtotal,
            inventoryType: 'NON_SURAT' as const,
            sourceRef: pr.procurementNumber,
            sourceSupplierName: pr.supplierName || '',
          },
        ],
        sortDate: String(pr.createdAt || ''),
      };
    });
    return [...poRows, ...procRows].sort((a, b) => b.sortDate.localeCompare(a.sortDate));
  }, [purchases, nonSuratProcurements]);

  const filteredPurchases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedRows.filter(row => {
      if (warehouseFilter === 'SURAT') {
        const hasSurat =
          row.inventoryType === 'SURAT' ||
          (row.rowKind === 'purchase' && (Number(row.suratAmount || 0) > 0 || row.itemPools?.includes('SURAT')));
        if (!hasSurat) return false;
      } else if (warehouseFilter === 'NON_SURAT') {
        const hasNonSurat =
          row.inventoryType === 'NON_SURAT' ||
          (row.rowKind === 'purchase' &&
            (Number(row.nonSuratAmount || 0) > 0 || row.itemPools?.includes('NON_SURAT')));
        if (!hasNonSurat) return false;
      }
      const effectiveStatus = row.rowKind === 'procurement' ? row.normalizedStatus : row.status;
      if (statusFilter !== 'all' && effectiveStatus !== statusFilter) return false;
      if (paymentFilter !== 'all' && row.paymentStatus !== paymentFilter) return false;
      const trStatus = row.tracking?.trackingNumber ? String(row.tracking?.currentStatus || '') : '';
      if (trackingFilter === 'missing' && trStatus) return false;
      if (
        trackingFilter === 'in_transit' &&
        !['awaiting_dispatch', 'dispatched', 'in_transit', 'out_for_delivery', 'delayed'].includes(trStatus)
      ) {
        return false;
      }
      if (trackingFilter === 'delivered' && trStatus !== 'delivered') return false;
      if (!q) return true;
      const itemNames = (row.items || []).map((it: any) => it.productName || '').join(' ');
      const trCourier = row.tracking?.courierPartner || '';
      const trId = row.tracking?.trackingNumber || '';
      return `${row.purchaseNumber || ''} ${row.supplierName || ''} ${itemNames} ${trCourier} ${trId}`
        .toLowerCase()
        .includes(q);
    });
  }, [combinedRows, warehouseFilter, searchQuery, statusFilter, paymentFilter, trackingFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredPurchases.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pagedPurchases = filteredPurchases.slice((safePage - 1) * perPage, safePage * perPage);

  // Selected Purchases & Non-Surat Procurements for Merge
  const selectedMergeRows = useMemo(
    () => combinedRows.filter(row => selectedMergeKeys.includes(makeMergeKey(row.rowKind, String(row.id)))),
    [combinedRows, selectedMergeKeys]
  );

  const selectedPoCount = useMemo(
    () => selectedMergeRows.filter(row => row.rowKind === 'purchase').length,
    [selectedMergeRows]
  );

  const mergeEligibility = useMemo(() => {
    if (selectedMergeRows.length < 2) {
      return {
        ok: false,
        reason: 'Select at least 2 purchases or Non-Surat procurements to merge.',
        isCrossSupplier: false,
        isCrossPool: false,
        supplierCount: 0,
      };
    }
    const normStatuses = new Set(selectedMergeRows.map(getNormalizedMergeStatus));
    if (normStatuses.has('cancelled')) {
      return {
        ok: false,
        reason: 'Cancelled records cannot be merged.',
        isCrossSupplier: false,
        isCrossPool: false,
        supplierCount: 0,
      };
    }
    if (normStatuses.has('partial')) {
      return {
        ok: false,
        reason: 'Partially received procurement records cannot be merged until fully received.',
        isCrossSupplier: false,
        isCrossPool: false,
        supplierCount: 0,
      };
    }
    if (normStatuses.size > 1) {
      return {
        ok: false,
        reason: 'Cannot merge Received and Ordered/Pending records together.',
        isCrossSupplier: false,
        isCrossPool: false,
        supplierCount: 0,
      };
    }
    const pools = new Set(selectedMergeRows.map(r => r.inventoryType || 'SURAT'));
    const allOnlyProcs = selectedMergeRows.every(r => r.rowKind === 'procurement');
    const anyProcWithSupplier = selectedMergeRows.some(r => Boolean(r.supplierId));
    if (allOnlyProcs && !anyProcWithSupplier) {
      return {
        ok: false,
        reason: 'Assign a supplier to at least one selected procurement record before merging.',
        isCrossSupplier: false,
        isCrossPool: pools.size > 1,
        supplierCount: 0,
      };
    }
    const sups = new Set(selectedMergeRows.map(r => String(r.supplierId || '')).filter(Boolean));
    return {
      ok: true,
      reason: null,
      isCrossSupplier: sups.size > 1,
      isCrossPool: pools.size > 1,
      supplierCount: sups.size,
    };
  }, [selectedMergeRows]);

  const mergePreviewTotals = useMemo(() => {
    const subtotal = selectedMergeRows.reduce((s, p) => s + Number(p.subtotal || 0), 0);
    const gstAmount = selectedMergeRows.reduce((s, p) => s + Number(p.gstAmount || 0), 0);
    const freight = selectedMergeRows.reduce((s, p) => s + Number(p.additionalExpenses || 0), 0);
    const totalAmount = selectedMergeRows.reduce((s, p) => s + Number(p.totalAmount || 0), 0);
    const paidAmount = Math.min(
      totalAmount,
      selectedMergeRows.reduce((s, p) => s + Number(p.paidAmount || 0), 0)
    );
    const paymentStatus: 'paid' | 'partial' | 'pending' =
      paidAmount >= totalAmount && totalAmount > 0
        ? 'paid'
        : paidAmount > 0
          ? 'partial'
          : 'pending';
    const items = selectedMergeRows.flatMap(p =>
      (p.items || []).map((it: any) => ({
        ...it,
        inventoryType: it.inventoryType || p.inventoryType || 'SURAT',
        sourcePurchaseNumber: it.sourceRef || p.purchaseNumber,
        sourceSupplierName: it.sourceSupplierName || p.supplierName || '',
      }))
    );
    const supplierNames = Array.from(
      new Set(selectedMergeRows.map(p => String(p.supplierName || p.supplierId || 'Supplier')))
    );
    const hasUnpaidPo = selectedMergeRows.some(
      p =>
        p.rowKind === 'purchase' &&
        Math.max(0, Number(p.totalAmount || 0) - Number(p.paidAmount || 0)) > 0
    );
    const pools = new Set(selectedMergeRows.map(p => p.inventoryType || 'SURAT'));
    const hasProc = selectedMergeRows.some(p => p.rowKind === 'procurement');
    const invoiceCount = selectedMergeRows.reduce((s, r) => s + getPoInvoices(r).length, 0);
    return {
      subtotal,
      gstAmount,
      freight,
      totalAmount,
      paidAmount,
      paymentStatus,
      items,
      supplierNames,
      hasUnpaidPo,
      isCrossPool: pools.size > 1,
      hasProc,
      invoiceCount,
    };
  }, [selectedMergeRows]);

  const toggleSelectRow = (rowKind: 'purchase' | 'procurement', id: string) => {
    const key = makeMergeKey(rowKind, id);
    setSelectedMergeKeys(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  const isRowMergeable = (row: any) => {
    const st = getNormalizedMergeStatus(row);
    return st !== 'cancelled' && st !== 'partial';
  };

  const visibleMergeableKeys = useMemo(
    () =>
      pagedPurchases
        .filter(isRowMergeable)
        .map(row => makeMergeKey(row.rowKind, String(row.id))),
    [pagedPurchases]
  );

  const allVisibleSelected =
    visibleMergeableKeys.length > 0 &&
    visibleMergeableKeys.every(key => selectedMergeKeys.includes(key));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedMergeKeys(prev => prev.filter(k => !visibleMergeableKeys.includes(k)));
    } else {
      setSelectedMergeKeys(prev => Array.from(new Set([...prev, ...visibleMergeableKeys])));
    }
  };

  const openMergeModal = () => {
    if (!mergeEligibility.ok) {
      setToast({ type: 'err', text: mergeEligibility.reason || 'Cannot merge selected records.' });
      return;
    }
    const poCandidates = selectedMergeRows.filter(r => r.rowKind === 'purchase');
    const candidates = poCandidates.length > 0 ? poCandidates : selectedMergeRows;
    const sorted = [...candidates].sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    const primary = sorted[0];
    setMergePrimaryKey(makeMergeKey(primary.rowKind, String(primary.id)));
    setMergeDate(primary.purchaseDate || new Date().toISOString().slice(0, 10));
    setMergeNotes(
      selectedMergeRows
        .map(p => String(p.notes || '').trim())
        .filter(Boolean)
        .join('\n')
    );
    setMergeError(null);
    setMergeOpen(true);
  };

  const handleConfirmMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeEligibility.ok) {
      setMergeError(mergeEligibility.reason || 'Cannot merge selected records.');
      return;
    }
    const purchaseIds = selectedMergeRows.filter(r => r.rowKind === 'purchase').map(r => String(r.id));
    const procurementIds = selectedMergeRows.filter(r => r.rowKind === 'procurement').map(r => String(r.id));
    const primaryPurchaseId = mergePrimaryKey.startsWith('po:') ? mergePrimaryKey.slice(3) : undefined;
    const primaryProcurementId =
      !primaryPurchaseId && mergePrimaryKey.startsWith('proc:') ? mergePrimaryKey.slice(5) : undefined;

    setMerging(true);
    setMergeError(null);
    try {
      const res = await apiRequest<{ message: string; primaryPurchaseNumber: string }>(
        '/api/admin/purchases/merge',
        {
          method: 'POST',
          body: {
            purchaseIds,
            procurementIds,
            primaryPurchaseId,
            primaryProcurementId,
            purchaseDate: mergeDate || undefined,
            notes: mergeNotes,
          },
        }
      );
      setMergeOpen(false);
      setSelectedMergeKeys([]);
      setToast({ type: 'ok', text: res.message });
      setLiveMsg(res.message);
      await load();
    } catch (err) {
      setMergeError(err instanceof ApiError ? err.message : 'Unable to merge selected records.');
    } finally {
      setMerging(false);
    }
  };

  const formTotals = useMemo(() => {
    let subtotal = 0;
    let gstTotal = 0;
    for (const li of lineItems) {
      const sub = Math.round(Number(li.quantity || 0) * Number(li.purchasePrice || 0));
      const gst = Math.round(sub * (Number(li.gstRate || 0) / 100));
      subtotal += sub;
      gstTotal += gst;
    }
    const freight = Math.max(0, Number(additionalExpenses || 0));
    return {
      subtotal,
      gstTotal,
      freight,
      grandTotal: subtotal + gstTotal + freight,
    };
  }, [lineItems, additionalExpenses]);

  const applyProductToLine = (
    line: PurchaseLineDraft,
    prod?: any,
    categoryOverride?: string
  ): PurchaseLineDraft => {
    const prodCat = getProductCategoryKey(prod);
    return {
      ...line,
      categoryId: categoryOverride !== undefined ? categoryOverride : prodCat,
      productId: prod?.id || '',
      purchasePrice: prod
        ? Math.max(1, Number(prod?.purchasePrice || line.purchasePrice || 500))
        : line.purchasePrice,
      gstRate: prod ? Number(prod?.gstRate ?? 5) : line.gstRate,
      quantity: prod?.unit === 'gram' || prod?.unit === 'ml' ? 250 : line.quantity,
    };
  };

  const makeDefaultLineForProduct = (prod?: any): PurchaseLineDraft => {
    const target = prod || products[0];
    const defaultQty = target?.unit === 'gram' || target?.unit === 'ml' ? 250 : 10;
    return {
      categoryId: getProductCategoryKey(target),
      productId: target?.id || '',
      quantity: defaultQty,
      purchasePrice: Math.max(1, Number(target?.purchasePrice || 500)),
      gstRate: Number(target?.gstRate ?? 5),
      batchNumber: '',
      expiryDate: '',
    };
  };

  const openCreateModal = (presetProduct?: any) => {
    setEditingPoId(null);
    setSupplierId(suppliers[0]?.id || '');
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setAdditionalExpenses('0');
    setShippingBreakdownDraft([]);
    setPaymentStatus('paid');
    setPaidAmount('0');
    setReceiveImmediately(true);
    setInvoiceFiles([]);
    setCloudInvoicesOpen(false);
    setNotes('');
    setPoCourierPartner('');
    setPoCustomCourier('');
    setPoTrackingNumber('');
    setLineItems([makeDefaultLineForProduct(presetProduct)]);
    setModalOpen(true);
    if (presetProduct) {
      setLiveMsg(`Opened Restock Purchase Order for ${presetProduct.name}.`);
    }
  };

  const openEditModal = (po: any) => {
    setEditingPoId(po.id);
    setSupplierId(po.supplierId || suppliers[0]?.id || '');
    setPurchaseDate((po.purchaseDate || new Date().toISOString()).slice(0, 10));
    setAdditionalExpenses(String(po.additionalExpenses ?? 0));
    setShippingBreakdownDraft(getPoShippingBreakdown(po));
    setPaymentStatus(po.paymentStatus || 'paid');
    setPaidAmount(String(po.paidAmount ?? 0));
    setReceiveImmediately(po.status === 'received');
    setSyncInventoryOnEdit(false);
    setInvoiceFiles(getPoInvoices(po));
    setCloudInvoicesOpen(false);
    setNotes(po.notes || '');
    if (po.tracking?.courierPartner) {
      const matched = resolveCourierMeta(po.tracking.courierPartner);
      if (matched && matched.code !== 'other') {
        setPoCourierPartner(matched.name);
        setPoCustomCourier('');
      } else {
        setPoCourierPartner('Other');
        setPoCustomCourier(po.tracking.courierPartner);
      }
      setPoTrackingNumber(po.tracking.trackingNumber || '');
    } else {
      setPoCourierPartner('');
      setPoCustomCourier('');
      setPoTrackingNumber('');
    }
    setLineItems(
      Array.isArray(po.items) && po.items.length > 0
        ? po.items.map((it: any) => ({
            categoryId: getProductCategoryKey(productMap.get(it.productId)),
            productId: it.productId,
            quantity: Number(it.quantity || 1),
            purchasePrice: Number(it.purchasePrice || 1),
            gstRate: Number(it.gstRate ?? 5),
            batchNumber: it.batchNumber || '',
            expiryDate: it.expiryDate ? String(it.expiryDate).slice(0, 10) : '',
            inventoryType: it.inventoryType || null,
            sourceRef: it.sourceRef || null,
            sourceSupplierName: it.sourceSupplierName || null,
          }))
        : [makeDefaultLineForProduct()]
    );
    setModalOpen(true);
  };

  const openRestockAgainModal = (po: any) => {
    setEditingPoId(null);
    setSupplierId(po.supplierId || suppliers[0]?.id || '');
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setAdditionalExpenses(String(po.additionalExpenses ?? 0));
    setShippingBreakdownDraft(getPoShippingBreakdown(po));
    setPaymentStatus('paid');
    setPaidAmount('0');
    setReceiveImmediately(true);
    setInvoiceFiles([]);
    setCloudInvoicesOpen(false);
    setNotes(`Restock replenishment (based on #${po.purchaseNumber})`);
    setPoCourierPartner('');
    setPoCustomCourier('');
    setPoTrackingNumber('');
    setLineItems(
      Array.isArray(po.items) && po.items.length > 0
        ? po.items.map((it: any) => ({
            categoryId: getProductCategoryKey(productMap.get(it.productId)),
            productId: it.productId,
            quantity: Number(it.quantity || 1),
            purchasePrice: Number(it.purchasePrice || 1),
            gstRate: Number(it.gstRate ?? 5),
            batchNumber: '',
            expiryDate: '',
          }))
        : [makeDefaultLineForProduct()]
    );
    setModalOpen(true);
    setLiveMsg(`Pre-filled new restock order from #${po.purchaseNumber}.`);
  };

  const openPoInvoices = (po: any, initialIndex = 0) => {
    const list = getPoInvoices(po);
    if (list.length === 0) return;
    const docs = list.map(inv => ({
      url: toAdminMediaUrl(inv.url),
      label: inv.label,
      subtitle: [inv.purchaseNumber ? `PO #${inv.purchaseNumber}` : '', inv.supplierName || '']
        .filter(Boolean)
        .join(' • ') || inv.label,
    }));
    const safeIdx = Math.min(Math.max(0, initialIndex), docs.length - 1);
    setBillPreview({
      title: `Purchase Invoice${docs.length > 1 ? 's' : ''} — #${po.purchaseNumber}`,
      subtitle: docs[safeIdx].subtitle,
      url: docs[safeIdx].url,
      documents: docs,
      activeIndex: safeIdx,
    });
  };

  const handleLoadCloudInvoices = async () => {
    const nextOpen = !cloudInvoicesOpen;
    setCloudInvoicesOpen(nextOpen);
    if (!nextOpen) return;
    setCloudInvoicesLoading(true);
    try {
      const res = await apiRequest<{
        invoices: Array<{
          url: string;
          publicId: string;
          fileName: string;
          format: string;
          bytes: number;
          createdAt: string;
          linkedPurchaseNumbers: string[];
          isUnlinked: boolean;
        }>;
      }>('/api/admin/purchases/uploaded-invoices');
      setCloudInvoices(res.invoices || []);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load uploaded invoices.',
      });
    } finally {
      setCloudInvoicesLoading(false);
    }
  };

  const attachCloudInvoice = (asset: { url: string; fileName: string; createdAt: string }) => {
    setInvoiceFiles(prev => {
      if (prev.some(x => x.url === asset.url)) return prev;
      const cleanLabel = asset.fileName
        .replace(/_[a-f0-9]{8}(\.[^.]+)?$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      return [
        ...prev,
        {
          url: asset.url,
          label: cleanLabel || asset.fileName,
          uploadedAt: asset.createdAt || new Date().toISOString(),
        },
      ];
    });
    setToast({ type: 'ok', text: `Attached "${asset.fileName}". Click Update Purchase Order to save.` });
  };

  const handleInvoiceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadingInvoice(true);
    try {
      const uploadedEntries: PurchaseInvoiceEntry[] = [];
      for (const f of files) {
        const fd = new FormData();
        fd.append('invoice', f);
        const res = await apiUpload<{ invoiceFile: string }>('/api/admin/purchases/upload-invoice', fd);
        const cleanName = f.name.replace(/\.[^.]+$/, '');
        uploadedEntries.push({
          url: res.invoiceFile,
          label: cleanName || f.name,
          uploadedAt: new Date().toISOString(),
        });
      }
      setInvoiceFiles(prev => {
        const seen = new Set(prev.map(x => x.url));
        return [...prev, ...uploadedEntries.filter(x => !seen.has(x.url))];
      });
      setToast({
        type: 'ok',
        text:
          uploadedEntries.length === 1
            ? `Purchase invoice "${files[0].name}" uploaded.`
            : `${uploadedEntries.length} purchase invoices uploaded.`,
      });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Upload failed.' });
    } finally {
      setUploadingInvoice(false);
    }
  };

  const handleCategoryLineChange = (index: number, newCategoryId: string) => {
    setLineItems(arr =>
      arr.map((x, idx) => {
        if (idx !== index) return x;
        if (!newCategoryId) {
          const fallbackProd = productMap.get(x.productId) || products[0];
          return x.productId
            ? { ...x, categoryId: '' }
            : applyProductToLine(x, fallbackProd, '');
        }
        const matching = products.filter(p => getProductCategoryKey(p) === newCategoryId);
        const currentProd = productMap.get(x.productId);
        if (currentProd && getProductCategoryKey(currentProd) === newCategoryId) {
          return { ...x, categoryId: newCategoryId };
        }
        return applyProductToLine(x, matching[0], newCategoryId);
      })
    );
  };

  const handleProductLineChange = (index: number, newProdId: string) => {
    const prod = productMap.get(newProdId);
    setLineItems(arr =>
      arr.map((x, idx) =>
        idx === index
          ? applyProductToLine(x, prod, x.categoryId === '' ? '' : getProductCategoryKey(prod))
          : x
      )
    );
  };

  const handleSavePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId) {
      setToast({ type: 'err', text: 'Please select or create a supplier first.' });
      return;
    }
    if (lineItems.some(li => !li.productId)) {
      setToast({ type: 'err', text: 'Please select a valid product for every line item.' });
      return;
    }
    const resolvedPoCourier =
      poCourierPartner === 'Other' ? poCustomCourier.trim() : poCourierPartner.trim();
    const cleanPoTracking = poTrackingNumber.trim();
    if ((resolvedPoCourier && !cleanPoTracking) || (cleanPoTracking && !resolvedPoCourier)) {
      setToast({
        type: 'err',
        text: 'Select the respected courier AND enter the Tracking ID (or leave both blank to add after creating the purchase).',
      });
      return;
    }
    setSaving(true);
    setToast(null);
    const payload = {
      supplierId,
      purchaseDate,
      additionalExpenses: Number(additionalExpenses || 0),
      ...(editingPoId && shippingBreakdownDraft.length > 0
        ? {
            shippingBreakdown: shippingBreakdownDraft
              .filter(s => s.purchaseNumber.trim())
              .map(s => ({
                purchaseNumber: s.purchaseNumber.trim(),
                supplierName: s.supplierName?.trim() || null,
                amount: Number(Math.max(0, Number(s.amount || 0)).toFixed(2)),
                sourceType: s.sourceType === 'procurement' ? 'procurement' : 'purchase',
              })),
          }
        : {}),
      paymentStatus,
      paidAmount: Number(paidAmount || 0),
      receiveImmediately,
      ...(editingPoId ? { syncInventory: syncInventoryOnEdit } : {}),
      inventoryType,
      invoiceFile: invoiceFiles[0]?.url || null,
      invoiceFiles: invoiceFiles.map(inv => ({
        url: inv.url,
        label: inv.label.trim() || 'Purchase Invoice',
        purchaseNumber: inv.purchaseNumber || null,
        supplierName: inv.supplierName || null,
        uploadedAt: inv.uploadedAt || null,
      })),
      notes: notes.trim(),
      ...(resolvedPoCourier && cleanPoTracking
        ? {
            tracking: {
              courierPartner: resolvedPoCourier,
              trackingNumber: cleanPoTracking,
            },
          }
        : {}),
      items: lineItems.map(({ categoryId: _categoryId, ...li }) => ({
        ...li,
        quantity: Number(li.quantity),
        purchasePrice: Number(li.purchasePrice),
        gstRate: Number(li.gstRate || 0),
        batchNumber: li.batchNumber.trim() || undefined,
        expiryDate: li.expiryDate || undefined,
        ...(li.inventoryType ? { inventoryType: li.inventoryType } : {}),
        ...(li.sourceRef ? { sourceRef: li.sourceRef } : {}),
        ...(li.sourceSupplierName ? { sourceSupplierName: li.sourceSupplierName } : {}),
      })),
    };

    try {
      const res = editingPoId
        ? await apiRequest<{ message: string }>(`/api/admin/purchases/${editingPoId}`, {
            method: 'PUT',
            body: payload,
          })
        : await apiRequest<{ message: string }>('/api/admin/purchases', {
            method: 'POST',
            body: payload,
          });
      setModalOpen(false);
      setEditingPoId(null);
      setToast({ type: 'ok', text: res.message });
      setLiveMsg(res.message);
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not save purchase order.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReceive = async (id: string) => {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/purchases/${id}/receive`, {
        method: 'POST',
      });
      setToast({ type: 'ok', text: res.message });
      setLiveMsg(res.message);
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to mark purchase order received.',
      });
    }
  };

  const handleRecordPayment = async (po: any) => {
    const due = Math.max(0, Number(po.totalAmount) - Number(po.paidAmount));
    if (due <= 0) return;
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/purchases/${po.id}/payment`, {
        method: 'POST',
        body: { amount: due },
      });
      setToast({ type: 'ok', text: res.message });
      setLiveMsg(res.message);
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to record supplier payment.',
      });
    }
  };

  const handleDeletePo = async () => {
    if (!deleteTarget) return;
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/purchases/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      if (viewPo?.id === deleteTarget.id) setViewPo(null);
      setToast({ type: 'ok', text: res.message });
      setLiveMsg(res.message);
      await load();
    } catch (err) {
      setDeleteTarget(null);
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to delete purchase order.',
      });
    }
  };

  return (
    <AdminLayout
      title="Stock Purchases & Procurement"
      subtitle="Create or edit supplier purchase orders, upload bills, restock zero-stock harvests in one click, and audit received inventory."
      actions={
        <button
          type="button"
          onClick={() => openCreateModal()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#183D32] hover:bg-[#245746] text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
        >
          <Plus className="w-4 h-4 text-[#C8A96B]" aria-hidden="true" />
          <span>New Purchase Order</span>
        </button>
      }
    >
      {/* Screen reader status announcements */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveMsg}
      </div>

      <div className="space-y-6">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* Summary KPI Strip (Total Combined + Surat + Non-Surat + Payables + Alerts) */}
        {!loading && (
          <section aria-label="Purchase summary metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <button
              type="button"
              onClick={() => setWarehouseFilter('all')}
              className={`text-left bg-white border rounded-2xl p-5 shadow-[0_2px_14px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
                warehouseFilter === 'all' ? 'border-[#183D32] ring-1 ring-[#183D32]' : 'border-[#E9E4D9] hover:border-[#C8A96B]'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-[#5C6058]">
                <span>Total Purchase (Surat + Non-Surat)</span>
                <IndianRupee className="w-4 h-4 text-[#183D32]" aria-hidden="true" />
              </div>
              <div className="text-2xl font-bold text-[#183D32] mt-1.5 tabular-nums">
                {formatINR(summaryStats.totalCombinedSpend)}
              </div>
              <div className="text-[11px] text-[#5C6058] mt-1">
                {summaryStats.totalCombinedCount} total orders · {summaryStats.pendingReceipt} awaiting receipt
              </div>
            </button>

            <button
              type="button"
              onClick={() => setWarehouseFilter(warehouseFilter === 'SURAT' ? 'all' : 'SURAT')}
              className={`text-left bg-white border rounded-2xl p-5 shadow-[0_2px_14px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
                warehouseFilter === 'SURAT' ? 'border-emerald-700 ring-1 ring-emerald-700' : 'border-[#E9E4D9] hover:border-emerald-600/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-[#5C6058]">
                <span>Purchase Done for Surat</span>
                <ClipboardList className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              </div>
              <div className="text-2xl font-bold text-emerald-800 mt-1.5 tabular-nums">
                {formatINR(summaryStats.suratSpend)}
              </div>
              <div className="text-[11px] text-[#5C6058] mt-1">
                {summaryStats.suratCount} Surat PO{summaryStats.suratCount === 1 ? '' : 's'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setWarehouseFilter(warehouseFilter === 'NON_SURAT' ? 'all' : 'NON_SURAT')}
              className={`text-left bg-white border rounded-2xl p-5 shadow-[0_2px_14px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
                warehouseFilter === 'NON_SURAT' ? 'border-[#8F6C2B] ring-1 ring-[#8F6C2B]' : 'border-[#E9E4D9] hover:border-[#C8A96B]'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-[#5C6058]">
                <span>Purchase Done for Non-Surat</span>
                <Warehouse className="w-4 h-4 text-[#8F6C2B]" aria-hidden="true" />
              </div>
              <div className="text-2xl font-bold text-[#8F6C2B] mt-1.5 tabular-nums">
                {formatINR(summaryStats.nonSuratSpend)}
              </div>
              <div className="text-[11px] text-[#5C6058] mt-1">
                {summaryStats.mergedNonSuratCount > 0 ? (
                  <>
                    {summaryStats.nonSuratStandaloneCount > 0
                      ? `${summaryStats.nonSuratStandaloneCount} standalone · `
                      : ''}
                    {summaryStats.mergedNonSuratCount} merged in Surat PO{summaryStats.mergedNonSuratCount === 1 ? '' : 's'}
                  </>
                ) : (
                  <>
                    {summaryStats.nonSuratCount} Non-Surat order{summaryStats.nonSuratCount === 1 ? '' : 's'}
                  </>
                )}
              </div>
            </button>

            <AdminCard padding="p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#5C6058]">
                <span>Pending Supplier Payables</span>
                <FileText className="w-4 h-4 text-[#8F6C2B]" aria-hidden="true" />
              </div>
              <div className="text-2xl font-bold text-[#7A591F] mt-1.5 tabular-nums">
                {formatINR(summaryStats.pendingPayable)}
              </div>
              <div className="text-[11px] text-[#5C6058] mt-1">Unpaid PO balances</div>
            </AdminCard>

            <button
              type="button"
              onClick={() => zeroOrLowProducts.length > 0 && openCreateModal(zeroOrLowProducts[0])}
              className={`text-left bg-white border rounded-2xl p-5 shadow-[0_2px_14px_rgba(24,61,50,0.04)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32] ${
                zeroStockCount > 0 ? 'border-[#F2C3BE] hover:border-[#C65B50]' : 'border-[#E9E4D9]'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-[#5C6058]">
                <span>Out-of-Stock Alerts (0 Stock)</span>
                <Boxes className="w-4 h-4 text-[#C65B50]" aria-hidden="true" />
              </div>
              <div className="text-2xl font-bold text-[#B34338] mt-1.5 tabular-nums">
                {zeroStockCount} item{zeroStockCount === 1 ? '' : 's'}
              </div>
              <div className="text-[11px] text-[#5C6058] mt-1">
                {zeroOrLowProducts.length > 0 ? 'Click to restock immediately →' : 'All stocks healthy'}
              </div>
            </button>
          </section>
        )}

        {/* Quick Zero / Low Stock Restock Strip */}
        {!loading && zeroOrLowProducts.length > 0 && (
          <section
            aria-label="Items needing restock"
            className="p-4 rounded-2xl bg-[#FAF3E3] border border-[#C8A96B] space-y-2.5 text-xs text-[#6B4E1B]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#B34338]" aria-hidden="true" />
                <span>
                  Restock Alert: {zeroStockCount} product{zeroStockCount === 1 ? '' : 's'} reached 0 stock
                  {zeroOrLowProducts.length > zeroStockCount
                    ? ` (${zeroOrLowProducts.length - zeroStockCount} low stock)`
                    : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openCreateModal(zeroOrLowProducts[0])}
                className="px-3 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                + Quick Restock PO
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {zeroOrLowProducts.slice(0, 6).map((p: any) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openCreateModal(p)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F8F6F0] border border-[#DEC48C] text-[#252923] font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                >
                  <span className="font-semibold text-[#183D32]">{p.name}</span>
                  <span className="text-[#B34338] font-bold tabular-nums">
                    ({p.stock} {p.unit})
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-[#245746] font-bold underline">
                    Restock
                  </span>
                </button>
              ))}
              {zeroOrLowProducts.length > 6 && (
                <span className="self-center text-[11px] font-medium text-[#6B4E1B]">
                  +{zeroOrLowProducts.length - 6} more out of stock
                </span>
              )}
            </div>
          </section>
        )}

        {/* Filter & Search Bar */}
        <AdminCard padding="p-4" className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="relative flex-1">
            <label htmlFor="po-search-input" className="sr-only">
              Search purchase orders by PO number, supplier, or product
            </label>
            <Search
              className="w-4 h-4 text-[#5C6058] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="po-search-input"
              type="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search PO #, supplier name, or product..."
              className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-xs text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#5C6058] hover:text-[#183D32] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <div>
              <label htmlFor="po-warehouse-filter" className="sr-only">Filter by warehouse</label>
              <select
                id="po-warehouse-filter"
                value={warehouseFilter}
                onChange={e => setWarehouseFilter(e.target.value as any)}
                className="px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-xs font-semibold text-[#183D32] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                <option value="all">All Pools (Surat + Non-Surat)</option>
                <option value="SURAT">Surat Purchases Only</option>
                <option value="NON_SURAT">Non-Surat Purchases Only</option>
              </select>
            </div>
            <div>
              <label htmlFor="po-status-filter" className="sr-only">Filter by receipt status</label>
              <select
                id="po-status-filter"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as any)}
                className="px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-xs text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                <option value="all">All Statuses</option>
                <option value="received">Received</option>
                <option value="ordered">Ordered (Pending Stock)</option>
              </select>
            </div>
            <div>
              <label htmlFor="po-payment-filter" className="sr-only">Filter by payment status</label>
              <select
                id="po-payment-filter"
                value={paymentFilter}
                onChange={e => setPaymentFilter(e.target.value as any)}
                className="px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-xs text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                <option value="all">All Payments</option>
                <option value="paid">Paid</option>
                <option value="partial">Partial</option>
                <option value="pending">Pending</option>
              </select>
            </div>
            <div>
              <label htmlFor="po-tracking-filter" className="sr-only">Filter by tracking status</label>
              <select
                id="po-tracking-filter"
                value={trackingFilter}
                onChange={e => setTrackingFilter(e.target.value as any)}
                className="px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-xs text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                <option value="all">All Tracking</option>
                <option value="missing">Tracking Pending</option>
                <option value="in_transit">Dispatched / In Transit</option>
                <option value="delivered">Delivered</option>
              </select>
            </div>
          </div>
        </AdminCard>

        {/* Sticky Merge Selection Bar */}
        {selectedMergeKeys.length > 0 && (
          <div className="mb-3 p-3 rounded-2xl bg-[#FAF3E3] border border-[#DEC48C] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#183D32] text-white font-semibold">
                <GitMerge className="w-3.5 h-3.5 text-[#E2C375]" />
                <span>{selectedMergeKeys.length} Selected</span>
              </span>
              <span className="font-semibold text-[#183D32] tabular-nums">
                Combined Total: {formatINR(mergePreviewTotals.totalAmount)}
              </span>
              {!mergeEligibility.ok && selectedMergeKeys.length >= 1 && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A64B2A]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{mergeEligibility.reason}</span>
                </span>
              )}
              {mergeEligibility.ok && (
                <span className="text-[11px] text-[#245746] font-medium">
                  Ready to merge
                  {mergeEligibility.isCrossSupplier ? ` • ${mergeEligibility.supplierCount} suppliers` : ''}
                  {mergeEligibility.isCrossPool ? ' • Surat + Non-Surat' : ''}
                  {' • Inventory stock will not change'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedMergeKeys([])}
                className="px-3 py-1.5 rounded-xl bg-white border border-[#D8D1C3] text-xs font-semibold text-[#5C6058] hover:bg-[#F8F6F0] cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={!mergeEligibility.ok}
                onClick={openMergeModal}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
              >
                <GitMerge className="w-3.5 h-3.5 text-[#E2C375]" />
                <span>Merge Purchases</span>
              </button>
            </div>
          </div>
        )}

        {/* Purchase Orders Table */}
        <AdminCard>
          {loading ? (
            <LoadingSkeleton rows={4} />
          ) : pagedPurchases.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No purchase orders found"
              description={
                purchases.length === 0
                  ? 'Create a purchase order to restock zero-stock items and attach supplier bills.'
                  : 'Try adjusting your search or filter selections.'
              }
              action={
                <button
                  type="button"
                  onClick={() => openCreateModal(zeroOrLowProducts[0])}
                  className="px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold cursor-pointer"
                >
                  + Create Purchase Order
                </button>
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">
                    Supplier purchase orders with item counts, totals, payment status, receipt status, and management actions
                  </caption>
                  <thead>
                    <tr className="border-b border-[#E9E4D9] text-[#5C6058] uppercase text-[11px]">
                      <th scope="col" className="py-3 pr-2 w-9">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          disabled={visibleMergeableKeys.length === 0}
                          aria-label="Select all mergeable purchases and procurements on this page"
                          className="w-4 h-4 accent-[#183D32] rounded cursor-pointer disabled:opacity-40"
                        />
                      </th>
                      <th scope="col" className="py-3 pr-3">PO #</th>
                      <th scope="col" className="py-3 pr-3">Supplier &amp; Items</th>
                      <th scope="col" className="py-3 pr-3">Date</th>
                      <th scope="col" className="py-3 pr-3">Total (incl GST)</th>
                      <th scope="col" className="py-3 pr-3">Payment</th>
                      <th scope="col" className="py-3 pr-3">Status</th>
                      <th scope="col" className="py-3 pr-3">Courier &amp; Tracking</th>
                      <th scope="col" className="py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9E4D9]">
                    {pagedPurchases.map(po => {
                      const itemsSummary = (po.items || [])
                        .map((it: any) => `${it.productName} (${it.quantity} ${it.unit || 'kg'})`)
                        .join(', ');
                      const isProcRow = po.rowKind === 'procurement';
                      const mergeKey = makeMergeKey(po.rowKind, String(po.id));
                      const canMergeRow = isRowMergeable(po);
                      const isSelected = selectedMergeKeys.includes(mergeKey);
                      return (
                        <tr
                          key={`${po.rowKind}-${po.id}`}
                          className={isSelected ? 'bg-[#FAF3E3]/70' : 'hover:bg-[#F8F6F0]/70'}
                        >
                          <td className="py-3 pr-2 align-middle">
                            {canMergeRow ? (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectRow(po.rowKind, String(po.id))}
                                aria-label={`Select ${po.purchaseNumber} for merge`}
                                className="w-4 h-4 accent-[#183D32] rounded cursor-pointer"
                              />
                            ) : (
                              <span
                                title="Partially received or cancelled records cannot be merged"
                                className="inline-block w-4 h-4 rounded border border-dashed border-[#D8D1C3]"
                              />
                            )}
                          </td>
                          <td className="py-3 pr-3 font-bold text-[#183D32] whitespace-nowrap">
                            <div>{po.purchaseNumber}</div>
                            <div className="flex flex-wrap items-center gap-1 mt-1">
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                                  po.inventoryType === 'NON_SURAT'
                                    ? 'bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C]'
                                    : 'bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9]'
                                }`}
                              >
                                {po.inventoryType === 'NON_SURAT'
                                  ? isProcRow
                                    ? 'Non-Surat Proc.'
                                    : 'Non-Surat PO'
                                  : 'Surat PO'}
                              </span>
                              {!isProcRow && po.hasMixedPools && (
                                <span
                                  title="This merged PO contains items from both Surat and Non-Surat pools; each item retains its original pool."
                                  className="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-[#F3E9D2] text-[#6B4E1B] border border-[#DEC48C]"
                                >
                                  Mixed
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-[#252923]">{po.supplierName}</div>
                            {itemsSummary && (
                              <div className="text-[11px] text-[#5C6058] truncate max-w-[260px]" title={itemsSummary}>
                                {itemsSummary}
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-3 text-[#5C6058] whitespace-nowrap">{po.purchaseDate}</td>
                          <td className="py-3 pr-3 font-bold text-[#252923] tabular-nums whitespace-nowrap">
                            <div>{formatINR(po.totalAmount)}</div>
                            {!isProcRow && po.hasMixedPools && Number(po.nonSuratAmount || 0) > 0 && (
                              <div className="text-[10px] font-medium text-[#5C6058] mt-0.5">
                                <span className="text-emerald-800">S: {formatINR(po.suratAmount || 0)}</span>
                                {' · '}
                                <span className="text-[#8F6C2B]">NS: {formatINR(po.nonSuratAmount || 0)}</span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <StatusBadge status={po.paymentStatus} />
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <StatusBadge status={po.status} />
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <PurchaseTrackingTableCell
                              tracking={po.tracking}
                              refNumber={po.purchaseNumber}
                              onOpenTrackingModal={() =>
                                setTrackingTarget({
                                  id: po.id,
                                  refNumber: po.purchaseNumber,
                                  subtitle: `${po.supplierName} • ${po.purchaseDate}`,
                                  endpointBase: isProcRow ? 'procurement' : 'purchases',
                                  defaultStatus:
                                    po.status === 'received' || po.status === 'RECEIVED'
                                      ? 'delivered'
                                      : 'dispatched',
                                  tracking: po.tracking ?? null,
                                })
                              }
                            />
                          </td>
                          <td className="py-3 text-right whitespace-nowrap">
                            {isProcRow ? (
                              <Link
                                to="/admin/inventory/procurement"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF3E3] hover:bg-[#183D32] text-[#8F6C2B] hover:text-white border border-[#DEC48C] font-semibold text-[11px] transition-colors"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Manage in Procurement</span>
                              </Link>
                            ) : (
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewPo(po)}
                                title="View PO Details"
                                aria-label={`View details for ${po.purchaseNumber}`}
                                className="p-1.5 rounded-lg bg-[#F8F6F0] hover:bg-[#E9E4D9] text-[#245746] border border-[#E2DDD2] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                              >
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>

                              {(() => {
                                const poInvoices = getPoInvoices(po);
                                if (poInvoices.length === 0) return null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => openPoInvoices(po, 0)}
                                    title={
                                      poInvoices.length > 1
                                        ? `View all ${poInvoices.length} merged purchase invoices`
                                        : 'View purchase invoice'
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F8F6F0] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#D8D1C3] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                                  >
                                    <FileText className="w-3 h-3" aria-hidden="true" />
                                    <span>
                                      {poInvoices.length > 1
                                        ? `Invoices (${poInvoices.length})`
                                        : 'Invoice'}
                                    </span>
                                  </button>
                                );
                              })()}

                              <button
                                type="button"
                                onClick={() => openEditModal(po)}
                                title="Edit Purchase Order"
                                aria-label={`Edit ${po.purchaseNumber}`}
                                className="p-1.5 rounded-lg bg-[#F8F6F0] hover:bg-[#E9E4D9] text-[#183D32] border border-[#E2DDD2] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                              >
                                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>

                              <button
                                type="button"
                                onClick={() => openRestockAgainModal(po)}
                                title="Restock Again (Clone PO)"
                                aria-label={`Restock items from ${po.purchaseNumber}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E7F3EE] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#B7DEC9] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                              >
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                <span>Restock</span>
                              </button>

                              {po.status === 'ordered' && (
                                <button
                                  type="button"
                                  onClick={() => handleReceive(po.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                                >
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                  <span>Receive</span>
                                </button>
                              )}

                              {po.paymentStatus !== 'paid' && (
                                <button
                                  type="button"
                                  onClick={() => handleRecordPayment(po)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF3E3] hover:bg-[#F3E5C5] border border-[#C8A96B] text-[#7A591F] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                                >
                                  <IndianRupee className="w-3 h-3" aria-hidden="true" />
                                  <span>Pay Due</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setDeleteTarget(po)}
                                title="Delete Purchase Order"
                                aria-label={`Delete ${po.purchaseNumber}`}
                                className="p-1.5 rounded-lg bg-[#FCECEB] hover:bg-[#F8D7D4] text-[#B34338] border border-[#F2C3BE] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C65B50]"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safePage}
                totalPages={totalPages}
                totalItems={filteredPurchases.length}
                onPageChange={setPage}
              />
            </>
          )}
        </AdminCard>

        {/* Create / Edit Purchase Order Modal */}
        <AdminModal
          open={modalOpen}
          onClose={() => {
            setModalOpen(false);
            setEditingPoId(null);
          }}
          title={editingPoId ? 'Edit Purchase Order' : 'Create Purchase Order'}
          subtitle="Select products, enter restock quantities & purchase cost, attach supplier invoice, and update stock."
          maxWidth="max-w-4xl"
        >
          <form onSubmit={handleSavePo} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="po-supplier" className="block font-semibold text-[#252923] mb-1">
                  Supplier <span className="text-[#C65B50]" aria-hidden="true">*</span>
                </label>
                <select
                  id="po-supplier"
                  required
                  aria-required="true"
                  value={supplierId}
                  onChange={e => setSupplierId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                >
                  {suppliers.length === 0 ? (
                    <option value="">No suppliers found — create one in Suppliers</option>
                  ) : (
                    suppliers.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.supplierName}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label htmlFor="po-date" className="block font-semibold text-[#252923] mb-1">
                  Purchase Date <span className="text-[#C65B50]" aria-hidden="true">*</span>
                </label>
                <input
                  id="po-date"
                  type="date"
                  required
                  aria-required="true"
                  value={purchaseDate}
                  onChange={e => setPurchaseDate(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                />
              </div>
              <div>
                <label htmlFor="po-freight" className="block font-semibold text-[#252923] mb-1">
                  Additional Freight / Handling (₹)
                </label>
                <input
                  id="po-freight"
                  type="number"
                  min={0}
                  step="any"
                  value={additionalExpenses}
                  onChange={e => setAdditionalExpenses(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                />
              </div>
            </div>

            {/* Per-Purchase Shipping Split Editor (for merged POs or detailed shipping tracking) */}
            {editingPoId && (
              <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E2DDD2] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#183D32] flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
                    <span>Shipping Paid Per Purchase</span>
                    <span className="text-[10px] font-normal text-[#5C6058]">
                      (Sum: {formatINR(shippingBreakdownDraft.reduce((s, r) => s + Number(r.amount || 0), 0))})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {shippingBreakdownDraft.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setAdditionalExpenses(
                            String(
                              Number(
                                shippingBreakdownDraft
                                  .reduce((s, r) => s + Math.max(0, Number(r.amount || 0)), 0)
                                  .toFixed(2)
                              )
                            )
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[#E7F3EE] hover:bg-[#D5EBE2] text-[#183D32] text-[10px] font-semibold cursor-pointer"
                      >
                        Sync Freight Total
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setShippingBreakdownDraft(prev => [
                          ...prev,
                          { purchaseNumber: '', supplierName: '', amount: 0, sourceType: 'purchase' },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFECE4] border border-[#D8D1C3] text-[#183D32] text-[10px] font-semibold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Purchase Split</span>
                    </button>
                  </div>
                </div>
                {shippingBreakdownDraft.length > 0 && (
                  <div className="space-y-1.5">
                    {shippingBreakdownDraft.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={row.purchaseNumber}
                          onChange={e =>
                            setShippingBreakdownDraft(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, purchaseNumber: e.target.value } : x))
                            )
                          }
                          placeholder="PO # (e.g. AS-PO-2026-2476)"
                          className="col-span-5 px-2.5 py-1.5 rounded-lg bg-white border border-[#D8D1C3] text-[11px] text-[#252923]"
                        />
                        <input
                          type="text"
                          value={row.supplierName || ''}
                          onChange={e =>
                            setShippingBreakdownDraft(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, supplierName: e.target.value } : x))
                            )
                          }
                          placeholder="Supplier"
                          className="col-span-4 px-2.5 py-1.5 rounded-lg bg-white border border-[#D8D1C3] text-[11px] text-[#252923]"
                        />
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.amount}
                          onChange={e =>
                            setShippingBreakdownDraft(prev =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, amount: Number(e.target.value) } : x
                              )
                            )
                          }
                          aria-label={`Shipping charge for row ${idx + 1}`}
                          className="col-span-2 px-2 py-1.5 rounded-lg bg-white border border-[#D8D1C3] text-[11px] font-semibold text-[#183D32] tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={shippingBreakdownDraft.length <= 1}
                          onClick={() =>
                            setShippingBreakdownDraft(prev => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove shipping row"
                          className="col-span-1 flex justify-center p-1.5 rounded-lg bg-[#FCECEB] text-[#B34338] hover:bg-[#F8D7D4] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Line Items */}
            <div className="p-3.5 rounded-2xl bg-[#F8F6F0] border border-[#D8D1C3] space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="font-semibold text-sm text-[#183D32]">Purchase Line Items</span>
                  <span className="text-[11px] text-[#5C6058] ml-2">
                    ({lineItems.length} item{lineItems.length === 1 ? '' : 's'})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    products.length && setLineItems(prev => [...prev, makeDefaultLineForProduct()])
                  }
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Line Item</span>
                </button>
              </div>

              <div className="space-y-3">
                {lineItems.map((li, i) => {
                  const selectedProd = productMap.get(li.productId);
                  const activeCatId =
                    li.categoryId !== undefined ? li.categoryId : getProductCategoryKey(selectedProd);
                  const filteredLineProducts = activeCatId
                    ? products.filter(p => getProductCategoryKey(p) === activeCatId)
                    : products;
                  const activeCatLabel =
                    availableCategories.find(c => c.id === activeCatId)?.name || '';
                  const unitName = selectedProd?.unit || 'kg';
                  const lineSub = Math.round(Number(li.quantity || 0) * Number(li.purchasePrice || 0));
                  const lineGst = Math.round(lineSub * (Number(li.gstRate || 0) / 100));
                  const lineTotal = lineSub + lineGst;

                  return (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-white border border-[#E2DDD2] space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                        <div className="sm:col-span-5">
                          <label htmlFor={`li-cat-${i}`} className="block font-medium text-[#252923] mb-1">
                            Product Category
                          </label>
                          <select
                            id={`li-cat-${i}`}
                            value={activeCatId}
                            onChange={e => handleCategoryLineChange(i, e.target.value)}
                            className="w-full px-2.5 py-2 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                          >
                            <option value="">All Categories ({products.length})</option>
                            {availableCategories.map(cat => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name} ({cat.count})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-7">
                          <label htmlFor={`li-prod-${i}`} className="block font-medium text-[#252923] mb-1">
                            {activeCatLabel ? `${activeCatLabel} Product *` : 'Product *'}
                          </label>
                          <select
                            id={`li-prod-${i}`}
                            value={li.productId}
                            onChange={e => handleProductLineChange(i, e.target.value)}
                            className="w-full px-2.5 py-2 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                          >
                            {filteredLineProducts.length === 0 ? (
                              <option value="">No products in this category</option>
                            ) : (
                              filteredLineProducts.map(p => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.stock} {p.unit})
                                </option>
                              ))
                            )}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                        <div className="sm:col-span-3">
                          <label htmlFor={`li-qty-${i}`} className="block font-medium text-[#252923] mb-1">
                            Qty ({unitName}) *
                          </label>
                          <input
                            id={`li-qty-${i}`}
                            type="number"
                            required
                            min={unitName === 'piece' ? 1 : 0.001}
                            step="any"
                            value={li.quantity}
                            onChange={e =>
                              setLineItems(arr =>
                                arr.map((x, idx) =>
                                  idx === i ? { ...x, quantity: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full px-2.5 py-2 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label htmlFor={`li-rate-${i}`} className="block font-medium text-[#252923] mb-1">
                            Cost Rate (₹) *
                          </label>
                          <input
                            id={`li-rate-${i}`}
                            type="number"
                            required
                            min={0.01}
                            step="any"
                            value={li.purchasePrice}
                            onChange={e =>
                              setLineItems(arr =>
                                arr.map((x, idx) =>
                                  idx === i ? { ...x, purchasePrice: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full px-2.5 py-2 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label htmlFor={`li-gst-${i}`} className="block font-medium text-[#252923] mb-1">
                            GST %
                          </label>
                          <input
                            id={`li-gst-${i}`}
                            type="number"
                            min={0}
                            max={28}
                            step="any"
                            value={li.gstRate}
                            onChange={e =>
                              setLineItems(arr =>
                                arr.map((x, idx) =>
                                  idx === i ? { ...x, gstRate: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full px-2 py-2 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                          />
                        </div>

                        <div className="sm:col-span-4 flex items-center justify-between gap-2 pb-1">
                          <div>
                            <div className="text-[10px] uppercase text-[#5C6058]">Line Total</div>
                            <div className="font-bold text-sm text-[#183D32] tabular-nums">
                              {formatINR(lineTotal)}
                            </div>
                          </div>
                          {lineItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLineItems(arr => arr.filter((_, idx) => idx !== i))}
                              aria-label={`Remove line item ${selectedProd?.name || i + 1}`}
                              className="p-1.5 rounded-lg bg-[#FCECEB] text-[#B34338] hover:bg-[#F8D7D4] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C65B50]"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center pt-1 border-t border-[#F0ECE2]">
                        <div>
                          <label htmlFor={`li-batch-${i}`} className="block text-[11px] font-medium text-[#5C6058] mb-0.5">
                            Batch # (Optional)
                          </label>
                          <input
                            id={`li-batch-${i}`}
                            type="text"
                            value={li.batchNumber}
                            onChange={e =>
                              setLineItems(arr =>
                                arr.map((x, idx) => (idx === i ? { ...x, batchNumber: e.target.value } : x))
                              )
                            }
                            placeholder="Auto-generated if blank"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                          />
                        </div>
                        <div>
                          <label htmlFor={`li-exp-${i}`} className="block text-[11px] font-medium text-[#5C6058] mb-0.5">
                            Expiry Date (Optional)
                          </label>
                          <input
                            id={`li-exp-${i}`}
                            type="date"
                            value={li.expiryDate}
                            onChange={e =>
                              setLineItems(arr =>
                                arr.map((x, idx) => (idx === i ? { ...x, expiryDate: e.target.value } : x))
                              )
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                          />
                        </div>
                        {selectedProd && (
                          <div className="text-[11px] text-[#5C6058] sm:pt-4">
                            Current stock: <strong className="text-[#183D32]">{selectedProd.stock} {selectedProd.unit}</strong>
                            {' · '}Sell: <strong>{formatINR(selectedProd.price)}</strong>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Live Order Total Summary */}
              <div className="p-3 rounded-xl bg-white border border-[#DEC48C] space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-[11px] text-[#5C6058] space-x-3">
                    <span>Items Subtotal: <strong className="text-[#252923]">{formatINR(formTotals.subtotal)}</strong></span>
                    <span>GST: <strong className="text-[#252923]">{formatINR(formTotals.gstTotal)}</strong></span>
                    <span>Freight: <strong className="text-[#252923]">{formatINR(formTotals.freight)}</strong></span>
                  </div>
                  <div className="text-sm font-bold text-[#183D32] tabular-nums">
                    Grand Total: {formatINR(formTotals.grandTotal)}
                  </div>
                </div>
                <div className="text-[10px] text-[#5C6058] pt-1 border-t border-[#F0ECE2]">
                  Purchase prices recorded on this PO apply strictly to this procurement and never alter Catalog Purchase Cost in the Products section.
                </div>
              </div>
            </div>

            {/* Payment & Invoice Upload */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label htmlFor="po-payment-status" className="block font-semibold text-[#252923] mb-1">
                  Payment Status
                </label>
                <select
                  id="po-payment-status"
                  value={paymentStatus}
                  onChange={e => setPaymentStatus(e.target.value as any)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
                >
                  <option value="paid">Paid in Full</option>
                  <option value="partial">Partial Payment</option>
                  <option value="pending">Pending Credit</option>
                </select>
              </div>

              {paymentStatus === 'partial' && (
                <div>
                  <label htmlFor="po-paid-amount" className="block font-semibold text-[#252923] mb-1">
                    Paid Amount (₹)
                  </label>
                  <input
                    id="po-paid-amount"
                    type="number"
                    min={0}
                    step="any"
                    max={formTotals.grandTotal}
                    value={paidAmount}
                    onChange={e => setPaidAmount(e.target.value)}
                    placeholder="Paid ₹"
                    className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                  />
                </div>
              )}

              <div className={paymentStatus === 'partial' ? '' : 'sm:col-span-2'}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <span className="font-semibold text-[#252923]">
                    Purchase Invoices ({invoiceFiles.length}) — PDF / Image
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F8F6F0] hover:bg-[#EFECE4] border border-[#D8D1C3] text-[#183D32] font-semibold cursor-pointer focus-within:ring-2 focus-within:ring-[#183D32]">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {uploadingInvoice
                          ? 'Uploading...'
                          : invoiceFiles.length > 0
                          ? '+ Add Another Invoice'
                          : 'Upload Purchase Invoice'}
                      </span>
                      <input
                        type="file"
                        multiple
                        accept="image/*,.pdf"
                        className="sr-only"
                        disabled={uploadingInvoice}
                        onChange={handleInvoiceUpload}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleLoadCloudInvoices()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FAF3E3] hover:bg-[#F1E4C3] border border-[#DEC48C] text-[#6B4E1B] font-semibold cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{cloudInvoicesOpen ? 'Hide Saved Bills' : 'Recover Saved Bill'}</span>
                    </button>
                  </div>
                </div>
                {cloudInvoicesOpen && (
                  <div className="mt-2 p-2.5 rounded-xl bg-[#FAF8F3] border border-[#DEC48C] space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#6B4E1B]">
                        Previously Uploaded Bills (Cloudinary — unlinked bills from earlier merges appear first)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleLoadCloudInvoices()}
                        className="text-[#183D32] font-semibold underline cursor-pointer"
                      >
                        Refresh
                      </button>
                    </div>
                    {cloudInvoicesLoading ? (
                      <div className="text-[11px] text-[#5C6058] py-2">Loading uploaded invoices...</div>
                    ) : cloudInvoices.length === 0 ? (
                      <div className="text-[11px] text-[#5C6058] py-2">No uploaded invoices found in Cloudinary.</div>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                        {cloudInvoices.map(asset => {
                          const alreadyAttached = invoiceFiles.some(x => x.url === asset.url);
                          const dateStr = asset.createdAt ? asset.createdAt.slice(0, 10) : '';
                          return (
                            <div
                              key={asset.url}
                              className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-[11px] ${
                                asset.isUnlinked
                                  ? 'bg-white border-[#C8A96B]'
                                  : 'bg-[#F8F6F0]/70 border-[#E2DDD2]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-[#183D32] truncate flex flex-wrap items-center gap-1.5">
                                  <span className="truncate">{asset.fileName}</span>
                                  {asset.isUnlinked ? (
                                    <span className="px-1.5 py-0.5 rounded bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C] text-[9px] font-bold uppercase">
                                      Unlinked
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-[#E7F3EE] text-[#183D32] text-[9px] font-semibold">
                                      In {asset.linkedPurchaseNumbers.join(', ')}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-[#5C6058]">
                                  {dateStr ? `Uploaded ${dateStr}` : ''}
                                  {asset.format ? ` • ${asset.format.toUpperCase()}` : ''}
                                  {asset.bytes ? ` • ${(asset.bytes / 1024).toFixed(0)} KB` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBillPreview({
                                      title: asset.fileName,
                                      subtitle: dateStr ? `Uploaded ${dateStr}` : 'Saved Cloudinary Bill',
                                      url: toAdminMediaUrl(asset.url),
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg bg-[#E7F3EE] text-[#183D32] font-semibold cursor-pointer"
                                >
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  disabled={alreadyAttached}
                                  onClick={() => attachCloudInvoice(asset)}
                                  className="px-2.5 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                >
                                  {alreadyAttached ? 'Attached' : '+ Attach'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {invoiceFiles.length > 0 && (
                  <div className="space-y-1.5 mt-1.5 max-h-40 overflow-y-auto pr-0.5">
                    {invoiceFiles.map((inv, idx) => (
                      <div
                        key={`${inv.url}-${idx}`}
                        className="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-[#FAF8F3] border border-[#E2DDD2]"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#8F6C2B] shrink-0" />
                        <input
                          type="text"
                          value={inv.label}
                          aria-label={`Invoice ${idx + 1} label`}
                          onChange={e =>
                            setInvoiceFiles(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                            )
                          }
                          placeholder="Label (e.g. AS-PO-2026-8959 — Baska Foods)"
                          className="flex-1 min-w-[140px] px-2 py-1 rounded-lg bg-white border border-[#D8D1C3] text-[11px] text-[#252923]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const docs = invoiceFiles.map(item => ({
                              url: toAdminMediaUrl(item.url),
                              label: item.label || 'Purchase Invoice',
                              subtitle: [
                                item.purchaseNumber ? `PO #${item.purchaseNumber}` : '',
                                item.supplierName || '',
                              ]
                                .filter(Boolean)
                                .join(' • '),
                            }));
                            setBillPreview({
                              title: `Purchase Invoice${docs.length > 1 ? 's' : ''} Preview`,
                              subtitle: docs[idx].subtitle || docs[idx].label,
                              url: docs[idx].url,
                              documents: docs,
                              activeIndex: idx,
                            });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#E7F3EE] text-[#183D32] font-semibold text-[11px] cursor-pointer"
                        >
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setInvoiceFiles(prev => prev.filter((_, i) => i !== idx))
                          }
                          className="px-2.5 py-1 rounded-lg bg-[#FCECEB] text-[#B34338] font-semibold text-[11px] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="po-notes" className="block font-medium text-[#252923] mb-1">
                Internal Procurement Notes (Optional)
              </label>
              <input
                id="po-notes"
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Transport details, quality grade remarks, or mandi reference..."
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
              />
            </div>

            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E2DDD2] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-semibold text-[#183D32] flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
                  <span>Courier &amp; Tracking ID (Optional now — can be added after saving PO)</span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="po-courier-partner" className="block font-medium text-[#252923] mb-1">
                    Respected Courier
                  </label>
                  <select
                    id="po-courier-partner"
                    value={poCourierPartner}
                    onChange={e => setPoCourierPartner(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#D8D1C3] text-[#252923]"
                  >
                    <option value="">Add Tracking Later (After Creating PO)</option>
                    {PURCHASE_COURIER_PARTNERS.map(c => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {poCourierPartner === 'Other' && (
                  <div>
                    <label htmlFor="po-custom-courier" className="block font-medium text-[#252923] mb-1">
                      Custom Courier Name *
                    </label>
                    <input
                      id="po-custom-courier"
                      type="text"
                      value={poCustomCourier}
                      onChange={e => setPoCustomCourier(e.target.value)}
                      placeholder="Enter courier name"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#D8D1C3] text-[#252923]"
                    />
                  </div>
                )}

                <div className={poCourierPartner === 'Other' ? '' : 'sm:col-span-2'}>
                  <label htmlFor="po-tracking-number" className="block font-medium text-[#252923] mb-1">
                    Tracking / AWB / LR ID {poCourierPartner ? '*' : '(Optional)'}
                  </label>
                  <input
                    id="po-tracking-number"
                    type="text"
                    value={poTrackingNumber}
                    onChange={e => setPoTrackingNumber(e.target.value)}
                    placeholder="Enter tracking ID after courier dispatch..."
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#D8D1C3] text-[#252923] font-mono"
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="po-inventory-pool" className="block font-medium text-[#252923] mb-1">
                Destination Inventory Pool
              </label>
              <select
                id="po-inventory-pool"
                value={inventoryType}
                onChange={e => setInventoryType(e.target.value as 'SURAT' | 'NON_SURAT')}
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
              >
                <option value="SURAT">Surat Inventory (Existing Warehouse)</option>
                <option value="NON_SURAT">Non-Surat Inventory (Independent Pool)</option>
              </select>
            </div>

            {editingPoId ? (
              <div className="space-y-2 p-3 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9] text-[#183D32]">
                <div className="flex items-start gap-2 text-[11px] leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 text-[#245746] shrink-0 mt-0.5" />
                  <div>
                    <strong>Inventory Safe by Default.</strong> Saving this update will <strong>NOT</strong> modify stock quantities, inventory batches, valuation, or supplier balances.
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer font-medium text-[#183D32] text-[11px] pt-1 border-t border-[#B7DEC9]/70">
                  <input
                    type="checkbox"
                    checked={syncInventoryOnEdit}
                    onChange={e => setSyncInventoryOnEdit(e.target.checked)}
                    className="w-4 h-4 accent-[#183D32]"
                  />
                  <span>
                    Also reverse &amp; re-apply inventory stock &amp; batches (only check if you intentionally want stock recalculated)
                  </span>
                </label>
              </div>
            ) : (
              <label className="flex items-center gap-2 cursor-pointer font-medium text-[#183D32]">
                <input
                  type="checkbox"
                  checked={receiveImmediately}
                  onChange={e => setReceiveImmediately(e.target.checked)}
                  className="w-4 h-4 accent-[#183D32]"
                />
                <span>Automatically update inventory stock &amp; batches upon saving</span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E9E4D9]">
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingPoId(null);
                }}
                className="px-4 py-2.5 rounded-xl border border-[#D8D1C3] text-[#252923] font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploadingInvoice}
                className="px-5 py-2.5 rounded-xl bg-[#183D32] hover:bg-[#245746] disabled:opacity-60 text-white font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                {saving
                  ? 'Saving...'
                  : editingPoId
                  ? 'Update Purchase Order'
                  : 'Save Purchase Order'}
              </button>
            </div>
          </form>
        </AdminModal>

        {/* View Purchase Order Details Modal */}
        <AdminModal
          open={Boolean(viewPo)}
          onClose={() => setViewPo(null)}
          title={viewPo ? `Purchase Order #${viewPo.purchaseNumber}` : 'Purchase Order Details'}
          subtitle={viewPo ? `${viewPo.supplierName} • ${viewPo.purchaseDate}` : undefined}
          maxWidth="max-w-2xl"
        >
          {viewPo && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
                <div>
                  <div className="text-[#5C6058]">Status</div>
                  <div className="mt-1"><StatusBadge status={viewPo.status} /></div>
                </div>
                <div>
                  <div className="text-[#5C6058]">Payment</div>
                  <div className="mt-1"><StatusBadge status={viewPo.paymentStatus} /></div>
                </div>
                <div>
                  <div className="text-[#5C6058]">Paid Amount</div>
                  <div className="font-bold text-[#183D32] mt-1 tabular-nums">{formatINR(viewPo.paidAmount || 0)}</div>
                </div>
                <div>
                  <div className="text-[#5C6058]">Total Amount</div>
                  <div className="font-bold text-[#252923] mt-1 tabular-nums">{formatINR(viewPo.totalAmount || 0)}</div>
                  {viewPo.hasMixedPools && Number(viewPo.nonSuratAmount || 0) > 0 && (
                    <div className="text-[10px] font-medium text-[#5C6058] mt-0.5 tabular-nums">
                      <span className="text-emerald-800">Surat: {formatINR(viewPo.suratAmount || 0)}</span>
                      {' · '}
                      <span className="text-[#8F6C2B]">Non-Surat: {formatINR(viewPo.nonSuratAmount || 0)}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto border border-[#E9E4D9] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8F6F0] border-b border-[#E9E4D9] text-[#5C6058] uppercase text-[10px]">
                    <tr>
                      <th scope="col" className="py-2 px-3">Product</th>
                      <th scope="col" className="py-2 px-3">Qty</th>
                      <th scope="col" className="py-2 px-3">Rate</th>
                      <th scope="col" className="py-2 px-3">GST</th>
                      <th scope="col" className="py-2 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9E4D9]">
                    {(viewPo.items || []).map((it: any) => (
                      <tr key={it.id}>
                        <td className="py-2 px-3 font-medium text-[#183D32]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{it.productName}</span>
                            {viewPo.hasMixedPools && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                  it.inventoryType === 'NON_SURAT'
                                    ? 'bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C]'
                                    : 'bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9]'
                                }`}
                              >
                                {it.inventoryType === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                              </span>
                            )}
                          </div>
                          {(it.batchNumber || it.sourceRef) && (
                            <span className="block text-[10px] text-[#5C6058]">
                              {it.batchNumber ? `Batch: ${it.batchNumber}` : ''}
                              {it.batchNumber && it.sourceRef ? ' • ' : ''}
                              {it.sourceRef ? `From #${it.sourceRef}${it.sourceSupplierName ? ` (${it.sourceSupplierName})` : ''}` : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 tabular-nums">{it.quantity} {it.unit || 'kg'}</td>
                        <td className="py-2 px-3 tabular-nums">{formatINR(it.purchasePrice)}</td>
                        <td className="py-2 px-3 tabular-nums">{it.gstRate}%</td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums">{formatINR(it.totalCost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Cost & Per-Purchase Shipping Breakdown */}
              {(() => {
                const shipEntries = getPoShippingBreakdown(viewPo);
                const itemsSum = Number(
                  (viewPo.items || []).reduce((s: number, it: any) => s + Number(it.totalCost || 0), 0)
                );
                const displayedSubtotal = Number(viewPo.subtotal ?? itemsSum);
                const displayedGst = Number(viewPo.gstAmount || 0);
                const displayedShipping = Number(viewPo.additionalExpenses || 0);
                const isLegacyMerged =
                  typeof viewPo.notes === 'string' &&
                  viewPo.notes.includes('Merged with:') &&
                  shipEntries.length <= 1 &&
                  displayedShipping > 0;
                return (
                  <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                      <div className="flex flex-wrap gap-3 text-[#5C6058]">
                        <span>
                          Items Subtotal:{' '}
                          <strong className="text-[#252923]">{formatINR(displayedSubtotal)}</strong>
                        </span>
                        {displayedGst > 0 && (
                          <span>
                            GST:{' '}
                            <strong className="text-[#252923]">{formatINR(displayedGst)}</strong>
                          </span>
                        )}
                        <span>
                          Shipping / Freight:{' '}
                          <strong className={displayedShipping > 0 ? 'text-[#8F6C2B]' : 'text-[#5C6058]'}>
                            {formatINR(displayedShipping)}
                          </strong>
                        </span>
                      </div>
                      <div className="text-xs font-bold text-[#183D32]">
                        Grand Total: {formatINR(viewPo.totalAmount || 0)}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#E2DDD2] space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[#183D32]">
                        <span className="inline-flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
                          <span>Shipping Charges Paid (Per Purchase)</span>
                        </span>
                        <span className="tabular-nums text-[#8F6C2B]">
                          Total Shipping: {formatINR(displayedShipping)}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {shipEntries.map((entry, idx) => (
                          <div
                            key={`${entry.sourceType}-${entry.purchaseNumber}-${idx}`}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-[#E2DDD2] text-[11px]"
                          >
                            <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[#183D32]">
                                #{entry.purchaseNumber}
                              </span>
                              {entry.supplierName && (
                                <span className="text-[#5C6058] truncate">
                                  ({entry.supplierName})
                                </span>
                              )}
                              {entry.sourceType === 'procurement' && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C] text-[9px] font-bold uppercase">
                                  Non-Surat Proc.
                                </span>
                              )}
                            </div>
                            <span
                              className={`font-bold tabular-nums shrink-0 ${
                                entry.amount > 0 ? 'text-[#8F6C2B]' : 'text-[#888B83]'
                              }`}
                            >
                              {entry.amount > 0 ? formatINR(entry.amount) : '₹0 (No shipping)'}
                            </span>
                          </div>
                        ))}
                      </div>
                      {isLegacyMerged && (
                        <div className="text-[11px] text-[#6B4E1B] bg-[#FAF3E3] border border-[#DEC48C] rounded-lg px-2.5 py-1.5">
                          This PO was merged before per-purchase shipping split was tracked. Click{' '}
                          <strong>Edit PO / Attach Bill</strong> to enter exact shipping per original purchase — inventory stays untouched.
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {viewPo.notes && (
                <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[#4A4E47]">
                  <strong>Notes:</strong> {viewPo.notes}
                </div>
              )}

              <PurchaseTrackingTimelineCard
                tracking={viewPo.tracking}
                onOpenTrackingModal={() =>
                  setTrackingTarget({
                    id: viewPo.id,
                    refNumber: viewPo.purchaseNumber,
                    subtitle: `${viewPo.supplierName} • ${viewPo.purchaseDate}`,
                    endpointBase: 'purchases',
                    defaultStatus: viewPo.status === 'received' ? 'delivered' : 'dispatched',
                    tracking: viewPo.tracking ?? null,
                  })
                }
              />

              {/* Purchase Invoices Panel (supports all merged bills!) */}
              {(() => {
                const viewInvoices = getPoInvoices(viewPo);
                return (
                  <div className="p-3 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#183D32] inline-flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
                        <span>
                          Purchase Invoices ({viewInvoices.length})
                        </span>
                      </span>
                      {viewInvoices.length > 1 && (
                        <button
                          type="button"
                          onClick={() => openPoInvoices(viewPo, 0)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View All ({viewInvoices.length})</span>
                        </button>
                      )}
                    </div>
                    {viewInvoices.length === 0 ? (
                      <div className="text-[#5C6058] text-[11px]">
                        No invoice uploaded yet. Click <strong>Edit PO / Attach Bill</strong> to upload or recover saved bills.
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {viewInvoices.map((inv, idx) => (
                            <div
                              key={`${inv.url}-${idx}`}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-[#E2DDD2]"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-[#183D32] truncate" title={inv.label}>
                                  {idx + 1}. {inv.label}
                                </div>
                                {(inv.purchaseNumber || inv.supplierName) && (
                                  <div className="text-[10px] text-[#5C6058] truncate">
                                    {inv.purchaseNumber ? `#${inv.purchaseNumber}` : ''}
                                    {inv.purchaseNumber && inv.supplierName ? ' • ' : ''}
                                    {inv.supplierName || ''}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => openPoInvoices(viewPo, idx)}
                                className="px-2.5 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[11px] font-semibold cursor-pointer shrink-0"
                              >
                                View
                              </button>
                            </div>
                          ))}
                        </div>
                        {viewInvoices.length === 1 &&
                          typeof viewPo.notes === 'string' &&
                          viewPo.notes.includes('Merged with:') && (
                            <div className="text-[11px] text-[#6B4E1B] bg-[#FAF3E3] border border-[#DEC48C] rounded-lg px-2.5 py-1.5">
                              This PO was merged before multi-invoice tracking was enabled. Click{' '}
                              <strong>Edit PO / Attach Bill → Recover Saved Bill</strong> to re-attach the original merged bills from Cloudinary.
                            </div>
                          )}
                      </>
                    )}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9E4D9]">
                <div className="flex flex-wrap gap-2">
                  {(() => {
                    const viewInvoices = getPoInvoices(viewPo);
                    if (viewInvoices.length === 0) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => openPoInvoices(viewPo, 0)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {viewInvoices.length > 1
                            ? `View All Invoices (${viewInvoices.length})`
                            : 'View Purchase Invoice'}
                        </span>
                      </button>
                    );
                  })()}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewPo;
                      setViewPo(null);
                      openEditModal(target);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#183D32] font-semibold cursor-pointer"
                  >
                    Edit PO / Attach Bill
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewPo;
                      setViewPo(null);
                      openRestockAgainModal(target);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9] text-[#183D32] font-semibold cursor-pointer"
                  >
                    Restock Again
                  </button>
                </div>
              </div>
            </div>
          )}
        </AdminModal>

        {/* Merge Purchases & Non-Surat Procurements Modal (Zero Inventory Impact) */}
        <AdminModal
          open={mergeOpen}
          onClose={() => {
            if (!merging) {
              setMergeOpen(false);
              setMergeError(null);
            }
          }}
          title="Merge Purchases & Procurements"
          subtitle={`Combine ${selectedMergeRows.length} records into 1 complete purchase order`}
          maxWidth="max-w-2xl"
        >
          <form onSubmit={handleConfirmMerge} className="space-y-4 text-xs">
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9] text-[#183D32]">
              <CheckCircle2 className="w-4 h-4 text-[#245746] shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <strong>Inventory Safe — No Stock Changes.</strong> Merging combines line items, totals, payments, and existing inventory batch links into a single purchase order. Stock quantities, inventory valuation, and supplier balances remain completely untouched{mergePreviewTotals.hasProc ? ', and merged Non-Surat procurements are linked so nothing is double-counted.' : '.'}
              </div>
            </div>

            {mergeError && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-medium">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{mergeError}</span>
              </div>
            )}

            {/* Cross-pool info banner */}
            {mergePreviewTotals.isCrossPool && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FAF3E3] border border-[#DEC48C] text-[#6B4E1B] text-[11px] leading-relaxed">
                <Warehouse className="w-4 h-4 shrink-0 mt-0.5 text-[#8F6C2B]" />
                <div>
                  <strong>Cross-Pool Merge (Surat + Non-Surat):</strong> Each line item permanently keeps its original inventory pool tag (<span className="font-semibold">SURAT</span> or <span className="font-semibold">NON-SURAT</span>), so inventory tracking and any future edit/reversal always apply to the right warehouse pool.
                </div>
              </div>
            )}

            {/* Cross-supplier info banner */}
            {mergePreviewTotals.supplierNames.length > 1 && (
              <div
                className={`flex items-start gap-2.5 p-3 rounded-xl border text-[11px] leading-relaxed ${
                  mergePreviewTotals.hasUnpaidPo
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-[#F8F6F0] border-[#DEC48C] text-[#6B4E1B]'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#8F6C2B]" />
                <div>
                  <strong>Cross-Supplier Merge ({mergePreviewTotals.supplierNames.length} suppliers):</strong>{' '}
                  {mergePreviewTotals.supplierNames.join(', ')}. The selected Primary record&rsquo;s supplier will be kept as the merged PO&rsquo;s supplier
                  {mergePreviewTotals.hasUnpaidPo
                    ? ' and any unpaid balance on received secondary POs will shift to that supplier so payables stay balanced.'
                    : '. Since all selected POs are paid, supplier balances stay completely unchanged.'}{' '}
                  Each batch, procurement, and payment keeps its original supplier record.
                </div>
              </div>
            )}

            {/* Choose Surviving Primary # */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[#183D32] uppercase text-[11px]">
                  1. Choose Primary # to Keep
                </div>
                {selectedPoCount > 0 && mergePreviewTotals.hasProc && (
                  <span className="text-[10px] text-[#5C6058]">
                    Select a Purchase Order as primary to preserve linked batches &amp; payments
                  </span>
                )}
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                {selectedMergeRows.map(po => {
                  const rowKey = makeMergeKey(po.rowKind, String(po.id));
                  const isProc = po.rowKind === 'procurement';
                  const radioDisabled = selectedPoCount > 0 && isProc;
                  const isPrimary = mergePrimaryKey === rowKey;
                  return (
                    <label
                      key={rowKey}
                      className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border transition ${
                        radioDisabled
                          ? 'bg-[#F8F6F0]/60 border-[#E2DDD2] opacity-75 cursor-not-allowed'
                          : isPrimary
                            ? 'bg-[#FAF3E3] border-[#C8A96B] cursor-pointer'
                            : 'bg-[#F8F6F0] border-[#E2DDD2] hover:border-[#C8A96B]/60 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          name="merge-primary-po"
                          disabled={radioDisabled}
                          checked={isPrimary}
                          onChange={() => {
                            setMergePrimaryKey(rowKey);
                            if (po.purchaseDate) setMergeDate(po.purchaseDate);
                          }}
                          className="accent-[#183D32]"
                        />
                        <div>
                          <div className="font-bold text-[#183D32] flex flex-wrap items-center gap-1.5">
                            <span>#{po.purchaseNumber}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                po.inventoryType === 'NON_SURAT'
                                  ? 'bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C]'
                                  : 'bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9]'
                              }`}
                            >
                              {po.inventoryType === 'NON_SURAT'
                                ? isProc
                                  ? 'Non-Surat Proc.'
                                  : 'Non-Surat PO'
                                : 'Surat PO'}
                            </span>
                            {isPrimary && (
                              <span className="px-1.5 py-0.5 rounded bg-[#183D32] text-white text-[9px] uppercase font-bold">
                                Primary
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#5C6058]">
                            {po.supplierName} • {po.purchaseDate} • {(po.items || []).length} item{(po.items || []).length === 1 ? '' : 's'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 tabular-nums">
                        <StatusBadge status={po.paymentStatus} />
                        <span className="font-bold text-[#183D32]">{formatINR(po.totalAmount)}</span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Combined Line Items Preview */}
            <div className="space-y-2">
              <div className="font-semibold text-[#183D32] uppercase text-[11px]">
                2. Combined Line Items ({mergePreviewTotals.items.length})
              </div>
              <div className="rounded-xl border border-[#E2DDD2] bg-white max-h-44 overflow-y-auto divide-y divide-[#E9E4D9]">
                {mergePreviewTotals.items.map((it: any, idx: number) => (
                  <div key={`${it.id || idx}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#252923] flex flex-wrap items-center gap-1.5">
                        <span className="truncate">{it.productName}</span>
                        {mergePreviewTotals.isCrossPool && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                              it.inventoryType === 'NON_SURAT'
                                ? 'bg-[#FAF3E3] text-[#8F6C2B] border border-[#DEC48C]'
                                : 'bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9]'
                            }`}
                          >
                            {it.inventoryType === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#5C6058] tabular-nums">
                        {it.quantity} {it.unit || 'kg'} × {formatINR(it.purchasePrice)} • GST {it.gstRate || 0}% •{' '}
                        <span className="text-[#8F6C2B]">
                          from #{it.sourcePurchaseNumber}
                          {mergePreviewTotals.supplierNames.length > 1 && it.sourceSupplierName
                            ? ` • ${it.sourceSupplierName}`
                            : ''}
                        </span>
                      </div>
                    </div>
                    <span className="font-bold text-[#183D32] tabular-nums shrink-0">
                      {formatINR(it.totalCost)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Merged Date & Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="merge-po-date" className="block font-semibold text-[#252923] mb-1">
                  Merged Purchase Date
                </label>
                <input
                  id="merge-po-date"
                  type="date"
                  required
                  value={mergeDate}
                  onChange={e => setMergeDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="merge-po-notes" className="block font-semibold text-[#252923] mb-1">
                  Combined Notes (Optional)
                </label>
                <input
                  id="merge-po-notes"
                  type="text"
                  value={mergeNotes}
                  onChange={e => setMergeNotes(e.target.value)}
                  placeholder="Optional remarks for the merged purchase order..."
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                />
              </div>
            </div>

            {/* Totals Summary */}
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E2DDD2] flex flex-wrap items-center justify-between gap-2 tabular-nums">
              <div className="flex flex-wrap gap-3 text-[11px] text-[#5C6058]">
                <span>Subtotal: <strong className="text-[#252923]">{formatINR(mergePreviewTotals.subtotal)}</strong></span>
                <span>GST: <strong className="text-[#252923]">{formatINR(mergePreviewTotals.gstAmount)}</strong></span>
                <span>Freight: <strong className="text-[#252923]">{formatINR(mergePreviewTotals.freight)}</strong></span>
                <span>Paid: <strong className="text-[#245746]">{formatINR(mergePreviewTotals.paidAmount)}</strong></span>
                {mergePreviewTotals.invoiceCount > 0 && (
                  <span>
                    Invoices preserved:{' '}
                    <strong className="text-[#183D32]">{mergePreviewTotals.invoiceCount}</strong>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={mergePreviewTotals.paymentStatus} />
                <span className="text-sm font-bold text-[#183D32]">
                  Total: {formatINR(mergePreviewTotals.totalAmount)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E9E4D9]">
              <button
                type="button"
                disabled={merging}
                onClick={() => {
                  setMergeOpen(false);
                  setMergeError(null);
                }}
                className="px-4 py-2 rounded-xl border border-[#D8D1C3] bg-white hover:bg-[#F8F6F0] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={merging}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <GitMerge className="w-3.5 h-3.5 text-[#E2C375]" />
                <span>
                  {merging
                    ? 'Merging Records...'
                    : `Confirm Merge (${selectedMergeRows.length} → 1 PO)`}
                </span>
              </button>
            </div>
          </form>
        </AdminModal>

        {/* Delete PO Confirmation */}
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Purchase Order?"
          message={
            deleteTarget?.status === 'received'
              ? deleteTarget?.hasMixedPools
                ? `Deleting #${deleteTarget?.purchaseNumber} (${formatINR(deleteTarget?.totalAmount || 0)}) will reverse each Surat item from Surat stock and each Non-Surat item from Non-Surat stock. Continue?`
                : `Deleting #${deleteTarget?.purchaseNumber} (${formatINR(deleteTarget?.totalAmount || 0)}) will reverse its received stock quantities from inventory and remove linked batches. Continue?`
              : `Are you sure you want to delete Purchase Order #${deleteTarget?.purchaseNumber}? This cannot be undone.`
          }
          confirmLabel="Delete Purchase Order"
          onConfirm={handleDeletePo}
          onCancel={() => setDeleteTarget(null)}
        />

        {/* Invoice Viewer (supports switching across all merged bills) */}
        <AdminPdfViewerModal
          open={Boolean(billPreview)}
          title={billPreview?.title || 'Purchase Invoice'}
          subtitle={billPreview?.subtitle}
          src={billPreview?.url || null}
          documents={billPreview?.documents}
          activeIndex={billPreview?.activeIndex ?? 0}
          onSelectIndex={idx =>
            setBillPreview(prev => {
              if (!prev?.documents?.[idx]) return prev;
              const next = prev.documents[idx];
              return {
                ...prev,
                url: next.url,
                subtitle: next.subtitle || next.label,
                activeIndex: idx,
              };
            })
          }
          onClose={() => setBillPreview(null)}
        />

        {/* Purchase Courier & Tracking Modal */}
        <PurchaseTrackingModal
          target={trackingTarget}
          onClose={() => setTrackingTarget(null)}
          onSaved={async (msg, updatedTracking) => {
            setToast({ type: 'ok', text: msg });
            setLiveMsg(msg);
            if (viewPo && trackingTarget && viewPo.id === trackingTarget.id) {
              setViewPo({ ...viewPo, tracking: updatedTracking });
            }
            await load();
          }}
        />
      </div>
    </AdminLayout>
  );
}
