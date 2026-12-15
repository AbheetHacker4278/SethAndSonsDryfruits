import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Truck,
  Package,
  XCircle,
  RefreshCw,
  ExternalLink,
  Mail,
  Edit3,
  IndianRupee,
  Download,
  Printer,
  RotateCcw,
  FileText,
  Eye,
  EyeOff,
  Save,
  PlusCircle,
  Phone,
  MessageCircle,
  CreditCard,
  UploadCloud,
  CheckCircle2,
  Trash2,
  Image as ImageIcon,
  Check,
  User,
  MapPin,
  ShoppingBag,
  Send,
  Monitor,
  Smartphone,
  AlertTriangle,
  MoreVertical,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import { AdminPdfViewerModal } from '../../components/admin/AdminPdfViewerModal';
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
import AdminOrdersAnalyticsStrip, {
  type OrderSourceTab,
} from '../../components/admin/AdminOrdersAnalyticsStrip';
import AdminOrdersFiltersBar, {
  type AdminOrdersFilterState,
  DEFAULT_ORDERS_FILTERS,
} from '../../components/admin/AdminOrdersFiltersBar';
import AdminOrderDetailsPanel from '../../components/admin/AdminOrderDetailsPanel';
import {
  apiRequest,
  apiUpload,
  ApiError,
  PersistedOrder,
  fetchPublishedProducts,
  toApiUrl,
  getCsrfToken,
  getPortalScope,
  type AdminOrdersAnalytics,
  type CatalogProduct,
} from '../../services/api';
import {
  formatINR,
  getProductBaseCost,
  getVariantBaseCost,
  calculateDynamicSellingPrice,
  resolveTierSellingPrice,
  parseWeightGrams,
} from '../../utils/priceCalculator';
import { calculateOrderShippingCharge, calculateCustomWeightPrice, getVariantStockUnits, isSuratCity } from '../../../shared/catalogSeed';

const COURIER_PARTNERS = [
  'Delhivery',
  'Blue Dart',
  'DTDC',
  'India Post',
  'XpressBees',
  'Ekart',
  'Other',
];

