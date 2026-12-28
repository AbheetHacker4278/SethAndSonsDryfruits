import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  Edit3,
  Copy,
  Trash2,
  Eye,
  Power,
  Upload,
  Package,
  Sparkles,
  Calculator,
  Percent,
  CheckCircle2,
  AlertTriangle,
  Warehouse,
  Wand2,
  FileSpreadsheet,
  ChevronDown,
  Loader2,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import CanvaRedesignModal from '../../components/admin/CanvaRedesignModal';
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
import { apiRequest, ApiError, apiUpload, toApiUrl } from '../../services/api';
import {
  formatINR,
  calculateKgMarginTiers,
  calculateProfitMetrics,
  parseWeightGrams,
  getProductBaseCost,
  getVariantBaseCost,
  calculateDynamicSellingPrice,
} from '../../utils/priceCalculator';
import { useAuth } from '../../context/AuthContext';

interface WeightVariantInput {
  id?: string;
  weightLabel: string;
  sku: string;
  purchasePrice: number;
  suratPrice: number;
  sellingPrice: number;
  discountPrice?: number | null;
  stock: number;
  active: boolean;
}

function formatPriceUnitSuffix(p: {
  unit?: string;
  weightLabel?: string | null;
  price?: number;
  weightVariants?: Array<{ weightLabel?: string; sellingPrice?: number }>;
}): string {
  const wl = (p.weightLabel || '').trim();
  if (wl) {
    if (/^1\s*kg$/i.test(wl)) return 'kg';
    if (/^1\s*(?:g|gm|gram)$/i.test(wl)) {
      const matchedTier = (p.weightVariants || []).find(
        v => Number(v.sellingPrice) === Number(p.price) && v.weightLabel
      );
      if (matchedTier?.weightLabel) {
        return /^1\s*kg$/i.test(matchedTier.weightLabel) ? 'kg' : matchedTier.weightLabel;
      }
      return 'gram';
    }
    return wl;
  }
  return p.unit || 'kg';
}