export default function AdminOrders() {
  const [orders, setOrders] = useState<PersistedOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [analytics, setAnalytics] = useState<AdminOrdersAnalytics | null>(null);
  const [page, setPage] = useState(1);
  const perPage = 12;
  const [pagination, setPagination] = useState({
    page: 1,
    limit: perPage,
    total: 0,
    totalPages: 1,
  });
  const [draftFilters, setDraftFilters] = useState<AdminOrdersFilterState>({
    ...DEFAULT_ORDERS_FILTERS,
  });
  const [appliedFilters, setAppliedFilters] = useState<AdminOrdersFilterState>({
    ...DEFAULT_ORDERS_FILTERS,
  });
  const statusFilter = appliedFilters.status;
  const setStatusFilter = (nextStatus: string) => {
    setDraftFilters(prev => ({ ...prev, status: nextStatus }));
    setAppliedFilters(prev => ({ ...prev, status: nextStatus }));
    setPage(1);
  };
  const fulfillmentSourceFilter = appliedFilters.fulfillmentSource;
  const [selectedOrderNumbers, setSelectedOrderNumbers] = useState<string[]>([]);
  const [bulkStatusTarget, setBulkStatusTarget] = useState<
    'confirmed' | 'processing' | 'packed' | 'out_for_delivery' | 'delivered'
  >('confirmed');
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [refreshingTracking, setRefreshingTracking] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{ title: string; subtitle: string; url: string } | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string; link?: { label: string; href: string } } | null>(null);

  // Dispatch Modal State
  const [dispatchModalOrder, setDispatchModalOrder] = useState<PersistedOrder | null>(null);
  const [isEditingShipment, setIsEditingShipment] = useState(false);
  const [courierPartner, setCourierPartner] = useState('Blue Dart');
  const [customCourier, setCustomCourier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [dispatchDate, setDispatchDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [estimatedDeliveryDate, setEstimatedDeliveryDate] = useState('');
  const [shipmentNotes, setShipmentNotes] = useState('');
  const [notifyCustomerOnEdit, setNotifyCustomerOnEdit] = useState(true);
  const [submittingDispatch, setSubmittingDispatch] = useState(false);

  // Refund Modal State
  const [refundModalOrder, setRefundModalOrder] = useState<PersistedOrder | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundRef, setRefundRef] = useState('');
  const [refundMethod, setRefundMethod] = useState('Original Payment Method / UPI');
  const [refundBankEta, setRefundBankEta] = useState('3-5 business days');
  const [refundVerified, setRefundVerified] = useState(false);

  // Internal Notes & Return State
  const [internalNotesDraft, setInternalNotesDraft] = useState('');
  const [returnModalOrder, setReturnModalOrder] = useState<PersistedOrder | null>(null);
  const [returnReason, setReturnReason] = useState('');

  // Manual Order Creation State
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);
  const [existingCustomers, setExistingCustomers] = useState<any[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [pricingTier, setPricingTier] = useState<'surat' | 'non_surat'>('surat');

  // Manual Order Form Fields
  const [orderSource, setOrderSource] = useState<'whatsapp' | 'phone' | 'direct' | 'instagram'>('whatsapp');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [pincode, setPincode] = useState('');

  // Items in manual draft
  const [orderItems, setOrderItems] = useState<Array<{
    productId: string;
    productName: string;
    variantId?: string;
    weightLabel?: string;
    unitPrice: number;
    quantity: number;
    subtotal: number;
  }>>([]);

  // Product picker controls
  const [pickerProductId, setPickerProductId] = useState('');
  const [pickerVariantId, setPickerVariantId] = useState('');
  const [pickerCustomGrams, setPickerCustomGrams] = useState('350');
  const [pickerQuantity, setPickerQuantity] = useState(1);
  const [pickerUnitPrice, setPickerUnitPrice] = useState<string>('');

  // Payment controls
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'cash' | 'card'>('upi');
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'pending' | 'cod'>('paid');
  const [sendPaymentEmail, setSendPaymentEmail] = useState(true);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentScreenshotUrl, setPaymentScreenshotUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);

  // Extras
  const [discountAmount, setDiscountAmount] = useState('0');
  const [shippingOverride, setShippingOverride] = useState<string>('');
  const [manualOrderNotes, setManualOrderNotes] = useState('');
  const [hasLossData, setHasLossData] = useState(false);
  const [lossAmount, setLossAmount] = useState('');
  const [lossNotes, setLossNotes] = useState('');

  // Inspector Live Payment Proof Upload
  const [uploadingInspectorProof, setUploadingInspectorProof] = useState(false);

  // Surat On-Demand Order Purchase Request & Stock Allocation
  const [poModalOrder, setPoModalOrder] = useState<PersistedOrder | null>(null);
  const [poSuppliers, setPoSuppliers] = useState<Array<{ id: string; supplierName: string; businessName?: string }>>([]);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poDate, setPoDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [poReceiveImmediately, setPoReceiveImmediately] = useState(true);
  const [poPaymentStatus, setPoPaymentStatus] = useState<'pending' | 'paid'>('pending');
  const [poNotes, setPoNotes] = useState('');
  const [poItemsDraft, setPoItemsDraft] = useState<
    Array<{
      productId: string;
      productName: string;
      unit: string;
      orderedQty: number;
      currentStock: number;
      quantity: number;
      purchasePrice: number;
      gstRate: number;
    }>
  >([]);
  const [submittingPo, setSubmittingPo] = useState(false);
  const [allocatingOrderNumber, setAllocatingOrderNumber] = useState<string | null>(null);

  // Edit Manual Order Modal State
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any | null>(null);
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [uploadingEditProof, setUploadingEditProof] = useState(false);

  const [editCustomerName, setEditCustomerName] = useState('');
  const [editCustomerPhone, setEditCustomerPhone] = useState('');
  const [editCustomerEmail, setEditCustomerEmail] = useState('');
  const [editDeliveryAddress, setEditDeliveryAddress] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editState, setEditState] = useState('');
  const [editPincode, setEditPincode] = useState('');

  const [editOrderItems, setEditOrderItems] = useState<Array<{
    productId: string;
    productName: string;
    variantId?: string;
    weightLabel?: string;
    unitPrice: number;
    quantity: number;
    subtotal: number;
  }>>([]);
  const [editOriginalItems, setEditOriginalItems] = useState<Array<{
    productId: string;
    productName: string;
    variantId?: string;
    weightLabel?: string;
    quantity: number;
    stockQuantity?: number | null;
    allocationStatus?: string;
  }>>([]);
  const [editReplacingIndex, setEditReplacingIndex] = useState<number | null>(null);

  const [editPickerProductId, setEditPickerProductId] = useState('');
  const [editPickerVariantId, setEditPickerVariantId] = useState('');
  const [editPickerCustomGrams, setEditPickerCustomGrams] = useState('350');
  const [editPickerQuantity, setEditPickerQuantity] = useState(1);
  const [editPickerUnitPrice, setEditPickerUnitPrice] = useState('');

  const [editPaymentMethod, setEditPaymentMethod] = useState<'keep' | 'upi' | 'cash' | 'card' | 'cod' | 'razorpay'>('upi');
  const [editPaymentStatus, setEditPaymentStatus] = useState<'paid' | 'pending' | 'cod'>('paid');
  const [editSendPaymentEmail, setEditSendPaymentEmail] = useState(false);
  const [editPaymentReference, setEditPaymentReference] = useState('');
  const [editPaymentScreenshotUrl, setEditPaymentScreenshotUrl] = useState('');
  const [editDiscountAmount, setEditDiscountAmount] = useState('0');
  const [editShippingOverride, setEditShippingOverride] = useState('');
  const [editInternalNotes, setEditInternalNotes] = useState('');
  const [editHasLossData, setEditHasLossData] = useState(false);
  const [editLossAmount, setEditLossAmount] = useState('');
  const [editLossNotes, setEditLossNotes] = useState('');

  // Payment Request Reminders & Direct Payment Instructions State
  interface DirectPaymentInstructionsConfig {
    enabled: boolean;
    deleted: boolean;
    heading: string;
    introTemplate: string;
    methodLabel: string;
    upiId: string;
    beneficiary: string;
    footerNote: string;
    extraDetails: string;
  }

  const EMPTY_PAYMENT_INSTRUCTIONS: DirectPaymentInstructionsConfig = {
    enabled: true,
    deleted: false,
    heading: 'Direct Payment Instructions',
    introTemplate: 'To settle your invoice balance of {amount}, please complete payment via UPI:',
    methodLabel: 'Store UPI ID (Google Pay / PhonePe / Paytm / BHIM)',
    upiId: 'aseth9588-1@okhdfcbank',
    beneficiary: 'Seth And Sons DryFruits',
    footerNote:
      'Once completed, please reply directly to this email or share your payment screenshot / UTR with our Whatsapp Number at +91 6356038361 for instant ledger clearance.',
    extraDetails: '',
  };

  const [remindersModalOpen, setRemindersModalOpen] = useState(false);
  const [selectedReminderOrderNumbers, setSelectedReminderOrderNumbers] = useState<string[]>([]);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [paymentInstructions, setPaymentInstructions] = useState<DirectPaymentInstructionsConfig>(EMPTY_PAYMENT_INSTRUCTIONS);
  const [editingPaymentInstructions, setEditingPaymentInstructions] = useState(false);
  const [savingPaymentInstructions, setSavingPaymentInstructions] = useState(false);
  const [customerInstructionOverrides, setCustomerInstructionOverrides] = useState<
    Record<string, Partial<DirectPaymentInstructionsConfig>>
  >({});
  const [editingCustomerInstructionKey, setEditingCustomerInstructionKey] = useState<string | null>(null);
  const [reminderPreviewModal, setReminderPreviewModal] = useState<{
    open: boolean;
    customerKey?: string;
    orderNumber: string;
    orderNumbers: string[];
    orderCount: number;
    html: string;
    subject: string;
    customerName: string;
    customerEmail: string;
    totalStr: string;
    itemsCount: number;
    date: string;
    directPaymentInstructionsUsed?: DirectPaymentInstructionsConfig;
  } | null>(null);
  const [reminderPreviewLoading, setReminderPreviewLoading] = useState(false);
  const [reminderPreviewDevice, setReminderPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');

  const getTierMargin = (tier: 'surat' | 'non_surat') => (tier === 'surat' ? 25 : 40);

  const getProductTierPrice = (prod: any, tier: 'surat' | 'non_surat') => {
    const margin = getTierMargin(tier);
    const baseCost = getProductBaseCost(prod);
    const weight = parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000);
    return resolveTierSellingPrice({
      storedSellingPrice: prod.price,
      baseCost,
      marginPercent: margin,
      weightInGrams: weight,
    });
  };

  const getVariantTierPrice = (variant: any, tier: 'surat' | 'non_surat') => {
    const margin = getTierMargin(tier);
    const baseCost = getVariantBaseCost(variant);
    const weight = parseWeightGrams(variant.weightLabel) || 1000;
    return resolveTierSellingPrice({
      storedSellingPrice: variant.sellingPrice,
      baseCost,
      marginPercent: margin,
      weightInGrams: weight,
    });
  };

  const getCustomTierPrice = (prod: any, grams: number, tier: 'surat' | 'non_surat') => {
    const margin = getTierMargin(tier);
    const calc = calculateCustomWeightPrice(prod, grams, margin);
    return calc.unitPrice;
  };

  const handlePricingTierChange = (newTier: 'surat' | 'non_surat') => {
    setPricingTier(newTier);
    const prod = catalogProducts.find(p => p.id === pickerProductId);
    if (!prod) return;
    if (pickerVariantId === 'custom') {
      const g = Math.max(1, Number(pickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
      setPickerUnitPrice(String(getCustomTierPrice(prod, g, newTier)));
    } else if (pickerVariantId) {
      const variant = prod.weightVariants?.find((v: any) => v.id === pickerVariantId);
      if (variant) {
        setPickerUnitPrice(String(getVariantTierPrice(variant, newTier)));
      } else {
        setPickerUnitPrice(String(getProductTierPrice(prod, newTier)));
      }
    } else {
      setPickerUnitPrice(String(getProductTierPrice(prod, newTier)));
    }
  };

  const handleCustomerSelect = (customerId: string) => {
    setSelectedCustomerId(customerId);
    if (!customerId) return;
    const cust = existingCustomers.find(c => c.id === customerId);
    if (!cust) return;
    setCustomerName(cust.name || '');
    setCustomerPhone(cust.phone || '');
    setCustomerEmail(cust.email || '');
    if (cust.address) {
      setDeliveryAddress(cust.address.addressLine || '');
      setCity(cust.address.city || '');
      setState(cust.address.state || '');
      setPincode(cust.address.pincode || '');
      const isSurat = isSuratCity(cust.address.city);
      handlePricingTierChange(isSurat ? 'surat' : 'non_surat');
    }
  };

  const refreshCatalogProducts = async () => {
    try {
      const res = await apiRequest<{ products: any[] }>('/api/admin/erp/products');
      if (Array.isArray(res.products) && res.products.length > 0) {
        setCatalogProducts(res.products);
        return;
      }
    } catch {
      // fallback below
    }
    fetchPublishedProducts().then(setCatalogProducts).catch(() => { });
  };

  useEffect(() => {
    void refreshCatalogProducts();
  }, []);

  useEffect(() => {
    if (createModalOpen) {
      apiRequest<{ customers: any[] }>('/api/admin/customers')
        .then(res => setExistingCustomers(res.customers || []))
        .catch(() => { });
    }
  }, [createModalOpen]);

  useEffect(() => {
    if (city && isSuratCity(city)) {
      handlePricingTierChange('surat');
    } else if (city && city.trim().length >= 3 && !isSuratCity(city)) {
      handlePricingTierChange('non_surat');
    }
  }, [city]);

  const resetCreateForm = () => {
    setOrderSource('whatsapp');
    setSelectedCustomerId('');
    setPricingTier('surat');
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setDeliveryAddress('');
    setCity('');
    setState('');
    setPincode('');
    setOrderItems([]);
    setPickerProductId('');
    setPickerVariantId('');
    setPickerCustomGrams('350');
    setPickerQuantity(1);
    setPickerUnitPrice('');
    setPaymentMethod('upi');
    setPaymentStatus('paid');
    setSendPaymentEmail(true);
    setPaymentReference('');
    setPaymentScreenshotUrl('');
    setDiscountAmount('0');
    setShippingOverride('');
    setManualOrderNotes('');
    setHasLossData(false);
    setLossAmount('');
    setLossNotes('');
  };

  const handleProductSelect = (prodId: string) => {
    setPickerProductId(prodId);
    const prod = catalogProducts.find(p => p.id === prodId);
    if (!prod) {
      setPickerVariantId('');
      setPickerUnitPrice('');
      return;
    }
    if (prod.weightVariants && prod.weightVariants.length > 0) {
      const firstVar = prod.weightVariants[0];
      setPickerVariantId(firstVar.id);
      setPickerUnitPrice(String(getVariantTierPrice(firstVar, pricingTier)));
    } else {
      setPickerVariantId('');
      setPickerUnitPrice(String(getProductTierPrice(prod, pricingTier)));
    }
  };

  const handleVariantSelect = (varId: string) => {
    setPickerVariantId(varId);
    const prod = catalogProducts.find(p => p.id === pickerProductId);
    if (!prod) return;
    if (varId === 'custom') {
      const g = Math.max(1, Number(pickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
      setPickerCustomGrams(String(g));
      setPickerUnitPrice(String(getCustomTierPrice(prod, g, pricingTier)));
      return;
    }
    const variant = prod.weightVariants?.find((v: any) => v.id === varId);
    if (variant) {
      setPickerUnitPrice(String(getVariantTierPrice(variant, pricingTier)));
    } else {
      setPickerUnitPrice(String(getProductTierPrice(prod, pricingTier)));
    }
  };

  const handleCustomGramsChange = (gramsStr: string) => {
    setPickerCustomGrams(gramsStr);
    const prod = catalogProducts.find(p => p.id === pickerProductId);
    if (!prod) return;
    const g = Number(gramsStr);
    if (g > 0) {
      setPickerUnitPrice(String(getCustomTierPrice(prod, g, pricingTier)));
    }
  };

  const handleAddItem = () => {
    const prod = catalogProducts.find(p => p.id === pickerProductId);
    if (!prod) return;

    let variantId: string | undefined = undefined;
    let weightLabel: string | undefined = undefined;
    let unitPrice = Number(pickerUnitPrice);

    if (pickerVariantId === 'custom') {
      const g = Math.max(1, Number(pickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
      const calc = calculateCustomWeightPrice(prod, g);
      weightLabel = calc.weightLabel;
      variantId = undefined;
      if (!unitPrice || unitPrice <= 0) {
        unitPrice = calc.unitPrice;
      }
    } else {
      const variant = prod.weightVariants?.find((v: any) => v.id === pickerVariantId);
      variantId = variant?.id;
      weightLabel = variant?.weightLabel || (prod.unit ? `1 ${prod.unit}` : undefined);
      if (!unitPrice || unitPrice <= 0) {
        unitPrice = Number(variant?.sellingPrice || prod.price);
      }
    }

    const qty = Math.max(0.1, Number(pickerQuantity) || 1);
    const lineSubtotal = Math.round(unitPrice * qty);

    setOrderItems(prev => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        variantId,
        weightLabel,
        unitPrice,
        quantity: qty,
        subtotal: lineSubtotal,
      },
    ]);

    setPickerProductId('');
    setPickerVariantId('');
    setPickerCustomGrams('350');
    setPickerQuantity(1);
    setPickerUnitPrice('');
  };

  const handleRemoveItem = (index: number) => {
    setOrderItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpdateItemPrice = (index: number, newPrice: number) => {
    setOrderItems(prev => {
      const next = [...prev];
      if (next[index]) {
        const p = Math.max(0, newPrice);
        next[index] = {
          ...next[index],
          unitPrice: p,
          subtotal: Math.round(p * next[index].quantity),
        };
      }
      return next;
    });
  };

  const handleUpdateItemQty = (index: number, newQty: number) => {
    setOrderItems(prev => {
      const next = [...prev];
      if (next[index]) {
        const q = Math.max(0.1, newQty);
        next[index] = {
          ...next[index],
          quantity: q,
          subtotal: Math.round(next[index].unitPrice * q),
        };
      }
      return next;
    });
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProof(true);
    try {
      const fd = new FormData();
      fd.append('paymentProof', file);
      const res = await apiUpload<{ paymentScreenshotUrl: string }>(
        '/api/admin/orders/upload-payment-proof',
        fd
      );
      setPaymentScreenshotUrl(res.paymentScreenshotUrl);
      setToast({ type: 'ok', text: 'Payment receipt / screenshot uploaded successfully.' });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof Error ? err.message : 'Failed to upload payment proof.' });
    } finally {
      setUploadingProof(false);
    }
  };

  const draftSubtotal = orderItems.reduce((acc, it) => acc + it.subtotal, 0);
  const autoShipping = calculateOrderShippingCharge(orderItems, draftSubtotal, { shippingCity: city });
  const draftShipping = shippingOverride !== '' ? Math.max(0, Number(shippingOverride) || 0) : autoShipping;
  const draftDiscount = Math.max(0, Number(discountAmount) || 0);
  const draftTotal = Math.max(0, draftSubtotal - draftDiscount + draftShipping);

  const handleCreateManualOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !customerPhone.trim()) {
      setToast({ type: 'err', text: 'Customer name and phone number are required.' });
      return;
    }
    if (!deliveryAddress.trim() || !city.trim() || !state.trim() || !pincode.trim()) {
      setToast({ type: 'err', text: 'Please complete delivery address, city, state, and pincode.' });
      return;
    }
    if (orderItems.length === 0) {
      setToast({ type: 'err', text: 'Please add at least one product from the catalog to the order.' });
      return;
    }

    let resolvedLossAmount = 0;
    let resolvedLossNotes = '';
    if (hasLossData) {
      const parsedLoss = Number(lossAmount);
      if (lossAmount.trim() === '' || !Number.isFinite(parsedLoss) || parsedLoss <= 0) {
        setToast({
          type: 'err',
          text: 'Please enter a valid positive Loss Amount (INR) or uncheck Add Loss Data.',
        });
        return;
      }
      if (!lossNotes.trim()) {
        setToast({
          type: 'err',
          text: 'Please enter Loss Notes explaining why this loss is recorded in P&L.',
        });
        return;
      }
      resolvedLossAmount = Math.round(parsedLoss * 100) / 100;
      resolvedLossNotes = lossNotes.trim();
    }

    setSubmittingCreate(true);
    try {
      const payload = {
        orderSource,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        deliveryAddress: deliveryAddress.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        items: orderItems.map(it => ({
          productId: it.productId,
          variantId: it.variantId || null,
          weightLabel: it.weightLabel || null,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
        })),
        paymentMethod,
        paymentStatus,
        sendPaymentEmail: paymentStatus !== 'paid' && sendPaymentEmail && Boolean(customerEmail.trim()),
        paymentReference: paymentReference.trim(),
        paymentScreenshotUrl: paymentScreenshotUrl.trim(),
        shippingCharge: draftShipping,
        discountAmount: draftDiscount,
        pnlLossAmount: resolvedLossAmount,
        pnlLossNotes: resolvedLossNotes,
        internalNotes: manualOrderNotes.trim(),
      };

      const res = await apiRequest<{ ok: boolean; order: PersistedOrder; invoiceUrl: string; message?: string; paymentReminderSent?: boolean }>(
        '/api/admin/orders',
        {
          method: 'POST',
          body: payload,
        }
      );

      setToast({
        type: 'ok',
        text: res.message || `Manual order #${res.order.orderNumber} created! Final tax invoice generated.`,
      });

      setCreateModalOpen(false);
      resetCreateForm();
      await loadOrders(statusFilter);
      setSelectedOrder(res.order);

      // Pop up the final PDF invoice preview modal right away!
      setPdfPreview({
        title: `Tax Invoice - #${res.order.orderNumber}`,
        subtitle: `Manual Order (${orderSource.toUpperCase()}) — ${res.order.paymentMethod} • ${formatINR(res.order.totalAmount)}`,
        url: res.invoiceUrl || `/api/admin/orders/${encodeURIComponent(res.order.orderNumber)}/invoice.pdf`,
      });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create manual order.' });
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleInspectorProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedOrder) return;
    setUploadingInspectorProof(true);
    try {
      const fd = new FormData();
      fd.append('paymentProof', file);
      const res = await apiUpload<{ paymentScreenshotUrl: string }>(
        '/api/admin/orders/upload-payment-proof',
        fd
      );
      await apiRequest(`/api/admin/orders/${encodeURIComponent(selectedOrder.orderNumber)}/payment-proof`, {
        method: 'PUT',
        body: { paymentScreenshotUrl: res.paymentScreenshotUrl },
      });
      setSelectedOrder((prev: any) => ({ ...prev, paymentScreenshotUrl: res.paymentScreenshotUrl }));
      setToast({ type: 'ok', text: 'Payment screenshot attached to order invoice successfully.' });
      await loadOrders();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof Error ? err.message : 'Failed to upload payment proof.' });
    } finally {
      setUploadingInspectorProof(false);
    }
  };

  const openEditManualModal = (ord: any) => {
    setEditingOrder(ord);
    const addr = ord.deliveryAddressObj || {};
    const cust = ord.customerObj || {};
    setEditCustomerName(addr.fullName || cust.name || '');
    setEditCustomerPhone(addr.mobileNumber || cust.phone || '');
    setEditCustomerEmail(addr.email || cust.email || '');
    const combinedAddr =
      addr.deliveryAddress ||
      [addr.houseFlat, addr.streetArea].filter(Boolean).join(', ');
    setEditDeliveryAddress(combinedAddr || '');
    setEditCity(addr.city || ord.shippingCity || '');
    setEditState(addr.state || '');
    setEditPincode(addr.pincode || '');

    const items = (ord.items || []).map((it: any) => ({
      productId: it.productId,
      productName: it.productName,
      variantId: it.variantId || undefined,
      weightLabel: it.weightLabel || undefined,
      unitPrice: it.unitPrice,
      quantity: it.quantity,
      subtotal: it.subtotal,
    }));
    setEditOrderItems(items);
    setEditOriginalItems(
      (ord.items || []).map((it: any) => ({
        productId: it.productId,
        productName: it.productName,
        variantId: it.variantId || undefined,
        weightLabel: it.weightLabel || undefined,
        quantity: it.quantity,
        stockQuantity: it.stockQuantity ?? null,
        allocationStatus: it.allocationStatus || 'ALLOCATED',
      }))
    );
    setEditReplacingIndex(null);

    const pm = String(ord.paymentMethod || '').toLowerCase();
    if (pm === 'cash') setEditPaymentMethod('cash');
    else if (pm === 'card') setEditPaymentMethod('card');
    else if (pm === 'upi') setEditPaymentMethod('upi');
    else if (pm.includes('cod')) setEditPaymentMethod('cod');
    else if (pm.includes('razorpay')) setEditPaymentMethod('razorpay');
    else setEditPaymentMethod('keep');
    setEditPaymentStatus(ord.paymentStatus || 'paid');
    setEditSendPaymentEmail(false);
    setEditPaymentReference(ord.paymentReference || '');
    setEditPaymentScreenshotUrl(ord.paymentScreenshotUrl || '');
    setEditDiscountAmount(String(ord.discountAmount || 0));
    setEditShippingOverride(String(ord.shippingCharge ?? 0));
    setEditInternalNotes(ord.internalNotes || '');
    const existingLoss = Number(ord.pnlLossAmount || 0);
    setEditHasLossData(existingLoss > 0);
    setEditLossAmount(existingLoss > 0 ? String(existingLoss) : '');
    setEditLossNotes(String(ord.pnlLossNotes || ''));

    setEditPickerProductId('');
    setEditPickerVariantId('');
    setEditPickerCustomGrams('350');
    setEditPickerQuantity(1);
    setEditPickerUnitPrice('');
    setEditModalOpen(true);
  };

  const editDraftSubtotal = editOrderItems.reduce((acc, it) => acc + it.subtotal, 0);
  const editAutoShipping = calculateOrderShippingCharge(editOrderItems, editDraftSubtotal, { shippingCity: editCity });
  const editDraftShipping = editShippingOverride !== '' ? Math.max(0, Number(editShippingOverride) || 0) : editAutoShipping;
  const editDraftDiscount = Math.max(0, Number(editDiscountAmount) || 0);
  const editDraftTotal = Math.max(0, editDraftSubtotal - editDraftDiscount + editDraftShipping);

  const editActiveMargin = editingOrder
    ? Number(
        editingOrder.appliedProfitMargin ??
          (isSuratCity(editCity || editingOrder.shippingCity) ? 25 : 40)
      )
    : isSuratCity(editCity)
    ? 25
    : 40;

  const isEditingOnlineOrder = Boolean(
    editingOrder &&
      !['whatsapp', 'phone', 'direct', 'instagram', 'manual'].includes(
        String(editingOrder.orderSource || 'online').toLowerCase()
      )
  );

  const getDefaultPriceForOrderMargin = (cost: number, weightGrams: number, fallbackSellingPrice: number) => {
    if (editActiveMargin === 25) {
      return calculateDynamicSellingPrice(cost, 25, weightGrams);
    }
    return fallbackSellingPrice || calculateDynamicSellingPrice(cost, 40, weightGrams);
  };

  const handleEditProductSelect = (prodId: string) => {
    setEditPickerProductId(prodId);
    const prod = catalogProducts.find(p => p.id === prodId);
    if (!prod) {
      setEditPickerVariantId('');
      setEditPickerUnitPrice('');
      return;
    }
    if (prod.weightVariants && prod.weightVariants.length > 0) {
      const firstVar = prod.weightVariants[0];
      setEditPickerVariantId(firstVar.id);
      const cost = getVariantBaseCost(firstVar);
      const wGrams = parseWeightGrams(firstVar.weightLabel) || 1000;
      setEditPickerUnitPrice(
        String(getDefaultPriceForOrderMargin(cost, wGrams, Number(firstVar.sellingPrice || prod.price)))
      );
    } else {
      setEditPickerVariantId('');
      const cost = getProductBaseCost(prod);
      const wGrams = parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000);
      setEditPickerUnitPrice(String(getDefaultPriceForOrderMargin(cost, wGrams, Number(prod.price))));
    }
  };

  const handleEditVariantSelect = (varId: string) => {
    setEditPickerVariantId(varId);
    const prod = catalogProducts.find(p => p.id === editPickerProductId);
    if (!prod) return;
    if (varId === 'custom') {
      const g = Math.max(1, Number(editPickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
      setEditPickerCustomGrams(String(g));
      const calc = calculateCustomWeightPrice(prod, g);
      setEditPickerUnitPrice(String(getDefaultPriceForOrderMargin(calc.baseCost, g, calc.unitPrice)));
      return;
    }
    const variant = prod.weightVariants?.find((v: any) => v.id === varId);
    if (variant) {
      const cost = getVariantBaseCost(variant);
      const wGrams = parseWeightGrams(variant.weightLabel) || 1000;
      setEditPickerUnitPrice(
        String(getDefaultPriceForOrderMargin(cost, wGrams, Number(variant.sellingPrice || prod.price)))
      );
    } else {
      setEditPickerUnitPrice(String(prod.price));
    }
  };

  const handleEditCustomGramsChange = (gramsStr: string) => {
    setEditPickerCustomGrams(gramsStr);
    const prod = catalogProducts.find(p => p.id === editPickerProductId);
    if (!prod) return;
    const g = Number(gramsStr);
    if (g > 0) {
      const calc = calculateCustomWeightPrice(prod, g);
      setEditPickerUnitPrice(String(getDefaultPriceForOrderMargin(calc.baseCost, g, calc.unitPrice)));
    }
  };

  const startReplaceEditItem = (index: number) => {
    const existing = editOrderItems[index];
    if (!existing) return;
    setEditReplacingIndex(index);
    setEditPickerProductId('');
    setEditPickerVariantId('');
    setEditPickerCustomGrams('350');
    setEditPickerQuantity(existing.quantity || 1);
    setEditPickerUnitPrice('');
  };

  const handleEditAddItem = () => {
    const prod = catalogProducts.find(p => p.id === editPickerProductId);
    if (!prod) return;

    let variantId: string | undefined = undefined;
    let weightLabel: string | undefined = undefined;
    let unitPrice = Number(editPickerUnitPrice);

    if (editPickerVariantId === 'custom') {
      const g = Math.max(1, Number(editPickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
      const calc = calculateCustomWeightPrice(prod, g);
      weightLabel = calc.weightLabel;
      variantId = undefined;
      if (!unitPrice || unitPrice <= 0) {
        unitPrice = getDefaultPriceForOrderMargin(calc.baseCost, g, calc.unitPrice);
      }
    } else {
      const variant = prod.weightVariants?.find(v => v.id === editPickerVariantId);
      variantId = variant?.id;
      weightLabel = variant?.weightLabel || (prod.unit ? `1 ${prod.unit}` : undefined);
      if (!unitPrice || unitPrice <= 0) {
        const cost = variant ? getVariantBaseCost(variant) : getProductBaseCost(prod);
        const wGrams = variant
          ? parseWeightGrams(variant.weightLabel) || 1000
          : parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000);
        unitPrice = getDefaultPriceForOrderMargin(cost, wGrams, Number(variant?.sellingPrice || prod.price));
      }
    }

    const qty = Math.max(0.1, Number(editPickerQuantity) || 1);
    const lineSubtotal = Math.round(unitPrice * qty);
    const newItem = {
      productId: prod.id,
      productName: prod.name,
      variantId,
      weightLabel,
      unitPrice,
      quantity: qty,
      subtotal: lineSubtotal,
    };

    if (editReplacingIndex !== null && editReplacingIndex >= 0 && editReplacingIndex < editOrderItems.length) {
      setEditOrderItems(prev => prev.map((it, i) => (i === editReplacingIndex ? newItem : it)));
      setEditReplacingIndex(null);
    } else {
      setEditOrderItems(prev => [...prev, newItem]);
    }

    setEditPickerProductId('');
    setEditPickerVariantId('');
    setEditPickerCustomGrams('350');
    setEditPickerQuantity(1);
    setEditPickerUnitPrice('');
  };

  const handleEditRemoveItem = (index: number) => {
    setEditOrderItems(prev => prev.filter((_, i) => i !== index));
    setEditReplacingIndex(prev => {
      if (prev === null) return null;
      if (prev === index) return null;
      return prev > index ? prev - 1 : prev;
    });
  };

  const handleEditUpdateItemPrice = (index: number, newPrice: number) => {
    setEditOrderItems(prev => {
      const next = [...prev];
      if (next[index]) {
        const p = Math.max(0, newPrice);
        next[index] = {
          ...next[index],
          unitPrice: p,
          subtotal: Math.round(p * next[index].quantity),
        };
      }
      return next;
    });
  };

  const handleEditUpdateItemQty = (index: number, newQty: number) => {
    setEditOrderItems(prev => {
      const next = [...prev];
      if (next[index]) {
        const q = Math.max(0.1, newQty);
        next[index] = {
          ...next[index],
          quantity: q,
          subtotal: Math.round(next[index].unitPrice * q),
        };
      }
      return next;
    });
  };

  const handleEditProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingEditProof(true);
    try {
      const fd = new FormData();
      fd.append('paymentProof', file);
      const res = await apiUpload<{ paymentScreenshotUrl: string }>(
        '/api/admin/orders/upload-payment-proof',
        fd
      );
      setEditPaymentScreenshotUrl(res.paymentScreenshotUrl);
      setToast({ type: 'ok', text: 'Payment receipt uploaded.' });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof Error ? err.message : 'Failed to upload payment proof.' });
    } finally {
      setUploadingEditProof(false);
    }
  };

  const handleSaveEditManualOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder) return;
    if (!editCustomerName.trim() || !editCustomerPhone.trim()) {
      setToast({ type: 'err', text: 'Customer name and phone number are required.' });
      return;
    }
    if (!editDeliveryAddress.trim() || !editCity.trim() || !editState.trim() || !editPincode.trim()) {
      setToast({ type: 'err', text: 'Please complete delivery address, city, state, and pincode.' });
      return;
    }
    if (editOrderItems.length === 0) {
      setToast({ type: 'err', text: 'At least one catalog product is required.' });
      return;
    }

    let resolvedEditLossAmount = 0;
    let resolvedEditLossNotes = '';
    if (editHasLossData) {
      const parsedLoss = Number(editLossAmount);
      if (editLossAmount.trim() === '' || !Number.isFinite(parsedLoss) || parsedLoss <= 0) {
        setToast({
          type: 'err',
          text: 'Please enter a valid positive Loss Amount (INR) or uncheck Add Loss Data.',
        });
        return;
      }
      if (!editLossNotes.trim()) {
        setToast({
          type: 'err',
          text: 'Please enter Loss Notes explaining why this loss is recorded in P&L.',
        });
        return;
      }
      resolvedEditLossAmount = Math.round(parsedLoss * 100) / 100;
      resolvedEditLossNotes = editLossNotes.trim();
    }

    setSubmittingEdit(true);
    try {
      const payload = {
        customerName: editCustomerName.trim(),
        customerPhone: editCustomerPhone.trim(),
        customerEmail: editCustomerEmail.trim(),
        deliveryAddress: editDeliveryAddress.trim(),
        city: editCity.trim(),
        state: editState.trim(),
        pincode: editPincode.trim(),
        items: editOrderItems.map(it => ({
          productId: it.productId,
          variantId: it.variantId || null,
          weightLabel: it.weightLabel || null,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
        })),
        paymentMethod: editPaymentMethod === 'keep' ? undefined : editPaymentMethod,
        paymentStatus: editPaymentStatus,
        sendPaymentEmail: editPaymentStatus !== 'paid' && editSendPaymentEmail && Boolean(editCustomerEmail.trim()),
        paymentReference: editPaymentReference.trim(),
        paymentScreenshotUrl: editPaymentScreenshotUrl.trim(),
        shippingCharge: editDraftShipping,
        discountAmount: editDraftDiscount,
        pnlLossAmount: resolvedEditLossAmount,
        pnlLossNotes: resolvedEditLossNotes,
        internalNotes: editInternalNotes.trim(),
      };

      const res = await apiRequest<{ ok: boolean; message: string; order: PersistedOrder; paymentReminderSent?: boolean }>(
        `/api/admin/orders/${encodeURIComponent(editingOrder.orderNumber)}/edit`,
        {
          method: 'PUT',
          body: payload,
        }
      );

      setToast({ type: 'ok', text: res.message || 'Order bill & inventory updated successfully.' });
      setSelectedOrder(res.order);
      setEditModalOpen(false);
      setEditReplacingIndex(null);
      await Promise.all([loadOrders(), refreshCatalogProducts()]);
    } catch (err) {
      setToast({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update manual order.' });
    } finally {
      setSubmittingEdit(false);
    }
  };

  const loadOrders = async (
    overrideStatus?: string,
    overrideFilters?: AdminOrdersFilterState,
    targetPage = page
  ) => {
    const f = overrideFilters || appliedFilters;
    const effectiveStatus = overrideStatus !== undefined ? overrideStatus : f.status;
    setLoading(true);
    setFetchError('');
    try {
      const qs = new URLSearchParams({
        status: effectiveStatus,
        page: String(targetPage),
        limit: String(perPage),
        sortBy: f.sortBy || 'newest',
      });
      if (f.fulfillmentSource !== 'all') qs.set('fulfillmentSource', f.fulfillmentSource);
      if (f.paymentStatus !== 'all') qs.set('paymentStatus', f.paymentStatus);
      if (f.datePreset !== 'all') qs.set('datePreset', f.datePreset);
      if (f.dateFrom) qs.set('dateFrom', f.dateFrom);
      if (f.dateTo) qs.set('dateTo', f.dateTo);
      if (f.courier !== 'all') qs.set('courier', f.courier);
      if (f.locationType !== 'all') qs.set('locationType', f.locationType);
      if (f.locationQuery.trim()) qs.set('locationQuery', f.locationQuery.trim());
      if (f.customerType !== 'all') qs.set('customerType', f.customerType);
      if (f.q.trim()) qs.set('q', f.q.trim());

      const res = await apiRequest<{
        orders: PersistedOrder[];
        pagination?: { page: number; limit: number; total: number; totalPages: number };
        analytics?: AdminOrdersAnalytics;
      }>(`/api/admin/orders?${qs.toString()}`);

      setOrders(res.orders || []);
      if (res.pagination) setPagination(res.pagination);
      if (res.analytics) setAnalytics(res.analytics);

      if (selectedOrder) {
        const refreshed = (res.orders || []).find(o => o.id === selectedOrder.id);
        if (refreshed) {
          setSelectedOrder(refreshed);
          setInternalNotesDraft((refreshed as any).internalNotes || '');
          apiRequest<{ order: PersistedOrder }>(
            `/api/admin/orders/${encodeURIComponent(refreshed.orderNumber)}`
          )
            .then(detail => {
              if (detail.order) {
                setSelectedOrder((prev: any) =>
                  prev && prev.orderNumber === detail.order.orderNumber ? detail.order : prev
                );
              }
            })
            .catch(() => { });
        }
      }
    } catch (err) {
      setFetchError(err instanceof ApiError ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders(appliedFilters.status, appliedFilters, page);
  }, [appliedFilters, page]);

  // Debounce live search & location typing without interrupting dropdown Apply workflow
  const searchDebounceMountRef = useRef(true);
  useEffect(() => {
    if (searchDebounceMountRef.current) {
      searchDebounceMountRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setAppliedFilters(prev => {
        if (prev.q === draftFilters.q && prev.locationQuery === draftFilters.locationQuery) {
          return prev;
        }
        return {
          ...prev,
          q: draftFilters.q,
          locationQuery: draftFilters.locationQuery,
        };
      });
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draftFilters.q, draftFilters.locationQuery]);

  const applyFilterState = (next: AdminOrdersFilterState) => {
    setDraftFilters(next);
    setAppliedFilters(next);
    setPage(1);
    setSelectedOrderNumbers([]);
  };

  const handleRefreshSingleOrderTracking = async (orderNumber: string) => {
    setRefreshingTracking(true);
    try {
      const res = await apiRequest<{ order: PersistedOrder }>(
        `/api/admin/orders/${encodeURIComponent(orderNumber)}`
      );
      if (res.order) {
        setOrders(prev => prev.map(o => (o.orderNumber === orderNumber ? res.order : o)));
        if (selectedOrder?.orderNumber === orderNumber) {
          setSelectedOrder(res.order);
        }
      }
      setToast({
        type: 'ok',
        text: res.order?.shipment
          ? `Latest stored tracking synced for #${orderNumber} (${res.order.shipment.courierPartner}: ${res.order.shipment.trackingNumber}).`
          : `Refreshed #${orderNumber}. No courier AWB assigned yet.`,
      });
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to refresh tracking details.',
      });
    } finally {
      setRefreshingTracking(false);
    }
  };

  const handleExportOrdersCsv = async (onlySelected = false) => {
    setExportingCsv(true);
    try {
      const csrf = getCsrfToken();
      const res = await fetch(toApiUrl('/api/admin/orders/export'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Portal-Scope': getPortalScope(),
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        },
        body: JSON.stringify({
          orderNumbers: onlySelected ? selectedOrderNumbers : [],
          filters: appliedFilters,
        }),
      });
      if (!res.ok) {
        throw new Error('Export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = onlySelected ? 'seth-and-sons-selected-orders.csv' : 'seth-and-sons-orders.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setToast({
        type: 'ok',
        text: onlySelected
          ? `Exported ${selectedOrderNumbers.length} selected order(s) to CSV.`
          : `Exported ${pagination.total || orders.length} filtered order(s) to CSV.`,
      });
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to export orders CSV.',
      });
    } finally {
      setExportingCsv(false);
    }
  };

  const handleBulkStatusConfirm = async () => {
    if (selectedOrderNumbers.length === 0) return;
    setBulkSubmitting(true);
    try {
      const res = await apiRequest<{ message: string; updatedCount: number; skippedCount: number }>(
        '/api/admin/orders/bulk-status',
        {
          method: 'POST',
          body: {
            orderNumbers: selectedOrderNumbers,
            targetStatus: bulkStatusTarget,
          },
        }
      );
      setBulkConfirmOpen(false);
      setToast({ type: 'ok', text: res.message });
      setSelectedOrderNumbers([]);
      await loadOrders();
    } catch (err) {
      setBulkConfirmOpen(false);
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Bulk status update failed.',
      });
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handlePrintSelectedShipping = () => {
    const selectedRows = orders.filter(o => selectedOrderNumbers.includes(o.orderNumber));
    if (selectedRows.length === 0) return;
    const win = window.open('', '_blank', 'noopener,noreferrer,width=900,height=700');
    if (!win) {
      window.print();
      return;
    }
    const escHtml = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const rowsHtml = selectedRows
      .map(
        o => `
        <div style="border:1px solid #d8d1c3;border-radius:10px;padding:12px;margin-bottom:12px;page-break-inside:avoid;">
          <div style="display:flex;justify-content:space-between;font-weight:700;color:#183D32;margin-bottom:6px;">
            <span>#${escHtml(o.orderNumber)} (${escHtml(o.fulfillmentSource || 'SURAT')})</span>
            <span>${escHtml(o.shipment?.courierPartner || 'Courier Pending')} ${o.shipment?.trackingNumber ? `· ${escHtml(o.shipment.trackingNumber)}` : ''}</span>
          </div>
          <div><strong>Recipient:</strong> ${escHtml(o.deliveryAddressObj?.fullName || o.customerObj?.name)} (${escHtml(o.deliveryAddressObj?.mobileNumber || o.customerObj?.phone)})</div>
          <div><strong>Address:</strong> ${escHtml(o.deliveryAddressObj?.deliveryAddress)}, ${escHtml(o.deliveryAddressObj?.city)}, ${escHtml(o.deliveryAddressObj?.state)} - ${escHtml(o.deliveryAddressObj?.pincode)}</div>
          <div style="margin-top:4px;font-size:12px;color:#555;"><strong>Items:</strong> ${escHtml((o.items || []).map(i => `${i.productName} x${i.quantity}${i.weightLabel ? ` (${i.weightLabel})` : ''}`).join(', '))}</div>
        </div>`
      )
      .join('');
    win.document.write(
      `<!doctype html><html><head><title>Shipping Manifest</title><style>body{font-family:system-ui,sans-serif;padding:24px;color:#252923;font-size:13px;}h1{color:#183D32;margin:0 0 12px;}</style></head><body><h1>Seth And Sons DryFruits — Shipping Details (${selectedRows.length})</h1>${rowsHtml}<script>window.print();</script></body></html>`
    );
    win.document.close();
  };

  const selectOrder = (ord: any) => {
    setSelectedOrder(ord);
    setInternalNotesDraft(ord.internalNotes || '');
    apiRequest<{ order: PersistedOrder }>(
      `/api/admin/orders/${encodeURIComponent(ord.orderNumber)}`
    )
      .then(res => {
        if (res.order) {
          setSelectedOrder((prev: any) =>
            prev && prev.orderNumber === res.order.orderNumber ? res.order : prev
          );
        }
      })
      .catch(() => { });
  };

  const openCreatePoModal = async (ord: PersistedOrder) => {
    setToast(null);
    let detailedOrder = ord;
    try {
      const [ordRes, supRes] = await Promise.all([
        apiRequest<{ order: PersistedOrder }>(`/api/admin/orders/${encodeURIComponent(ord.orderNumber)}`),
        apiRequest<{ suppliers: any[] }>('/api/admin/suppliers'),
      ]);
      if (ordRes.order) {
        detailedOrder = ordRes.order;
        setSelectedOrder(ordRes.order);
      }
      const activeSuppliers = (supRes.suppliers || []).filter((s: any) => s.active !== false);
      setPoSuppliers(activeSuppliers);
      setPoSupplierId(activeSuppliers[0]?.id || '');
    } catch {
      // fallback to existing order snapshot
    }

    const pendingItems = (detailedOrder.items || []).filter(
      (it: any) => it.allocationStatus === 'PENDING_PROCUREMENT'
    );
    const grouped = new Map<
      string,
      {
        productId: string;
        productName: string;
        unit: string;
        orderedQty: number;
        currentStock: number;
        purchasePrice: number;
        gstRate: number;
      }
    >();
    for (const pi of pendingItems) {
      const pid = String(pi.productId);
      const reqWt = Number((pi as any).stockQuantity ?? pi.quantity ?? 1);
      const cur = grouped.get(pid);
      if (cur) {
        cur.orderedQty = Number((cur.orderedQty + reqWt).toFixed(3));
      } else {
        grouped.set(pid, {
          productId: pid,
          productName: pi.productName,
          unit: pi.unit || 'kg',
          orderedQty: reqWt,
          currentStock: Number((pi as any).currentSuratStock ?? 0),
          purchasePrice: Math.max(1, Number((pi as any).catalogPurchasePrice ?? (pi as any).purchasePrice ?? 500)),
          gstRate: Number((pi as any).gstRate ?? 5),
        });
      }
    }

    const draftItems = Array.from(grouped.values()).map(g => ({
      ...g,
      quantity: Math.max(0.01, Number((g.orderedQty - Math.max(0, g.currentStock) > 0 ? g.orderedQty - Math.max(0, g.currentStock) : g.orderedQty).toFixed(3))),
    }));

    setPoItemsDraft(draftItems);
    setPoDate(new Date().toISOString().slice(0, 10));
    setPoReceiveImmediately(true);
    setPoPaymentStatus('pending');
    setPoNotes(`Purchase request for Surat On-Demand Order #${detailedOrder.orderNumber}`);
    setPoModalOrder(detailedOrder);
  };

  const handleCreateOrderPoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poModalOrder) return;
    if (!poSupplierId) {
      setToast({ type: 'err', text: 'Please select a supplier for the Purchase Request.' });
      return;
    }
    if (poItemsDraft.length === 0 || poItemsDraft.some(it => it.quantity <= 0 || it.purchasePrice <= 0)) {
      setToast({ type: 'err', text: 'Please enter valid positive quantity and cost for each item.' });
      return;
    }
    setSubmittingPo(true);
    setToast(null);
    try {
      const poRes = await apiRequest<{ message: string; id: string; purchaseNumber: string }>(
        '/api/admin/purchases',
        {
          method: 'POST',
          body: {
            supplierId: poSupplierId,
            inventoryType: 'SURAT',
            relatedOrderNumber: poModalOrder.orderNumber,
            purchaseDate: poDate,
            additionalExpenses: 0,
            paidAmount: 0,
            paymentStatus: poPaymentStatus,
            receiveImmediately: poReceiveImmediately,
            notes: poNotes,
            items: poItemsDraft.map(it => ({
              productId: it.productId,
              quantity: Number(it.quantity),
              purchasePrice: Number(it.purchasePrice),
              gstRate: Number(it.gstRate || 5),
            })),
          },
        }
      );
      const targetOrdNum = poModalOrder.orderNumber;
      setPoModalOrder(null);
      setToast({
        type: 'ok',
        text: `${poRes.message} ${
          poReceiveImmediately
            ? 'Stock added to Surat Inventory — click "Allocate Product Quantity to Order" now.'
            : 'Receive the PO in Purchases when stock arrives to allocate.'
        }`,
      });
      await loadOrders();
      await refreshCatalogProducts();
      const refreshedDetail = await apiRequest<{ order: PersistedOrder }>(
        `/api/admin/orders/${encodeURIComponent(targetOrdNum)}`
      );
      if (refreshedDetail.order) {
        setSelectedOrder(refreshedDetail.order);
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to create purchase order.',
      });
    } finally {
      setSubmittingPo(false);
    }
  };

  const handleAllocateOrderStock = async (orderNumber: string) => {
    setAllocatingOrderNumber(orderNumber);
    setToast(null);
    try {
      const res = await apiRequest<{ message: string; order: PersistedOrder }>(
        `/api/admin/orders/${encodeURIComponent(orderNumber)}/allocate-stock`,
        { method: 'POST', body: {} }
      );
      setToast({ type: 'ok', text: res.message });
      if (res.order) {
        setSelectedOrder(res.order);
      }
      await loadOrders();
      await refreshCatalogProducts();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to allocate stock to order.',
      });
    } finally {
      setAllocatingOrderNumber(null);
    }
  };

  const handleConfirmOrder = async (orderNumber: string) => {
    setToast(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/orders/${encodeURIComponent(orderNumber)}/confirm`,
        { method: 'POST', body: {} }
      );
      setToast({ type: 'ok', text: res.message });
      await loadOrders();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Failed to confirm order.' });
    }
  };

  const handleStatusUpdate = async (orderNumber: string, status: string, notes = '') => {
    setToast(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/orders/${encodeURIComponent(orderNumber)}/status`,
        { method: 'POST', body: { status, notes } }
      );
      setToast({ type: 'ok', text: res.message });
      await loadOrders();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Status update failed.' });
    }
  };

  const handlePaymentStatusUpdate = async (orderNumber: string, paymentStatus: string) => {
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/orders/${encodeURIComponent(orderNumber)}/payment-status`,
        { method: 'PUT', body: { paymentStatus } }
      );
      setToast({ type: 'ok', text: res.message });
      await loadOrders();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Payment status update failed.' });
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedOrder) return;
    try {
      await apiRequest(`/api/admin/orders/${encodeURIComponent(selectedOrder.orderNumber)}/notes`, {
        method: 'PUT',
        body: { internalNotes: internalNotesDraft },
      });
      setToast({ type: 'ok', text: 'Internal order notes saved.' });
      await loadOrders();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to save internal notes.',
      });
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnModalOrder) return;
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/orders/${encodeURIComponent(returnModalOrder.orderNumber)}/return`,
        { method: 'POST', body: { reason: returnReason } }
      );
      setReturnModalOrder(null);
      setReturnReason('');
      setToast({ type: 'ok', text: res.message });
      await loadOrders();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Order return processing failed.',
      });
    }
  };

  const openDispatchModal = (ord: PersistedOrder, editMode = false) => {
    setDispatchModalOrder(ord);
    setIsEditingShipment(editMode);
    if (editMode && ord.shipment) {
      const isKnown = COURIER_PARTNERS.includes(ord.shipment.courierPartner);
      setCourierPartner(isKnown ? ord.shipment.courierPartner : 'Other');
      setCustomCourier(isKnown ? '' : ord.shipment.courierPartner);
      setTrackingNumber(ord.shipment.trackingNumber);
      setTrackingUrl(ord.shipment.trackingUrl || '');
      setDispatchDate(ord.shipment.dispatchDate.slice(0, 10));
      setEstimatedDeliveryDate(
        ord.shipment.estimatedDeliveryDate ? ord.shipment.estimatedDeliveryDate.slice(0, 10) : ''
      );
      setShipmentNotes(ord.shipment.shipmentNotes || '');
    } else {
      setCourierPartner('Blue Dart');
      setCustomCourier('');
      setTrackingNumber('');
      setTrackingUrl('');
      setDispatchDate(new Date().toISOString().slice(0, 10));
      setEstimatedDeliveryDate('');
      setShipmentNotes('');
    }
  };

  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchModalOrder) return;
    setToast(null);
    const finalCourier = courierPartner === 'Other' ? customCourier.trim() : courierPartner;
    if (!finalCourier) {
      setToast({ type: 'err', text: 'Please enter the courier partner name.' });
      return;
    }

    setSubmittingDispatch(true);
    try {
      const endpoint = isEditingShipment
        ? `/api/admin/orders/${encodeURIComponent(dispatchModalOrder.orderNumber)}/shipment`
        : `/api/admin/orders/${encodeURIComponent(dispatchModalOrder.orderNumber)}/dispatch`;

      const res = await apiRequest<{
        message: string;
        emailDeliveryLog?: { status?: string; previewUrl?: string | null } | null;
      }>(endpoint, {
        method: isEditingShipment ? 'PUT' : 'POST',
        body: {
          courierPartner: finalCourier,
          trackingNumber: trackingNumber.trim(),
          trackingUrl: trackingUrl.trim(),
          dispatchDate,
          estimatedDeliveryDate: estimatedDeliveryDate.trim(),
          shipmentNotes: shipmentNotes.trim(),
          notifyCustomer: isEditingShipment ? notifyCustomerOnEdit : true,
        },
      });

      const emailBadge = res.emailDeliveryLog?.status
        ? ` Email status: ${res.emailDeliveryLog.status.toUpperCase()}.`
        : '';
      setToast({
        type: 'ok',
        text: `${res.message}${emailBadge}`,
        link: res.emailDeliveryLog?.previewUrl
          ? { label: 'Preview Sent Email', href: res.emailDeliveryLog.previewUrl }
          : undefined,
      });
      setDispatchModalOrder(null);
      await loadOrders();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Dispatch update failed.' });
    } finally {
      setSubmittingDispatch(false);
    }
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundModalOrder) return;
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/orders/${encodeURIComponent(refundModalOrder.orderNumber)}/refund`,
        {
          method: 'POST',
          body: {
            verified: refundVerified,
            refundAmount: Number(refundAmount),
            refundReferenceId: refundRef.trim(),
            paymentMethod: refundMethod.trim(),
            refundBankEta: refundBankEta.trim(),
          },
        }
      );
      setToast({ type: 'ok', text: res.message });
      setRefundModalOrder(null);
      await loadOrders();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : 'Refund processing failed.' });
    }
  };

  const unpaidOrders = orders.filter(
    o => o.paymentStatus !== 'paid' && o.paymentStatus !== 'refunded' && !['cancelled', 'returned'].includes(o.status)
  );

  const unpaidCustomerGroups = (() => {
    const map = new Map<
      string,
      {
        customerKey: string;
        customerName: string;
        customerEmail: string;
        customerPhone: string;
        orders: typeof unpaidOrders;
        totalPendingAmount: number;
      }
    >();
    for (const ord of unpaidOrders) {
      const email = String(ord.customerObj?.email || ord.deliveryAddressObj?.email || '')
        .trim()
        .toLowerCase();
      const name = String(ord.customerObj?.name || ord.deliveryAddressObj?.fullName || 'Guest').trim();
      const phone = String(
        ord.customerObj?.phone ||
        ord.deliveryAddressObj?.mobileNumber ||
        ord.deliveryAddressObj?.whatsappNumber ||
        ''
      ).trim();
      const key = email
        ? `email:${email}`
        : ord.customerId
          ? `id:${ord.customerId}`
          : `order:${ord.orderNumber}`;
      const existing = map.get(key);
      if (existing) {
        existing.orders.push(ord);
        existing.totalPendingAmount += Number(ord.totalAmount || 0);
        if (!existing.customerPhone && phone) existing.customerPhone = phone;
      } else {
        map.set(key, {
          customerKey: key,
          customerName: name,
          customerEmail: email,
          customerPhone: phone,
          orders: [ord],
          totalPendingAmount: Number(ord.totalAmount || 0),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalPendingAmount - a.totalPendingAmount);
  })();

  const loadPaymentInstructions = async () => {
    try {
      const res = await apiRequest<{ instructions: DirectPaymentInstructionsConfig }>(
        '/api/admin/payment-instructions'
      );
      if (res.instructions) {
        setPaymentInstructions(res.instructions);
      }
    } catch {
      // Keep default instructions on transient fetch failure
    }
  };

  const handleSavePaymentInstructions = async (
    nextCfg: DirectPaymentInstructionsConfig = paymentInstructions,
    successMsg = 'Direct Payment Instructions updated.'
  ) => {
    setSavingPaymentInstructions(true);
    try {
      const res = await apiRequest<{ instructions: DirectPaymentInstructionsConfig; message?: string }>(
        '/api/admin/payment-instructions',
        {
          method: 'PUT',
          body: { ...nextCfg, deleted: false },
        }
      );
      setPaymentInstructions(res.instructions);
      setEditingPaymentInstructions(false);
      setToast({ type: 'ok', text: successMsg || res.message || 'Direct Payment Instructions updated.' });
      if (reminderPreviewModal?.open) {
        void handlePreviewOrderReminder(reminderPreviewModal.orderNumbers, {
          customerKey: reminderPreviewModal.customerKey,
          overrideInstructions: res.instructions,
        });
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to update payment instructions.',
      });
    } finally {
      setSavingPaymentInstructions(false);
    }
  };

  const handleDeletePaymentInstructions = async () => {
    setSavingPaymentInstructions(true);
    try {
      const res = await apiRequest<{ instructions: DirectPaymentInstructionsConfig; message?: string }>(
        '/api/admin/payment-instructions',
        { method: 'DELETE' }
      );
      setPaymentInstructions(res.instructions);
      setEditingPaymentInstructions(false);
      setToast({
        type: 'ok',
        text: res.message || 'Direct Payment Instructions deleted and hidden from customer emails.',
      });
      if (reminderPreviewModal?.open) {
        void handlePreviewOrderReminder(reminderPreviewModal.orderNumbers, {
          customerKey: reminderPreviewModal.customerKey,
          overrideInstructions: res.instructions,
        });
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to delete payment instructions.',
      });
    } finally {
      setSavingPaymentInstructions(false);
    }
  };

  const handlePreviewOrderReminder = async (
    target: string | string[],
    options?: {
      customerKey?: string;
      overrideInstructions?: Partial<DirectPaymentInstructionsConfig>;
    }
  ) => {
    const orderNumbers = Array.isArray(target) ? target : [target];
    if (orderNumbers.length === 0) return;
    setReminderPreviewLoading(true);
    try {
      const custOverride = options?.customerKey
        ? customerInstructionOverrides[options.customerKey]
        : undefined;
      const effectiveOverride = options?.overrideInstructions
        ? { ...paymentInstructions, ...(custOverride || {}), ...options.overrideInstructions }
        : custOverride
          ? { ...paymentInstructions, ...custOverride }
          : paymentInstructions;

      const res = await apiRequest<{
        html: string;
        subject: string;
        customerKey?: string;
        customerName: string;
        customerEmail: string;
        totalStr: string;
        orderNumber: string;
        orderNumbers: string[];
        orderCount: number;
        itemsCount: number;
        date: string;
        directPaymentInstructionsUsed?: DirectPaymentInstructionsConfig;
      }>('/api/admin/orders/preview-payment-reminder', {
        method: 'POST',
        body: {
          orderNumbers,
          directPaymentInstructions: effectiveOverride,
        },
      });
      setReminderPreviewModal({
        open: true,
        customerKey: options?.customerKey || res.customerKey,
        ...res,
      });
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to generate payment reminder preview.',
      });
    } finally {
      setReminderPreviewLoading(false);
    }
  };

  const handleSendSingleOrderReminder = async (orderNumber: string) => {
    setSendingReminders(true);
    try {
      const res = await apiRequest<{ message: string; recipient: string }>(
        `/api/admin/orders/${encodeURIComponent(orderNumber)}/send-payment-reminder`,
        {
          method: 'POST',
          body: { directPaymentInstructions: paymentInstructions },
        }
      );
      setToast({ type: 'ok', text: res.message || 'Payment request email sent successfully.' });
      if (reminderPreviewModal) {
        setReminderPreviewModal(null);
      }
      await loadOrders(statusFilter);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to send payment request reminder.',
      });
    } finally {
      setSendingReminders(false);
    }
  };

  const handleDispatchPreviewedReminder = async () => {
    if (!reminderPreviewModal) return;
    setSendingReminders(true);
    try {
      const res = await apiRequest<{ message: string; dispatchedCount: number }>(
        '/api/admin/orders/send-payment-reminders',
        {
          method: 'POST',
          body: {
            orderNumbers: reminderPreviewModal.orderNumbers,
            directPaymentInstructions:
              reminderPreviewModal.directPaymentInstructionsUsed || paymentInstructions,
          },
        }
      );
      setToast({
        type: 'ok',
        text:
          res.message ||
          `Consolidated payment request sent to ${reminderPreviewModal.customerName}.`,
      });
      setReminderPreviewModal(null);
      await loadOrders(statusFilter);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to send payment request reminder.',
      });
    } finally {
      setSendingReminders(false);
    }
  };

  const handleSendBatchOrderReminders = async () => {
    if (selectedReminderOrderNumbers.length === 0) {
      setToast({ type: 'err', text: 'Please select at least one unpaid order to send reminders.' });
      return;
    }
    setSendingReminders(true);
    try {
      const res = await apiRequest<{
        message: string;
        dispatchedCount: number;
        customerCount?: number;
        orderCount?: number;
      }>('/api/admin/orders/send-payment-reminders', {
        method: 'POST',
        body: {
          orderNumbers: selectedReminderOrderNumbers,
          directPaymentInstructions: paymentInstructions,
          customerOverrides: Object.entries(customerInstructionOverrides).map(
            ([customerKey, instructions]) => ({
              customerKey,
              instructions,
            })
          ),
        },
      });
      setToast({
        type: 'ok',
        text: res.message || `Dispatched consolidated email(s) to ${res.dispatchedCount} customer(s).`,
      });
      setRemindersModalOpen(false);
      await loadOrders(statusFilter);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to dispatch payment reminders.',
      });
    } finally {
      setSendingReminders(false);
    }
  };

  const handleRemoveAppliedFilterKey = (key: keyof AdminOrdersFilterState) => {
    const next: AdminOrdersFilterState = { ...appliedFilters };
    if (key === 'dateFrom' || key === 'dateTo') {
      next.dateFrom = '';
      next.dateTo = '';
      if (next.datePreset === 'custom') next.datePreset = 'all';
    } else if (key === 'locationQuery') {
      next.locationQuery = '';
    } else if (key === 'q') {
      next.q = '';
    } else if (key === 'sortBy') {
      next.sortBy = 'newest';
    } else {
      (next as any)[key] = 'all';
    }
    applyFilterState(next);
  };

  const visibleOrderNumbers = orders.map(o => o.orderNumber);
  const allVisibleSelected =
    visibleOrderNumbers.length > 0 &&
    visibleOrderNumbers.every(num => selectedOrderNumbers.includes(num));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedOrderNumbers(prev => prev.filter(n => !visibleOrderNumbers.includes(n)));
    } else {
      setSelectedOrderNumbers(prev => Array.from(new Set([...prev, ...visibleOrderNumbers])));
    }
  };

  const toggleSelectOrder = (orderNumber: string) => {
    setSelectedOrderNumbers(prev =>
      prev.includes(orderNumber)
        ? prev.filter(n => n !== orderNumber)
        : [...prev, orderNumber]
    );
  };

  const handleBulkDownloadInvoices = () => {
    selectedOrderNumbers.slice(0, 10).forEach((ordNum, idx) => {
      window.setTimeout(() => {
        const a = document.createElement('a');
        a.href = toApiUrl(`/api/admin/orders/${encodeURIComponent(ordNum)}/invoice.pdf`);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.download = `Invoice-${ordNum}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, idx * 200);
    });
    if (selectedOrderNumbers.length > 10) {
      setToast({
        type: 'ok',
        text: 'Initiated invoice downloads for the first 10 selected orders.',
      });
    }
  };

  const startIndex = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endIndex = Math.min(pagination.total, pagination.page * pagination.limit);

  return (
    <AdminLayout
      title="Order Management & Courier Dispatch"
      subtitle="Consolidated luxury command center across Surat and Non-Surat fulfillment — verify payments, assign couriers, track shipments, and manage bulk operations."
    >
      <div className="space-y-5" onClick={() => openRowMenuId && setOpenRowMenuId(null)}>
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* Top Header Quick Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-xs text-[#6F746C]">
            Showing <span className="font-semibold text-[#183D32]">{startIndex}–{endIndex}</span> of{' '}
            <span className="font-semibold text-[#183D32]">{pagination.total}</span> orders
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {unpaidOrders.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedReminderOrderNumbers(unpaidOrders.map(o => o.orderNumber));
                  setEditingPaymentInstructions(false);
                  setEditingCustomerInstructionKey(null);
                  void loadPaymentInstructions();
                  setRemindersModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#8F6C2B] hover:bg-[#735520] text-white cursor-pointer shadow-xs transition-all"
                title="Send Consolidated Payment Request Emails with Items & Quantity Breakdown"
              >
                <CreditCard className="w-3.5 h-3.5 text-[#E9E4D9]" />
                <span>
                  Payment Requests ({unpaidCustomerGroups.length}{' '}
                  {unpaidCustomerGroups.length === 1 ? 'Customer' : 'Customers'})
                </span>
              </button>
            )}
            <Link
              to="/admin/order-locations"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer shadow-xs transition-all"
              title="View Most Customer Ordered State & City Analytics"
            >
              <MapPin className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span className="hidden sm:inline">State &amp; City</span>
            </Link>
            <button
              type="button"
              onClick={() => void handleExportOrdersCsv(false)}
              disabled={exportingCsv || pagination.total === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer shadow-xs disabled:opacity-50"
              title="Export current filtered orders to CSV"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>{exportingCsv ? 'Exporting...' : 'Export CSV'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetCreateForm();
                setCreateModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#183D32] hover:bg-[#245746] text-white cursor-pointer shadow-xs transition-all"
            >
              <PlusCircle className="w-4 h-4 text-[#C8A96B]" />
              <span>+ Add Manual Order</span>
            </button>
            <button
              type="button"
              onClick={() => void loadOrders(appliedFilters.status, appliedFilters, page)}
              title="Refresh Orders"
              className="p-2 rounded-xl border border-[#E9E4D9] bg-white text-[#5C6058] hover:text-[#183D32] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 3 Order Management Views (All / Surat / Non-Surat) + 4 Real KPI Analytics Cards */}
        <AdminOrdersAnalyticsStrip
          analytics={analytics}
          loading={loading}
          activeTab={fulfillmentSourceFilter as OrderSourceTab}
          onTabChange={nextTab =>
            applyFilterState({
              ...appliedFilters,
              fulfillmentSource: nextTab,
            })
          }
          datePreset={appliedFilters.datePreset}
          onDatePresetChange={nextPreset =>
            applyFilterState({
              ...appliedFilters,
              datePreset: nextPreset,
              dateFrom: nextPreset === 'custom' ? appliedFilters.dateFrom : '',
              dateTo: nextPreset === 'custom' ? appliedFilters.dateTo : '',
            })
          }
        />

        {/* Advanced Filtering Bar */}
        <AdminOrdersFiltersBar
          draft={draftFilters}
          applied={appliedFilters}
          courierOptions={COURIER_PARTNERS}
          onDraftChange={patch => setDraftFilters(prev => ({ ...prev, ...patch }))}
          onApply={() => applyFilterState({ ...draftFilters })}
          onClearAll={() => applyFilterState({ ...DEFAULT_ORDERS_FILTERS })}
          onRemoveAppliedKey={handleRemoveAppliedFilterKey}
        />

        {/* Bulk Order Management Contextual Bar */}
        {selectedOrderNumbers.length > 0 && (
          <div className="rounded-2xl border border-[#C8A96B]/60 bg-[#FAF3E3] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#183D32] text-[#F8F6F0] font-bold">
                {selectedOrderNumbers.length} selected
              </span>
              <span className="text-[#5C6058] font-medium">Bulk Actions:</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Bulk target order status"
                value={bulkStatusTarget}
                onChange={e =>
                  setBulkStatusTarget(
                    e.target.value as
                      | 'confirmed'
                      | 'processing'
                      | 'packed'
                      | 'out_for_delivery'
                      | 'delivered'
                  )
                }
                className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D8C598] text-[#183D32] font-medium"
              >
                <option value="confirmed">Mark Confirmed</option>
                <option value="processing">Mark Processing</option>
                <option value="packed">Mark Packed</option>
                <option value="out_for_delivery">Mark Out for Delivery</option>
                <option value="delivered">Mark Delivered</option>
              </select>
              <button
                type="button"
                disabled={bulkSubmitting}
                onClick={() => setBulkConfirmOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                Apply Status
              </button>
              <button
                type="button"
                onClick={handlePrintSelectedShipping}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#F8F6F0] font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Print Shipping</span>
              </button>
              <button
                type="button"
                onClick={handleBulkDownloadInvoices}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#F8F6F0] font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Invoices</span>
              </button>
              <button
                type="button"
                disabled={exportingCsv}
                onClick={() => void handleExportOrdersCsv(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#F8F6F0] font-semibold cursor-pointer disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedOrderNumbers([])}
                className="px-2.5 py-1.5 rounded-lg text-[#7A7D75] hover:text-[#183D32] font-medium cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Table + Right-Side Details Panel Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <AdminCard className={selectedOrder ? 'lg:col-span-7 xl:col-span-8' : 'lg:col-span-12'}>
            {fetchError ? (
              <div className="py-12 px-6 text-center space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-[#FCECEB] border border-[#F2C3BE] flex items-center justify-center mx-auto text-[#9E3D33]">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h4 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                  Unable to Load Orders
                </h4>
                <p className="text-xs text-[#888B83] max-w-sm mx-auto">{fetchError}</p>
                <button
                  type="button"
                  onClick={() => void loadOrders(appliedFilters.status, appliedFilters, page)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : loading ? (
              <LoadingSkeleton rows={6} />
            ) : orders.length === 0 ? (
              <EmptyState
                icon={Package}
                title="No orders found"
                description="Try adjusting your filters or selecting a different date range."
                action={
                  <button
                    type="button"
                    onClick={() => applyFilterState({ ...DEFAULT_ORDERS_FILTERS })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset All Filters</span>
                  </button>
                }
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[10px] tracking-wider">
                        <th className="py-2.5 pr-2 w-8">
                          <input
                            type="checkbox"
                            aria-label="Select all orders on this page"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAllVisible}
                            className="rounded border-[#CFC9BA] text-[#183D32] focus:ring-[#183D32] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 pr-3">Order ID</th>
                        <th className="py-2.5 pr-3">Customer</th>
                        <th className="py-2.5 pr-3">Location</th>
                        <th className="py-2.5 pr-3">Date</th>
                        <th className="py-2.5 pr-3">Source</th>
                        <th className="py-2.5 pr-3">Payment</th>
                        <th className="py-2.5 pr-3">Amount</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 pr-3">Courier</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFECE4]">
                      {orders.map(ord => {
                        const ordSrc = (ord.fulfillmentSource || 'SURAT') as 'SURAT' | 'NON_SURAT';
                        const isNonSurat = ordSrc === 'NON_SURAT';
                        const locCity = ord.deliveryAddressObj?.city || ord.shippingCity || '';
                        const locState = ord.deliveryAddressObj?.state || ord.shippingState || '';
                        const locText = [locCity, locState].filter(Boolean).join(', ') || '—';
                        const isMenuOpen = openRowMenuId === ord.orderNumber;
                        const isSelectedRow = selectedOrder?.id === ord.id;

                        return (
                          <tr
                            key={ord.id}
                            onClick={() => selectOrder(ord)}
                            className={`cursor-pointer transition-colors ${
                              isSelectedRow ? 'bg-[#FAF3E3]/80' : 'hover:bg-[#F8F6F0]/90'
                            }`}
                          >
                            <td className="py-3 pr-2 align-top" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`Select order #${ord.orderNumber}`}
                                checked={selectedOrderNumbers.includes(ord.orderNumber)}
                                onChange={() => toggleSelectOrder(ord.orderNumber)}
                                className="rounded border-[#CFC9BA] text-[#183D32] focus:ring-[#183D32] cursor-pointer mt-0.5"
                              />
                            </td>

                            <td className="py-3 pr-3 align-top">
                              <div className="font-bold text-[#183D32] whitespace-nowrap">
                                #{ord.orderNumber}
                              </div>
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {ord.orderSource && ord.orderSource !== 'online' && (
                                  <span
                                    className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md font-semibold ${
                                      ord.orderSource === 'whatsapp'
                                        ? 'bg-[#E7F6ED] text-[#128C7E]'
                                        : ord.orderSource === 'phone'
                                          ? 'bg-[#EBF5FB] text-[#2980B9]'
                                          : 'bg-[#FAF3E3] text-[#8F6C2B]'
                                    }`}
                                  >
                                    {ord.orderSource === 'whatsapp' ? (
                                      <MessageCircle className="w-2.5 h-2.5" />
                                    ) : (
                                      <Phone className="w-2.5 h-2.5" />
                                    )}
                                    <span className="capitalize">{ord.orderSource}</span>
                                  </span>
                                )}
                                {(ord.items?.length || 0) > 0 && (
                                  <span className="text-[10px] text-[#888B83]">
                                    {ord.items.length} item{ord.items.length === 1 ? '' : 's'}
                                  </span>
                                )}
                                {ord.procurementAllocationStatus === 'AWAITING_PO' && (
                                  <span className="inline-flex items-center text-[9px] px-1.5 py-0.5 rounded bg-[#FBEAEA] text-[#9E3D33] font-semibold">
                                    PO Needed
                                  </span>
                                )}
                                {ord.procurementAllocationStatus === 'PO_CREATED' && (
                                  <span className="inline-flex items-center text-[9px] px-1.5 py-0.5 rounded bg-[#FAF3E3] text-[#8F6C2B] font-semibold">
                                    PO Created
                                  </span>
                                )}
                                {ord.procurementAllocationStatus === 'ALLOCATED' && (
                                  <span className="inline-flex items-center text-[9px] px-1.5 py-0.5 rounded bg-[#E7F3EE] text-[#187A4B] font-semibold">
                                    Allocated
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-3 pr-3 align-top min-w-[140px]">
                              <div className="font-semibold text-[#252923] flex items-center gap-1.5">
                                <span className="truncate max-w-[140px]">
                                  {ord.customerObj?.name || 'Patron'}
                                </span>
                                {(ord.customerTotalOrders || 0) > 1 && (
                                  <span
                                    className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#EFECE4] text-[#5C6058] font-semibold"
                                    title={`${ord.customerTotalOrders} total orders`}
                                  >
                                    Repeat
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#888B83] truncate max-w-[160px]">
                                {ord.customerObj?.phone || ord.customerObj?.email || '—'}
                              </div>
                            </td>

                            <td className="py-3 pr-3 align-top min-w-[125px]">
                              <div className="text-[#252923] font-medium truncate max-w-[150px]">
                                {locText}
                              </div>
                              {ord.deliveryAddressObj?.pincode && (
                                <div className="text-[10px] text-[#888B83]">
                                  PIN {ord.deliveryAddressObj.pincode}
                                </div>
                              )}
                            </td>

                            <td className="py-3 pr-3 align-top text-[#6F746C] whitespace-nowrap">
                              <div>{new Date(ord.createdAt).toLocaleDateString('en-IN')}</div>
                              <div className="text-[10px] text-[#9A9D94]">
                                {new Date(ord.createdAt).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </div>
                            </td>

                            <td className="py-3 pr-3 align-top whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                                  isNonSurat
                                    ? 'bg-[#EEF3F8] text-[#2B4C6F] border-[#CAD7E6]'
                                    : 'bg-[#E7F3EE] text-[#183D32] border-[#B7DEC9]'
                                }`}
                              >
                                <MapPin className="w-2.5 h-2.5" />
                                <span>{isNonSurat ? 'Non-Surat' : 'Surat'}</span>
                              </span>
                            </td>

                            <td className="py-3 pr-3 align-top whitespace-nowrap">
                              <StatusBadge status={ord.paymentStatus} />
                            </td>

                            <td className="py-3 pr-3 align-top whitespace-nowrap">
                              <div className="font-bold text-[#183D32] tabular-nums">
                                {formatINR(ord.totalAmount)}
                              </div>
                              {Number(ord.shippingCharge || 0) > 0 && (
                                <div className="text-[10px] text-[#888B83]">
                                  incl. {formatINR(ord.shippingCharge)} ship
                                </div>
                              )}
                            </td>

                            <td className="py-3 pr-3 align-top whitespace-nowrap">
                              <StatusBadge
                                status={ord.status === 'placed' ? 'pending' : ord.status}
                              />
                            </td>

                            <td className="py-3 pr-3 align-top whitespace-nowrap">
                              {ord.shipment?.courierPartner ? (
                                <div>
                                  <div className="font-medium text-[#252923]">
                                    {ord.shipment.courierPartner}
                                  </div>
                                  {ord.shipment.trackingNumber && (
                                    <div className="text-[10px] font-mono text-[#7A7D75] truncate max-w-[110px]">
                                      {ord.shipment.trackingNumber}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[#9A9D94]">—</span>
                              )}
                            </td>

                            <td
                              className="py-3 align-top text-right whitespace-nowrap relative"
                              onClick={e => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => selectOrder(ord)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E7F3EE] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#B7DEC9] text-[11px] font-semibold cursor-pointer transition-colors"
                                  title="Inspect order and tracking timeline"
                                >
                                  <Truck className="w-3 h-3" />
                                  <span>Track</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPdfPreview({
                                      title: `Invoice #${ord.orderNumber}`,
                                      subtitle: `${ord.customerObj?.name || ord.customerObj?.email || 'Order Invoice'}`,
                                      url: `/api/admin/orders/${encodeURIComponent(ord.orderNumber)}/invoice.pdf`,
                                    })
                                  }
                                  className="p-1.5 rounded-lg bg-[#F8F6F0] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#E9E4D9] cursor-pointer transition-colors"
                                  title="View PDF Invoice"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenRowMenuId(isMenuOpen ? null : ord.orderNumber)
                                  }
                                  className="p-1.5 rounded-lg bg-white hover:bg-[#F8F6F0] text-[#5C6058] border border-[#E9E4D9] cursor-pointer"
                                  title="More actions"
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              {isMenuOpen && (
                                <div className="absolute right-0 top-10 z-30 w-44 rounded-xl bg-white border border-[#E9E4D9] shadow-lg py-1 text-left text-xs">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      selectOrder(ord);
                                    }}
                                    className="w-full px-3 py-1.5 hover:bg-[#F8F6F0] flex items-center gap-2 text-[#183D32] cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
                                    <span>View Order Details</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      selectOrder(ord);
                                      void handleRefreshSingleOrderTracking(ord.orderNumber);
                                    }}
                                    className="w-full px-3 py-1.5 hover:bg-[#F8F6F0] flex items-center gap-2 text-[#183D32] cursor-pointer"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5 text-[#C8A96B]" />
                                    <span>Refresh Tracking</span>
                                  </button>
                                  {!['cancelled', 'returned'].includes(String(ord.status || '').toLowerCase()) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenRowMenuId(null);
                                        openEditManualModal(ord);
                                      }}
                                      className="w-full px-3 py-1.5 hover:bg-[#F8F6F0] flex items-center gap-2 text-[#183D32] cursor-pointer"
                                    >
                                      <Edit3 className="w-3.5 h-3.5 text-[#C8A96B]" />
                                      <span>Edit Bill / Items</span>
                                    </button>
                                  )}
                                  {ord.status !== 'cancelled' && String(ord.status) !== 'returned' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenRowMenuId(null);
                                        openDispatchModal(ord, Boolean(ord.shipment));
                                      }}
                                      className="w-full px-3 py-1.5 hover:bg-[#F8F6F0] flex items-center gap-2 text-[#183D32] cursor-pointer"
                                    >
                                      <Truck className="w-3.5 h-3.5 text-[#C8A96B]" />
                                      <span>
                                        {ord.shipment ? 'Edit Courier / AWB' : 'Dispatch Order'}
                                      </span>
                                    </button>
                                  )}
                                  <a
                                    href={toApiUrl(
                                      `/api/admin/orders/${encodeURIComponent(ord.orderNumber)}/invoice.pdf`
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => setOpenRowMenuId(null)}
                                    className="w-full px-3 py-1.5 hover:bg-[#F8F6F0] flex items-center gap-2 text-[#183D32]"
                                  >
                                    <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
                                    <span>Download Invoice PDF</span>
                                  </a>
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
                  page={pagination.page}
                  totalPages={pagination.totalPages}
                  totalItems={pagination.total}
                  onPageChange={p => setPage(p)}
                />
              </>
            )}
          </AdminCard>

          {/* Right-Side Order Details Panel */}
          {selectedOrder && (
            <div className="lg:col-span-5 xl:col-span-4">
              <AdminOrderDetailsPanel
                order={selectedOrder}
                internalNotesDraft={internalNotesDraft}
                onInternalNotesChange={setInternalNotesDraft}
                onSaveNotes={handleSaveNotes}
                onClose={() => setSelectedOrder(null)}
                onConfirmOrder={handleConfirmOrder}
                onStatusUpdate={handleStatusUpdate}
                onPaymentStatusUpdate={handlePaymentStatusUpdate}
                onOpenDispatchModal={openDispatchModal}
                onOpenEditManualModal={openEditManualModal}
                onOpenReturnModal={setReturnModalOrder}
                onOpenRefundModal={ord => {
                  setRefundModalOrder(ord);
                  setRefundAmount(String(ord.totalAmount));
                  setRefundRef('');
                  setRefundVerified(false);
                }}
                onOpenPdfPreview={(title, subtitle, url) =>
                  setPdfPreview({ title, subtitle, url })
                }
                onUploadProof={handleInspectorProofUpload}
                uploadingProof={uploadingInspectorProof}
                onSendReminder={handleSendSingleOrderReminder}
                sendingReminders={sendingReminders}
                onPreviewReminder={handlePreviewOrderReminder}
                reminderPreviewLoading={reminderPreviewLoading}
                onRefreshTracking={handleRefreshSingleOrderTracking}
                refreshingTracking={refreshingTracking}
                onOpenCreatePoModal={openCreatePoModal}
                onAllocateOrderStock={handleAllocateOrderStock}
                allocatingOrderNumber={allocatingOrderNumber}
              />
            </div>
          )}
        </div>

        {/* Bulk Status Confirmation Modal */}
        <ConfirmDialog
          open={bulkConfirmOpen}
          danger={false}
          title="Confirm Bulk Order Status Update"
          message={`Update ${selectedOrderNumbers.length} selected order(s) to "${bulkStatusTarget.replace(/_/g, ' ')}"? Payment statuses and inventory allocations remain untouched; ineligible orders will be skipped safely.`}
          confirmLabel={bulkSubmitting ? 'Updating...' : 'Apply Status Update'}
          onConfirm={() => void handleBulkStatusConfirm()}
          onCancel={() => setBulkConfirmOpen(false)}
        />

        {/* Dispatch Modal */}
        <AdminModal
          open={Boolean(dispatchModalOrder)}
          onClose={() => setDispatchModalOrder(null)}
          title={isEditingShipment ? 'Edit Courier Tracking' : 'Mark Order as Dispatched'}
          subtitle={dispatchModalOrder ? `Order #${dispatchModalOrder.orderNumber}` : ''}
          maxWidth="max-w-lg"
        >
          <form onSubmit={handleDispatchSubmit} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Courier Partner *</label>
              <select
                value={courierPartner}
                onChange={e => setCourierPartner(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              >
                {COURIER_PARTNERS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            {courierPartner === 'Other' && (
              <input
                type="text"
                required
                value={customCourier}
                onChange={e => setCustomCourier(e.target.value)}
                placeholder="Enter courier partner name *"
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
              />
            )}
            <input
              type="text"
              required
              value={trackingNumber}
              onChange={e => setTrackingNumber(e.target.value)}
              placeholder="Tracking / AWB Number *"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <input
              type="url"
              value={trackingUrl}
              onChange={e => setTrackingUrl(e.target.value)}
              placeholder="Tracking URL (https://...)"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Dispatch Date *</label>
                <input
                  type="date"
                  required
                  value={dispatchDate}
                  onChange={e => setDispatchDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Est. Delivery</label>
                <input
                  type="date"
                  value={estimatedDeliveryDate}
                  onChange={e => setEstimatedDeliveryDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={shipmentNotes}
              onChange={e => setShipmentNotes(e.target.value)}
              placeholder="Optional shipping notes"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            {isEditingShipment && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyCustomerOnEdit}
                  onChange={e => setNotifyCustomerOnEdit(e.target.checked)}
                  className="accent-[#183D32]"
                />
                <span>Notify customer of updated tracking details</span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDispatchModalOrder(null)}
                className="px-4 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingDispatch}
                className="px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5"
              >
                {submittingDispatch && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>{isEditingShipment ? 'Save Update' : 'Confirm Dispatch & Email'}</span>
              </button>
            </div>
          </form>
        </AdminModal>

        {/* Return Modal */}
        <AdminModal
          open={Boolean(returnModalOrder)}
          onClose={() => setReturnModalOrder(null)}
          title="Process Order Return"
          maxWidth="max-w-md"
        >
          <form onSubmit={handleReturnSubmit} className="space-y-3 text-xs">
            <p className="text-[#5C6058]">
              Marking order <strong>#{returnModalOrder?.orderNumber}</strong> as returned will automatically restore item stock into inventory.
            </p>
            <input
              type="text"
              required
              value={returnReason}
              onChange={e => setReturnReason(e.target.value)}
              placeholder="Return reason *"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReturnModalOrder(null)} className="px-4 py-2 rounded-xl border border-[#E9E4D9] cursor-pointer">Cancel</button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-[#C65B50] text-white font-semibold cursor-pointer">Confirm Return</button>
            </div>
          </form>
        </AdminModal>

        {/* Verified Refund Modal */}
        <AdminModal
          open={Boolean(refundModalOrder)}
          onClose={() => setRefundModalOrder(null)}
          title="Process Verified Refund"
          maxWidth="max-w-md"
        >
          <form onSubmit={handleRefundSubmit} className="space-y-3 text-xs">
            <input
              type="number"
              required
              min={1}
              value={refundAmount}
              onChange={e => setRefundAmount(e.target.value)}
              placeholder="Refund Amount (₹) *"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <input
              type="text"
              required
              value={refundRef}
              onChange={e => setRefundRef(e.target.value)}
              placeholder="Refund Reference ID *"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <input
              type="text"
              required
              value={refundMethod}
              onChange={e => setRefundMethod(e.target.value)}
              placeholder="Payment Method"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <input
              type="text"
              value={refundBankEta}
              onChange={e => setRefundBankEta(e.target.value)}
              placeholder="Bank Processing ETA"
              className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]"
            />
            <label className="flex items-start gap-2 cursor-pointer text-[#183D32]">
              <input
                type="checkbox"
                checked={refundVerified}
                onChange={e => setRefundVerified(e.target.checked)}
                className="mt-0.5 accent-[#183D32]"
              />
              <span>Confirm refund has been verified/settled before emailing customer.</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRefundModalOrder(null)} className="px-4 py-2 rounded-xl border border-[#E9E4D9] cursor-pointer">Cancel</button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer">Confirm Refund</button>
            </div>
          </form>
        </AdminModal>

        {/* Create Manual Order Modal */}
        <AdminModal
          open={createModalOpen}
          onClose={() => {
            if (!submittingCreate) setCreateModalOpen(false);
          }}
          title="Create Manual Order (WhatsApp / Phone)"
          subtitle="Record an off-platform order, select products from the catalog, upload payment screenshot, and generate a final invoice."
          maxWidth="max-w-3xl"
        >
          <form onSubmit={handleCreateManualOrder} className="space-y-4 text-xs">
            {/* 1. Order Channel Selector */}
            <div>
              <label className="block font-semibold text-[#183D32] mb-1.5">Order Channel / Source *</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, color: 'text-[#128C7E] border-[#25D366] bg-[#E7F6ED]' },
                  { id: 'phone', label: 'Phone Call', icon: Phone, color: 'text-[#2980B9] border-[#3498DB] bg-[#EBF5FB]' },
                  { id: 'direct', label: 'Walk-in / Direct', icon: User, color: 'text-[#C8A96B] border-[#C8A96B] bg-[#FAF3E3]' },
                  { id: 'instagram', label: 'Instagram / Social', icon: ExternalLink, color: 'text-[#8E44AD] border-[#9B59B6] bg-[#F4ECF7]' },
                ].map(item => {
                  const Icon = item.icon;
                  const isSelected = orderSource === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setOrderSource(item.id as any)}
                      className={`p-2.5 rounded-xl border text-center flex flex-col items-center gap-1 transition-all cursor-pointer ${isSelected
                        ? `${item.color} font-bold ring-2 ring-offset-1 ring-[#183D32]`
                        : 'bg-[#F8F6F0] border-[#E9E4D9] text-[#5C6058] hover:bg-white'
                        }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="text-[11px]">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Customer Information */}
            <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[#E9E4D9]/70">
                <div className="font-semibold text-[#183D32] flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Customer & Delivery Details</span>
                </div>

                {/* Pricing Tier Selector (Surat vs Non-Surat) */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] uppercase font-bold text-[#5C6058]">Pricing Tier:</span>
                  <div className="inline-flex rounded-lg border border-[#DEC48C] p-0.5 bg-white shadow-xs">
                    <button
                      type="button"
                      onClick={() => handlePricingTierChange('surat')}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${pricingTier === 'surat'
                        ? 'bg-[#183D32] text-[#DFC471] shadow-xs'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                        }`}
                    >
                      🏛️ Surat (25%)
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePricingTierChange('non_surat')}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${pricingTier === 'non_surat'
                        ? 'bg-[#183D32] text-[#DFC471] shadow-xs'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                        }`}
                    >
                      🚚 Non-Surat (40%)
                    </button>
                  </div>
                </div>
              </div>

              {/* Existing Customer Selector */}
              <div>
                <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">
                  Select Existing Patron (Optional)
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={e => handleCustomerSelect(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] focus:ring-1 focus:ring-[#183D32]"
                >
                  <option value="">-- Choose Existing Patron or Enter New Details Below --</option>
                  {existingCustomers.map(c => {
                    const cCity = c.address?.city || '';
                    const isSurat = isSuratCity(cCity);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone ? `(${c.phone})` : ''} {cCity ? `— ${cCity} ${isSurat ? '[Surat]' : '[Non-Surat]'}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Customer Name *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={e => setCustomerName(e.target.value)}
                    placeholder="e.g. Rajesh Sharma"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Mobile / Phone *</label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={e => setCustomerPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Email (Optional)</label>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={e => setCustomerEmail(e.target.value)}
                    placeholder="e.g. rajesh@example.com"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Street Address *</label>
                  <input
                    type="text"
                    required
                    value={deliveryAddress}
                    onChange={e => setDeliveryAddress(e.target.value)}
                    placeholder="Flat/House, Road, Area"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">City *</label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={e => setCity(e.target.value)}
                    placeholder="e.g. Surat / Delhi / Jammu"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">State & Pincode *</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={state}
                      onChange={e => setState(e.target.value)}
                      placeholder="State"
                      className="w-1/2 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                    />
                    <input
                      type="text"
                      required
                      value={pincode}
                      onChange={e => setPincode(e.target.value)}
                      placeholder="PIN"
                      className="w-1/2 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Product Selection from Catalog */}
            <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
              <div className="font-semibold text-[#183D32] flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <ShoppingBag className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Select Products from Catalog *</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold text-[#8F6C2B] bg-[#FAF3E3] border border-[#DEC48C] px-2 py-0.5 rounded-md">
                    {pricingTier === 'surat' ? 'Surat Pricing (25% Margin)' : 'Non-Surat Pricing (40% Margin)'}
                  </span>
                  <span className="text-[11px] text-[#888B83]">{orderItems.length} item(s) selected</span>
                </div>
              </div>

              {/* Picker row */}
              {editReplacingIndex !== null && editOrderItems[editReplacingIndex] && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900">
                  <span>
                    Replacing{' '}
                    <strong>
                      {editOrderItems[editReplacingIndex].productName}
                      {editOrderItems[editReplacingIndex].weightLabel
                        ? ` (${editOrderItems[editReplacingIndex].weightLabel})`
                        : ''}
                    </strong>{' '}
                    — choose the replacement product/weight below and click <strong>Replace Item</strong>.
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditReplacingIndex(null)}
                    className="font-semibold underline text-[#183D32] cursor-pointer"
                  >
                    Cancel Replace
                  </button>
                </div>
              )}
              <div className={`grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white p-3 rounded-xl border ${editReplacingIndex !== null ? 'border-[#C8A96B] ring-1 ring-[#C8A96B]' : 'border-[#E9E4D9]'}`}>
                <div className="sm:col-span-4">
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="block text-[11px] font-medium text-[#5C6058]">Product</label>
                    <span className="text-[10px] text-[#8F6C2B] font-semibold">
                      {pricingTier === 'surat' ? '25% rate' : '40% rate'}
                    </span>
                  </div>
                  <select
                    value={pickerProductId}
                    onChange={e => handleProductSelect(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
                  >
                    <option value="">-- Choose from Catalog --</option>
                    {catalogProducts.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} (₹{getProductTierPrice(p, pricingTier)}/{p.unit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="block text-[11px] font-medium text-[#5C6058]">Weight / Variant</label>
                    {pickerProductId && (
                      <button
                        type="button"
                        onClick={() => {
                          if (pickerVariantId === 'custom') {
                            const prod = catalogProducts.find(p => p.id === pickerProductId);
                            if (prod?.weightVariants && prod.weightVariants.length > 0) {
                              handleVariantSelect(prod.weightVariants[0].id);
                            } else {
                              setPickerVariantId('');
                              setPickerUnitPrice(String(getProductTierPrice(prod, pricingTier)));
                            }
                          } else {
                            handleVariantSelect('custom');
                          }
                        }}
                        className="text-[10px] text-[#8F6C2B] hover:text-[#183D32] font-bold underline cursor-pointer"
                      >
                        {pickerVariantId === 'custom' ? 'Standard Pack' : '+ Custom Grams'}
                      </button>
                    )}
                  </div>
                  {(() => {
                    const prod = catalogProducts.find(p => p.id === pickerProductId);
                    if (!prod) {
                      return (
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] text-[#888B83] text-xs border border-[#E9E4D9]">
                          Select product
                        </div>
                      );
                    }

                    if (pickerVariantId === 'custom') {
                      return (
                        <div className="space-y-1.5">
                          <div className="relative">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={pickerCustomGrams}
                              onChange={e => handleCustomGramsChange(e.target.value)}
                              placeholder="e.g. 350"
                              className="w-full pl-2.5 pr-14 py-1.5 rounded-lg bg-[#FAF8F5] border border-[#C8A96B] text-xs font-bold text-[#183D32] focus:ring-1 focus:ring-[#183D32]"
                            />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#8F6C2B] uppercase">
                              grams
                            </span>
                          </div>
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-[9px] text-[#888B83] uppercase tracking-wider">Presets:</span>
                            {[100, 150, 350, 750, 1500].map(g => (
                              <button
                                key={g}
                                type="button"
                                onClick={() => handleCustomGramsChange(String(g))}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${pickerCustomGrams === String(g)
                                  ? 'bg-[#183D32] text-[#DFC471] border-[#183D32]'
                                  : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:bg-[#F8F6F0]'
                                  }`}
                              >
                                {g >= 1000 ? `${g / 1000}kg` : `${g}g`}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <select
                        value={pickerVariantId}
                        onChange={e => handleVariantSelect(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
                      >
                        {prod.weightVariants && prod.weightVariants.length > 0 ? (
                          prod.weightVariants.map((v: any) => (
                            <option key={v.id} value={v.id}>
                              {v.weightLabel} — ₹{getVariantTierPrice(v, pricingTier)}
                            </option>
                          ))
                        ) : (
                          <option value="">Standard ({prod.unit}) — ₹{getProductTierPrice(prod, pricingTier)}</option>
                        )}
                        <option value="custom">✨ Custom Weight (Enter Grams)...</option>
                      </select>
                    );
                  })()}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Custom Price (₹) *</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={pickerUnitPrice}
                    onChange={e => setPickerUnitPrice(e.target.value)}
                    placeholder="e.g. 850"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold text-[#183D32] focus:border-[#183D32] focus:bg-white transition-colors"
                  />
                  {(() => {
                    const prod = catalogProducts.find(p => p.id === pickerProductId);
                    if (!prod) return null;

                    if (pickerVariantId === 'custom') {
                      const g = Math.max(1, Number(pickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
                      const calc = calculateCustomWeightPrice(prod, g);
                      const cost = calc.baseCost;
                      const p40 = calculateDynamicSellingPrice(cost, 40, g);
                      const p25 = calculateDynamicSellingPrice(cost, 25, g);
                      return (
                        <div className="space-y-1 mt-1">
                          <div className="text-[10px] text-[#245746] font-medium truncate" title={calc.formula}>
                            {calc.formula}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <button
                              type="button"
                              onClick={() => setPickerUnitPrice(String(p40))}
                              className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer"
                              title="Set to 40% profit rate"
                            >
                              40%: ₹{p40}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPickerUnitPrice(String(p25))}
                              className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 font-bold hover:bg-amber-100 cursor-pointer"
                              title="Set to 25% profit rate"
                            >
                              25%: ₹{p25}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    const variant = prod.weightVariants?.find((v: any) => v.id === pickerVariantId);
                    const cost = variant ? getVariantBaseCost(variant) : getProductBaseCost(prod);
                    const vWeight = variant ? (parseWeightGrams(variant.weightLabel) || 1000) : (parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000));
                    const p40 = variant?.sellingPrice ? Number(variant.sellingPrice) : calculateDynamicSellingPrice(cost, 40, vWeight);
                    const p25 = calculateDynamicSellingPrice(cost, 25, vWeight);
                    return (
                      <div className="flex items-center gap-1.5 mt-1 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setPickerUnitPrice(String(p40))}
                          className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer"
                          title="Set to 40% profit rate"
                        >
                          40%: ₹{p40}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPickerUnitPrice(String(p25))}
                          className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 font-bold hover:bg-amber-100 cursor-pointer"
                          title="Set to 25% profit rate"
                        >
                          25%: ₹{p25}
                        </button>
                      </div>
                    );
                  })()}
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Qty</label>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={pickerQuantity}
                    onChange={e => setPickerQuantity(Math.max(0.1, Number(e.target.value) || 1))}
                    className="w-full px-2 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold"
                  />
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddItem}
                    disabled={!pickerProductId}
                    className="w-full px-3 py-1.5 rounded-lg bg-[#183D32] hover:bg-[#245746] disabled:opacity-50 text-white font-semibold cursor-pointer text-xs"
                  >
                    + Add Item
                  </button>
                </div>
              </div>

              {/* Items List Table */}
              {orderItems.length > 0 ? (
                <div className="overflow-x-auto border border-[#E9E4D9] rounded-xl bg-white">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E4D9] bg-[#F8F6F0] text-[#888B83] text-[11px]">
                        <th className="py-2 px-3">Item</th>
                        <th className="py-2 px-2">Variant</th>
                        <th className="py-2 px-2">Unit Price (₹)</th>
                        <th className="py-2 px-2">Qty</th>
                        <th className="py-2 px-2">Subtotal</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9E4D9]">
                      {orderItems.map((it, idx) => (
                        <tr key={idx} className="hover:bg-[#FAF3E3]/40">
                          <td className="py-2 px-3 font-medium text-[#183D32]">{it.productName}</td>
                          <td className="py-2 px-2 text-[#5C6058]">
                            <span className="font-medium text-[#183D32]">{it.weightLabel || 'Base'}</span>
                            {!it.variantId && it.weightLabel && (
                              <span className="text-[10px] bg-[#EAE3D2] text-[#183D32] px-1.5 py-0.5 rounded font-bold ml-1.5 inline-block">
                                Custom
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-[#5C6058]">
                            <div className="flex items-center gap-1">
                              <span className="text-[#888B83]">₹</span>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={it.unitPrice}
                                onChange={e => handleUpdateItemPrice(idx, Number(e.target.value) || 0)}
                                className="w-20 px-1.5 py-0.5 rounded border border-[#E9E4D9] text-xs font-semibold bg-[#F8F6F0] focus:bg-white focus:border-[#183D32]"
                              />
                            </div>
                          </td>
                          <td className="py-2 px-2 font-semibold text-[#183D32]">
                            <input
                              type="number"
                              min={0.1}
                              step={0.1}
                              value={it.quantity}
                              onChange={e => handleUpdateItemQty(idx, Number(e.target.value) || 1)}
                              className="w-16 px-1.5 py-0.5 rounded border border-[#E9E4D9] text-xs font-semibold bg-[#F8F6F0] focus:bg-white focus:border-[#183D32]"
                            />
                          </td>
                          <td className="py-2 px-2 font-bold text-[#183D32]">{formatINR(it.subtotal)}</td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="text-[#C65B50] hover:text-red-700 p-1 cursor-pointer"
                              title="Remove item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-center py-4 text-xs text-[#888B83] bg-white rounded-xl border border-dashed border-[#E9E4D9]">
                  No items added yet. Choose a product above and click "+ Add Item".
                </p>
              )}

              {/* Order Totals Bar */}
              {orderItems.length > 0 && (
                <div className="p-3 bg-white rounded-xl border border-[#E9E4D9] flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div>
                    <span className="text-[#888B83]">Subtotal:</span>{' '}
                    <span className="font-semibold text-[#183D32]">{formatINR(draftSubtotal)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#888B83]">Shipping:</span>
                    <input
                      type="number"
                      min={0}
                      value={shippingOverride !== '' ? shippingOverride : autoShipping}
                      onChange={e => setShippingOverride(e.target.value)}
                      placeholder={String(autoShipping)}
                      className="w-20 px-2 py-1 rounded bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#888B83]">Discount:</span>
                    <input
                      type="number"
                      min={0}
                      value={discountAmount}
                      onChange={e => setDiscountAmount(e.target.value)}
                      className="w-20 px-2 py-1 rounded bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold"
                    />
                  </div>
                  <div className="text-sm font-bold text-[#183D32]">
                    <span>Total:</span> <span className="text-[#C8A96B]">{formatINR(draftTotal)}</span>
                  </div>
                </div>
              )}
            </div>

            {/* 4. Payment Details & Proof Upload */}
            <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
              <div className="font-semibold text-[#183D32] flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Payment & Proof *</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-1">Payment Method *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 'upi', label: 'UPI' },
                      { id: 'cash', label: 'Cash' },
                      { id: 'card', label: 'Card' },
                      { id: 'cod', label: 'COD' },
                      ...(editingOrder?.paymentMethod && !['upi', 'cash', 'card', 'concierge invoice / cod'].includes(String(editingOrder.paymentMethod).toLowerCase())
                        ? [{ id: 'keep', label: String(editingOrder.paymentMethod) }]
                        : []),
                    ].map(pm => (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => setPaymentMethod(pm.id as any)}
                        className={`flex-1 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${paymentMethod === pm.id
                          ? 'bg-[#183D32] text-white border-[#183D32]'
                          : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:bg-[#F8F6F0]'
                          }`}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-1">Payment Status *</label>
                  <select
                    value={paymentStatus}
                    onChange={e => setPaymentStatus(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium"
                  >
                    <option value="paid">Paid (Verified)</option>
                    <option value="pending">Pending</option>
                    <option value="cod">Cash on Delivery</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-1">Transaction Ref / UTR</label>
                  <input
                    type="text"
                    value={paymentReference}
                    onChange={e => setPaymentReference(e.target.value)}
                    placeholder="e.g. UPI UTR or Card auth"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
              </div>

              {/* Payment Request Email Option (when payment is unpaid / pending / COD) */}
              {paymentStatus !== 'paid' && (
                <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#C8A96B] transition-all space-y-1.5">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sendPaymentEmail}
                      onChange={e => setSendPaymentEmail(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded text-[#183D32] accent-[#183D32] border-[#D8D1C3] cursor-pointer focus:ring-2 focus:ring-[#183D32]"
                    />
                    <div className="space-y-0.5">
                      <div className="font-semibold text-xs text-[#183D32] flex items-center gap-1.5 flex-wrap">
                        <Mail className="w-3.5 h-3.5 text-[#C8A96B]" />
                        <span>Send Payment Request Email to Customer</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#183D32] text-[#DFC471] font-bold">
                          Unpaid Order
                        </span>
                      </div>
                      <p className="text-[11px] text-[#5C6058] leading-relaxed">
                        Automatically dispatches an itemized payment email with order balance ({formatINR(draftTotal)}), UPI payment ID, and payment proof submission instructions.
                      </p>
                    </div>
                  </label>

                  {sendPaymentEmail && (
                    customerEmail.trim() ? (
                      <div className="text-[11px] font-medium text-[#245746] flex items-center gap-1.5 pl-6 pt-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#245746] shrink-0" />
                        <span>Payment reminder will be sent to: <strong>{customerEmail.trim()}</strong></span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-medium text-[#B25E09] flex items-center gap-1.5 pl-6 pt-0.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#B25E09] shrink-0" />
                        <span>Please enter customer email in <strong>Customer &amp; Delivery Details</strong> above to dispatch this payment email.</span>
                      </div>
                    )
                  )}
                </div>
              )}

              {/* Upload Payment Screenshot or Receipt */}
              <div className="pt-2 border-t border-[#E9E4D9]">
                <label className="block text-[11px] font-semibold text-[#183D32] mb-1.5">
                  Upload Payment Screenshot / Receipt (Image or PDF)
                </label>
                {paymentScreenshotUrl ? (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#C8A96B] gap-3">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={paymentScreenshotUrl}
                        alt="Proof Preview"
                        className="w-12 h-12 object-cover rounded-lg border border-[#E9E4D9]"
                        onError={e => {
                          (e.currentTarget as HTMLElement).style.display = 'none';
                        }}
                      />
                      <div>
                        <div className="font-semibold text-[#183D32] flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-green-600" />
                          <span>Payment proof attached</span>
                        </div>
                        <a
                          href={paymentScreenshotUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-[#245746] hover:underline"
                        >
                          View full screenshot ↗
                        </a>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPaymentScreenshotUrl('')}
                      className="text-xs text-[#C65B50] hover:text-red-700 font-medium px-2 py-1 rounded border border-[#E9E4D9] cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#E9E4D9] hover:border-[#183D32] text-xs font-medium text-[#183D32] cursor-pointer transition-colors shadow-sm">
                      <UploadCloud className="w-4 h-4 text-[#C8A96B]" />
                      <span>{uploadingProof ? 'Uploading Proof...' : 'Choose Screenshot / Image'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf"
                        disabled={uploadingProof}
                        onChange={handleProofUpload}
                        className="hidden"
                      />
                    </label>
                    <span className="text-[11px] text-[#888B83]">
                      Supports PNG, JPG, WEBP, or PDF (up to 5 MB)
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 5. Internal Notes */}
            <div>
              <label className="block text-[11px] font-medium text-[#5C6058] mb-1">
                Internal Order Notes (Optional)
              </label>
              <textarea
                rows={2}
                value={manualOrderNotes}
                onChange={e => setManualOrderNotes(e.target.value)}
                placeholder="e.g. Customer placed via WhatsApp. Paid ₹1,200 via GPay. Wants dispatch tomorrow morning."
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs resize-none"
              />
            </div>

            {/* 6. Loss Data & Notes for P&L Record Only */}
            <div className="p-3.5 rounded-xl bg-[#FCECEB]/65 border border-[#E5B8B3] space-y-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasLossData}
                  onChange={e => setHasLossData(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded text-[#9E3D33] accent-[#9E3D33] border-[#D8D1C3] cursor-pointer focus:ring-2 focus:ring-[#9E3D33]"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold text-xs text-[#9E3D33] flex items-center gap-1.5 flex-wrap">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#9E3D33]" />
                    <span>Add Loss Data with Notes for P&amp;L Record</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-white text-[#9E3D33] border border-[#E5B8B3] font-semibold">
                      Optional
                    </span>
                  </div>
                  <p className="text-[11px] text-[#5C6058] leading-relaxed">
                    Customer Final Invoice stays unchanged ({formatINR(draftTotal)}). This loss amount will be recorded inside Sales &amp; Revenue P&amp;L with your notes.
                  </p>
                </div>
              </label>

              {hasLossData && (
                <div className="pl-6 pt-1 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#9E3D33] mb-1">
                        Loss Amount for P&amp;L (₹) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        step="any"
                        required
                        value={lossAmount}
                        onChange={e => setLossAmount(e.target.value)}
                        placeholder="e.g. 250"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-[#E5B8B3] text-xs font-bold text-[#9E3D33] focus:outline-none focus:border-[#9E3D33]"
                      />
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-[#E9E4D9] text-[11px] space-y-0.5 tabular-nums">
                      <div className="flex justify-between text-[#5C6058]">
                        <span>Customer Invoice Total:</span>
                        <span className="font-semibold text-[#183D32]">{formatINR(draftTotal)}</span>
                      </div>
                      <div className="flex justify-between text-[#9E3D33]">
                        <span>Loss Recorded in P&amp;L:</span>
                        <span className="font-bold">
                          -{formatINR(Math.max(0, Number(lossAmount) || 0))}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#9E3D33] mb-1">
                      Loss Notes / Reason *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={500}
                      value={lossNotes}
                      onChange={e => setLossNotes(e.target.value)}
                      placeholder="e.g. Complimentary extra quantity / Damaged box replacement / Absorbed courier charge"
                      className="w-full px-3 py-2 rounded-lg bg-white border border-[#E5B8B3] text-xs text-[#252923] focus:outline-none focus:border-[#9E3D33]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-[#E9E4D9]">
              <div className="text-xs text-[#888B83] space-y-0.5">
                <div>
                  Invoice Total: <strong className="text-base text-[#183D32] font-bold">{formatINR(draftTotal)}</strong>
                </div>
                {hasLossData && Number(lossAmount) > 0 && (
                  <div className="text-[11px] font-semibold text-[#9E3D33]">
                    P&amp;L Loss Recorded: -{formatINR(Number(lossAmount))}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submittingCreate}
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E9E4D9] text-[#5C6058] hover:text-[#183D32] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingCreate || orderItems.length === 0}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] disabled:opacity-50 text-white font-semibold cursor-pointer shadow-md transition-all"
                >
                  <FileText className="w-4 h-4 text-[#C8A96B]" />
                  <span>{submittingCreate ? 'Creating Order...' : 'Create Order & View Final Invoice'}</span>
                </button>
              </div>
            </div>
          </form>
        </AdminModal>

        {/* Edit / Modify Order Bill Modal (Online & Manual Orders) */}
        <AdminModal
          open={editModalOpen}
          onClose={() => {
            if (!submittingEdit) {
              setEditModalOpen(false);
              setEditReplacingIndex(null);
            }
          }}
          title={
            editingOrder
              ? isEditingOnlineOrder
                ? `Modify Order Bill #${editingOrder.orderNumber}`
                : `Edit Manual Order #${editingOrder.orderNumber}`
              : 'Modify Order Bill'
          }
          subtitle="Remove or replace items, adjust quantities or prices, and automatically sync inventory in parallel."
          maxWidth="max-w-3xl"
        >
          <form onSubmit={handleSaveEditManualOrder} className="space-y-4 text-xs">
            {['delivered', 'completed'].includes(String(editingOrder?.status || '').toLowerCase()) && (
              <div className="p-3 rounded-xl bg-[#FAF3E3] border border-[#E8D5A7] text-[#183D32] flex items-start gap-2 text-[11px]">
                <AlertTriangle className="w-4 h-4 text-[#8F6C2B] shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">Editing Delivered Order:</span> Replacing, removing, or adjusting items will automatically update your{' '}
                  <span className="font-semibold">
                    {(editingOrder?.fulfillmentSource || (isSuratCity(editCity || editingOrder?.shippingCity) ? 'SURAT' : 'NON_SURAT')) === 'NON_SURAT'
                      ? 'Non-Surat Inventory'
                      : 'Surat Inventory'}
                  </span>{' '}
                  and send the updated bill to the customer.
                </div>
              </div>
            )}
            {/* Customer Information */}
            <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-2.5">
              <div className="font-semibold text-[#183D32] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Customer & Delivery Details</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Customer Name *</label>
                  <input
                    type="text"
                    required
                    value={editCustomerName}
                    onChange={e => setEditCustomerName(e.target.value)}
                    placeholder="e.g. Rajesh Sharma"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Mobile / Phone *</label>
                  <input
                    type="tel"
                    required
                    value={editCustomerPhone}
                    onChange={e => setEditCustomerPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Email (Optional)</label>
                  <input
                    type="email"
                    value={editCustomerEmail}
                    onChange={e => setEditCustomerEmail(e.target.value)}
                    placeholder="e.g. rajesh@example.com"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Street Address *</label>
                  <input
                    type="text"
                    required
                    value={editDeliveryAddress}
                    onChange={e => setEditDeliveryAddress(e.target.value)}
                    placeholder="Flat/House, Road, Area"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">City *</label>
                  <input
                    type="text"
                    required
                    value={editCity}
                    onChange={e => setEditCity(e.target.value)}
                    placeholder="e.g. Surat / Mumbai"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">State & Pincode *</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={editState}
                      onChange={e => setEditState(e.target.value)}
                      placeholder="State"
                      className="w-1/2 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                    />
                    <input
                      type="text"
                      required
                      value={editPincode}
                      onChange={e => setEditPincode(e.target.value)}
                      placeholder="PIN"
                      className="w-1/2 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Product Selection & Items List */}
            <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
              <div className="font-semibold text-[#183D32] flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <ShoppingBag className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Order Items & Custom Prices *</span>
                </div>
                <span className="text-[11px] text-[#888B83]">{editOrderItems.length} item(s)</span>
              </div>

              {/* Picker row */}
              {editReplacingIndex !== null && editOrderItems[editReplacingIndex] && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900">
                  <span>
                    Replacing{' '}
                    <strong>
                      {editOrderItems[editReplacingIndex].productName}
                      {editOrderItems[editReplacingIndex].weightLabel
                        ? ` (${editOrderItems[editReplacingIndex].weightLabel})`
                        : ''}
                    </strong>{' '}
                    — choose the replacement product/weight below and click <strong>Replace Item</strong>.
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditReplacingIndex(null)}
                    className="font-semibold underline text-[#183D32] cursor-pointer"
                  >
                    Cancel Replace
                  </button>
                </div>
              )}
              <div className={`grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white p-3 rounded-xl border ${editReplacingIndex !== null ? 'border-[#C8A96B] ring-1 ring-[#C8A96B]' : 'border-[#E9E4D9]'}`}>
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Product</label>
                  <select
                    value={editPickerProductId}
                    onChange={e => handleEditProductSelect(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
                  >
                    <option value="">-- Choose from Catalog --</option>
                    {catalogProducts.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} (₹{p.price}/{p.unit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="block text-[11px] font-medium text-[#5C6058]">Weight / Variant</label>
                    {editPickerProductId && (
                      <button
                        type="button"
                        onClick={() => {
                          if (editPickerVariantId === 'custom') {
                            const prod = catalogProducts.find(p => p.id === editPickerProductId);
                            if (prod?.weightVariants && prod.weightVariants.length > 0) {
                              handleEditVariantSelect(prod.weightVariants[0].id);
                            } else {
                              setEditPickerVariantId('');
                              setEditPickerUnitPrice(String(prod?.price || ''));
                            }
                          } else {
                            handleEditVariantSelect('custom');
                          }
                        }}
                        className="text-[10px] text-[#8F6C2B] hover:text-[#183D32] font-bold underline cursor-pointer"
                      >
                        {editPickerVariantId === 'custom' ? 'Standard Pack' : '+ Custom Grams'}
                      </button>
                    )}
                  </div>
                  {(() => {
                    const prod = catalogProducts.find(p => p.id === editPickerProductId);
                    if (!prod) {
                      return (
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] text-[#888B83] text-xs border border-[#E9E4D9]">
                          Select product
                        </div>
                      );
                    }

                    if (editPickerVariantId === 'custom') {
                      return (
                        <div className="space-y-1.5">
                          <div className="relative">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={editPickerCustomGrams}
                              onChange={e => handleEditCustomGramsChange(e.target.value)}
                              placeholder="e.g. 350"
                              className="w-full pl-2.5 pr-14 py-1.5 rounded-lg bg-[#FAF8F5] border border-[#C8A96B] text-xs font-bold text-[#183D32] focus:ring-1 focus:ring-[#183D32]"
                            />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#8F6C2B] uppercase">
                              grams
                            </span>
                          </div>
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-[9px] text-[#888B83] uppercase tracking-wider">Presets:</span>
                            {[100, 150, 350, 750, 1500].map(g => (
                              <button
                                key={g}
                                type="button"
                                onClick={() => handleEditCustomGramsChange(String(g))}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${editPickerCustomGrams === String(g)
                                  ? 'bg-[#183D32] text-[#DFC471] border-[#183D32]'
                                  : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:bg-[#F8F6F0]'
                                  }`}
                              >
                                {g >= 1000 ? `${g / 1000}kg` : `${g}g`}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <select
                        value={editPickerVariantId}
                        onChange={e => handleEditVariantSelect(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs"
                      >
                        {prod.weightVariants && prod.weightVariants.length > 0 ? (
                          prod.weightVariants.map((v: any) => {
                            const vCost = getVariantBaseCost(v);
                            const p40 = v.sellingPrice || calculateDynamicSellingPrice(vCost, 40);
                            const p25 = calculateDynamicSellingPrice(vCost, 25);
                            return (
                              <option key={v.id} value={v.id}>
                                {v.weightLabel} — 40%: ₹{p40} | 25%: ₹{p25}
                              </option>
                            );
                          })
                        ) : (
                          <option value="">Standard ({prod.unit}) — ₹{prod.price}</option>
                        )}
                        <option value="custom">✨ Custom Weight (Enter Grams)...</option>
                      </select>
                    );
                  })()}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Custom Price (₹) *</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={editPickerUnitPrice}
                    onChange={e => setEditPickerUnitPrice(e.target.value)}
                    placeholder="e.g. 850"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold text-[#183D32] focus:border-[#183D32] focus:bg-white transition-colors"
                  />
                  {(() => {
                    const prod = catalogProducts.find(p => p.id === editPickerProductId);
                    if (!prod) return null;

                    if (editPickerVariantId === 'custom') {
                      const g = Math.max(1, Number(editPickerCustomGrams) || (prod.unit === 'gram' ? 10 : 350));
                      const calc = calculateCustomWeightPrice(prod, g);
                      const cost = calc.baseCost;
                      const p40 = calculateDynamicSellingPrice(cost, 40, g);
                      const p25 = calculateDynamicSellingPrice(cost, 25, g);
                      return (
                        <div className="space-y-1 mt-1">
                          <div className="text-[10px] text-[#245746] font-medium truncate" title={calc.formula}>
                            {calc.formula}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <button
                              type="button"
                              onClick={() => setEditPickerUnitPrice(String(p40))}
                              className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer"
                              title="Set to 40% profit rate"
                            >
                              40%: ₹{p40}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditPickerUnitPrice(String(p25))}
                              className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 font-bold hover:bg-amber-100 cursor-pointer"
                              title="Set to 25% profit rate"
                            >
                              25%: ₹{p25}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    const variant = prod.weightVariants?.find(v => v.id === editPickerVariantId);
                    const cost = variant ? getVariantBaseCost(variant) : getProductBaseCost(prod);
                    const vWeight = variant ? (parseWeightGrams(variant.weightLabel) || 1000) : (parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000));
                    const p40 = variant?.sellingPrice ? Number(variant.sellingPrice) : calculateDynamicSellingPrice(cost, 40, vWeight);
                    const p25 = calculateDynamicSellingPrice(cost, 25, vWeight);
                    return (
                      <div className="flex items-center gap-1.5 mt-1 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setEditPickerUnitPrice(String(p40))}
                          className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer"
                          title="Set to 40% profit rate"
                        >
                          40%: ₹{p40}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditPickerUnitPrice(String(p25))}
                          className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 font-bold hover:bg-amber-100 cursor-pointer"
                          title="Set to 25% profit rate"
                        >
                          25%: ₹{p25}
                        </button>
                      </div>
                    );
                  })()}
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-0.5">Qty</label>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={editPickerQuantity}
                    onChange={e => setEditPickerQuantity(Math.max(0.1, Number(e.target.value) || 1))}
                    className="w-full px-2 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold"
                  />
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleEditAddItem}
                    disabled={!editPickerProductId}
                    className={`w-full px-3 py-1.5 rounded-lg disabled:opacity-50 font-semibold cursor-pointer text-xs ${
                      editReplacingIndex !== null
                        ? 'bg-[#C8A96B] hover:bg-[#b89758] text-[#183D32]'
                        : 'bg-[#183D32] hover:bg-[#245746] text-white'
                    }`}
                  >
                    {editReplacingIndex !== null ? 'Replace Item' : '+ Add Item'}
                  </button>
                </div>
              </div>

              {/* Items List Table */}
              {editOrderItems.length > 0 ? (
                <div className="overflow-x-auto border border-[#E9E4D9] rounded-xl bg-white">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E4D9] bg-[#F8F6F0] text-[#888B83] text-[11px]">
                        <th className="py-2 px-3">Item</th>
                        <th className="py-2 px-2">Variant</th>
                        <th className="py-2 px-2">Unit Price (₹)</th>
                        <th className="py-2 px-2">Qty</th>
                        <th className="py-2 px-2">Subtotal</th>
                        <th className="py-2 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9E4D9]">
                      {editOrderItems.map((it, idx) => (
                        <tr
                          key={idx}
                          className={
                            editReplacingIndex === idx
                              ? 'bg-amber-50/80'
                              : 'hover:bg-[#FAF3E3]/40'
                          }
                        >
                          <td className="py-2 px-3 font-medium text-[#183D32]">
                            {it.productName}
                            {editReplacingIndex === idx && (
                              <span className="ml-1.5 text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                                Replacing...
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-[#5C6058]">
                            <span className="font-medium text-[#183D32]">{it.weightLabel || 'Base'}</span>
                            {!it.variantId && it.weightLabel && (
                              <span className="text-[10px] bg-[#EAE3D2] text-[#183D32] px-1.5 py-0.5 rounded font-bold ml-1.5 inline-block">
                                Custom
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-[#5C6058]">
                            <div className="flex items-center gap-1">
                              <span className="text-[#888B83]">₹</span>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={it.unitPrice}
                                onChange={e => handleEditUpdateItemPrice(idx, Number(e.target.value) || 0)}
                                className="w-20 px-1.5 py-0.5 rounded border border-[#E9E4D9] text-xs font-semibold bg-[#F8F6F0] focus:bg-white focus:border-[#183D32]"
                              />
                            </div>
                          </td>
                          <td className="py-2 px-2 font-semibold text-[#183D32]">
                            <input
                              type="number"
                              min={0.1}
                              step={0.1}
                              value={it.quantity}
                              onChange={e => handleEditUpdateItemQty(idx, Number(e.target.value) || 1)}
                              className="w-16 px-1.5 py-0.5 rounded border border-[#E9E4D9] text-xs font-semibold bg-[#F8F6F0] focus:bg-white focus:border-[#183D32]"
                            />
                          </td>
                          <td className="py-2 px-2 font-bold text-[#183D32]">{formatINR(it.subtotal)}</td>
                          <td className="py-2 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startReplaceEditItem(idx)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#DFD6C2] bg-[#FAF7EF] text-[#183D32] hover:bg-[#EAE3D2] text-[10px] font-semibold cursor-pointer"
                                title="Replace this item with another item"
                              >
                                <RefreshCw className="w-2.5 h-2.5 text-[#8F6C2B]" />
                                <span>Replace</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleEditRemoveItem(idx)}
                                className="text-[#C65B50] hover:text-red-700 p-1 cursor-pointer"
                                title="Remove item"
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
              ) : (
                <p className="text-center py-4 text-xs text-[#888B83] bg-white rounded-xl border border-dashed border-[#E9E4D9]">
                  No items in order. Select a product above to add.
                </p>
              )}

              {/* Live Parallel Inventory Delta Preview */}
              {(() => {
                const origMap = new Map<string, { name: string; unit: string; qty: number }>();
                const nextMap = new Map<string, { name: string; unit: string; qty: number }>();
                for (const oi of editOriginalItems) {
                  if (oi.allocationStatus === 'PENDING_PROCUREMENT') continue;
                  const prod = catalogProducts.find(p => p.id === oi.productId);
                  const unit = (prod?.unit as any) || 'kg';
                  const units =
                    oi.stockQuantity !== null && oi.stockQuantity !== undefined
                      ? Number(oi.stockQuantity)
                      : oi.weightLabel
                      ? getVariantStockUnits(oi.weightLabel, unit) * oi.quantity
                      : oi.quantity;
                  const prev = origMap.get(oi.productId);
                  origMap.set(oi.productId, {
                    name: oi.productName,
                    unit,
                    qty: Number(((prev?.qty || 0) + units).toFixed(3)),
                  });
                }
                for (const ni of editOrderItems) {
                  const prod = catalogProducts.find(p => p.id === ni.productId);
                  const unit = (prod?.unit as any) || 'kg';
                  const units = ni.weightLabel
                    ? getVariantStockUnits(ni.weightLabel, unit) * ni.quantity
                    : ni.quantity;
                  const prev = nextMap.get(ni.productId);
                  nextMap.set(ni.productId, {
                    name: ni.productName,
                    unit,
                    qty: Number(((prev?.qty || 0) + units).toFixed(3)),
                  });
                }
                const touchedIds = new Set([...origMap.keys(), ...nextMap.keys()]);
                const deltas: Array<{ id: string; name: string; unit: string; delta: number }> = [];
                for (const id of touchedIds) {
                  const o = origMap.get(id);
                  const n = nextMap.get(id);
                  const delta = Number(((o?.qty || 0) - (n?.qty || 0)).toFixed(3));
                  if (delta !== 0) {
                    deltas.push({
                      id,
                      name: n?.name || o?.name || id,
                      unit: n?.unit || o?.unit || 'kg',
                      delta,
                    });
                  }
                }
                if (deltas.length === 0) return null;
                return (
                  <div className="p-2.5 rounded-xl bg-white border border-[#DFD6C2] space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-[#5C6058]">
                      Parallel Inventory Adjustment on Save (
                      {(editingOrder?.fulfillmentSource || (isSuratCity(editCity || editingOrder?.shippingCity) ? 'SURAT' : 'NON_SURAT')) === 'NON_SURAT'
                        ? 'Non-Surat Pool'
                        : 'Surat Pool'}
                      )
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {deltas.map(d => (
                        <span
                          key={d.id}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${
                            d.delta > 0
                              ? 'bg-[#E7F3EE] text-[#187A4B] border-[#B7DEC9]'
                              : 'bg-[#FAF3E3] text-[#8F6C2B] border-[#E5DEC9]'
                          }`}
                        >
                          <span>
                            {d.delta > 0 ? `+${d.delta}` : d.delta} {d.unit}
                          </span>
                          <span>{d.name}</span>
                          <span className="opacity-75">
                            ({d.delta > 0 ? 'restored' : 'deducted'})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Order Totals Bar */}
              {editOrderItems.length > 0 && (
                <div className="p-3 bg-white rounded-xl border border-[#E9E4D9] flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div>
                    <span className="text-[#888B83]">Subtotal:</span>{' '}
                    <span className="font-semibold text-[#183D32]">{formatINR(editDraftSubtotal)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#888B83]">Shipping:</span>
                    <input
                      type="number"
                      min={0}
                      value={editShippingOverride !== '' ? editShippingOverride : editAutoShipping}
                      onChange={e => setEditShippingOverride(e.target.value)}
                      placeholder={String(editAutoShipping)}
                      className="w-20 px-2 py-1 rounded bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#888B83]">Discount:</span>
                    <input
                      type="number"
                      min={0}
                      value={editDiscountAmount}
                      onChange={e => setEditDiscountAmount(e.target.value)}
                      className="w-20 px-2 py-1 rounded bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-semibold"
                    />
                  </div>
                  <div className="text-sm font-bold text-[#183D32]">
                    <span>Total:</span> <span className="text-[#C8A96B]">{formatINR(editDraftTotal)}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Payment Details & Proof */}
            <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
              <div className="font-semibold text-[#183D32] flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Payment Details & Proof</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-1">Payment Method</label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 'upi', label: 'UPI' },
                      { id: 'cash', label: 'Cash' },
                      { id: 'card', label: 'Card' },
                      { id: 'cod', label: 'COD' },
                      ...(editingOrder?.paymentMethod && !['upi', 'cash', 'card', 'concierge invoice / cod'].includes(String(editingOrder.paymentMethod).toLowerCase())
                        ? [{ id: 'keep', label: String(editingOrder.paymentMethod) }]
                        : []),
                    ].map(pm => (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => setEditPaymentMethod(pm.id as any)}
                        className={`flex-1 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${editPaymentMethod === pm.id
                          ? 'bg-[#183D32] text-white border-[#183D32]'
                          : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:bg-[#F8F6F0]'
                          }`}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-1">Payment Status</label>
                  <select
                    value={editPaymentStatus}
                    onChange={e => setEditPaymentStatus(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium"
                  >
                    <option value="paid">Paid (Verified)</option>
                    <option value="pending">Pending</option>
                    <option value="cod">Cash on Delivery</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5C6058] mb-1">Transaction Ref / UTR</label>
                  <input
                    type="text"
                    value={editPaymentReference}
                    onChange={e => setEditPaymentReference(e.target.value)}
                    placeholder="e.g. UPI UTR or Card auth"
                    className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                  />
                </div>
              </div>

              {/* Payment Request Email Option (when payment is unpaid / pending / COD) */}
              {editPaymentStatus !== 'paid' && (
                <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#C8A96B] transition-all space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editSendPaymentEmail}
                      onChange={e => setEditSendPaymentEmail(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded text-[#183D32] accent-[#183D32] border-[#D8D1C3] cursor-pointer focus:ring-2 focus:ring-[#183D32]"
                    />
                    <div className="space-y-0.5">
                      <div className="font-semibold text-xs text-[#183D32] flex items-center gap-1.5 flex-wrap">
                        <Mail className="w-3.5 h-3.5 text-[#C8A96B]" />
                        <span>Send Payment Request Email to Customer</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#183D32] text-[#DFC471] font-bold">
                          Unpaid Order
                        </span>
                      </div>
                      <p className="text-[11px] text-[#5C6058] leading-relaxed">
                        Dispatches an itemized payment email with updated order balance ({formatINR(editDraftTotal)}), UPI payment ID, and payment proof submission instructions.
                      </p>
                    </div>
                  </label>

                  {editSendPaymentEmail && (
                    editCustomerEmail.trim() ? (
                      <div className="text-[11px] font-medium text-[#245746] flex items-center gap-1.5 pl-6 pt-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#245746] shrink-0" />
                        <span>Payment reminder will be sent to: <strong>{editCustomerEmail.trim()}</strong></span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-medium text-[#B25E09] flex items-center gap-1.5 pl-6 pt-0.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#B25E09] shrink-0" />
                        <span>Please enter customer email in <strong>Customer &amp; Delivery Details</strong> above to dispatch this payment email.</span>
                      </div>
                    )
                  )}
                </div>
              )}

              {/* Upload or Update Payment Screenshot */}
              <div className="pt-2 border-t border-[#E9E4D9]">
                <label className="block text-[11px] font-semibold text-[#183D32] mb-1.5">
                  Payment Screenshot / Receipt (Image or PDF)
                </label>
                {editPaymentScreenshotUrl ? (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#C8A96B] gap-3">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={editPaymentScreenshotUrl}
                        alt="Proof Preview"
                        className="w-12 h-12 object-cover rounded-lg border border-[#E9E4D9]"
                        onError={e => {
                          (e.currentTarget as HTMLElement).style.display = 'none';
                        }}
                      />
                      <div>
                        <div className="font-semibold text-[#183D32] flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-green-600" />
                          <span>Payment proof attached</span>
                        </div>
                        <a
                          href={editPaymentScreenshotUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-[#245746] hover:underline"
                        >
                          View full screenshot ↗
                        </a>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditPaymentScreenshotUrl('')}
                      className="text-xs text-[#C65B50] hover:text-red-700 font-medium px-2 py-1 rounded border border-[#E9E4D9] cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#E9E4D9] hover:border-[#183D32] text-xs font-medium text-[#183D32] cursor-pointer transition-colors shadow-sm">
                      <UploadCloud className="w-4 h-4 text-[#C8A96B]" />
                      <span>{uploadingEditProof ? 'Uploading Proof...' : 'Choose Screenshot / Image'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf"
                        disabled={uploadingEditProof}
                        onChange={handleEditProofUpload}
                        className="hidden"
                      />
                    </label>
                    <span className="text-[11px] text-[#888B83]">
                      Supports PNG, JPG, WEBP, or PDF (up to 5 MB)
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Internal Notes */}
            <div>
              <label className="block text-[11px] font-medium text-[#5C6058] mb-1">
                Internal Order Notes
              </label>
              <textarea
                rows={2}
                value={editInternalNotes}
                onChange={e => setEditInternalNotes(e.target.value)}
                placeholder="Internal administrative or delivery notes..."
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs resize-none"
              />
            </div>

            {/* Loss Data & Notes for P&L Record Only */}
            <div className="p-3.5 rounded-xl bg-[#FCECEB]/65 border border-[#E5B8B3] space-y-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editHasLossData}
                  onChange={e => setEditHasLossData(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded text-[#9E3D33] accent-[#9E3D33] border-[#D8D1C3] cursor-pointer focus:ring-2 focus:ring-[#9E3D33]"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold text-xs text-[#9E3D33] flex items-center gap-1.5 flex-wrap">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#9E3D33]" />
                    <span>Add Loss Data with Notes for P&amp;L Record</span>
                  </div>
                  <p className="text-[11px] text-[#5C6058]">
                    Customer Final Invoice stays unchanged ({formatINR(editDraftTotal)}). This loss amount will be recorded inside Sales &amp; Revenue P&amp;L with your notes.
                  </p>
                </div>
              </label>

              {editHasLossData && (
                <div className="pl-6 pt-1 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#9E3D33] mb-1">
                        Loss Amount for P&amp;L (₹) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        step="any"
                        required
                        value={editLossAmount}
                        onChange={e => setEditLossAmount(e.target.value)}
                        placeholder="e.g. 250"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-[#E5B8B3] text-xs font-bold text-[#9E3D33] focus:outline-none focus:border-[#9E3D33]"
                      />
                    </div>
                    <div className="p-2.5 rounded-lg bg-white border border-[#E9E4D9] text-[11px] space-y-0.5 tabular-nums">
                      <div className="flex justify-between text-[#5C6058]">
                        <span>Customer Invoice Total:</span>
                        <span className="font-semibold text-[#183D32]">{formatINR(editDraftTotal)}</span>
                      </div>
                      <div className="flex justify-between text-[#9E3D33]">
                        <span>Loss Recorded in P&amp;L:</span>
                        <span className="font-bold">
                          -{formatINR(Math.max(0, Number(editLossAmount) || 0))}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#9E3D33] mb-1">
                      Loss Notes / Reason *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={500}
                      value={editLossNotes}
                      onChange={e => setEditLossNotes(e.target.value)}
                      placeholder="e.g. Complimentary extra quantity / Damaged box replacement"
                      className="w-full px-3 py-2 rounded-lg bg-white border border-[#E5B8B3] text-xs text-[#252923] focus:outline-none focus:border-[#9E3D33]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-[#E9E4D9]">
              <div className="text-xs text-[#888B83] space-y-0.5">
                <div>
                  Updated Total: <strong className="text-base text-[#183D32] font-bold">{formatINR(editDraftTotal)}</strong>
                </div>
                {editHasLossData && Number(editLossAmount) > 0 && (
                  <div className="text-[11px] font-semibold text-[#9E3D33]">
                    P&amp;L Loss Recorded: -{formatINR(Number(editLossAmount))}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submittingEdit}
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E9E4D9] text-[#5C6058] hover:text-[#183D32] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingEdit || editOrderItems.length === 0}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] disabled:opacity-50 text-white font-semibold cursor-pointer shadow-md transition-all"
                >
                  <Edit3 className="w-4 h-4 text-[#C8A96B]" />
                  <span>{submittingEdit ? 'Saving Changes...' : 'Save Changes & Update Order'}</span>
                </button>
              </div>
            </div>
          </form>
        </AdminModal>

        <AdminPdfViewerModal
          open={Boolean(pdfPreview)}
          title={pdfPreview?.title || 'Invoice PDF'}
          subtitle={pdfPreview?.subtitle}
          src={pdfPreview?.url || null}
          onClose={() => setPdfPreview(null)}
        />

        {/* BATCH PAYMENT REMINDERS MODAL (CONSOLIDATED BY CUSTOMER) */}
        <AdminModal
          open={remindersModalOpen}
          onClose={() => setRemindersModalOpen(false)}
          title="Send Payment Request Reminders"
          subtitle={`Multiple pending orders for the same customer are automatically consolidated into ONE email (${unpaidCustomerGroups.length} customer(s), ${unpaidOrders.length} pending order(s))`}
          maxWidth="max-w-4xl"
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong className="block font-bold">Consolidated Customer Payment Statement</strong>
                <span>
                  If a customer has multiple unpaid orders, they receive <strong>one single email</strong> listing their total outstanding balance along with every pending order, product details, and quantities purchased.
                </span>
              </div>
            </div>

            {/* DIRECT PAYMENT INSTRUCTIONS MANAGEMENT PANEL (Edit / Update / Hide / Delete) */}
            <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#C8A96B]/70 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#183D32]" />
                  <div>
                    <div className="font-bold text-[#183D32] flex items-center gap-2">
                      <span>Direct Payment Instructions (Default Template)</span>
                      {paymentInstructions.deleted ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700 border border-red-200">
                          Deleted
                        </span>
                      ) : paymentInstructions.enabled ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          Visible to Customers
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-300">
                          Hidden from Customers
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#5C6058]">
                      {paymentInstructions.deleted
                        ? 'Direct Payment Instructions are currently deleted and will not appear in customer emails.'
                        : paymentInstructions.enabled
                          ? `UPI: ${paymentInstructions.upiId || '—'} · Beneficiary: ${paymentInstructions.beneficiary || '—'}`
                          : 'Currently hidden — customers will see itemized orders & balance without UPI/Direct Payment block.'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {paymentInstructions.deleted ? (
                    <button
                      type="button"
                      disabled={savingPaymentInstructions}
                      onClick={() => {
                        const restored = { ...EMPTY_PAYMENT_INSTRUCTIONS, enabled: true, deleted: false };
                        setPaymentInstructions(restored);
                        setEditingPaymentInstructions(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <PlusCircle className="w-3 h-3 text-[#C8A96B]" />
                      <span>Add / Restore Instructions</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={savingPaymentInstructions}
                        onClick={() => setEditingPaymentInstructions(v => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] hover:border-[#183D32] text-[#183D32] text-[11px] font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3 text-[#C8A96B]" />
                        <span>{editingPaymentInstructions ? 'Close Editor' : 'Edit / Update'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={savingPaymentInstructions}
                        onClick={() => {
                          const toggled = { ...paymentInstructions, enabled: !paymentInstructions.enabled };
                          void handleSavePaymentInstructions(
                            toggled,
                            toggled.enabled
                              ? 'Direct Payment Instructions are now visible to customers.'
                              : 'Direct Payment Instructions hidden from customers.'
                          );
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${paymentInstructions.enabled
                          ? 'bg-white border-[#E9E4D9] text-[#5C6058] hover:text-[#183D32]'
                          : 'bg-[#183D32] border-[#183D32] text-white'
                          }`}
                        title={
                          paymentInstructions.enabled
                            ? 'Hide Direct Payment Instructions from customer emails'
                            : 'Show Direct Payment Instructions in customer emails'
                        }
                      >
                        {paymentInstructions.enabled ? (
                          <>
                            <EyeOff className="w-3 h-3" />
                            <span>Hide</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3 h-3 text-[#C8A96B]" />
                            <span>Show</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={savingPaymentInstructions}
                        onClick={() => void handleDeletePaymentInstructions()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                        title="Delete Direct Payment Instructions permanently"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Inline Editor Form for Direct Payment Instructions */}
              {editingPaymentInstructions && !paymentInstructions.deleted && (
                <div className="pt-3 border-t border-[#E9E4D9] space-y-2.5 bg-white p-3 rounded-xl border">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#252923] mb-1">Heading</label>
                      <input
                        value={paymentInstructions.heading}
                        onChange={e => setPaymentInstructions(p => ({ ...p, heading: e.target.value }))}
                        placeholder="Direct Payment Instructions"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#252923] mb-1">
                        Payment Method Label
                      </label>
                      <input
                        value={paymentInstructions.methodLabel}
                        onChange={e => setPaymentInstructions(p => ({ ...p, methodLabel: e.target.value }))}
                        placeholder="Store UPI ID (Google Pay / PhonePe / Paytm / BHIM)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#252923] mb-1">
                        UPI ID / Payment Handle
                      </label>
                      <input
                        value={paymentInstructions.upiId}
                        onChange={e => setPaymentInstructions(p => ({ ...p, upiId: e.target.value }))}
                        placeholder="aseth9588-1@okhdfcbank"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#252923] mb-1">
                        Beneficiary Name
                      </label>
                      <input
                        value={paymentInstructions.beneficiary}
                        onChange={e => setPaymentInstructions(p => ({ ...p, beneficiary: e.target.value }))}
                        placeholder="Seth And Sons DryFruits"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#252923] mb-1">
                      Intro Text <span className="font-normal text-[#888B83]">(use {'{amount}'} for total pending balance)</span>
                    </label>
                    <input
                      value={paymentInstructions.introTemplate}
                      onChange={e => setPaymentInstructions(p => ({ ...p, introTemplate: e.target.value }))}
                      placeholder="To settle your invoice balance of {amount}, please complete payment via UPI:"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#252923] mb-1">
                      Bank / Custom Extra Details (Optional)
                    </label>
                    <input
                      value={paymentInstructions.extraDetails}
                      onChange={e => setPaymentInstructions(p => ({ ...p, extraDetails: e.target.value }))}
                      placeholder="e.g., Bank A/C, IFSC code, or custom payment note..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#252923] mb-1">
                      Confirmation &amp; WhatsApp Footer Note
                    </label>
                    <textarea
                      rows={2}
                      value={paymentInstructions.footerNote}
                      onChange={e => setPaymentInstructions(p => ({ ...p, footerNote: e.target.value }))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs resize-none"
                    />
                  </div>

                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPaymentInstructions(EMPTY_PAYMENT_INSTRUCTIONS)}
                      className="px-3 py-1.5 rounded-lg border border-[#E9E4D9] text-[#5C6058] hover:text-[#183D32] text-[11px] font-semibold cursor-pointer"
                    >
                      Reset Default Text
                    </button>
                    <button
                      type="button"
                      disabled={savingPaymentInstructions}
                      onClick={() => void handleSavePaymentInstructions()}
                      className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5 text-[#C8A96B]" />
                      <span>{savingPaymentInstructions ? 'Updating...' : 'Update & Save Instructions'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Select All Controls */}
            {(() => {
              const selectedCustomerCount = unpaidCustomerGroups.filter(g =>
                g.orders.some(o => selectedReminderOrderNumbers.includes(o.orderNumber))
              ).length;
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="text-[11px] text-[#5C6058]">
                      Selected: <strong>{selectedReminderOrderNumbers.length}</strong> of {unpaidOrders.length} orders{' '}
                      &rarr;{' '}
                      <strong className="text-[#183D32]">
                        {selectedCustomerCount} Consolidated {selectedCustomerCount === 1 ? 'Email' : 'Emails'}
                      </strong>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedReminderOrderNumbers(unpaidOrders.map(o => o.orderNumber))}
                        className="text-[11px] font-semibold text-[#183D32] hover:underline cursor-pointer"
                      >
                        Select All
                      </button>
                      <span className="text-[#888B83]">·</span>
                      <button
                        type="button"
                        onClick={() => setSelectedReminderOrderNumbers([])}
                        className="text-[11px] font-semibold text-[#888B83] hover:underline cursor-pointer"
                      >
                        Clear Selection
                      </button>
                    </div>
                  </div>

                  {/* Customer-Grouped Pending Orders List */}
                  <div className="max-h-[380px] overflow-y-auto rounded-xl border border-[#E9E4D9] bg-white divide-y divide-[#E9E4D9]">
                    {unpaidCustomerGroups.map(group => {
                      const groupOrderNums = group.orders.map(o => o.orderNumber);
                      const selectedInGroup = group.orders.filter(o =>
                        selectedReminderOrderNumbers.includes(o.orderNumber)
                      );
                      const selectedTotal = selectedInGroup.reduce(
                        (sum, o) => sum + Number(o.totalAmount || 0),
                        0
                      );
                      const allSelected = selectedInGroup.length === group.orders.length;

                      const custOverride = customerInstructionOverrides[group.customerKey] || {};
                      const custInstrEffective: DirectPaymentInstructionsConfig = {
                        ...paymentInstructions,
                        ...custOverride,
                        enabled:
                          paymentInstructions.deleted && custOverride.deleted !== false
                            ? false
                            : typeof custOverride.enabled === 'boolean'
                              ? custOverride.enabled
                              : paymentInstructions.enabled,
                      };
                      const isCustEditorOpen = editingCustomerInstructionKey === group.customerKey;

                      return (
                        <div key={group.customerKey} className="p-3.5 space-y-2.5 bg-white">
                          {/* Customer Group Header */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#F1EDE4]">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={allSelected}
                                onChange={() => {
                                  setSelectedReminderOrderNumbers(prev => {
                                    if (allSelected) {
                                      return prev.filter(n => !groupOrderNums.includes(n));
                                    }
                                    const set = new Set([...prev, ...groupOrderNums]);
                                    return Array.from(set);
                                  });
                                }}
                                className="rounded border-[#C8A96B] text-[#183D32] focus:ring-[#C8A96B] cursor-pointer"
                                title="Select or deselect all pending orders for this customer"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-sm text-[#183D32]">{group.customerName}</span>
                                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-[#183D32] text-[#DFC471]">
                                    {group.orders.length > 1
                                      ? `${group.orders.length} Orders → 1 Consolidated Email`
                                      : '1 Pending Order'}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[#5C6058]">
                                  &lt;{group.customerEmail || 'No email'}&gt;
                                  {group.customerPhone ? ` · ${group.customerPhone}` : ''}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <div className="text-right mr-1">
                                <div className="text-[10px] text-[#888B83] uppercase font-semibold">
                                  Outstanding ({selectedInGroup.length}/{group.orders.length})
                                </div>
                                <div className="font-extrabold text-sm text-[#8F6C2B] tabular-nums">
                                  {formatINR(selectedTotal)}
                                </div>
                              </div>

                              {/* Per-Customer Hide / Show Direct Payment Instructions Toggle */}
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomerInstructionOverrides(prev => ({
                                    ...prev,
                                    [group.customerKey]: {
                                      ...(prev[group.customerKey] || {}),
                                      deleted: false,
                                      enabled: !custInstrEffective.enabled,
                                    },
                                  }));
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-semibold cursor-pointer transition ${custInstrEffective.enabled
                                  ? 'bg-[#F8F6F0] border-[#E9E4D9] text-[#183D32] hover:border-[#183D32]'
                                  : 'bg-gray-100 border-gray-300 text-gray-700'
                                  }`}
                                title={
                                  custInstrEffective.enabled
                                    ? 'Hide Direct Payment Instructions for this customer'
                                    : 'Show Direct Payment Instructions for this customer'
                                }
                              >
                                {custInstrEffective.enabled ? (
                                  <>
                                    <Eye className="w-3 h-3 text-[#245746]" />
                                    <span>Instructions: Shown</span>
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className="w-3 h-3 text-gray-500" />
                                    <span>Instructions: Hidden</span>
                                  </>
                                )}
                              </button>

                              {/* Per-Customer Edit Payment Instructions */}
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingCustomerInstructionKey(prev =>
                                    prev === group.customerKey ? null : group.customerKey
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E9E4D9] bg-white hover:border-[#C8A96B] text-[#183D32] text-[10px] font-semibold cursor-pointer"
                                title="Customize Direct Payment Instructions for this customer"
                              >
                                <Edit3 className="w-3 h-3 text-[#C8A96B]" />
                                <span>{isCustEditorOpen ? 'Done' : 'Edit'}</span>
                              </button>

                              {/* Preview Consolidated Email for this Customer */}
                              <button
                                type="button"
                                disabled={selectedInGroup.length === 0 || reminderPreviewLoading}
                                onClick={() =>
                                  void handlePreviewOrderReminder(
                                    selectedInGroup.map(o => o.orderNumber),
                                    { customerKey: group.customerKey }
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF3E3] border border-[#E8D5A7] text-[#8F6C2B] hover:bg-[#F3E6C8] text-[10px] font-bold cursor-pointer disabled:opacity-40"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Preview Consolidated</span>
                              </button>
                            </div>
                          </div>

                          {/* Per-Customer Direct Payment Instructions Quick Customizer */}
                          {isCustEditorOpen && (
                            <div className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#D9C48C] space-y-2">
                              <div className="flex items-center justify-between text-[11px] font-bold text-[#183D32]">
                                <span>Custom Direct Payment Instructions for {group.customerName}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCustomerInstructionOverrides(prev => {
                                      const next = { ...prev };
                                      delete next[group.customerKey];
                                      return next;
                                    });
                                    setEditingCustomerInstructionKey(null);
                                  }}
                                  className="text-[10px] text-red-700 hover:underline font-semibold cursor-pointer"
                                >
                                  Delete / Reset Custom Override
                                </button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  value={custInstrEffective.upiId}
                                  onChange={e =>
                                    setCustomerInstructionOverrides(prev => ({
                                      ...prev,
                                      [group.customerKey]: {
                                        ...(prev[group.customerKey] || {}),
                                        deleted: false,
                                        enabled: true,
                                        upiId: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Custom UPI ID for this customer"
                                  className="px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-white font-mono text-[11px]"
                                />
                                <input
                                  value={custInstrEffective.extraDetails}
                                  onChange={e =>
                                    setCustomerInstructionOverrides(prev => ({
                                      ...prev,
                                      [group.customerKey]: {
                                        ...(prev[group.customerKey] || {}),
                                        deleted: false,
                                        enabled: true,
                                        extraDetails: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Custom payment note / bank instruction for this customer..."
                                  className="px-2.5 py-1.5 rounded-lg border border-[#E9E4D9] bg-white text-[11px]"
                                />
                              </div>
                            </div>
                          )}

                          {/* Pending Orders belonging to this Customer */}
                          <div className="space-y-1.5 pl-6">
                            {group.orders.map(ord => {
                              const isSelected = selectedReminderOrderNumbers.includes(ord.orderNumber);
                              const itemsList = (ord.items || []).map(
                                it => `${it.productName} (Qty: ${it.quantity} · ${it.weightLabel || it.unit || 'unit'})`
                              );
                              return (
                                <div
                                  key={ord.id}
                                  onClick={() => {
                                    setSelectedReminderOrderNumbers(prev =>
                                      prev.includes(ord.orderNumber)
                                        ? prev.filter(n => n !== ord.orderNumber)
                                        : [...prev, ord.orderNumber]
                                    );
                                  }}
                                  className={`p-2.5 rounded-xl border flex items-start justify-between gap-3 cursor-pointer transition ${isSelected
                                    ? 'bg-[#FAF8F5] border-[#C8A96B]/70'
                                    : 'bg-[#FBFBF9] border-[#E9E4D9] opacity-65 hover:opacity-100'
                                    }`}
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => { }}
                                      className="mt-0.5 rounded border-[#C8A96B] text-[#183D32] focus:ring-[#C8A96B] cursor-pointer"
                                    />
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-bold text-[#183D32]">#{ord.orderNumber}</span>
                                        <span className="text-[10px] px-1.5 py-0.2 rounded-full font-bold bg-[#FFF4E5] text-[#B25E09] border border-[#FFE2B8]">
                                          {ord.paymentStatus.toUpperCase()} ({ord.paymentMethod})
                                        </span>
                                        <span className="text-[10px] text-[#888B83]">
                                          {new Date(ord.createdAt).toLocaleDateString('en-IN')}
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-[#5C6058] mt-1 flex flex-wrap gap-1">
                                        {itemsList.length > 0 ? (
                                          itemsList.map((txt, idx) => (
                                            <span
                                              key={idx}
                                              className="inline-block px-1.5 py-0.5 rounded bg-white border border-[#E9E4D9] text-[10px]"
                                            >
                                              {txt}
                                            </span>
                                          ))
                                        ) : (
                                          <span className="text-[10px] text-[#888B83]">Standard harvest selections</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="text-right shrink-0">
                                    <div className="font-bold text-xs text-[#183D32] tabular-nums">
                                      {formatINR(ord.totalAmount)}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Modal Actions */}
                  <div className="flex justify-between items-center pt-2 border-t border-[#E9E4D9]">
                    <button
                      type="button"
                      onClick={() => setRemindersModalOpen(false)}
                      className="px-4 py-2 rounded-xl border border-[#E9E4D9] text-[#5C6058] hover:bg-[#F8F6F0] cursor-pointer font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSendBatchOrderReminders}
                      disabled={sendingReminders || selectedReminderOrderNumbers.length === 0}
                      className="px-5 py-2 rounded-xl bg-[#8F6C2B] hover:bg-[#735520] text-white font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-sm transition"
                    >
                      <Send className="w-3.5 h-3.5 text-[#E9E4D9]" />
                      <span>
                        {sendingReminders
                          ? 'Dispatching Consolidated Emails...'
                          : `Send ${selectedCustomerCount} Consolidated ${selectedCustomerCount === 1 ? 'Email' : 'Emails'
                          } (${selectedReminderOrderNumbers.length} Orders)`}
                      </span>
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </AdminModal>

        {/* CONSOLIDATED / SINGLE PAYMENT REMINDER EMAIL PREVIEW MODAL */}
        <AdminModal
          open={Boolean(reminderPreviewModal)}
          onClose={() => setReminderPreviewModal(null)}
          title={
            reminderPreviewModal && reminderPreviewModal.orderCount > 1
              ? `Consolidated Payment Request Preview (${reminderPreviewModal.orderCount} Orders)`
              : `Payment Reminder Preview — #${reminderPreviewModal?.orderNumber || ''}`
          }
          subtitle={`Recipient: ${reminderPreviewModal?.customerName || ''} (${reminderPreviewModal?.customerEmail || ''}) • Outstanding Due: ${reminderPreviewModal?.totalStr || ''}`}
          maxWidth="max-w-4xl"
        >
          {reminderPreviewModal && (
            <div className="space-y-4 text-xs">
              {/* Meta Header + Direct Payment Instructions Toggle */}
              <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E9E4D9] flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[#888B83] font-semibold w-16">Subject:</span>
                    <span className="font-bold text-[#183D32] text-sm">{reminderPreviewModal.subject}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="text-[#888B83] font-semibold w-16">Recipient:</span>
                    <span className="font-medium text-[#245746] bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      {reminderPreviewModal.customerName} &lt;{reminderPreviewModal.customerEmail}&gt;
                    </span>
                    <span className="font-bold text-[#8F6C2B] bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                      Total Due: {reminderPreviewModal.totalStr} ({reminderPreviewModal.orderCount}{' '}
                      {reminderPreviewModal.orderCount === 1 ? 'Order' : 'Orders'})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Live Toggle Direct Payment Instructions in Preview */}
                  <button
                    type="button"
                    disabled={reminderPreviewLoading}
                    onClick={() => {
                      const currentlyVisible = Boolean(
                        reminderPreviewModal.directPaymentInstructionsUsed?.enabled &&
                        !reminderPreviewModal.directPaymentInstructionsUsed?.deleted
                      );
                      const nextEnabled = !currentlyVisible;
                      const nextCfg: DirectPaymentInstructionsConfig = {
                        ...(reminderPreviewModal.directPaymentInstructionsUsed || paymentInstructions),
                        deleted: false,
                        enabled: nextEnabled,
                      };
                      if (reminderPreviewModal.customerKey) {
                        setCustomerInstructionOverrides(prev => ({
                          ...prev,
                          [reminderPreviewModal.customerKey!]: {
                            ...(prev[reminderPreviewModal.customerKey!] || {}),
                            deleted: false,
                            enabled: nextEnabled,
                          },
                        }));
                      }
                      void handlePreviewOrderReminder(reminderPreviewModal.orderNumbers, {
                        customerKey: reminderPreviewModal.customerKey,
                        overrideInstructions: nextCfg,
                      });
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition ${reminderPreviewModal.directPaymentInstructionsUsed?.enabled &&
                      !reminderPreviewModal.directPaymentInstructionsUsed?.deleted
                      ? 'bg-white border-[#C8A96B] text-[#183D32] hover:bg-[#F8F6F0]'
                      : 'bg-[#183D32] border-[#183D32] text-white'
                      }`}
                  >
                    {reminderPreviewModal.directPaymentInstructionsUsed?.enabled &&
                      !reminderPreviewModal.directPaymentInstructionsUsed?.deleted ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5 text-[#8F6C2B]" />
                        <span>Hide Direct Payment Instructions</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
                        <span>Show Direct Payment Instructions</span>
                      </>
                    )}
                  </button>

                  {/* Device Switcher */}
                  <div className="flex items-center gap-1 p-1 bg-white rounded-lg border border-[#E9E4D9]">
                    <button
                      type="button"
                      onClick={() => setReminderPreviewDevice('desktop')}
                      className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition ${reminderPreviewDevice === 'desktop'
                        ? 'bg-[#183D32] text-white'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                        }`}
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      <span>Desktop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReminderPreviewDevice('mobile')}
                      className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer transition ${reminderPreviewDevice === 'mobile'
                        ? 'bg-[#183D32] text-white'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                        }`}
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Mobile</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Rendered Email Frame */}
              <div className="p-4 bg-[#F2EDE4] rounded-2xl border border-[#D9C48C] flex justify-center overflow-x-auto">
                <iframe
                  title="Rendered Payment Reminder Preview"
                  srcDoc={reminderPreviewModal.html}
                  className="rounded-xl border border-[#D9C48C] shadow-md bg-white transition-all"
                  style={{
                    width: reminderPreviewDevice === 'mobile' ? '390px' : '650px',
                    height: '560px',
                  }}
                />
              </div>

              {/* Actions */}
              <div className="flex justify-between items-center pt-2 border-t border-[#E9E4D9]">
                <button
                  type="button"
                  onClick={() => setReminderPreviewModal(null)}
                  className="px-4 py-2 rounded-xl border border-[#E9E4D9] hover:bg-[#F8F6F0] cursor-pointer font-semibold text-[#5C6058]"
                >
                  Close Preview
                </button>
                <button
                  type="button"
                  onClick={() => void handleDispatchPreviewedReminder()}
                  disabled={sendingReminders}
                  className="px-6 py-2 rounded-xl bg-[#8F6C2B] hover:bg-[#735520] text-white font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-sm transition"
                >
                  <Send className="w-3.5 h-3.5 text-[#E9E4D9]" />
                  <span>
                    {sendingReminders
                      ? 'Dispatching...'
                      : `Dispatch ${reminderPreviewModal.orderCount > 1 ? 'Consolidated ' : ''}Reminder (${reminderPreviewModal.totalStr
                      })`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </AdminModal>

        {/* Create Purchase Request (PO) for Surat On-Demand Order */}
        <AdminModal
          open={Boolean(poModalOrder)}
          onClose={() => setPoModalOrder(null)}
          title="Create Purchase Request (Surat PO)"
          subtitle={poModalOrder ? `For Order #${poModalOrder.orderNumber}` : ''}
          maxWidth="max-w-2xl"
        >
          <form onSubmit={handleCreateOrderPoSubmit} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[#5C6058]">
              Creates a Purchase Order in Surat Warehouse linked to{' '}
              <strong className="text-[#183D32]">#{poModalOrder?.orderNumber}</strong> without modifying
              Catalog Product Purchase Cost. When received in inventory, click{' '}
              <strong className="text-[#183D32]">Allocate Product Quantity to Order</strong> in the Order
              Details panel.
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Supplier *</label>
                <select
                  required
                  value={poSupplierId}
                  onChange={e => setPoSupplierId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#E9E4D9]"
                >
                  <option value="">Select Supplier...</option>
                  {poSuppliers.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.supplierName}
                      {s.businessName && s.businessName !== s.supplierName ? ` (${s.businessName})` : ''}
                    </option>
                  ))}
                </select>
                {poSuppliers.length === 0 && (
                  <p className="text-[10px] text-[#9E3D33] mt-1">
                    No active suppliers found. Please add a supplier in Suppliers first.
                  </p>
                )}
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Purchase Date *</label>
                <input
                  type="date"
                  required
                  value={poDate}
                  onChange={e => setPoDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#E9E4D9]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-[#183D32]">Order Items Requiring Procurement</div>
              <div className="space-y-2">
                {poItemsDraft.map((it, idx) => (
                  <div
                    key={it.productId}
                    className="grid sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-[#FAF7EF] border border-[#E9E4D9]"
                  >
                    <div className="sm:col-span-5 min-w-0">
                      <div className="font-semibold text-[#183D32] truncate">{it.productName}</div>
                      <div className="text-[10px] text-[#6B6F66]">
                        Order Need: {it.orderedQty} {it.unit} · In Stock: {it.currentStock} {it.unit}
                      </div>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] text-[#6B6F66] mb-0.5">
                        PO Qty ({it.unit}) *
                      </label>
                      <input
                        type="number"
                        min={0.01}
                        step="any"
                        required
                        value={it.quantity}
                        onChange={e => {
                          const v = Math.max(0.01, Number(e.target.value) || 0);
                          setPoItemsDraft(prev => prev.map((row, i) => (i === idx ? { ...row, quantity: v } : row)));
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] text-[#6B6F66] mb-0.5">Cost / {it.unit} (₹) *</label>
                      <input
                        type="number"
                        min={1}
                        step="any"
                        required
                        value={it.purchasePrice}
                        onChange={e => {
                          const v = Math.max(1, Number(e.target.value) || 1);
                          setPoItemsDraft(prev =>
                            prev.map((row, i) => (i === idx ? { ...row, purchasePrice: v } : row))
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] text-[#6B6F66] mb-0.5">GST %</label>
                      <input
                        type="number"
                        min={0}
                        max={28}
                        value={it.gstRate}
                        onChange={e => {
                          const v = Math.min(28, Math.max(0, Number(e.target.value) || 0));
                          setPoItemsDraft(prev => prev.map((row, i) => (i === idx ? { ...row, gstRate: v } : row)));
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 items-center">
              <label className="flex items-center gap-2 cursor-pointer font-medium text-[#183D32]">
                <input
                  type="checkbox"
                  checked={poReceiveImmediately}
                  onChange={e => setPoReceiveImmediately(e.target.checked)}
                  className="accent-[#183D32] rounded"
                />
                <span>Receive immediately into Surat Inventory (ready to allocate)</span>
              </label>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Payment Status</label>
                <select
                  value={poPaymentStatus}
                  onChange={e => setPoPaymentStatus(e.target.value as 'pending' | 'paid')}
                  className="w-full px-3 py-1.5 rounded-xl bg-white border border-[#E9E4D9]"
                >
                  <option value="pending">Pending Payables</option>
                  <option value="paid">Paid Immediately</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#183D32] mb-1">PO Notes</label>
              <input
                type="text"
                value={poNotes}
                onChange={e => setPoNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#E9E4D9]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E9E4D9]">
              <button
                type="button"
                onClick={() => setPoModalOrder(null)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingPo || !poSupplierId}
                className="px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingPo ? 'Creating PO...' : 'Create Purchase Order'}
              </button>
            </div>
          </form>
        </AdminModal>
      </div>
    </AdminLayout>
  );
}