export default function AdminProducts() {
  const { refreshProducts } = useAuth();
  const [searchParams] = useSearchParams();
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [catalogSummary, setCatalogSummary] = useState<{
    totalProducts: number;
    activeProducts: number;
    suratAvailableCount: number;
    suratOutOfStockCount: number;
    nonSuratAvailableCount: number;
    nonSuratOutOfStockCount: number;
  }>({
    totalProducts: 0,
    activeProducts: 0,
    suratAvailableCount: 0,
    suratOutOfStockCount: 0,
    nonSuratAvailableCount: 0,
    nonSuratOutOfStockCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [availabilityFilter, setAvailabilityFilter] = useState(
    () => searchParams.get('availability') || 'all'
  );
  const [page, setPage] = useState(1);
  const perPage = 8;

  const [makeAvailableTarget, setMakeAvailableTarget] = useState<{
    mode: 'single' | 'bulk';
    pool: 'SURAT' | 'NON_SURAT';
    product?: any;
  } | null>(null);
  const [makeAvailableQty, setMakeAvailableQty] = useState('10');
  const [activateIfDraft, setActivateIfDraft] = useState(false);
  const [makingAvailable, setMakingAvailable] = useState(false);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingTier, setExportingTier] = useState<'surat' | 'non_surat' | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, [exportMenuOpen]);

  const handleDownloadCatalogExcel = async (tier: 'surat' | 'non_surat') => {
    setExportMenuOpen(false);
    setExportingTier(tier);
    setToast(null);
    const label = tier === 'surat' ? 'Surat' : 'Non-Surat';
    try {
      const params = new URLSearchParams({
        tier,
        status: statusFilter === 'all' ? 'published' : statusFilter,
      });
      if (categoryFilter && categoryFilter !== 'all') params.set('categoryId', categoryFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await fetch(toApiUrl(`/api/admin/erp/products/export?${params.toString()}`), {
        method: 'GET',
        credentials: 'include',
      });
      if (!res.ok) {
        let msg = `Could not generate ${label} Excel sheet.`;
        try {
          const data = await res.json();
          if (data?.error) msg = String(data.error);
        } catch {
          // Ignore non-JSON error body
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const fnMatch = /filename="([^"]+)"/i.exec(cd);
      const dateTag = new Date().toISOString().slice(0, 10);
      const filename =
        fnMatch?.[1] || `seth-and-sons-${tier === 'surat' ? 'surat' : 'non-surat'}-price-list-${dateTag}.xlsx`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setToast({
        type: 'ok',
        text: `${label} Excel price list downloaded (${filename}).`,
      });
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof Error ? err.message : `Failed to export ${label} Excel sheet.`,
      });
    } finally {
      setExportingTier(null);
    }
  };

  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [viewProduct, setViewProduct] = useState<any | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [detailDraft, setDetailDraft] = useState<{
    name: string;
    description: string;
    origin: string;
    purchasePrice: string;
    suratPrice: string;
    price: string;
    weightVariants: Array<{
      id?: string;
      weightLabel: string;
      purchasePrice: string;
      suratPrice: string;
      sellingPrice: string;
    }>;
  }>({
    name: '',
    description: '',
    origin: '',
    purchasePrice: '',
    suratPrice: '',
    price: '',
    weightVariants: [],
  });
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [canvaTarget, setCanvaTarget] = useState<{
    productId?: string | null;
    productName?: string;
    existingImageUrl: string;
    syncForm?: boolean;
  } | null>(null);

  // Add/Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [autoCalcMargin, setAutoCalcMargin] = useState(true);
  const [marginPercent] = useState(40);
  const [form, setForm] = useState({
    name: '',
    hindiName: '',
    subtitle: 'Jammu Heritage Reserve',
    sku: '',
    barcode: '',
    purchasePrice: '600',
    suratPrice: '750',
    price: '840',
    discountPrice: '',
    gstRate: '5',
    stock: '25',
    minStockAlert: '5',
    unit: 'kg' as 'kg' | 'gram' | 'ml' | 'piece',
    weightLabel: '1kg',
    categoryId: 'cat_almonds',
    image: '/assets/aistudio/00c7c9248fdf2e9e3c775c5368483218_ceac05b8.jpg',
    description: '',
    origin: 'Jammu & Kashmir Orchards',
    grade: 'Royal Grade A++',
    expiryDate: '',
    storageInstructions: 'Store in a cool, dry airtight container.',
    featured: false,
    status: 'published' as 'published' | 'draft',
  });
  const [variants, setVariants] = useState<WeightVariantInput[]>([]);

  const applyMarginCalculations = (
    costPerKg: number,
    baseSku: string = form.sku,
    margin: number = marginPercent
  ) => {
    const calculated = calculateKgMarginTiers(costPerKg, margin, baseSku);
    setVariants(prev => {
      const nextVariants = [...prev];
      for (const tier of calculated) {
        const idx = nextVariants.findIndex(
          v => v.weightLabel.toLowerCase().replace(/\s+/g, '') === tier.weightLabel.toLowerCase()
        );
        if (idx >= 0) {
          nextVariants[idx] = {
            ...nextVariants[idx],
            purchasePrice: tier.purchasePrice,
            suratPrice: tier.suratPrice,
            sellingPrice: tier.sellingPrice,
            sku: nextVariants[idx].sku || tier.sku,
          };
        } else {
          nextVariants.push(tier);
        }
      }

      // Also adjust any other custom variants (e.g. 100g, 200g, 2kg) proportionally
      return nextVariants.map(v => {
        const grams = parseWeightGrams(v.weightLabel);
        if (grams !== null && grams !== 250 && grams !== 500 && grams !== 1000) {
          const ratio = grams / 1000;
          const vCost = Math.round(costPerKg * ratio);
          const mult = 1 + margin / 100;
          return {
            ...v,
            purchasePrice: vCost,
            suratPrice: Math.round(vCost * 1.25),
            sellingPrice: Math.round(vCost * mult),
          };
        }
        return v;
      });
    });
  };

  const handlePurchasePriceChange = (val: string) => {
    const cost = parseFloat(val);
    setForm(f => {
      const next = { ...f, purchasePrice: val };
      if (autoCalcMargin && !isNaN(cost) && cost >= 0) {
        const mult = 1 + marginPercent / 100;
        next.suratPrice = String(Math.round(cost * 1.25));
        next.price = String(Math.round(cost * mult));
        next.weightLabel = '1kg';
      }
      return next;
    });

    if (autoCalcMargin && !isNaN(cost) && cost >= 0) {
      applyMarginCalculations(cost, form.sku, marginPercent);
    }
  };

  const handleTriggerAutoCalc = () => {
    const cost = parseFloat(form.purchasePrice);
    if (isNaN(cost) || cost <= 0) {
      setToast({ type: 'err', text: 'Please enter a valid Purchase Price for 1 kg first.' });
      return;
    }
    const mult = 1 + marginPercent / 100;
    setForm(f => ({
      ...f,
      suratPrice: String(Math.round(cost * 1.25)),
      price: String(Math.round(cost * mult)),
      weightLabel: '1kg',
    }));
    applyMarginCalculations(cost, form.sku, marginPercent);
    setToast({
      type: 'ok',
      text: `Calculated 250g, 500g, and 1kg tiers from ₹${cost} cost (Surat default +25%: ₹${Math.round(cost * 1.25)}/kg, Non-Surat default +${marginPercent}%: ₹${Math.round(cost * mult)}/kg).`,
    });
  };

  const handleVariantCostChange = (index: number, newCost: number) => {
    setVariants(arr =>
      arr.map((x, idx) => {
        if (idx !== index) return x;
        const updated = { ...x, purchasePrice: newCost };
        if (autoCalcMargin) {
          const mult = 1 + marginPercent / 100;
          updated.suratPrice = Math.round(newCost * 1.25);
          updated.sellingPrice = Math.round(newCost * mult);
        }
        return updated;
      })
    );
  };

  const toggleStandardVariant = (weightLabel: '100g' | '250g' | '500g' | '1kg' | '2kg') => {
    const norm = weightLabel.toLowerCase().replace(/\s+/g, '');
    setVariants(prev => {
      const exists = prev.some(v => v.weightLabel.toLowerCase().replace(/\s+/g, '') === norm);
      if (exists) {
        return prev.filter(v => v.weightLabel.toLowerCase().replace(/\s+/g, '') !== norm);
      }
      const kgCost = Number(form.purchasePrice || 0);
      const grams = parseWeightGrams(weightLabel) || 1000;
      const ratio = grams / 1000;
      const vCost = Math.round(kgCost * ratio);
      const cleanBaseSku = (form.sku || 'AS-PROD').replace(/-(?:100G|250G|500G|1KG|1000G|2KG|\d+G)$/i, '');
      const next = [
        ...prev,
        {
          weightLabel,
          sku: `${cleanBaseSku}-${weightLabel.toUpperCase()}`,
          purchasePrice: vCost,
          suratPrice: Math.round(vCost * 1.25),
          sellingPrice: Math.round(vCost * (1 + marginPercent / 100)),
          stock: Number(form.stock || 20),
          active: true,
        },
      ];
      return next.sort((a, b) => (parseWeightGrams(a.weightLabel) || 0) - (parseWeightGrams(b.weightLabel) || 0));
    });
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [pRes, cRes] = await Promise.all([
        apiRequest<{
          products: any[];
          summary?: {
            totalProducts: number;
            activeProducts: number;
            suratAvailableCount: number;
            suratOutOfStockCount: number;
            nonSuratAvailableCount: number;
            nonSuratOutOfStockCount: number;
          };
        }>(
          `/api/admin/erp/products?search=${encodeURIComponent(search)}&categoryId=${encodeURIComponent(categoryFilter)}&status=${encodeURIComponent(statusFilter)}&availability=${encodeURIComponent(availabilityFilter)}`
        ),
        apiRequest<{ categories: any[] }>('/api/admin/categories'),
      ]);
      setProducts(pRes.products || []);
      if (pRes.summary) {
        setCatalogSummary(pRes.summary);
      }
      setCategories(cRes.categories || []);
    } catch {
      // handled
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [search, categoryFilter, statusFilter, availabilityFilter]);

  useEffect(() => {
    const canvaParam = searchParams.get('canva');
    if (canvaParam === 'connected') {
      setToast({
        type: 'ok',
        text: 'Canva account connected! Click the wand icon on any product to redesign its image.',
      });
    } else if (canvaParam === 'error') {
      setToast({
        type: 'err',
        text: searchParams.get('message') || 'Canva connection did not complete.',
      });
    }
  }, [searchParams]);

  const openMakeAvailableModal = (
    mode: 'single' | 'bulk',
    pool: 'SURAT' | 'NON_SURAT',
    product?: any
  ) => {
    const defaultQty =
      product && (product.unit === 'gram' || product.unit === 'ml') ? '250' : '10';
    setMakeAvailableQty(defaultQty);
    setActivateIfDraft(Boolean(product && product.status === 'draft'));
    setMakeAvailableTarget({ mode, pool, product });
  };

  const handleConfirmMakeAvailable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!makeAvailableTarget) return;
    const isSuratPool = makeAvailableTarget.pool === 'SURAT';
    const qtyNum = Number(makeAvailableQty);
    if (!isSuratPool && (!Number.isFinite(qtyNum) || qtyNum <= 0)) {
      setToast({ type: 'err', text: 'Please enter a valid positive stock quantity.' });
      return;
    }
    setMakingAvailable(true);
    setToast(null);
    try {
      const payload = isSuratPool
        ? { pool: 'SURAT' as const, activateIfDraft }
        : { pool: 'NON_SURAT' as const, quantity: qtyNum, activateIfDraft };
      const res =
        makeAvailableTarget.mode === 'bulk'
          ? await apiRequest<{ message: string }>('/api/admin/erp/products/bulk-make-available', {
              method: 'POST',
              body: payload,
            })
          : await apiRequest<{ message: string }>(
              `/api/admin/erp/products/${encodeURIComponent(makeAvailableTarget.product.id)}/make-available`,
              {
                method: 'POST',
                body: payload,
              }
            );
      setMakeAvailableTarget(null);
      setToast({ type: 'ok', text: res.message });
      await loadData();
      await refreshProducts();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to update warehouse availability.',
      });
    } finally {
      setMakingAvailable(false);
    }
  };

  const openCreate = () => {
    const initialCost = 600;
    const initialVariants = calculateKgMarginTiers(initialCost, marginPercent, 'AS-NEW');
    const defaultCategoryId =
      categoryFilter && categoryFilter !== 'all' && categories.some(c => c.id === categoryFilter)
        ? categoryFilter
        : categories[0]?.id || 'cat_almonds';
    setEditingId(null);
    setFormError(null);
    setForm({
      name: '',
      hindiName: '',
      subtitle: 'Jammu Heritage Reserve',
      sku: '',
      barcode: '',
      purchasePrice: String(initialCost),
      suratPrice: String(Math.round(initialCost * 1.25)),
      price: String(Math.round(initialCost * (1 + marginPercent / 100))),
      discountPrice: '',
      gstRate: '5',
      stock: '25',
      minStockAlert: '5',
      unit: 'kg',
      weightLabel: '1kg',
      categoryId: defaultCategoryId,
      image: '/assets/aistudio/00c7c9248fdf2e9e3c775c5368483218_ceac05b8.jpg',
      description: '',
      origin: 'Jammu & Kashmir Orchards',
      grade: 'Royal Grade A++',
      expiryDate: '',
      storageInstructions: 'Store in a cool, dry airtight container.',
      featured: false,
      status: 'published',
    });
    setVariants(initialVariants);
    setFormOpen(true);
  };

  const openEdit = (p: any) => {
    const pCost = Number(p.purchasePrice ?? 0);
    const prodWeight = parseWeightGrams(p.weightLabel || (p.unit === 'gram' ? '1g' : '1kg')) || (p.unit === 'gram' ? 1 : 1000);
    const baseCost = getProductBaseCost(p);
    const resolvedBaseSurat =
      p.suratPrice != null && Number(p.suratPrice) > 0
        ? Number(p.suratPrice)
        : calculateDynamicSellingPrice(baseCost, 25, prodWeight);

    const existingVariants: WeightVariantInput[] = (p.weightVariants || []).map((v: any) => {
      const vWeight = parseWeightGrams(v.weightLabel) || 1000;
      let vCost = getVariantBaseCost(v);
      if ((!vCost || vCost <= 0) && baseCost > 0) {
        vCost = Math.round((baseCost / prodWeight) * vWeight);
      }
      const vSurat =
        v.suratPrice != null && Number(v.suratPrice) > 0
          ? Number(v.suratPrice)
          : calculateDynamicSellingPrice(vCost, 25, vWeight);
      return {
        id: v.id,
        weightLabel: v.weightLabel,
        sku: v.sku,
        purchasePrice: Number(v.purchasePrice || vCost || 0),
        suratPrice: vSurat,
        sellingPrice: Number(v.sellingPrice || 0),
        discountPrice: v.discountPrice ? Number(v.discountPrice) : null,
        stock: Number(v.stock || 0),
        active: Boolean(v.active),
      };
    });

    // If product has no weight variants configured yet, generate standard 250g, 500g, 1kg tiers
    let finalVariants = existingVariants;
    if (finalVariants.length === 0 && pCost > 0) {
      finalVariants = calculateKgMarginTiers(pCost, marginPercent, p.sku || 'AS-PROD', Number(p.stock || 20));
    }

    setEditingId(p.id);
    setForm({
      name: p.name || '',
      hindiName: p.hindiName || '',
      subtitle: p.subtitle || '',
      sku: p.sku || '',
      barcode: p.barcode || '',
      purchasePrice: String(p.purchasePrice ?? 0),
      suratPrice: String(resolvedBaseSurat || 0),
      price: String(p.price ?? 0),
      discountPrice: p.discountPrice ? String(p.discountPrice) : '',
      gstRate: String(p.gstRate ?? 5),
      stock: String(p.stock ?? 0),
      minStockAlert: String(p.minStockAlert ?? 5),
      unit: p.unit === 'gram' ? 'gram' : p.unit === 'ml' ? 'ml' : p.unit === 'piece' ? 'piece' : 'kg',
      weightLabel: p.weightLabel || '1kg',
      categoryId: p.categoryId || categories[0]?.id || 'cat_almonds',
      image: p.image || '',
      description: p.description || '',
      origin: p.origin || '',
      grade: p.grade || '',
      expiryDate: p.expiryDate || '',
      storageInstructions: p.storageInstructions || '',
      featured: Boolean(p.featured),
      status: p.status === 'draft' ? 'draft' : 'published',
    });
    setVariants(finalVariants);
    setFormError(null);
    setFormOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedMimes.includes(file.type)) {
      const msg = 'Please upload a PNG, JPEG, or WEBP product image.';
      setFormError(msg);
      setToast({ type: 'err', text: msg });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      const msg = 'Product image must be 5 MB or smaller.';
      setFormError(msg);
      setToast({ type: 'err', text: msg });
      return;
    }
    setFormError(null);
    const fd = new FormData();
    fd.append('image', file);
    try {
      const res = await apiUpload<{ imageUrl: string }>('/api/admin/products/upload-image', fd);
      setForm(f => ({ ...f, image: res.imageUrl }));
      setToast({ type: 'ok', text: 'Product image uploaded.' });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Image upload failed.';
      setFormError(msg);
      setToast({ type: 'err', text: msg });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);
    setFormError(null);

    const trimmedName = form.name.trim();
    const trimmedDesc = form.description.trim();
    const nonSuratNum = Number(form.price);
    const purchaseNum = form.purchasePrice !== '' ? Number(form.purchasePrice) : 0;
    const gstNum = form.gstRate !== '' ? Number(form.gstRate) : 5;
    const stockNum = form.stock !== '' ? Number(form.stock) : 0;
    const minStockNum = form.minStockAlert !== '' ? Number(form.minStockAlert) : 5;

    if (trimmedName.length < 2) {
      setFormError('Product Name must be at least 2 characters.');
      return;
    }
    if (!form.categoryId) {
      setFormError('Please select a category.');
      return;
    }
    if (trimmedDesc.length < 3) {
      setFormError('Description must be at least 3 characters.');
      return;
    }
    if (!Number.isFinite(nonSuratNum) || nonSuratNum <= 0) {
      setFormError('Non-Surat Price (₹) must be greater than 0.');
      return;
    }
    if (!Number.isFinite(purchaseNum) || purchaseNum < 0) {
      setFormError('Purchase Cost (₹) cannot be negative.');
      return;
    }
    if (!Number.isFinite(gstNum) || gstNum < 0 || gstNum > 28) {
      setFormError('GST Rate (%) must be between 0 and 28.');
      return;
    }

    const baseSkuClean = (form.sku.trim() || `AS-${trimmedName.replace(/[^a-zA-Z0-9]+/g, '').slice(0, 6).toUpperCase() || 'PROD'}`);
    const sanitizedVariants: Array<{
      id?: string;
      weightLabel: string;
      sku: string;
      purchasePrice: number;
      suratPrice: number | null;
      sellingPrice: number;
      discountPrice: number | null;
      stock: number;
      active: boolean;
    }> = [];

    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      const wl = String(v.weightLabel || '').trim();
      if (!wl) {
        setFormError(`Variant #${i + 1}: Weight label is required.`);
        return;
      }
      const vSell = Number(v.sellingPrice);
      if (!Number.isFinite(vSell) || vSell <= 0) {
        setFormError(`Variant #${i + 1} (${wl}): Non-Surat Price (₹) must be greater than 0.`);
        return;
      }
      const vCost = Number(v.purchasePrice);
      const vSurat = v.suratPrice !== null && v.suratPrice !== undefined && Number(v.suratPrice) > 0 ? Number(v.suratPrice) : null;
      const vDiscount =
        v.discountPrice !== null && v.discountPrice !== undefined && Number(v.discountPrice) > 0
          ? Number(v.discountPrice)
          : null;
      const vStock = Number(v.stock);
      const cleanWeightToken = wl.replace(/[^a-zA-Z0-9]+/g, '').toUpperCase() || `V${i + 1}`;
      sanitizedVariants.push({
        ...(v.id ? { id: String(v.id) } : {}),
        weightLabel: wl,
        sku: String(v.sku || '').trim() || `${baseSkuClean}-${cleanWeightToken}`,
        purchasePrice: Number.isFinite(vCost) && vCost >= 0 ? vCost : 0,
        suratPrice: vSurat,
        sellingPrice: vSell,
        discountPrice: vDiscount,
        stock: Number.isFinite(vStock) && vStock >= 0 ? vStock : 0,
        active: v.active !== false,
      });
    }

    const payload = {
      ...form,
      name: trimmedName,
      description: trimmedDesc,
      subtitle: form.subtitle.trim() || 'Jammu Heritage Reserve',
      origin: form.origin.trim() || 'Jammu & Kashmir Orchards',
      grade: form.grade.trim() || 'Royal Grade A++',
      storageInstructions: form.storageInstructions.trim() || 'Store in a cool, dry airtight container.',
      purchasePrice: purchaseNum,
      suratPrice: form.suratPrice !== '' && Number(form.suratPrice) > 0 ? Number(form.suratPrice) : null,
      price: nonSuratNum,
      discountPrice: form.discountPrice !== '' && Number(form.discountPrice) > 0 ? Number(form.discountPrice) : null,
      gstRate: gstNum,
      stock: Number.isFinite(stockNum) && stockNum >= 0 ? stockNum : 0,
      minStockAlert: Number.isFinite(minStockNum) && minStockNum >= 0 ? minStockNum : 5,
      expiryDate: form.expiryDate || null,
      weightVariants: sanitizedVariants,
    };

    setSavingProduct(true);
    try {
      if (editingId) {
        await apiRequest(`/api/admin/erp/products/${editingId}`, { method: 'PUT', body: payload });
        setToast({ type: 'ok', text: 'Product updated successfully.' });
      } else {
        await apiRequest('/api/admin/erp/products', { method: 'POST', body: payload });
        setToast({ type: 'ok', text: 'Product created successfully.' });
      }
      setFormOpen(false);
      setFormError(null);
      await loadData();
      await refreshProducts();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save product.';
      setFormError(msg);
      setToast({ type: 'err', text: msg });
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDuplicate = async (id: string) => {
    try {
      await apiRequest(`/api/admin/erp/products/${id}/duplicate`, { method: 'POST' });
      setToast({ type: 'ok', text: 'Product duplicated as draft.' });
      await loadData();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not duplicate product.',
      });
    }
  };

  const closeViewModal = () => {
    setViewProduct(null);
    setEditingDetails(false);
    setDetailError(null);
  };

  const startEditingDetails = (p: any) => {
    const prodWeight =
      parseWeightGrams(p?.weightLabel || (p?.unit === 'gram' ? '1g' : '1kg')) ||
      (p?.unit === 'gram' ? 1 : 1000);
    const baseCost = getProductBaseCost(p);
    const effectiveSurat =
      p?.suratPrice != null && Number(p.suratPrice) > 0
        ? Number(p.suratPrice)
        : calculateDynamicSellingPrice(baseCost, 25, prodWeight);
    const effectiveNonSurat = p?.price
      ? Number(p.price)
      : calculateDynamicSellingPrice(baseCost, 40, prodWeight);
    const draftVariants = Array.isArray(p?.weightVariants)
      ? p.weightVariants.map((v: any) => {
          const vw = parseWeightGrams(v.weightLabel) || 1000;
          let vc = getVariantBaseCost(v);
          if ((!vc || vc <= 0) && baseCost > 0) {
            vc = Number(((baseCost / prodWeight) * vw).toFixed(2));
          }
          const vs =
            v.suratPrice != null && Number(v.suratPrice) > 0
              ? Number(v.suratPrice)
              : calculateDynamicSellingPrice(vc, 25, vw);
          const vns = v.sellingPrice
            ? Number(v.sellingPrice)
            : calculateDynamicSellingPrice(vc, 40, vw);
          return {
            id: v.id ? String(v.id) : undefined,
            weightLabel: String(v.weightLabel || ''),
            purchasePrice: String(vc),
            suratPrice: String(vs),
            sellingPrice: String(vns),
          };
        })
      : [];

    setDetailDraft({
      name: String(p?.name || ''),
      description: String(p?.description || ''),
      origin: String(p?.origin || ''),
      purchasePrice: String(p?.purchasePrice ?? baseCost),
      suratPrice: String(effectiveSurat),
      price: String(effectiveNonSurat),
      weightVariants: draftVariants,
    });
    setDetailError(null);
    setEditingDetails(true);
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewProduct) return;
    const trimmedName = detailDraft.name.trim();
    const trimmedDesc = detailDraft.description.trim();
    const trimmedOrigin = detailDraft.origin.trim();
    if (trimmedName.length < 2) {
      setDetailError('Product name must be at least 2 characters.');
      return;
    }
    if (trimmedDesc.length < 3) {
      setDetailError('Description must be at least 3 characters.');
      return;
    }
    if (trimmedOrigin.length < 2) {
      setDetailError('Origin must be at least 2 characters.');
      return;
    }

    const parsedCost = Number(detailDraft.purchasePrice);
    const parsedSurat = detailDraft.suratPrice.trim() === '' ? null : Number(detailDraft.suratPrice);
    const parsedNonSurat = Number(detailDraft.price);

    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setDetailError('Cost price must be 0 or greater.');
      return;
    }
    if (parsedSurat !== null && (!Number.isFinite(parsedSurat) || parsedSurat < 0)) {
      setDetailError('Surat price must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(parsedNonSurat) || parsedNonSurat <= 0) {
      setDetailError('Non-Surat price must be greater than zero.');
      return;
    }

    const parsedVariants: Array<{
      id?: string;
      weightLabel: string;
      purchasePrice: number;
      suratPrice: number | null;
      sellingPrice: number;
    }> = [];

    for (const v of detailDraft.weightVariants) {
      const vc = Number(v.purchasePrice);
      const vs = v.suratPrice.trim() === '' ? null : Number(v.suratPrice);
      const vns = Number(v.sellingPrice);
      if (!Number.isFinite(vc) || vc < 0) {
        setDetailError(`Cost price for ${v.weightLabel} must be 0 or greater.`);
        return;
      }
      if (vs !== null && (!Number.isFinite(vs) || vs < 0)) {
        setDetailError(`Surat price for ${v.weightLabel} must be 0 or greater.`);
        return;
      }
      if (!Number.isFinite(vns) || vns <= 0) {
        setDetailError(`Non-Surat price for ${v.weightLabel} must be greater than zero.`);
        return;
      }
      parsedVariants.push({
        id: v.id,
        weightLabel: v.weightLabel,
        purchasePrice: vc,
        suratPrice: vs,
        sellingPrice: vns,
      });
    }

    setSavingDetails(true);
    setDetailError(null);
    try {
      const res = await apiRequest<{ message: string; product: any }>(
        `/api/admin/erp/products/${viewProduct.id}/details`,
        {
          method: 'PATCH',
          body: {
            name: trimmedName,
            description: trimmedDesc,
            origin: trimmedOrigin,
            purchasePrice: parsedCost,
            suratPrice: parsedSurat,
            price: parsedNonSurat,
            weightVariants: parsedVariants.length > 0 ? parsedVariants : undefined,
          },
        }
      );
      setViewProduct((prev: any) =>
        prev
          ? {
              ...prev,
              name: res.product?.name ?? trimmedName,
              description: res.product?.description ?? trimmedDesc,
              origin: res.product?.origin ?? trimmedOrigin,
              purchasePrice: res.product?.purchasePrice ?? parsedCost,
              suratPrice: res.product?.suratPrice !== undefined ? res.product.suratPrice : parsedSurat,
              price: res.product?.price ?? parsedNonSurat,
              profitSummary: res.product?.profitSummary ?? prev.profitSummary,
              weightVariants: Array.isArray(res.product?.weightVariants)
                ? res.product.weightVariants
                : prev.weightVariants,
              updatedAt: res.product?.updatedAt ?? prev.updatedAt,
            }
          : prev
      );
      setProducts(prev =>
        prev.map(item =>
          item.id === viewProduct.id
            ? {
                ...item,
                name: res.product?.name ?? trimmedName,
                description: res.product?.description ?? trimmedDesc,
                origin: res.product?.origin ?? trimmedOrigin,
                purchasePrice: res.product?.purchasePrice ?? parsedCost,
                suratPrice: res.product?.suratPrice !== undefined ? res.product.suratPrice : parsedSurat,
                price: res.product?.price ?? parsedNonSurat,
                profitSummary: res.product?.profitSummary ?? item.profitSummary,
                weightVariants: Array.isArray(res.product?.weightVariants)
                  ? res.product.weightVariants
                  : item.weightVariants,
                updatedAt: res.product?.updatedAt ?? item.updatedAt,
              }
            : item
        )
      );
      setEditingDetails(false);
      setToast({
        type: 'ok',
        text: `Updated details and prices for "${res.product?.name ?? trimmedName}".`,
      });
      await loadData();
      await refreshProducts();
    } catch (err) {
      setDetailError(
        err instanceof ApiError ? err.message : 'Could not update product details.'
      );
    } finally {
      setSavingDetails(false);
    }
  };

  const handleToggleStatus = async (p: any) => {
    const next = p.status === 'published' ? 'draft' : 'published';
    try {
      await apiRequest(`/api/admin/erp/products/${p.id}/status`, {
        method: 'PATCH',
        body: { status: next },
      });
      setToast({ type: 'ok', text: `Product ${next === 'published' ? 'activated' : 'deactivated'}.` });
      await loadData();
      await refreshProducts();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not update product status.',
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/erp/products/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      setToast({ type: 'ok', text: res.message });
      await loadData();
      await refreshProducts();
    } catch (err) {
      setDeleteTarget(null);
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not delete product.',
      });
    }
  };

  const totalPages = Math.max(1, Math.ceil(products.length / perPage));
  const paged = products.slice((page - 1) * perPage, page * perPage);

  return (
    <AdminLayout
      title="Product Catalog Management"
      subtitle="Manage dry-fruit SKUs, purchase & selling prices, GST rates, weight variants (100g–1kg), and stock alerts."
      actions={
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              disabled={exportingTier !== null}
              onClick={() => setExportMenuOpen(prev => !prev)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white hover:bg-[#FAF3E3] text-[#183D32] border border-[#C8A96B]/70 cursor-pointer shadow-sm disabled:opacity-60"
            >
              {exportingTier ? (
                <Loader2 className="w-4 h-4 text-[#183D32] animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 text-[#183D32]" />
              )}
              <span>
                {exportingTier === 'surat'
                  ? 'Exporting Surat...'
                  : exportingTier === 'non_surat'
                    ? 'Exporting Non-Surat...'
                    : 'Download Excel'}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#8F6C2B]" />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-64 rounded-2xl bg-white border border-[#E9E4D9] shadow-xl py-1.5 z-40"
              >
                <div className="px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#888B83] border-b border-[#E9E4D9]/70">
                  Price List Excel (.xlsx) • Grouped by Category
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleDownloadCatalogExcel('surat')}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#FAF3E3] transition-colors flex flex-col gap-0.5 cursor-pointer"
                >
                  <span className="text-xs font-bold text-[#8F6C2B]">Surat Price List (.xlsx)</span>
                  <span className="text-[11px] text-[#5C6058]">
                    Product, Surat per-kg price &amp; image
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleDownloadCatalogExcel('non_surat')}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-emerald-50/70 transition-colors flex flex-col gap-0.5 cursor-pointer border-t border-[#E9E4D9]/50"
                >
                  <span className="text-xs font-bold text-[#183D32]">Non-Surat Price List (.xlsx)</span>
                  <span className="text-[11px] text-[#5C6058]">
                    Product, Non-Surat per-kg price &amp; image
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#183D32] hover:bg-[#245746] text-white cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4 text-[#C8A96B]" />
            <span>Add Product</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* Warehouse & Catalog Availability Summary Strip */}
        <section
          aria-label="Product availability summary across Surat and Non-Surat"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5"
        >
          <button
            type="button"
            onClick={() => {
              setStatusFilter(statusFilter === 'published' ? 'all' : 'published');
              setAvailabilityFilter('all');
              setPage(1);
            }}
            className={`text-left bg-white border rounded-2xl p-4 shadow-[0_2px_12px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
              statusFilter === 'published' && availabilityFilter === 'all'
                ? 'border-[#183D32] ring-1 ring-[#183D32]'
                : 'border-[#E9E4D9] hover:border-[#C8A96B]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5C6058]">
              <span>Active Products</span>
              <Package className="w-4 h-4 text-[#183D32]" />
            </div>
            <div className="text-2xl font-bold text-[#183D32] mt-1 tabular-nums">
              {catalogSummary.activeProducts}
            </div>
            <div className="text-[11px] text-[#888B83] mt-0.5">
              Out of {catalogSummary.totalProducts} catalog SKUs
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setAvailabilityFilter(availabilityFilter === 'surat_available' ? 'all' : 'surat_available');
              setPage(1);
            }}
            className={`text-left bg-white border rounded-2xl p-4 shadow-[0_2px_12px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
              availabilityFilter === 'surat_available'
                ? 'border-emerald-700 ring-1 ring-emerald-700'
                : 'border-[#E9E4D9] hover:border-emerald-600/60'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5C6058]">
              <span>Available in Surat</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            </div>
            <div className="text-2xl font-bold text-emerald-800 mt-1 tabular-nums">
              {catalogSummary.suratAvailableCount}
            </div>
            <div className="text-[11px] text-[#888B83] mt-0.5">Surat warehouse in stock</div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setAvailabilityFilter(availabilityFilter === 'surat_oos' ? 'all' : 'surat_oos');
              setPage(1);
            }}
            className={`text-left bg-white border rounded-2xl p-4 shadow-[0_2px_12px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
              availabilityFilter === 'surat_oos'
                ? 'border-[#C65B50] ring-1 ring-[#C65B50]'
                : 'border-[#F2C3BE] hover:border-[#C65B50]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5C6058]">
              <span>Out of Stock in Surat</span>
              <AlertTriangle className="w-4 h-4 text-[#C65B50]" />
            </div>
            <div className="text-2xl font-bold text-[#B34338] mt-1 tabular-nums">
              {catalogSummary.suratOutOfStockCount}
            </div>
            <div className="text-[11px] text-[#7A2E26] mt-0.5">Click to view &amp; restock</div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setAvailabilityFilter(availabilityFilter === 'non_surat_available' ? 'all' : 'non_surat_available');
              setPage(1);
            }}
            className={`text-left bg-white border rounded-2xl p-4 shadow-[0_2px_12px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
              availabilityFilter === 'non_surat_available'
                ? 'border-[#183D32] ring-1 ring-[#183D32]'
                : 'border-[#E9E4D9] hover:border-[#C8A96B]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5C6058]">
              <span>Available in Non-Surat</span>
              <Warehouse className="w-4 h-4 text-[#245746]" />
            </div>
            <div className="text-2xl font-bold text-[#183D32] mt-1 tabular-nums">
              {catalogSummary.nonSuratAvailableCount}
            </div>
            <div className="text-[11px] text-[#888B83] mt-0.5">Pan-India stock ready</div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setAvailabilityFilter(availabilityFilter === 'non_surat_oos' ? 'all' : 'non_surat_oos');
              setPage(1);
            }}
            className={`text-left bg-white border rounded-2xl p-4 shadow-[0_2px_12px_rgba(24,61,50,0.04)] transition-colors cursor-pointer ${
              availabilityFilter === 'non_surat_oos'
                ? 'border-[#8F6C2B] ring-1 ring-[#8F6C2B]'
                : 'border-[#E6DFCE] hover:border-[#C8A96B]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-[#5C6058]">
              <span>Out of Stock in Non-Surat</span>
              <AlertTriangle className="w-4 h-4 text-[#8F6C2B]" />
            </div>
            <div className="text-2xl font-bold text-[#8F6C2B] mt-1 tabular-nums">
              {catalogSummary.nonSuratOutOfStockCount}
            </div>
            <div className="text-[11px] text-[#6B4E1B] mt-0.5">Zero ready or disabled</div>
          </button>
        </section>

        {/* Separate Quick Actions Bar for Out-of-Stock Products (Surat vs Non-Surat) */}
        {(catalogSummary.suratOutOfStockCount > 0 || catalogSummary.nonSuratOutOfStockCount > 0) && (
          <AdminCard padding="p-4" className="bg-[#FAF3E3] border-[#DEC48C]">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div className="text-[#6B4E1B]">
                <span className="font-bold text-[#183D32]">Quick Availability Control:</span>{' '}
                Make all out-of-stock products available independently per warehouse pool without affecting the other pool or catalog cost.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {catalogSummary.suratOutOfStockCount > 0 && (
                  <button
                    type="button"
                    onClick={() => openMakeAvailableModal('bulk', 'SURAT')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold text-xs cursor-pointer shadow-2xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#C8A96B]" />
                    <span>Make Surat OOS Available ({catalogSummary.suratOutOfStockCount})</span>
                  </button>
                )}
                {catalogSummary.nonSuratOutOfStockCount > 0 && (
                  <button
                    type="button"
                    onClick={() => openMakeAvailableModal('bulk', 'NON_SURAT')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8F6C2B] hover:bg-[#745620] text-white font-semibold text-xs cursor-pointer shadow-2xs"
                  >
                    <Warehouse className="w-3.5 h-3.5 text-[#FAF3E3]" />
                    <span>Make Non-Surat OOS Available ({catalogSummary.nonSuratOutOfStockCount})</span>
                  </button>
                )}
              </div>
            </div>
          </AdminCard>
        )}

        {/* Filters */}
        <AdminCard padding="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#888B83] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, SKU, origin..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={e => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
            >
              <option value="all">All Categories</option>
              {categories.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={e => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="published">Active (Published)</option>
              <option value="draft">Inactive (Draft)</option>
            </select>

            <select
              value={availabilityFilter}
              onChange={e => {
                setAvailabilityFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
            >
              <option value="all">All Warehouse Availability</option>
              <option value="surat_available">Available in Surat</option>
              <option value="surat_oos">Out of Stock in Surat</option>
              <option value="non_surat_available">Available in Non-Surat</option>
              <option value="non_surat_oos">Out of Stock in Non-Surat</option>
              <option value="both_oos">Out of Stock in Both Pools</option>
            </select>
          </div>
        </AdminCard>

        {/* Product Table */}
        <AdminCard>
          {loading ? (
            <LoadingSkeleton rows={5} />
          ) : paged.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No Products Found"
              description="Adjust your filters or add a new luxury dry-fruit product."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                      <th className="py-3 pr-3">Product</th>
                      <th className="py-3 pr-3">SKU</th>
                      <th className="py-3 pr-3">Category</th>
                      <th className="py-3 pr-3">Selling Prices (40% / 25%)</th>
                      <th className="py-3 pr-3">Purchase Cost</th>
                      <th className="py-3 pr-3">Stock (Surat &amp; Non-Surat)</th>
                      <th className="py-3 pr-3">Status</th>
                      <th className="py-3 pr-3">Created</th>
                      <th className="py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9E4D9]">
                    {paged.map(p => (
                      <tr key={p.id} className="hover:bg-[#F8F6F0]/60">
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-3">
                            <img
                              src={p.image}
                              alt={p.name}
                              className="w-10 h-10 rounded-xl object-cover border border-[#E9E4D9]"
                            />
                            <div>
                              <div className="font-semibold text-[#183D32]">{p.name}</div>
                              <div className="text-[11px] text-[#888B83]">{p.weightVariants?.length || 0} variants</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-3 font-mono text-[11px] text-[#5C6058]">{p.sku || '—'}</td>
                        <td className="py-3 pr-3">{p.categoryName}</td>
                        <td className="py-3 pr-3">
                          {(() => {
                            const prodWeight = parseWeightGrams(p.weightLabel || (p.unit === 'gram' ? '1g' : '1kg')) || (p.unit === 'gram' ? 1 : 1000);
                            const baseCost = getProductBaseCost(p);
                            const suratVal =
                              p.suratPrice != null && Number(p.suratPrice) > 0
                                ? Number(p.suratPrice)
                                : calculateDynamicSellingPrice(baseCost, 25, prodWeight);
                            const nonSuratVal = p.price ? Number(p.price) : calculateDynamicSellingPrice(baseCost, 40, prodWeight);
                            const suratProfit = p.profitSummary
                              ? { profitPercent: p.profitSummary.suratProfitPercent, profitAmount: p.profitSummary.suratProfitAmount }
                              : calculateProfitMetrics(suratVal, baseCost);
                            const nonSuratProfit = p.profitSummary
                              ? { profitPercent: p.profitSummary.nonSuratProfitPercent, profitAmount: p.profitSummary.nonSuratProfitAmount }
                              : calculateProfitMetrics(nonSuratVal, baseCost);
                            const unitSuffix = formatPriceUnitSuffix(p);
                            const savedVariants: any[] = Array.isArray(p.weightVariants) ? p.weightVariants : [];

                            return (
                              <div className="space-y-1.5 py-0.5">
                                <div
                                  className="flex items-center gap-1.5 whitespace-nowrap"
                                  title={`Surat Price Profit: +${formatINR(suratProfit.profitAmount)} (${suratProfit.profitPercent}%)`}
                                >
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-50 text-amber-900 border border-amber-300">
                                    Surat +{suratProfit.profitPercent}%
                                  </span>
                                  <span className="font-bold text-[#8F6C2B]">
                                    {formatINR(suratVal)}/{unitSuffix}
                                  </span>
                                </div>
                                <div
                                  className="flex items-center gap-1.5 whitespace-nowrap"
                                  title={`Non-Surat Price Profit: +${formatINR(nonSuratProfit.profitAmount)} (${nonSuratProfit.profitPercent}%)`}
                                >
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-300">
                                    Non-Surat +{nonSuratProfit.profitPercent}%
                                  </span>
                                  <span className="font-bold text-[#183D32]">
                                    {formatINR(nonSuratVal)}/{unitSuffix}
                                  </span>
                                </div>
                                {savedVariants.length > 0 && (
                                  <div className="pt-1 border-t border-[#E9E4D9]/70 space-y-0.5">
                                    {savedVariants.map((v: any, vIdx: number) => {
                                      const vw = parseWeightGrams(v.weightLabel) || 1000;
                                      let vc = getVariantBaseCost(v);
                                      if ((!vc || vc <= 0) && baseCost > 0) {
                                        vc = Math.round((baseCost / prodWeight) * vw);
                                      }
                                      const vSurat =
                                        v.suratPrice != null && Number(v.suratPrice) > 0
                                          ? Number(v.suratPrice)
                                          : calculateDynamicSellingPrice(vc, 25, vw);
                                      const vNonSurat = v.sellingPrice
                                        ? Number(v.sellingPrice)
                                        : calculateDynamicSellingPrice(vc, 40, vw);
                                      const vsProfit = v.profitSummary
                                        ? { profitPercent: v.profitSummary.suratProfitPercent }
                                        : calculateProfitMetrics(vSurat, vc);
                                      const vnsProfit = v.profitSummary
                                        ? { profitPercent: v.profitSummary.nonSuratProfitPercent }
                                        : calculateProfitMetrics(vNonSurat, vc);
                                      return (
                                        <div key={v.id || vIdx} className="text-[10px] text-[#5C6058] flex items-center gap-1 whitespace-nowrap">
                                          <span className="font-semibold text-[#183D32] w-9 shrink-0">{v.weightLabel}:</span>
                                          <span className="text-[#8F6C2B]" title="Surat variant price & profit">
                                            S {formatINR(vSurat)} ({vsProfit.profitPercent >= 0 ? `+${vsProfit.profitPercent}%` : `${vsProfit.profitPercent}%`})
                                          </span>
                                          <span>·</span>
                                          <span className="text-[#183D32]" title="Non-Surat variant price & profit">
                                            NS {formatINR(vNonSurat)} ({vnsProfit.profitPercent >= 0 ? `+${vnsProfit.profitPercent}%` : `${vnsProfit.profitPercent}%`})
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 pr-3 text-[#5C6058]">{formatINR(p.purchasePrice || 0)}</td>
                        <td className="py-3 pr-3">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`font-semibold whitespace-nowrap ${
                                  !p.isAvailableSurat
                                    ? 'text-[#C65B50]'
                                    : p.suratOnDemand && Number(p.suratStock ?? p.stock ?? 0) <= 0
                                    ? 'text-[#183D32]'
                                    : p.stock <= p.minStockAlert
                                    ? 'text-[#8F6C2B]'
                                    : 'text-[#183D32]'
                                }`}
                              >
                                Surat: {p.suratStock ?? p.stock ?? 0} {p.unit}
                                {p.suratOnDemand && Number(p.suratStock ?? p.stock ?? 0) <= 0 ? ' (On-Demand)' : ''}
                              </span>
                              {!p.isAvailableSurat && (
                                <button
                                  type="button"
                                  onClick={() => openMakeAvailableModal('single', 'SURAT', p)}
                                  title="Make Available in Surat Warehouse (On-Demand)"
                                  className="px-2 py-0.5 rounded-md bg-[#183D32] hover:bg-[#245746] text-white text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  + Make Surat Avail.
                                </button>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`font-semibold whitespace-nowrap ${
                                  !p.isAvailableNonSurat
                                    ? 'text-[#B34338]'
                                    : 'text-[#245746]'
                                }`}
                              >
                                Non-Surat: {p.nonSuratStock ?? 0} {p.unit}
                                {!p.nonSuratEnabled || p.nonSuratMode === 'UNAVAILABLE' ? ' (Off)' : ''}
                              </span>
                              {!p.isAvailableNonSurat && (
                                <button
                                  type="button"
                                  onClick={() => openMakeAvailableModal('single', 'NON_SURAT', p)}
                                  title="Make Available in Non-Surat Warehouse"
                                  className="px-2 py-0.5 rounded-md bg-[#8F6C2B] hover:bg-[#745620] text-white text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  + Make Non-Surat Avail.
                                </button>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <StatusBadge status={p.status} />
                        </td>
                        <td className="py-3 pr-3 text-[#888B83]">
                          {p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-IN') : '—'}
                        </td>
                        <td className="py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => setViewProduct(p)}
                              title="View"
                              className="p-1.5 rounded-lg hover:bg-[#E9E4D9]/60 text-[#245746] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() =>
                                setCanvaTarget({
                                  productId: p.id,
                                  productName: p.name,
                                  existingImageUrl: p.image || '',
                                })
                              }
                              title="Upload or Redesign Product Image (Canva)"
                              className="p-1.5 rounded-lg hover:bg-[#E9E4D9]/60 text-[#7D5A1C] cursor-pointer"
                            >
                              <Wand2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEdit(p)}
                              title="Edit"
                              className="p-1.5 rounded-lg hover:bg-[#E9E4D9]/60 text-[#183D32] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDuplicate(p.id)}
                              title="Duplicate"
                              className="p-1.5 rounded-lg hover:bg-[#E9E4D9]/60 text-[#8F6C2B] cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleToggleStatus(p)}
                              title={p.status === 'published' ? 'Deactivate' : 'Activate'}
                              className="p-1.5 rounded-lg hover:bg-[#E9E4D9]/60 text-[#5C6058] cursor-pointer"
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setDeleteTarget(p)}
                              title="Delete"
                              className="p-1.5 rounded-lg hover:bg-[#FCECEB] text-[#C65B50] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={page}
                totalPages={totalPages}
                totalItems={products.length}
                onPageChange={setPage}
              />
            </>
          )}
        </AdminCard>

        {/* Add / Edit Product Modal */}
        <AdminModal
          open={formOpen}
          onClose={() => setFormOpen(false)}
          title={editingId ? 'Edit Product' : 'Add New Product'}
          subtitle="Configure SKU, purchase & selling rates, GST, storage, and weight variations."
          maxWidth="max-w-3xl"
        >
          <form onSubmit={handleSave} className="space-y-4 text-xs">
            {formError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium flex items-start justify-between gap-2">
                <span>{formError}</span>
                <button
                  type="button"
                  onClick={() => setFormError(null)}
                  className="text-red-500 hover:text-red-800 font-bold leading-none cursor-pointer"
                >
                  ×
                </button>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Category *</label>
                <select
                  value={form.categoryId}
                  onChange={e => setForm({ ...form, categoryId: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                >
                  {categories.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">SKU / Product Code</label>
                <input
                  type="text"
                  value={form.sku}
                  onChange={e => setForm({ ...form, sku: e.target.value })}
                  placeholder="e.g. AS-BAD-MAM"
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Barcode (Optional)</label>
                <input
                  type="text"
                  value={form.barcode}
                  onChange={e => setForm({ ...form, barcode: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium mb-1">Description *</label>
              <textarea
                rows={2}
                required
                value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
            </div>

            {(() => {
              const costNum = Number(form.purchasePrice || 0);
              const suratProfit = calculateProfitMetrics(Number(form.suratPrice || 0), costNum);
              const nonSuratProfit = calculateProfitMetrics(Number(form.price || 0), costNum);
              const previewTiers =
                variants.length > 0
                  ? variants
                  : costNum > 0
                    ? calculateKgMarginTiers(costNum, marginPercent, form.sku || 'AS-PROD')
                    : [];

              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-medium text-[#183D32]">Purchase Cost (₹)</label>
                        <span className="text-[10px] text-[#70746B] font-medium">1 kg</span>
                      </div>
                      <input
                        type="number"
                        min={0}
                        required
                        value={form.purchasePrice}
                        onChange={e => handlePurchasePriceChange(e.target.value)}
                        placeholder="e.g. 1800"
                        className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] focus:outline-none focus:border-[#183D32]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-medium text-[#8F6C2B]">Surat Price (₹) *</label>
                        {costNum > 0 && (
                          <span className="text-[10px] font-bold text-amber-900 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                            {suratProfit.profitPercent >= 0 ? `+${suratProfit.profitPercent}%` : `${suratProfit.profitPercent}%`}
                          </span>
                        )}
                      </div>
                      <input
                        type="number"
                        min={1}
                        required
                        value={form.suratPrice}
                        onChange={e => setForm({ ...form, suratPrice: e.target.value })}
                        placeholder="Surat Price"
                        className="w-full px-3 py-2 rounded-xl bg-[#FDFBF7] border border-amber-300/70 focus:outline-none focus:border-[#8F6C2B]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-medium text-[#183D32]">Non-Surat Price (₹) *</label>
                        {costNum > 0 && (
                          <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                            {nonSuratProfit.profitPercent >= 0 ? `+${nonSuratProfit.profitPercent}%` : `${nonSuratProfit.profitPercent}%`}
                          </span>
                        )}
                      </div>
                      <input
                        type="number"
                        min={1}
                        required
                        value={form.price}
                        onChange={e => setForm({ ...form, price: e.target.value })}
                        placeholder="Non-Surat Price"
                        className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] focus:outline-none focus:border-[#183D32]"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Discount Price (₹)</label>
                      <input
                        type="number"
                        min={0}
                        value={form.discountPrice}
                        onChange={e => setForm({ ...form, discountPrice: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">GST Rate (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={28}
                        value={form.gstRate}
                        onChange={e => setForm({ ...form, gstRate: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                      />
                    </div>
                  </div>

                  {/* Auto-calculation toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F4F1EA] border border-[#E4DFD5] text-xs">
                    <label className="flex items-center gap-2 cursor-pointer font-medium text-[#183D32]">
                      <input
                        type="checkbox"
                        checked={autoCalcMargin}
                        onChange={e => setAutoCalcMargin(e.target.checked)}
                        className="accent-[#183D32] rounded"
                      />
                      <span>Auto-fill Surat (25%) &amp; Non-Surat ({marginPercent}%) tiers when Purchase Cost changes</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleTriggerAutoCalc}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold text-[11px] cursor-pointer shadow-sm"
                    >
                      <Sparkles className="w-3 h-3 text-[#E2C375]" />
                      <span>Reset Default Tiers (25% / {marginPercent}%)</span>
                    </button>
                  </div>

                  {/* Live Dual Margin Summary Engine */}
                  {(costNum > 0 || previewTiers.length > 0) && (
                    <div className="p-3 rounded-xl bg-[#FDFBF7] border border-[#E8E3D8] space-y-2 text-xs">
                      <div className="flex items-center justify-between font-semibold text-[#183D32]">
                        <div className="flex items-center gap-1.5">
                          <Calculator className="w-3.5 h-3.5 text-[#245746]" />
                          <span>Live Profit Summary (Admin Only — Hidden From Storefront Users)</span>
                        </div>
                        <span className="text-[11px] font-normal text-[#5C6058]">
                          Base Cost: <strong>{formatINR(costNum)}</strong>
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                        {previewTiers.map((tier, tIdx) => {
                          const tSurat = calculateProfitMetrics(Number(tier.suratPrice || 0), Number(tier.purchasePrice || 0));
                          const tNonSurat = calculateProfitMetrics(Number(tier.sellingPrice || 0), Number(tier.purchasePrice || 0));
                          return (
                            <div key={`${tier.weightLabel}-${tIdx}`} className="p-2.5 rounded-lg bg-white border border-[#E9E4D9] space-y-1">
                              <div className="font-bold text-[#183D32] flex items-center justify-between">
                                <span>{tier.weightLabel} Variant</span>
                                <span className="text-[10px] text-[#5C6058]">Cost: {formatINR(tier.purchasePrice)}</span>
                              </div>
                              <div className="flex items-center justify-between text-amber-900">
                                <span>Surat ({tSurat.profitPercent >= 0 ? `+${tSurat.profitPercent}%` : `${tSurat.profitPercent}%`}):</span>
                                <strong>{formatINR(tier.suratPrice)}</strong>
                              </div>
                              <div className="flex items-center justify-between text-emerald-800">
                                <span>Non-Surat ({tNonSurat.profitPercent >= 0 ? `+${tNonSurat.profitPercent}%` : `${tNonSurat.profitPercent}%`}):</span>
                                <strong>{formatINR(tier.sellingPrice)}</strong>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium mb-1">Available Stock</label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={form.stock}
                  onChange={e => setForm({ ...form, stock: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Min Stock Alert</label>
                <input
                  type="number"
                  min={0}
                  value={form.minStockAlert}
                  onChange={e => setForm({ ...form, minStockAlert: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Unit</label>
                <select
                  value={form.unit}
                  onChange={e => setForm({ ...form, unit: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                >
                  <option value="kg">kg</option>
                  <option value="gram">gram</option>
                  <option value="ml">ml</option>
                  <option value="piece">piece</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Expiry Date</label>
                <input
                  type="date"
                  value={form.expiryDate}
                  onChange={e => setForm({ ...form, expiryDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Origin</label>
                <input
                  type="text"
                  value={form.origin}
                  onChange={e => setForm({ ...form, origin: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Storage Instructions</label>
                <input
                  type="text"
                  value={form.storageInstructions}
                  onChange={e => setForm({ ...form, storageInstructions: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <input
                type="text"
                value={form.image}
                onChange={e => setForm({ ...form, image: e.target.value })}
                placeholder="Product image URL"
                className="flex-1 px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[#183D32] font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Image</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImageUpload} />
              </label>
              <button
                type="button"
                onClick={() =>
                  setCanvaTarget({
                    productId: editingId,
                    productName: form.name || 'New Product',
                    existingImageUrl: form.image || '',
                    syncForm: true,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer shadow-xs"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Upload / Redesign</span>
              </button>
            </div>

            {/* Weight Variants Builder */}
            <div className="p-4 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#183D32] block">
                    Weight Variations &amp; Separate City Pricing
                  </span>
                  <span className="text-[11px] text-[#70746B]">
                    Select variants (250g, 500g, 1kg, etc.), set Surat Price first and Non-Surat Price second, and view exact Profit %.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTriggerAutoCalc}
                    className="text-[11px] font-semibold text-[#183D32] bg-[#E9E4D9] hover:bg-[#DDD7CD] px-2.5 py-1 rounded-lg cursor-pointer"
                  >
                    ⚡ Reset Default Margins
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const cost = Number(form.purchasePrice || 0);
                      const vCost = Math.round(cost * 0.1);
                      setVariants(v => [
                        ...v,
                        {
                          weightLabel: '100g',
                          sku: `${(form.sku || 'AS').replace(/-(?:100G|250G|500G|1KG|1000G|2KG|\d+G)$/i, '')}-100G`,
                          purchasePrice: vCost,
                          suratPrice: Math.round(vCost * 1.25),
                          sellingPrice: Math.round(vCost * (1 + marginPercent / 100)),
                          stock: 10,
                          active: true,
                        },
                      ]);
                    }}
                    className="text-[11px] font-semibold text-[#245746] hover:underline cursor-pointer"
                  >
                    + Add Custom Variant
                  </button>
                </div>
              </div>

              {/* Select Variants Toggle Bar */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-[#5C6058] mr-1">Select Variants:</span>
                {(['100g', '250g', '500g', '1kg', '2kg'] as const).map(preset => {
                  const selected = variants.some(
                    v => v.weightLabel.toLowerCase().replace(/\s+/g, '') === preset.toLowerCase()
                  );
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => toggleStandardVariant(preset)}
                      className={`px-2.5 py-1 rounded-full font-semibold border transition cursor-pointer ${
                        selected
                          ? 'bg-[#183D32] text-white border-[#183D32]'
                          : 'bg-white text-[#5C6058] border-[#D8D1C5] hover:border-[#183D32]'
                      }`}
                    >
                      {selected ? '✓ ' : '+ '}
                      {preset}
                    </button>
                  );
                })}
              </div>

              {variants.length > 0 && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-12 gap-2 text-[11px] font-bold text-[#5C6058] px-2">
                    <div className="col-span-2">Weight</div>
                    <div className="col-span-2">SKU</div>
                    <div className="col-span-2">Cost (₹)</div>
                    <div className="col-span-2 text-[#8F6C2B]">Surat Price (₹)</div>
                    <div className="col-span-2 text-[#183D32]">Non-Surat Price (₹)</div>
                    <div className="col-span-1">Stock</div>
                    <div className="col-span-1 text-right">Action</div>
                  </div>
                  {variants.map((v, i) => {
                    const sMetrics = calculateProfitMetrics(Number(v.suratPrice || 0), Number(v.purchasePrice || 0));
                    const nsMetrics = calculateProfitMetrics(Number(v.sellingPrice || 0), Number(v.purchasePrice || 0));
                    return (
                      <div
                        key={i}
                        className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-xl border border-[#E9E4D9]"
                      >
                        <input
                          type="text"
                          value={v.weightLabel}
                          onChange={e =>
                            setVariants(arr =>
                              arr.map((x, idx) => (idx === i ? { ...x, weightLabel: e.target.value } : x))
                            )
                          }
                          placeholder="e.g. 250g"
                          className="col-span-2 px-2 py-1.5 text-xs rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] font-semibold text-[#183D32]"
                        />
                        <input
                          type="text"
                          value={v.sku}
                          onChange={e =>
                            setVariants(arr => arr.map((x, idx) => (idx === i ? { ...x, sku: e.target.value } : x)))
                          }
                          placeholder="SKU"
                          className="col-span-2 px-2 py-1.5 text-xs rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] font-mono"
                        />
                        <input
                          type="number"
                          min={0}
                          value={v.purchasePrice}
                          onChange={e => handleVariantCostChange(i, Number(e.target.value))}
                          placeholder="Cost"
                          className="col-span-2 px-2 py-1.5 text-xs rounded-lg bg-[#F8F6F0] border border-[#E9E4D9]"
                        />
                        <div className="col-span-2 space-y-0.5">
                          <input
                            type="number"
                            min={0}
                            value={v.suratPrice}
                            onChange={e =>
                              setVariants(arr =>
                                arr.map((x, idx) =>
                                  idx === i ? { ...x, suratPrice: Number(e.target.value) } : x
                                )
                              )
                            }
                            placeholder="Surat ₹"
                            className="w-full px-2 py-1 text-xs rounded-lg bg-[#FDFBF7] border border-amber-300/70 focus:outline-none focus:border-[#8F6C2B]"
                          />
                          <div
                            className="text-[10px] font-bold text-amber-900 px-1"
                            title={`Surat Profit: +${formatINR(sMetrics.profitAmount)}`}
                          >
                            Profit: {sMetrics.profitPercent >= 0 ? `+${sMetrics.profitPercent}%` : `${sMetrics.profitPercent}%`}
                          </div>
                        </div>
                        <div className="col-span-2 space-y-0.5">
                          <input
                            type="number"
                            min={0}
                            value={v.sellingPrice}
                            onChange={e =>
                              setVariants(arr =>
                                arr.map((x, idx) =>
                                  idx === i ? { ...x, sellingPrice: Number(e.target.value) } : x
                                )
                              )
                            }
                            placeholder="Non-Surat ₹"
                            className="w-full px-2 py-1 text-xs rounded-lg bg-[#F8F6F0] border border-emerald-300/70 focus:outline-none focus:border-[#183D32]"
                          />
                          <div
                            className="text-[10px] font-bold text-emerald-800 px-1"
                            title={`Non-Surat Profit: +${formatINR(nsMetrics.profitAmount)}`}
                          >
                            Profit: {nsMetrics.profitPercent >= 0 ? `+${nsMetrics.profitPercent}%` : `${nsMetrics.profitPercent}%`}
                          </div>
                        </div>
                        <input
                          type="number"
                          min={0}
                          value={v.stock}
                          onChange={e =>
                            setVariants(arr =>
                              arr.map((x, idx) => (idx === i ? { ...x, stock: Number(e.target.value) } : x))
                            )
                          }
                          placeholder="Stock"
                          className="col-span-1 px-2 py-1.5 text-xs rounded-lg bg-[#F8F6F0] border border-[#E9E4D9]"
                        />
                        <div className="col-span-1 text-right">
                          <button
                            type="button"
                            onClick={() => setVariants(arr => arr.filter((_, idx) => idx !== i))}
                            className="text-[#C65B50] hover:text-[#9B372D] cursor-pointer inline-flex items-center justify-center p-1 rounded hover:bg-[#FBEAE8]"
                            title="Remove Variant"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.featured}
                    onChange={e => setForm({ ...form, featured: e.target.checked })}
                    className="accent-[#183D32]"
                  />
                  <span>Featured Product</span>
                </label>
                <select
                  value={form.status}
                  onChange={e => setForm({ ...form, status: e.target.value as any })}
                  className="px-3 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9]"
                >
                  <option value="published">Active (Published)</option>
                  <option value="draft">Inactive (Draft)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={savingProduct}
                className="px-6 py-2.5 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingProduct
                  ? editingId
                    ? 'Saving Changes...'
                    : 'Creating Product...'
                  : editingId
                    ? 'Save Changes'
                    : 'Create Product'}
              </button>
            </div>
          </form>
        </AdminModal>

        {/* View Product Modal */}
        <AdminModal
          open={Boolean(viewProduct)}
          onClose={closeViewModal}
          title={viewProduct?.name || 'Product Details'}
        >
          {viewProduct && (() => {
            const prodWeight = parseWeightGrams(viewProduct.weightLabel || (viewProduct.unit === 'gram' ? '1g' : '1kg')) || (viewProduct.unit === 'gram' ? 1 : 1000);
            const baseCost = getProductBaseCost(viewProduct);
            const suratPrice =
              viewProduct.suratPrice != null && Number(viewProduct.suratPrice) > 0
                ? Number(viewProduct.suratPrice)
                : calculateDynamicSellingPrice(baseCost, 25, prodWeight);
            const nonSuratPrice = viewProduct.price
              ? Number(viewProduct.price)
              : calculateDynamicSellingPrice(baseCost, 40, prodWeight);
            const baseSuratProfit = calculateProfitMetrics(suratPrice, baseCost);
            const baseNonSuratProfit = calculateProfitMetrics(nonSuratPrice, baseCost);
            const unitSuffix = formatPriceUnitSuffix(viewProduct);

            return (
              <form onSubmit={handleSaveDetails} className="space-y-4 text-xs">
                <div className="flex gap-4 items-start">
                  <div className="space-y-2 shrink-0">
                    <img src={viewProduct.image} alt={viewProduct.name} className="w-24 h-24 rounded-xl object-cover border border-[#E9E4D9]" />
                    <button
                      type="button"
                      onClick={() =>
                        setCanvaTarget({
                          productId: viewProduct.id,
                          productName: viewProduct.name,
                          existingImageUrl: viewProduct.image || '',
                        })
                      }
                      className="w-full inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[10px] font-semibold cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3 text-[#C8A96B]" />
                      <span>Redesign</span>
                    </button>
                  </div>
                  <div className="space-y-1.5 flex-1 min-w-0">
                    {editingDetails ? (
                      <div className="space-y-2">
                        <div>
                          <label className="block text-[10px] font-semibold uppercase tracking-wide text-[#5C6058] mb-1">
                            Product Name *
                          </label>
                          <input
                            type="text"
                            required
                            minLength={2}
                            maxLength={160}
                            autoFocus
                            value={detailDraft.name}
                            onChange={e => setDetailDraft(d => ({ ...d, name: e.target.value }))}
                            className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#C8A96B] text-sm font-semibold text-[#183D32] focus:outline-none focus:ring-2 focus:ring-[#183D32]/20"
                            placeholder="Enter product name"
                          />
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <span className="text-[#888B83] shrink-0">SKU: {viewProduct.sku} •</span>
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <label className="text-[10px] font-semibold uppercase tracking-wide text-[#5C6058] shrink-0">
                              Origin *
                            </label>
                            <input
                              type="text"
                              required
                              minLength={2}
                              maxLength={200}
                              value={detailDraft.origin}
                              onChange={e => setDetailDraft(d => ({ ...d, origin: e.target.value }))}
                              className="w-full px-2.5 py-1 rounded-lg bg-white border border-[#C8A96B] text-xs text-[#2B2E28] focus:outline-none focus:ring-2 focus:ring-[#183D32]/20"
                              placeholder="Enter origin (e.g. Turkish Harvest)"
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-base text-[#183D32]">{viewProduct.name}</div>
                          <button
                            type="button"
                            onClick={() => startEditingDetails(viewProduct)}
                            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F8F6F0] hover:bg-[#ECE7DC] border border-[#E9E4D9] text-[#183D32] text-[10px] font-semibold cursor-pointer"
                            title="Edit product name, origin, and description directly"
                          >
                            <Edit3 className="w-3 h-3 text-[#C8A96B]" />
                            <span>Edit Details</span>
                          </button>
                        </div>
                        <div className="text-[#888B83]">SKU: {viewProduct.sku} • Origin: {viewProduct.origin}</div>
                      </>
                    )}
                    {editingDetails ? (() => {
                      const dCost = Number(detailDraft.purchasePrice) || 0;
                      const dSurat = Number(detailDraft.suratPrice) || 0;
                      const dNonSurat = Number(detailDraft.price) || 0;
                      const dSuratProfit = calculateProfitMetrics(dSurat, dCost);
                      const dNonSuratProfit = calculateProfitMetrics(dNonSurat, dCost);
                      return (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 py-1">
                          <div>
                            <label className="block text-[10px] font-semibold uppercase tracking-wide text-amber-900 mb-0.5">
                              Surat (₹/{unitSuffix})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={detailDraft.suratPrice}
                              onChange={e => setDetailDraft(d => ({ ...d, suratPrice: e.target.value }))}
                              className="w-full px-2.5 py-1 rounded-lg bg-amber-50/60 border border-amber-300 text-xs font-bold text-amber-900 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
                            />
                            <div className="text-[10px] text-amber-900/80 mt-0.5">
                              Profit: {dSuratProfit.profitPercent >= 0 ? `+${dSuratProfit.profitPercent}%` : `${dSuratProfit.profitPercent}%`}
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold uppercase tracking-wide text-emerald-800 mb-0.5">
                              Non-Surat (₹/{unitSuffix}) *
                            </label>
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              required
                              value={detailDraft.price}
                              onChange={e => setDetailDraft(d => ({ ...d, price: e.target.value }))}
                              className="w-full px-2.5 py-1 rounded-lg bg-emerald-50/60 border border-emerald-300 text-xs font-bold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                            />
                            <div className="text-[10px] text-emerald-800/80 mt-0.5">
                              Profit: {dNonSuratProfit.profitPercent >= 0 ? `+${dNonSuratProfit.profitPercent}%` : `${dNonSuratProfit.profitPercent}%`}
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold uppercase tracking-wide text-[#5C6058] mb-0.5">
                              Cost (₹/{unitSuffix})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={detailDraft.purchasePrice}
                              onChange={e => setDetailDraft(d => ({ ...d, purchasePrice: e.target.value }))}
                              className="w-full px-2.5 py-1 rounded-lg bg-white border border-[#C8A96B] text-xs font-semibold text-[#2B2E28] focus:outline-none focus:ring-2 focus:ring-[#183D32]/20"
                            />
                            <div className="text-[10px] text-[#888B83] mt-0.5">Base cost</div>
                          </div>
                        </div>
                      );
                    })() : (
                      <div className="flex flex-wrap items-center gap-2 py-1">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-300 font-medium">
                          <span className="font-bold">Surat:</span> {formatINR(suratPrice)}/{unitSuffix} ({baseSuratProfit.profitPercent >= 0 ? `+${baseSuratProfit.profitPercent}%` : `${baseSuratProfit.profitPercent}%`})
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-300 font-medium">
                          <span className="font-bold">Non-Surat:</span> {formatINR(nonSuratPrice)}/{unitSuffix} ({baseNonSuratProfit.profitPercent >= 0 ? `+${baseNonSuratProfit.profitPercent}%` : `${baseNonSuratProfit.profitPercent}%`})
                        </span>
                        <span className="text-[#5C6058] ml-1">
                          Cost: <strong>{formatINR(viewProduct.purchasePrice || baseCost)}</strong>
                        </span>
                      </div>
                    )}
                    <div>Stock: <strong>{viewProduct.stock} {viewProduct.unit}</strong> (Min alert: {viewProduct.minStockAlert})</div>
                  </div>
                </div>
                {editingDetails ? (
                  <div className="space-y-2.5 p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-[#5C6058] mb-1">
                        Description *
                      </label>
                      <textarea
                        required
                        minLength={3}
                        maxLength={3000}
                        rows={3}
                        value={detailDraft.description}
                        onChange={e => setDetailDraft(d => ({ ...d, description: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg bg-white border border-[#C8A96B] text-xs text-[#2B2E28] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#183D32]/20"
                        placeholder="Enter product description"
                      />
                    </div>
                    {detailError && (
                      <div className="flex items-center gap-1.5 text-[11px] text-rose-700 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{detailError}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingDetails}
                        onClick={() => {
                          setEditingDetails(false);
                          setDetailError(null);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#E9E4D9] bg-white hover:bg-[#F3EFE6] text-[#5C6058] text-[11px] font-medium cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingDetails}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#C8A96B]" />
                        <span>{savingDetails ? 'Saving...' : 'Save Changes'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[#5C6058] leading-relaxed">{viewProduct.description}</p>
                )}
                <div className="text-[#888B83]">Storage: {viewProduct.storageInstructions}</div>
                {Array.isArray(viewProduct.weightVariants) && viewProduct.weightVariants.length > 0 && (
                  <div className="mt-3 p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
                    <div className="font-semibold text-[#183D32] mb-2 flex items-center justify-between">
                      <span>Weight Variations &amp; Profit Percentages</span>
                      <span className="text-[10px] text-[#70746B]">
                        {editingDetails ? 'Edit prices below & click Save Changes' : `${viewProduct.weightVariants.length} variants configured`}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-2 text-[11px] font-bold text-[#5C6058] border-b border-[#E9E4D9] pb-1">
                      <div>Weight</div>
                      <div>Cost Price</div>
                      <div>Surat Price</div>
                      <div>Non-Surat Price</div>
                      <div>Profit (Surat / Non-Surat)</div>
                    </div>
                    {editingDetails ? (
                      detailDraft.weightVariants.map((dv, idx) => {
                        const vc = Number(dv.purchasePrice) || 0;
                        const vs = Number(dv.suratPrice) || 0;
                        const vns = Number(dv.sellingPrice) || 0;
                        const vsMetrics = calculateProfitMetrics(vs, vc);
                        const vnsMetrics = calculateProfitMetrics(vns, vc);
                        return (
                          <div key={dv.id || idx} className="grid grid-cols-5 gap-2 text-[11px] py-1.5 border-b border-[#E9E4D9]/40 items-center">
                            <div className="font-semibold text-[#183D32]">{dv.weightLabel}</div>
                            <div>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={dv.purchasePrice}
                                onChange={e =>
                                  setDetailDraft(d => ({
                                    ...d,
                                    weightVariants: d.weightVariants.map((item, i) =>
                                      i === idx ? { ...item, purchasePrice: e.target.value } : item
                                    ),
                                  }))
                                }
                                className="w-full px-2 py-1 rounded-md bg-white border border-[#C8A96B] text-[11px] text-[#2B2E28] focus:outline-none focus:ring-2 focus:ring-[#183D32]/20"
                                aria-label={`${dv.weightLabel} cost price`}
                              />
                            </div>
                            <div>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={dv.suratPrice}
                                onChange={e =>
                                  setDetailDraft(d => ({
                                    ...d,
                                    weightVariants: d.weightVariants.map((item, i) =>
                                      i === idx ? { ...item, suratPrice: e.target.value } : item
                                    ),
                                  }))
                                }
                                className="w-full px-2 py-1 rounded-md bg-amber-50/70 border border-amber-300 text-[11px] font-bold text-amber-900 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
                                aria-label={`${dv.weightLabel} Surat price`}
                              />
                            </div>
                            <div>
                              <input
                                type="number"
                                min={0.01}
                                step="any"
                                required
                                value={dv.sellingPrice}
                                onChange={e =>
                                  setDetailDraft(d => ({
                                    ...d,
                                    weightVariants: d.weightVariants.map((item, i) =>
                                      i === idx ? { ...item, sellingPrice: e.target.value } : item
                                    ),
                                  }))
                                }
                                className="w-full px-2 py-1 rounded-md bg-emerald-50/70 border border-emerald-300 text-[11px] font-bold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                                aria-label={`${dv.weightLabel} Non-Surat price`}
                              />
                            </div>
                            <div className="text-[#245746] font-semibold text-[10px]">
                              {vsMetrics.profitAmount >= 0 ? '+' : ''}{formatINR(vsMetrics.profitAmount)} ({vsMetrics.profitPercent}%) / {vnsMetrics.profitAmount >= 0 ? '+' : ''}{formatINR(vnsMetrics.profitAmount)} ({vnsMetrics.profitPercent}%)
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      viewProduct.weightVariants.map((v: any, idx: number) => {
                        const vWeight = parseWeightGrams(v.weightLabel) || 1000;
                        let vCost = getVariantBaseCost(v);
                        if ((!vCost || vCost <= 0) && baseCost > 0) {
                          vCost = Number(((baseCost / prodWeight) * vWeight).toFixed(2));
                        }
                        const vSurat =
                          v.suratPrice != null && Number(v.suratPrice) > 0
                            ? Number(v.suratPrice)
                            : calculateDynamicSellingPrice(vCost, 25, vWeight);
                        const vNonSurat = v.sellingPrice
                          ? Number(v.sellingPrice)
                          : calculateDynamicSellingPrice(vCost, 40, vWeight);
                        const vsMetrics = calculateProfitMetrics(vSurat, vCost);
                        const vnsMetrics = calculateProfitMetrics(vNonSurat, vCost);
                        return (
                          <div key={idx} className="grid grid-cols-5 gap-2 text-[11px] py-1.5 border-b border-[#E9E4D9]/40 items-center">
                            <div className="font-semibold text-[#183D32]">{v.weightLabel}</div>
                            <div className="text-[#5C6058]">{formatINR(vCost)}</div>
                            <div className="font-bold text-amber-900">{formatINR(vSurat)}</div>
                            <div className="font-bold text-emerald-800">{formatINR(vNonSurat)}</div>
                            <div className="text-[#245746] font-semibold text-[10px]">
                              +{formatINR(vsMetrics.profitAmount)} ({vsMetrics.profitPercent}%) / +{formatINR(vnsMetrics.profitAmount)} ({vnsMetrics.profitPercent}%)
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </form>
            );
          })()}
        </AdminModal>

        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Product"
          message={`Delete "${deleteTarget?.name}"? Products referenced by historical purchases will be safely archived as draft.`}
          confirmLabel="Delete Product"
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />

        {/* Separate Surat / Non-Surat Make Available Modal */}
        <AdminModal
          open={Boolean(makeAvailableTarget)}
          onClose={() => setMakeAvailableTarget(null)}
          title={
            makeAvailableTarget?.mode === 'bulk'
              ? `Make All Out-of-Stock Products Available in ${
                  makeAvailableTarget.pool === 'SURAT' ? 'Surat' : 'Non-Surat'
                }`
              : `Make Available in ${
                  makeAvailableTarget?.pool === 'SURAT' ? 'Surat' : 'Non-Surat'
                }`
          }
          subtitle={
            makeAvailableTarget?.mode === 'bulk'
              ? `Targets only ${
                  makeAvailableTarget.pool === 'SURAT' ? 'Surat' : 'Non-Surat'
                } out-of-stock products cleanly.`
              : makeAvailableTarget?.product?.name || ''
          }
        >
          <form onSubmit={handleConfirmMakeAvailable} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[#5C6058] leading-relaxed">
              {makeAvailableTarget?.pool === 'SURAT'
                ? 'Makes out-of-stock item(s) Available in Surat (On-Demand) without adding stock quantity. When a Surat order arrives, create a Purchase Request (PO) from the Orders section and allocate the received stock directly to the order.'
                : 'Enables Non-Surat availability (READY_STOCK) and credits stock exclusively to Non-Surat Warehouse without touching Surat stock or Catalog Purchase Cost.'}
            </div>
            {makeAvailableTarget?.pool === 'NON_SURAT' && (
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">
                  Stock Quantity to Add{' '}
                  {makeAvailableTarget?.product?.unit ? `(${makeAvailableTarget.product.unit})` : '(per product)'} *
                </label>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  required
                  value={makeAvailableQty}
                  onChange={e => setMakeAvailableQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#E9E4D9]"
                />
              </div>
            )}
            <label className="flex items-center gap-2 cursor-pointer text-[#183D32] font-medium">
              <input
                type="checkbox"
                checked={activateIfDraft}
                onChange={e => setActivateIfDraft(e.target.checked)}
                className="accent-[#183D32] rounded"
              />
              <span>Also set Draft product(s) to Active (Published)</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMakeAvailableTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={makingAvailable}
                className="px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {makingAvailable
                  ? 'Updating...'
                  : `Confirm ${makeAvailableTarget?.pool === 'SURAT' ? 'Surat' : 'Non-Surat'} Availability`}
              </button>
            </div>
          </form>
        </AdminModal>
        {/* Canva Product Image Redesign Studio */}
        <CanvaRedesignModal
          open={Boolean(canvaTarget)}
          onClose={() => setCanvaTarget(null)}
          productId={canvaTarget?.productId}
          productName={canvaTarget?.productName}
          existingImageUrl={canvaTarget?.existingImageUrl || ''}
          onSaved={async ({ imageUrl, product: updatedProd }) => {
            if (canvaTarget?.syncForm) {
              setForm(f => ({ ...f, image: imageUrl }));
            }
            if (updatedProd && viewProduct && viewProduct.id === updatedProd.id) {
              setViewProduct(updatedProd);
            }
            setToast({
              type: 'ok',
              text: updatedProd
                ? `Saved new product image for "${updatedProd.name}" — now displayed across storefront.`
                : 'New product image ready in product form.',
            });
            if (updatedProd) {
              await loadData();
              await refreshProducts();
            }
          }}
        />
      </div>
    </AdminLayout>
  );
}

