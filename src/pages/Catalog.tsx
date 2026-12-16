import { useState, useMemo, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CatalogProduct,
  BRAND_CONFIG,
  calculateOrderShippingCharge,
  isKesarProduct,
  isSuratCity,
  SURAT_SHIPPING_FEE,
  OTHER_CITY_SHIPPING_FEE,
  NON_SURAT_FREE_SHIPPING_THRESHOLD,
  GUEST_HIDDEN_PRODUCT_IDS,
  type ProductWeightVariant,
} from '../data/products';
import {
  formatINR,
  getProductPackOptions,
  parseWeightGrams,
} from '../utils/priceCalculator';
import {
  formatInventoryQty,
  getAvailablePackCount,
  getProductInventoryQty,
  getProductPackBreakdown,
  isPackVariantAvailable,
  isProductAvailableInInventory,
  selectDefaultAvailablePack,
  sortCatalogProducts,
  type CatalogSortOption,
} from '../utils/catalogInventory';
import { useRef as useAnalyticsRef } from 'react';
import { generateWhatsAppUrl } from '../utils/whatsapp';
import { useAuth } from '../context/AuthContext';
import {
  trackCategoryView,
  trackProductView,
  trackSearchUsed,
} from '../services/analytics/analytics';
import {
  AddressItem,
  apiRequest,
  ApiError,
  PersistedOrder,
} from '../services/api';
import ScrollReveal from '../components/ScrollReveal';
import PageHeaderMountainBackdrop from '../components/PageHeaderMountainBackdrop';
import confetti from 'canvas-confetti';
import {
  Search,
  ShoppingBag,
  Plus,
  Minus,
  Check,
  Sparkles,
  SlidersHorizontal,
  X,
  Trash2,
  Send,
  MessageCircle,
  Gift,
  AlertCircle,
  ChevronDown,
  MapPin,
  Film,
  Volume2,
  VolumeX,
  Heart,
  Truck,
  Tag,
  Lock,
  List,
  RotateCcw,
  Eye,
  Package,
  Ban,
  Crown,
  Maximize2,
  Leaf,
  ShieldCheck,
} from 'lucide-react';

interface CatalogProps {
  cartItems: Record<string, number>;
  onUpdateQuantity: (cartKey: string, quantity: number) => void;
  onClearCart: () => void;
  openCartSignal?: number;
  onOpenCart?: () => void;
}

const DEFAULT_FALLBACK_IMG =
  '/assets/aistudio/d4c33b6c127da3b7594b2dc2bf6ad056_21202fa1.jpg';

const PRICE_PRESETS = [
  { id: 'all', label: 'All Prices', min: null, max: null },
  { id: 'under-500', label: 'Under ₹500', min: 0, max: 500 },
  { id: '500-1000', label: '₹500 – ₹1,000', min: 500, max: 1000 },
  { id: '1000-1500', label: '₹1,000 – ₹1,500', min: 1000, max: 1500 },
  { id: '1500-plus', label: '₹1,500+', min: 1500, max: null },
] as const;

const GRADE_FILTERS = [
  { id: 'in-shell', label: 'In-Shell Walnuts' },
  { id: 'kernels', label: 'Kernels / Giri' },
  { id: 'organic', label: 'Organic & Wild' },
  { id: 'snow-white', label: 'Snow / Milky White' },
  { id: 'star-reserve', label: 'Star Reserve (3★–7★)' },
] as const;

function getEffectivePackPrice(pack: ProductWeightVariant): number {
  if (
    pack.discountPrice &&
    pack.discountPrice > 0 &&
    pack.discountPrice < pack.sellingPrice
  ) {
    return pack.discountPrice;
  }
  return pack.sellingPrice;
}

function getDefaultPack(
  product: CatalogProduct,
  packs: ProductWeightVariant[],
  preferredLabel?: string
): ProductWeightVariant {
  return selectDefaultAvailablePack(product, packs, preferredLabel);
}

function parseCartKey(cartKey: string): { productId: string; variantId: string | null } {
  const sepIdx = cartKey.indexOf('::');
  if (sepIdx === -1) return { productId: cartKey, variantId: null };
  return {
    productId: cartKey.slice(0, sepIdx),
    variantId: cartKey.slice(sepIdx + 2) || null,
  };
}

function matchesOriginRegion(productOrigin: string, region: string): boolean {
  if (region === 'all') return true;
  return productOrigin.toLowerCase().includes(region.toLowerCase());
}

function matchesGradeType(product: CatalogProduct, gradeId: string): boolean {
  const hay = `${product.name} ${product.subtitle} ${product.grade} ${product.description}`.toLowerCase();
  switch (gradeId) {
    case 'in-shell':
      return hay.includes('in-shell') || hay.includes('साबुत');
    case 'kernels':
      return hay.includes('kernel') || hay.includes('giri') || hay.includes('halves') || hay.includes('pieces');
    case 'organic':
      return hay.includes('organic') || hay.includes('wild');
    case 'snow-white':
      return hay.includes('milky') || hay.includes('snow');
    case 'star-reserve':
      return /\b[3457][-\s]?star\b/i.test(hay);
    default:
      return true;
  }
}

export default function Catalog({
  cartItems,
  onUpdateQuantity,
  onClearCart,
  openCartSignal,
  onOpenCart,
}: CatalogProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, products, categories: adminCategories, publicSettings, isSurat } = useAuth();
  const hasShippingCity = Boolean(user?.shippingAddress?.city?.trim());
  const isSuratUser = Boolean(user && hasShippingCity && (isSurat || isSuratCity(user?.shippingAddress?.city)));
  const isNonSuratAuthUser = Boolean(user && hasShippingCity && !isSuratUser);
  const [stockLimitAlert, setStockLimitAlert] = useState<string | null>(null);

  useEffect(() => {
    if (!stockLimitAlert) return;
    const timer = setTimeout(() => setStockLimitAlert(null), 3500);
    return () => clearTimeout(timer);
  }, [stockLimitAlert]);

  // Sidebar & Toolbar Filter States
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedPackFilter, setSelectedPackFilter] = useState<string>('all');
  const [pricePreset, setPricePreset] = useState<string>('all');
  const [minPriceInput, setMinPriceInput] = useState<string>('');
  const [maxPriceInput, setMaxPriceInput] = useState<string>('');
  const [selectedGrades, setSelectedGrades] = useState<string[]>([]);
  const [selectedOrigin, setSelectedOrigin] = useState<string>('all');
  const [inStockOnly, setInStockOnly] = useState<boolean>(false);
  const [featuredOnly, setFeaturedOnly] = useState<boolean>(false);
  const [reelOnly, setReelOnly] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [focusedProductId, setFocusedProductId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<CatalogSortOption>('featured');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Accordion states inside filter sidebar
  const [openSections, setOpenSections] = useState({
    categories: true,
    packSize: true,
    price: true,
    grade: true,
    origin: true,
    availability: true,
  });

  // Pack selection & Pack Quantity state per product
  const [selectedPackIdByProduct, setSelectedPackIdByProduct] = useState<Record<string, string>>({});
  const [draftPackCount, setDraftPackCount] = useState<Record<string, number>>({});
  const [addedAnimationKey, setAddedAnimationKey] = useState<string | null>(null);
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(new Set());
  const [savedAddresses, setSavedAddresses] = useState<AddressItem[]>([]);

  // Detail Modal State
  const [detailProduct, setDetailProduct] = useState<CatalogProduct | null>(null);
  const [detailActiveImgIndex, setDetailActiveImgIndex] = useState<number>(0);
  const [detailMediaTab, setDetailMediaTab] = useState<'photos' | 'video'>('photos');
  const [isDetailVideoMuted, setIsDetailVideoMuted] = useState<boolean>(true);
  const [isDetailZoomed, setIsDetailZoomed] = useState<boolean>(false);
  const detailVideoRef = useRef<HTMLVideoElement | null>(null);
  const catalogResultsRef = useRef<HTMLElement | null>(null);

  const scrollToCatalogResults = () => {
    if (typeof window === 'undefined') return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.requestAnimationFrame(() => {
      catalogResultsRef.current?.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  };

  const applyFilterOption = (applyFn: () => void, idPrefix?: string) => {
    applyFn();
    if (idPrefix === 'mobile') {
      setMobileFiltersOpen(false);
    }
    scrollToCatalogResults();
  };

  useEffect(() => {
    if (openCartSignal && openCartSignal > 0) {
      onOpenCart?.();
    }
  }, [openCartSignal, onOpenCart]);

  // Scroll smoothly up to the top whenever the Catalog page is entered or query params change
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const raf = window.requestAnimationFrame(() => {
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [location.search]);

  // Sync deep-linked ?product=, ?category=, or ?search= params cleanly
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const productParam = params.get('product')?.trim();
    const categoryParam = params.get('category')?.trim();
    const searchParam = params.get('search')?.trim();

    if (productParam) {
      const matched = products.find(
        p =>
          p.id.toLowerCase() === productParam.toLowerCase() ||
          p.name.toLowerCase() === productParam.toLowerCase()
      );
      setFocusedProductId(matched ? matched.id : productParam);
      setSelectedCategoryId('all');
      setSelectedPackFilter('all');
      setPricePreset('all');
      setMinPriceInput('');
      setMaxPriceInput('');
      setSelectedGrades([]);
      setSelectedOrigin('all');
      setInStockOnly(false);
      setFeaturedOnly(false);
      setReelOnly(false);
      setSearchQuery('');
      return;
    }

    setFocusedProductId(null);
    if (categoryParam) {
      setSelectedCategoryId(categoryParam);
    }
    if (searchParam) {
      setSearchQuery(searchParam);
    }
  }, [location.search, products]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (detailProduct) setDetailProduct(null);
        else if (mobileFiltersOpen) setMobileFiltersOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [detailProduct, mobileFiltersOpen]);

  useEffect(() => {
    if (!user) {
      setWishlistIds(new Set());
      return;
    }

    apiRequest<{ items: Array<{ product: { id: string } }> }>('/api/account/wishlist')
      .then(res => setWishlistIds(new Set(res.items.map(i => i.product.id))))
      .catch(() => {});
  }, [user]);

  const prevDetailProductIdRef = useAnalyticsRef<string | null>(null);
  useEffect(() => {
    const nextId = detailProduct?.id ?? null;
    if (nextId && nextId !== prevDetailProductIdRef.current) {
      trackProductView();
    }
    prevDetailProductIdRef.current = nextId;
  }, [detailProduct]);

  const prevCategoryIdRef = useAnalyticsRef<string>(selectedCategoryId);
  useEffect(() => {
    if (selectedCategoryId !== prevCategoryIdRef.current) {
      prevCategoryIdRef.current = selectedCategoryId;
      trackCategoryView();
    }
  }, [selectedCategoryId]);

  const prevSearchRef = useAnalyticsRef<string>('');
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      prevSearchRef.current = '';
      return;
    }
    if (trimmed === prevSearchRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      prevSearchRef.current = trimmed;
      trackSearchUsed();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Build pack options map for every product
  const packOptionsByProduct = useMemo(() => {
    const map: Record<string, ProductWeightVariant[]> = {};
    for (const p of products) {
      map[p.id] = getProductPackOptions(p);
    }
    return map;
  }, [products]);

  const getSelectedPackForProduct = (product: CatalogProduct): ProductWeightVariant => {
    const packs = packOptionsByProduct[product.id] || getProductPackOptions(product);
    const chosenId = selectedPackIdByProduct[product.id];
    if (chosenId) {
      const found = packs.find(v => v.id === chosenId);
      if (found) return found;
    }
    return getDefaultPack(
      product,
      packs,
      selectedPackFilter !== 'all' ? selectedPackFilter : undefined
    );
  };

  // Dynamic Categories list combining Admin Categories + fallback broad categories (hiding empty 0-product categories)
  const sidebarCategories = useMemo(() => {
    if (adminCategories.length > 0) {
      return adminCategories
        .map(cat => ({
          id: cat.id,
          label: cat.name,
          count: products.filter(p => p.categoryId === cat.id).length,
        }))
        .filter(c => c.count > 0);
    }
    return [
      { id: 'nuts', label: 'Himalayan Nuts', count: products.filter(p => p.category === 'nuts').length },
      { id: 'saffron', label: 'Pure Kashmiri Saffron', count: products.filter(p => p.category === 'saffron').length },
      { id: 'dried-fruits', label: 'Sun-Dried Fruits', count: products.filter(p => p.category === 'dried-fruits').length },
    ].filter(c => c.count > 0);
  }, [adminCategories, products]);

  // Dynamic Pack Size labels across all products (including Admin custom packs)
  const availablePackLabels = useMemo(() => {
    const seen = new Map<string, number>();
    for (const p of products) {
      const packs = packOptionsByProduct[p.id] || [];
      for (const v of packs) {
        const label = v.weightLabel.trim();
        if (!seen.has(label)) {
          seen.set(label, parseWeightGrams(label) ?? Number.MAX_SAFE_INTEGER);
        }
      }
    }
    return Array.from(seen.entries())
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label);
  }, [products, packOptionsByProduct]);

  // Curated Origin regions derived dynamically
  const originRegions = useMemo(() => {
    const candidates = ['Jammu', 'Kishtwar', 'Chenab', 'Kashmir', 'Pampore', 'Afghanistan'];
    return candidates
      .map(region => ({
        id: region,
        label: region === 'Chenab' ? 'Chenab Valley' : region,
        count: products.filter(p => matchesOriginRegion(p.origin, region)).length,
      }))
      .filter(r => r.count > 0);
  }, [products]);

  const effectiveMinPrice =
    minPriceInput.trim() !== '' && !Number.isNaN(Number(minPriceInput))
      ? Number(minPriceInput)
      : PRICE_PRESETS.find(pr => pr.id === pricePreset)?.min ?? null;

  const effectiveMaxPrice =
    maxPriceInput.trim() !== '' && !Number.isNaN(Number(maxPriceInput))
      ? Number(maxPriceInput)
      : PRICE_PRESETS.find(pr => pr.id === pricePreset)?.max ?? null;

  // Filtered & Sorted Products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products
      .filter(p => {
        if (focusedProductId && p.id !== focusedProductId) {
          return false;
        }

        if (selectedCategoryId !== 'all') {
          const matchesAdminCat = p.categoryId === selectedCategoryId;
          const matchesBroadCat = p.category === selectedCategoryId;
          if (!matchesAdminCat && !matchesBroadCat) return false;
        }

        const packs = packOptionsByProduct[p.id] || [];
        if (selectedPackFilter !== 'all') {
          const hasPack = packs.some(
            v => v.weightLabel.toLowerCase() === selectedPackFilter.toLowerCase()
          );
          if (!hasPack) return false;
        }

        const activePack = getSelectedPackForProduct(p);
        const displayPrice = getEffectivePackPrice(activePack);
        if (effectiveMinPrice !== null && displayPrice < effectiveMinPrice) return false;
        if (effectiveMaxPrice !== null && displayPrice > effectiveMaxPrice) return false;

        if (selectedGrades.length > 0) {
          const matchesAny = selectedGrades.some(g => matchesGradeType(p, g));
          if (!matchesAny) return false;
        }

        if (!matchesOriginRegion(p.origin, selectedOrigin)) return false;

        if (inStockOnly && !isProductAvailableInInventory(p)) {
          return false;
        }
        if (featuredOnly && !(p as any).featured) return false;
        if (reelOnly && !p.videoUrl) return false;

        if (q) {
          const hay = `${p.name} ${p.subtitle} ${p.origin} ${p.grade} ${p.description} ${p.sku || ''} ${p.categoryName || ''}`.toLowerCase();
          const hindiMatch = p.hindiName && p.hindiName.includes(searchQuery.trim());
          if (!hay.includes(q) && !hindiMatch) return false;
        }

        return true;
      })
      .sort((a, b) =>
        sortCatalogProducts(a, b, sortBy, prod =>
          getEffectivePackPrice(getSelectedPackForProduct(prod))
        )
      );
  }, [
    products,
    selectedCategoryId,
    selectedPackFilter,
    effectiveMinPrice,
    effectiveMaxPrice,
    selectedGrades,
    selectedOrigin,
    inStockOnly,
    featuredOnly,
    reelOnly,
    searchQuery,
    focusedProductId,
    sortBy,
    packOptionsByProduct,
    selectedPackIdByProduct,
  ]);

  // Active filter chips for quick visibility & removal
  const activeFilterCount =
    (focusedProductId ? 1 : 0) +
    (selectedCategoryId !== 'all' ? 1 : 0) +
    (selectedPackFilter !== 'all' ? 1 : 0) +
    (effectiveMinPrice !== null || effectiveMaxPrice !== null ? 1 : 0) +
    selectedGrades.length +
    (selectedOrigin !== 'all' ? 1 : 0) +
    (inStockOnly ? 1 : 0) +
    (featuredOnly ? 1 : 0) +
    (reelOnly ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  const clearFocusedProduct = () => {
    setFocusedProductId(null);
    if (location.search.includes('product=')) {
      navigate('/catalog', { replace: true });
    }
  };

  const resetAllFilters = () => {
    setFocusedProductId(null);
    setSelectedCategoryId('all');
    setSelectedPackFilter('all');
    setPricePreset('all');
    setMinPriceInput('');
    setMaxPriceInput('');
    setSelectedGrades([]);
    setSelectedOrigin('all');
    setInStockOnly(false);
    setFeaturedOnly(false);
    setReelOnly(false);
    setSearchQuery('');
    if (location.search.includes('product=')) {
      navigate('/catalog', { replace: true });
    }
  };

  // Cart Resolution (handles both `${productId}::${variantId}` and legacy plain `productId`)
  const activeOrderItems = useMemo(() => {
    return Object.entries(cartItems)
      .filter(([, qty]) => qty > 0)
      .map(([cartKey, quantity]) => {
        const { productId, variantId } = parseCartKey(cartKey);
        const product = products.find(p => p.id === productId);
        if (!product) return null;
        const packs = packOptionsByProduct[product.id] || getProductPackOptions(product);
        const pack = variantId
          ? packs.find(v => v.id === variantId) || getDefaultPack(product, packs)
          : null;
        const unitPrice = pack ? getEffectivePackPrice(pack) : product.price;
        const weightLabel = pack ? pack.weightLabel : null;
        const subtotal = Math.round(unitPrice * quantity);
        return {
          cartKey,
          product,
          pack,
          variantId: pack ? pack.id : null,
          weightLabel,
          unitPrice,
          quantity,
          subtotal,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cartItems, products, packOptionsByProduct]);

  const subtotal = activeOrderItems.reduce((sum, it) => sum + it.subtotal, 0);
  const totalCartCount = activeOrderItems.length;

  const getPackDraftKey = (productId: string, packId: string) => `${productId}::${packId}`;

  const getDraftQty = (productId: string, packId: string) => {
    const key = getPackDraftKey(productId, packId);
    if (draftPackCount[key] !== undefined) return draftPackCount[key];
    if (cartItems[key] && cartItems[key] > 0) return cartItems[key];
    return 1;
  };

  const handleDraftPackCountChange = (productId: string, packId: string, delta: number) => {
    const key = getPackDraftKey(productId, packId);
    setDraftPackCount(prev => {
      const current = prev[key] ?? (cartItems[key] > 0 ? cartItems[key] : 1);
      let next = Math.max(1, current + delta);
      if (isSuratUser) {
        const prod = products.find(p => p.id === productId);
        if (prod) {
          const packs = packOptionsByProduct[prod.id] || getProductPackOptions(prod);
          const pack = packs.find(v => v.id === packId);
          const maxStock = pack
            ? (getAvailablePackCount(prod, pack) ?? 999)
            : (typeof prod.stock === 'number' ? prod.stock : 999);
          if (maxStock <= 0) {
            next = 1;
            setStockLimitAlert(`Sorry, ${pack?.weightLabel || ''} pack is currently out of stock.`);
          } else if (next > maxStock) {
            next = maxStock;
            setStockLimitAlert(`Only ${maxStock} packet${maxStock === 1 ? '' : 's'} of ${pack?.weightLabel || ''} available in stock.`);
          }
        }
      }
      return { ...prev, [key]: next };
    });
  };

  const handleAddPackToCart = (product: CatalogProduct, pack: ProductWeightVariant) => {
    const key = getPackDraftKey(product.id, pack.id);
    let qtyToAdd = getDraftQty(product.id, pack.id);
    const packAvail = isSuratUser ? getAvailablePackCount(product, pack) : null;
    if (isSuratUser && packAvail !== null) {
      if (packAvail <= 0) {
        setStockLimitAlert(`Sorry, ${pack.weightLabel} pack is currently out of stock.`);
        return;
      }
      if (qtyToAdd > packAvail) {
        qtyToAdd = packAvail;
        setStockLimitAlert(`Only ${packAvail} packet${packAvail === 1 ? '' : 's'} of ${pack.weightLabel} available in stock.`);
      }
    }
    onUpdateQuantity(key, qtyToAdd);
    setAddedAnimationKey(key);
    setTimeout(() => setAddedAnimationKey(null), 1600);
  };

  const handleToggleWishlist = async (productId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) {
      navigate('/login?redirect=/catalog');
      return;
    }
    const isSaved = wishlistIds.has(productId);
    try {
      if (isSaved) {
        await apiRequest(`/api/account/wishlist/${productId}`, { method: 'DELETE' });
        setWishlistIds(prev => {
          const next = new Set(prev);
          next.delete(productId);
          return next;
        });
      } else {
        await apiRequest('/api/account/wishlist', { method: 'POST', body: { productId } });
        setWishlistIds(prev => new Set(prev).add(productId));
      }
    } catch {
      // non-fatal wishlist sync failure
    }
  };

  const toggleGrade = (gradeId: string) => {
    setSelectedGrades(prev =>
      prev.includes(gradeId) ? prev.filter(g => g !== gradeId) : [...prev, gradeId]
    );
  };

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  // Shared Filter Sidebar Panel (rendered in desktop sticky aside + mobile drawer)
  const renderFilterPanel = (idPrefix: string) => (
    <div className="space-y-5 text-sm">
      <div className="flex items-center justify-between pb-3 border-b border-[#38281d]">
        <div className="flex items-center gap-2 text-[#dfc471] font-semibold tracking-wider uppercase text-xs">
          <SlidersHorizontal className="w-4 h-4" />
          <span>Filter Harvests</span>
        </div>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={() => applyFilterOption(resetAllFilters, idPrefix)}
            className="inline-flex items-center gap-1 text-xs text-[#dfc471] hover:text-white underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded px-1.5 py-0.5 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset ({activeFilterCount})</span>
          </button>
        )}
      </div>

      {/* Categories */}
      <div className="border-b border-[#251a13] pb-4">
        <button
          type="button"
          onClick={() => toggleSection('categories')}
          aria-expanded={openSections.categories}
          className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#f9f6f2] py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
        >
          <span>Categories</span>
          <ChevronDown
            className={`w-4 h-4 text-[#dfc471] transition-transform ${
              openSections.categories ? 'rotate-180' : ''
            }`}
          />
        </button>
        {openSections.categories && (
          <div className="mt-3 space-y-1.5" role="group" aria-label="Filter by category">
            <button
              type="button"
              onClick={() => applyFilterOption(() => setSelectedCategoryId('all'), idPrefix)}
              aria-pressed={selectedCategoryId === 'all'}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                selectedCategoryId === 'all'
                  ? 'bg-[#dfc471] text-[#0d0805] font-semibold'
                  : 'text-[#e5d8cc] hover:bg-[#251a13]'
              }`}
            >
              <span>All Harvests</span>
              <span className="text-[11px] opacity-80 tabular-nums">{products.length}</span>
            </button>
            {sidebarCategories.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => applyFilterOption(() => setSelectedCategoryId(cat.id), idPrefix)}
                aria-pressed={selectedCategoryId === cat.id}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                  selectedCategoryId === cat.id
                    ? 'bg-[#dfc471] text-[#0d0805] font-semibold'
                    : 'text-[#e5d8cc] hover:bg-[#251a13]'
                }`}
              >
                <span className="truncate pr-2">{cat.label}</span>
                <span className="text-[11px] opacity-80 tabular-nums">{cat.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Pack Size Filter */}
      <div className="border-b border-[#251a13] pb-4">
        <button
          type="button"
          onClick={() => toggleSection('packSize')}
          aria-expanded={openSections.packSize}
          className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#f9f6f2] py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
        >
          <span>Pack Size</span>
          <ChevronDown
            className={`w-4 h-4 text-[#dfc471] transition-transform ${
              openSections.packSize ? 'rotate-180' : ''
            }`}
          />
        </button>
        {openSections.packSize && (
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by pack size">
            <button
              type="button"
              onClick={() => applyFilterOption(() => setSelectedPackFilter('all'), idPrefix)}
              aria-pressed={selectedPackFilter === 'all'}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                selectedPackFilter === 'all'
                  ? 'bg-[#dfc471] text-[#0d0805] border-[#dfc471] font-semibold'
                  : 'bg-[#1c120c] text-[#e5d8cc] border-[#38281d] hover:border-[#dfc471]/60'
              }`}
            >
              All Packs
            </button>
            {availablePackLabels.map(label => (
              <button
                key={label}
                type="button"
                onClick={() =>
                  applyFilterOption(
                    () => setSelectedPackFilter(prev => (prev === label ? 'all' : label)),
                    idPrefix
                  )
                }
                aria-pressed={selectedPackFilter === label}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                  selectedPackFilter === label
                    ? 'bg-[#dfc471] text-[#0d0805] border-[#dfc471] font-semibold'
                    : 'bg-[#1c120c] text-[#e5d8cc] border-[#38281d] hover:border-[#dfc471]/60'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Price Range */}
      <div className="border-b border-[#251a13] pb-4">
        <button
          type="button"
          onClick={() => toggleSection('price')}
          aria-expanded={openSections.price}
          className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#f9f6f2] py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
        >
          <span>Price Range</span>
          <ChevronDown
            className={`w-4 h-4 text-[#dfc471] transition-transform ${
              openSections.price ? 'rotate-180' : ''
            }`}
          />
        </button>
        {openSections.price && (
          <div className="mt-3 space-y-3">
            <div className="space-y-1.5" role="group" aria-label="Price presets">
              {PRICE_PRESETS.map(preset => {
                const active =
                  pricePreset === preset.id &&
                  minPriceInput === '' &&
                  maxPriceInput === '';
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      applyFilterOption(() => {
                        setPricePreset(preset.id);
                        setMinPriceInput('');
                        setMaxPriceInput('');
                      }, idPrefix)
                    }
                    aria-pressed={active}
                    className={`w-full text-left px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                      active
                        ? 'bg-[#251a13] text-[#dfc471] border border-[#dfc471]/60 font-semibold'
                        : 'text-[#e5d8cc] hover:bg-[#1c120c]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <label
                  htmlFor={`${idPrefix}-min-price`}
                  className="block text-[11px] text-[#d5c4b4] mb-1"
                >
                  Min (₹)
                </label>
                <input
                  id={`${idPrefix}-min-price`}
                  type="number"
                  min={0}
                  value={minPriceInput}
                  onChange={e => {
                    setMinPriceInput(e.target.value);
                    setPricePreset('custom');
                  }}
                  placeholder="0"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#1c120c] border border-[#38281d] text-xs text-[#f9f6f2] focus:outline-none focus:border-[#dfc471]"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-max-price`}
                  className="block text-[11px] text-[#d5c4b4] mb-1"
                >
                  Max (₹)
                </label>
                <input
                  id={`${idPrefix}-max-price`}
                  type="number"
                  min={0}
                  value={maxPriceInput}
                  onChange={e => {
                    setMaxPriceInput(e.target.value);
                    setPricePreset('custom');
                  }}
                  placeholder="2500"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#1c120c] border border-[#38281d] text-xs text-[#f9f6f2] focus:outline-none focus:border-[#dfc471]"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Variety & Grade */}
      <div className="border-b border-[#251a13] pb-4">
        <button
          type="button"
          onClick={() => toggleSection('grade')}
          aria-expanded={openSections.grade}
          className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#f9f6f2] py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
        >
          <span>Harvest Type &amp; Grade</span>
          <ChevronDown
            className={`w-4 h-4 text-[#dfc471] transition-transform ${
              openSections.grade ? 'rotate-180' : ''
            }`}
          />
        </button>
        {openSections.grade && (
          <div className="mt-3 space-y-2">
            {GRADE_FILTERS.map(g => (
              <label
                key={g.id}
                className="flex items-center gap-2.5 text-xs text-[#e5d8cc] hover:text-white cursor-pointer py-0.5"
              >
                <input
                  type="checkbox"
                  checked={selectedGrades.includes(g.id)}
                  onChange={() => toggleGrade(g.id)}
                  className="w-4 h-4 rounded border-[#38281d] bg-[#1c120c] accent-[#dfc471] cursor-pointer"
                />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Origin */}
      {originRegions.length > 0 && (
        <div className="border-b border-[#251a13] pb-4">
          <button
            type="button"
            onClick={() => toggleSection('origin')}
            aria-expanded={openSections.origin}
            className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#f9f6f2] py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
          >
            <span>Provenance Region</span>
            <ChevronDown
              className={`w-4 h-4 text-[#dfc471] transition-transform ${
                openSections.origin ? 'rotate-180' : ''
              }`}
            />
          </button>
          {openSections.origin && (
            <div className="mt-3 space-y-1.5" role="group" aria-label="Filter by origin">
              <button
                type="button"
                onClick={() => applyFilterOption(() => setSelectedOrigin('all'), idPrefix)}
                aria-pressed={selectedOrigin === 'all'}
                className={`w-full text-left px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  selectedOrigin === 'all'
                    ? 'bg-[#251a13] text-[#dfc471] border border-[#dfc471]/60 font-semibold'
                    : 'text-[#e5d8cc] hover:bg-[#1c120c]'
                }`}
              >
                All Regions
              </button>
              {originRegions.map(reg => (
                <button
                  key={reg.id}
                  type="button"
                  onClick={() => applyFilterOption(() => setSelectedOrigin(reg.id), idPrefix)}
                  aria-pressed={selectedOrigin === reg.id}
                  className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                    selectedOrigin === reg.id
                      ? 'bg-[#251a13] text-[#dfc471] border border-[#dfc471]/60 font-semibold'
                      : 'text-[#e5d8cc] hover:bg-[#1c120c]'
                  }`}
                >
                  <span>{reg.label}</span>
                  <span className="text-[11px] opacity-80 tabular-nums">{reg.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Availability & Specials */}
      <div className="pb-2">
        <button
          type="button"
          onClick={() => toggleSection('availability')}
          aria-expanded={openSections.availability}
          className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#f9f6f2] py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
        >
          <span>Availability &amp; Specials</span>
          <ChevronDown
            className={`w-4 h-4 text-[#dfc471] transition-transform ${
              openSections.availability ? 'rotate-180' : ''
            }`}
          />
        </button>
        {openSections.availability && (
          <div className="mt-3 space-y-2">
            <label className="flex items-center gap-2.5 text-xs text-[#e5d8cc] hover:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={e => setInStockOnly(e.target.checked)}
                className="w-4 h-4 rounded border-[#38281d] bg-[#1c120c] accent-[#dfc471] cursor-pointer"
              />
              <span>In Stock Only</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs text-[#e5d8cc] hover:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={featuredOnly}
                onChange={e => setFeaturedOnly(e.target.checked)}
                className="w-4 h-4 rounded border-[#38281d] bg-[#1c120c] accent-[#dfc471] cursor-pointer"
              />
              <span>Featured Royal Picks</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs text-[#e5d8cc] hover:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={reelOnly}
                onChange={e => setReelOnly(e.target.checked)}
                className="w-4 h-4 rounded border-[#38281d] bg-[#1c120c] accent-[#dfc471] cursor-pointer"
              />
              <span>1080p Harvest Reel Available</span>
            </label>
          </div>
        )}
      </div>

      {/* Mini Bag Summary inside Sidebar */}
      <div className="p-4 rounded-2xl bg-[#1c120c] border border-[#dfc471]/30 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[#dfc471] uppercase tracking-wider flex items-center gap-1.5">
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Your Bag</span>
          </span>
          <span className="text-[#e5d8cc] tabular-nums">
            {totalCartCount} {totalCartCount === 1 ? 'item' : 'items'}
          </span>
        </div>
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-[#d5c4b4]">Subtotal</span>
          <span className="font-bold text-base text-[#f9f6f2] tabular-nums">
            {formatINR(subtotal)}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            setMobileFiltersOpen(false);
            onOpenCart?.();
          }}
          className="w-full py-2.5 rounded-full text-xs font-semibold uppercase tracking-wider bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
        >
          Open Checkout Bag
        </button>
      </div>
    </div>
  );

  const detailPacks = detailProduct
    ? packOptionsByProduct[detailProduct.id] || getProductPackOptions(detailProduct)
    : [];
  const detailSelectedPack = detailProduct
    ? getSelectedPackForProduct(detailProduct)
    : null;

  const nsDetailAvail = detailProduct?.nonSuratAvailability;
  const isDetailNonSuratUnavailable = Boolean(
    isNonSuratAuthUser && nsDetailAvail && (!nsDetailAvail.isEnabled || nsDetailAvail.availabilityMode === 'UNAVAILABLE')
  );
  const isDetailOutOfStock = Boolean(
    detailProduct && detailSelectedPack && (
      (!hasShippingCity && user && detailProduct.inStock === false) ||
      isDetailNonSuratUnavailable ||
      (isNonSuratAuthUser && nsDetailAvail?.availabilityMode === 'READY_STOCK' && (nsDetailAvail.availableQuantity <= 0 || !isPackVariantAvailable(detailProduct, detailSelectedPack))) ||
      (isSuratUser && (
        !detailProduct.inStock ||
        (typeof detailProduct.stock === 'number' && detailProduct.stock <= 0) ||
        !isPackVariantAvailable(detailProduct, detailSelectedPack)
      ))
    )
  );

  return (
    <div className="min-h-screen bg-[#0d0805] text-[#ede4dc] pt-20 sm:pt-0 pb-20 sm:pb-24">
      <a
        href="#catalog-products"
        className="sr-only focus:not-sr-only focus:fixed focus:top-20 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:rounded-full focus:bg-[#dfc471] focus:text-[#0d0805] focus:font-semibold focus:text-xs"
      >
        Skip to product catalog
      </a>

      {/* Top Header Banner with Full Kashmiri Himalayan Mountains - Hidden in Phone view as requested */}
      <header className="relative hidden sm:block overflow-hidden pt-24 md:pt-28 pb-8 mb-8 border-b border-[#38281d]">
        {/* Full-Width Kashmiri Himalayan Mountain Landscape Backdrop */}
        <PageHeaderMountainBackdrop />

        <div className="relative z-10 max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal>
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 sm:gap-6">
              <div className="[text-shadow:0_1px_12px_rgba(255,253,248,0.95)] dark:[text-shadow:0_1px_12px_rgba(8,4,2,0.92)]">
                <div className="inline-flex items-center gap-2 text-xs font-sans font-semibold tracking-[0.25em] uppercase text-[#dfc471] mb-2 sm:mb-2.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Seth And Sons DryFruits • Direct Harvest Selection</span>
                </div>
                <h1 className="font-serif text-2xl sm:text-5xl font-normal text-[#f9f6f2] tracking-tight">
                  Authentic Jammu Dry Fruits Catalog
                </h1>
                <p className="mt-2 text-xs sm:text-base font-medium text-[#2A1D12] dark:text-[#ede4dc] font-sans max-w-2xl leading-relaxed">
                  Choose your preferred pack size (250g, 500g, 1kg, or custom Admin packs), filter by category or origin, and order direct from Jammu.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => navigate('/custom-order')}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 rounded-full text-xs font-semibold tracking-wider uppercase bg-[#FFFDF8]/80 hover:bg-[#FFFDF8] dark:bg-[#251a13]/90 dark:hover:bg-[#38281d] backdrop-blur-xs text-[#dfc471] border border-[#dfc471]/50 shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471]"
                >
                  <Gift className="w-3.5 h-3.5" />
                  <span>Bespoke Custom Demand</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenCart?.()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 rounded-full text-xs font-semibold tracking-wider uppercase bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 shadow-xl shadow-[#dfc471]/20 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>Checkout Bag {totalCartCount > 0 ? `(${totalCartCount})` : ''}</span>
                </button>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </header>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">

        {/* Quick Category Jump Strip */}
        <div
          className="flex items-center gap-2 overflow-x-auto pb-3 mb-6 scrollbar-none -mx-4 px-4 sm:mx-0 sm:px-0"
          role="region"
          aria-label="Quick category navigation"
        >
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            aria-pressed={selectedCategoryId === 'all'}
            className={`px-4 py-2 rounded-full text-xs font-medium whitespace-nowrap transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
              selectedCategoryId === 'all'
                ? 'bg-[#dfc471] text-[#0d0805] font-semibold shadow-md'
                : 'bg-[#150d09] text-[#e5d8cc] hover:text-white border border-[#38281d]'
            }`}
          >
            All Harvests ({products.length})
          </button>
          {sidebarCategories.map(cat => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategoryId(cat.id)}
              aria-pressed={selectedCategoryId === cat.id}
              className={`px-4 py-2 rounded-full text-xs font-medium whitespace-nowrap transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                selectedCategoryId === cat.id
                  ? 'bg-[#dfc471] text-[#0d0805] font-semibold shadow-md'
                  : 'bg-[#150d09] text-[#e5d8cc] hover:text-white border border-[#38281d]'
              }`}
            >
              {cat.label} ({cat.count})
            </button>
          ))}
        </div>

        {/* Main 2-Column Layout: Sticky Left Filter Sidebar + Catalog Grid */}
        <div className="flex flex-col lg:flex-row gap-8 items-start">
          {/* Desktop Sticky Sidebar */}
          <aside
            aria-label="Product Filters"
            className="hidden lg:block w-72 shrink-0 sticky top-24 bg-[#150d09] border border-[#38281d] rounded-2xl p-5 shadow-xl max-h-[calc(100vh-7rem)] overflow-y-auto"
          >
            {renderFilterPanel('desktop')}
          </aside>

          {/* Right Product Area */}
          <section
            id="catalog-products"
            ref={catalogResultsRef}
            aria-label="Harvest Catalog"
            className="flex-1 min-w-0 w-full scroll-mt-24"
          >
            {/* Top Search, Sort, View Toggle & Mobile Filter Trigger */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-5 bg-[#150d09] border border-[#38281d] rounded-2xl p-3.5">
              <div className="flex items-center gap-2.5 flex-1">
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(true)}
                  className="lg:hidden inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#251a13] border border-[#dfc471]/40 text-xs font-semibold text-[#dfc471] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471]"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                  <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
                </button>

                <div className="relative flex-1">
                  <label htmlFor="catalog-search" className="sr-only">
                    Search dry fruits catalog
                  </label>
                  <Search className="w-4 h-4 text-[#d5c4b4]/70 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="catalog-search"
                    type="search"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search walnuts, kernels, SKU, origin..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#1c120c] border border-[#38281d] text-xs text-[#f9f6f2] placeholder-[#d5c4b4]/60 focus:outline-none focus:border-[#dfc471]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2.5 justify-between sm:justify-end">
                <div className="relative flex-1 sm:flex-initial sm:w-48">
                  <label htmlFor="catalog-sort" className="sr-only">
                    Sort products
                  </label>
                  <select
                    id="catalog-sort"
                    value={sortBy}
                    onChange={e => setSortBy(e.target.value as any)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#1c120c] border border-[#38281d] text-xs text-[#f9f6f2] focus:outline-none focus:border-[#dfc471] cursor-pointer"
                  >
                    <option value="featured">Sort: Available in Inventory First</option>
                    <option value="inventory-desc">Inventory: High to Low</option>
                    <option value="price-asc">Price: Low to High</option>
                    <option value="price-desc">Price: High to Low</option>
                    <option value="name">Name: A to Z</option>
                  </select>
                </div>

                <div
                  className="inline-flex items-center bg-[#1c120c] border border-[#38281d] rounded-xl p-1"
                  role="group"
                  aria-label="Layout view mode"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode(prev => (prev === 'list' ? 'grid' : 'list'))}
                    aria-pressed={viewMode === 'list'}
                    aria-label={viewMode === 'list' ? 'Switch to grid view' : 'List view'}
                    title={viewMode === 'list' ? 'Switch to grid view' : 'List view'}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      viewMode === 'list'
                        ? 'bg-[#dfc471] text-[#0d0805]'
                        : 'text-[#d5c4b4] hover:text-white'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Live Status & Active Filter Chips */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
              <p
                aria-live="polite"
                className="text-xs text-[#d5c4b4] font-medium"
              >
                Showing <span className="text-[#dfc471] font-semibold">{filteredProducts.length}</span> of{' '}
                {products.length} harvests
                {selectedPackFilter !== 'all' && (
                  <span> • Previewing <strong className="text-[#f9f6f2]">{selectedPackFilter}</strong> packs</span>
                )}
              </p>

              {activeFilterCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {focusedProductId && (
                    <button
                      type="button"
                      onClick={clearFocusedProduct}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[#251a13] text-[#dfc471] border border-[#dfc471]/40 cursor-pointer"
                    >
                      <span>
                        Product: {products.find(p => p.id === focusedProductId)?.name || focusedProductId}
                      </span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {selectedCategoryId !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategoryId('all')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[#251a13] text-[#dfc471] border border-[#dfc471]/40 cursor-pointer"
                    >
                      <span>
                        {sidebarCategories.find(c => c.id === selectedCategoryId)?.label ||
                          selectedCategoryId}
                      </span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {selectedPackFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedPackFilter('all')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[#251a13] text-[#dfc471] border border-[#dfc471]/40 cursor-pointer"
                    >
                      <span>Pack: {selectedPackFilter}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {(effectiveMinPrice !== null || effectiveMaxPrice !== null) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPricePreset('all');
                        setMinPriceInput('');
                        setMaxPriceInput('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[#251a13] text-[#dfc471] border border-[#dfc471]/40 cursor-pointer"
                    >
                      <span>
                        Price: {effectiveMinPrice ?? 0}–{effectiveMaxPrice ?? '∞'}
                      </span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {selectedGrades.map(gid => (
                    <button
                      key={gid}
                      type="button"
                      onClick={() => toggleGrade(gid)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[#251a13] text-[#dfc471] border border-[#dfc471]/40 cursor-pointer"
                    >
                      <span>{GRADE_FILTERS.find(g => g.id === gid)?.label || gid}</span>
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                  {selectedOrigin !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedOrigin('all')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[#251a13] text-[#dfc471] border border-[#dfc471]/40 cursor-pointer"
                    >
                      <span>Origin: {selectedOrigin}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Empty Filter State */}
            {filteredProducts.length === 0 ? (
              <div className="p-12 text-center bg-[#150d09] border border-[#38281d] rounded-3xl space-y-4">
                <Package className="w-10 h-10 text-[#dfc471] mx-auto opacity-80" />
                <h2 className="font-serif text-2xl text-[#f9f6f2]">
                  No Harvests Match Your Filters
                </h2>
                <p className="text-xs sm:text-sm text-[#d5c4b4] max-w-md mx-auto">
                  Try widening your price range, clearing selected pack weights, or resetting all filters.
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-semibold uppercase tracking-wider bg-[#dfc471] text-[#0d0805] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Show All Harvests</span>
                </button>
              </div>
            ) : (
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6'
                    : 'space-y-5'
                }
              >
                {filteredProducts.map((product, idx) => {
                  const packs = packOptionsByProduct[product.id] || getProductPackOptions(product);
                  const selectedPack = getSelectedPackForProduct(product);
                  const packPrice = getEffectivePackPrice(selectedPack);
                  const isSuratCustomer = Boolean(!user || !hasShippingCity || isSuratUser);
                  const defaultDiscountPercent = isSuratCustomer ? 25 : 40;

                  let cardUnitMrp: number;
                  let cardDiscountPercent: number;

                  if (
                    selectedPack.discountPrice &&
                    selectedPack.discountPrice > 0 &&
                    selectedPack.discountPrice < selectedPack.sellingPrice
                  ) {
                    cardUnitMrp = selectedPack.sellingPrice;
                    cardDiscountPercent = Math.round(
                      ((cardUnitMrp - selectedPack.discountPrice) / cardUnitMrp) * 100
                    );
                  } else {
                    cardUnitMrp = Math.round(
                      packPrice / (1 - defaultDiscountPercent / 100)
                    );
                    cardDiscountPercent = defaultDiscountPercent;
                  }

                  const cardHasValidDiscount = cardUnitMrp > packPrice && cardDiscountPercent > 0;

                  const draftKey = getPackDraftKey(product.id, selectedPack.id);
                  const draftQty = getDraftQty(product.id, selectedPack.id);
                  const inCartQty = cartItems[draftKey] || 0;
                  const isJustAdded = addedAnimationKey === draftKey;
                  const isWishlisted = wishlistIds.has(product.id);
                  const nsAvail = product.nonSuratAvailability;
                  const isNonSuratUnavailable = Boolean(
                    isNonSuratAuthUser && nsAvail && (!nsAvail.isEnabled || nsAvail.availabilityMode === 'UNAVAILABLE')
                  );
                  const isNonSuratOnDemand = Boolean(
                    isNonSuratAuthUser && (!nsAvail || (nsAvail.isEnabled && nsAvail.availabilityMode === 'ON_DEMAND'))
                  );
                  const maxAvailablePacks = isSuratUser
                    ? (getAvailablePackCount(product, selectedPack) ?? 999)
                    : (nsAvail?.availabilityMode === 'READY_STOCK'
                      ? (getAvailablePackCount(product, selectedPack) ?? 999)
                      : (nsAvail?.maximumOrderQuantity ?? 999));
                  const inventoryQty = isNonSuratAuthUser
                    ? (nsAvail ? nsAvail.availableQuantity : 0)
                    : getProductInventoryQty(product);
                  const hasInventoryAvailable = isNonSuratAuthUser
                    ? Boolean(nsAvail && nsAvail.availableQuantity > 0)
                    : isProductAvailableInInventory(product);
                  const isPackAtMax = Boolean((isSuratUser || (isNonSuratAuthUser && nsAvail?.availabilityMode === 'READY_STOCK')) && draftQty >= maxAvailablePacks);
                  const isCardOutOfStock = Boolean(
                    (!hasShippingCity && user && product.inStock === false) ||
                    isNonSuratUnavailable ||
                      (isNonSuratAuthUser && nsAvail?.availabilityMode === 'READY_STOCK' && (nsAvail.availableQuantity <= 0 || !isPackVariantAvailable(product, selectedPack))) ||
                      (isSuratUser && (
                        !product.inStock ||
                        (typeof product.stock === 'number' && product.stock <= 0) ||
                        !isPackVariantAvailable(product, selectedPack)
                      ))
                  );

                  const openDetails = () => {
                    setDetailProduct(product);
                    setDetailActiveImgIndex(0);
                    setDetailMediaTab('photos');
                  };

                  return (
                    <ScrollReveal key={product.id} delay={(idx % 3) * 0.05}>
                      <article
                        aria-label={product.name}
                        className={`h-full flex ${
                          viewMode === 'list'
                            ? 'flex-col sm:flex-row'
                            : 'flex-col justify-between'
                        } bg-[#150d09] border border-[#38281d] hover:border-[#dfc471]/60 rounded-2xl overflow-hidden transition-all duration-300 shadow-xl`}
                      >
                        {/* Image Container */}
                        <div
                          className={`relative overflow-hidden bg-[#1c120c] shrink-0 group/img ${
                            viewMode === 'list'
                              ? 'sm:w-64 md:w-72 aspect-[4/3] sm:aspect-auto sm:min-h-[270px]'
                              : 'aspect-square w-full'
                          }`}
                        >
                          <img
                            src={product.image}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            onError={e => {
                              const img = e.currentTarget;
                              if (img.dataset.fallbackApplied) return;
                              img.dataset.fallbackApplied = '1';
                              img.src = product.fallbackImage || DEFAULT_FALLBACK_IMG;
                            }}
                            onClick={openDetails}
                            className="w-full h-full object-cover transform transition-transform duration-700 group-hover/img:scale-105 cursor-pointer"
                          />

                          {/* Out of Stock Overlay */}
                          {isCardOutOfStock && (
                            <div className="absolute inset-0 z-20 flex items-center justify-center p-3 bg-black/45 backdrop-blur-[2px] pointer-events-none">
                              <div className="px-4 py-3 sm:px-5 sm:py-3.5 rounded-2xl bg-[#0d0805]/90 border border-[#dfc471]/60 shadow-[0_8px_30px_rgba(0,0,0,0.9),0_0_20px_rgba(223,196,113,0.18)] backdrop-blur-md text-center max-w-[210px] w-full flex flex-col items-center">
                                <div className="relative inline-flex items-center justify-center mb-1">
                                  <svg className="w-8 h-8 text-[#dfc471]" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M24 7 L40 15 L24 23 L8 15 Z" />
                                    <path d="M8 15 L8 33 L24 41 L24 23" />
                                    <path d="M40 15 L40 33 L24 41" />
                                    <path d="M24 15 L24 23" />
                                    <circle cx="34" cy="34" r="8.5" className="fill-[#150d09] stroke-[#dfc471]" strokeWidth="2.5" />
                                    <line x1="28" y1="28" x2="40" y2="40" className="stroke-[#dfc471]" strokeWidth="2.5" />
                                  </svg>
                                </div>
                                <span className="font-serif text-base sm:text-lg font-semibold text-[#f9f6f2] tracking-tight">
                                  {isNonSuratUnavailable ? 'Unavailable Outside Surat' : 'Out of Stock'}
                                </span>
                                <span className="text-[10px] text-[#d5c4b4]/90 font-serif italic mt-0.5">
                                  {isNonSuratUnavailable ? 'Disabled for Non-Surat' : 'Currently unavailable'}
                                </span>
                              </div>
                            </div>
                          )}

                          <div className="absolute top-3 left-3 right-12 z-20 pointer-events-none flex items-center">
                            <span
                              title={product.origin}
                              className="rh-media-pill inline-block max-w-full truncate text-[10px] tracking-wider uppercase font-medium bg-[#0d0805]/90 backdrop-blur-md text-[#dfc471] px-2.5 py-1 rounded-full border border-[#38281d]"
                            >
                              {product.origin}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={e => handleToggleWishlist(product.id, e)}
                            aria-label={
                              isWishlisted
                                ? `Remove ${product.name} from wishlist`
                                : `Save ${product.name} to wishlist`
                            }
                            aria-pressed={isWishlisted}
                            className={`absolute top-3 right-3 z-20 w-8 h-8 rounded-full backdrop-blur-md border flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                              isWishlisted
                                ? 'bg-red-950/90 border-red-400/60 text-red-400'
                                : 'rh-media-pill bg-[#0d0805]/85 border-[#38281d] text-[#e5d8cc] hover:text-[#dfc471]'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} />
                          </button>

                          <button
                            type="button"
                            onClick={openDetails}
                            aria-label={`View full details for ${product.name}`}
                            className="rh-media-pill absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0d0805]/90 hover:bg-[#dfc471] text-[#f9f6f2] hover:text-[#0d0805] border border-[#38281d] text-[11px] font-medium backdrop-blur-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471]"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Details</span>
                          </button>
                        </div>

                        {/* Product Content */}
                        <div className={`flex-1 flex flex-col justify-between min-w-0 ${viewMode === 'list' ? 'p-5 sm:p-6' : 'p-5'}`}>
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[11px] font-sans text-[#d4af37] uppercase tracking-wider font-semibold">
                                  {product.grade}
                                </span>
                                {product.videoUrl && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDetailProduct(product);
                                      setDetailActiveImgIndex(0);
                                      setDetailMediaTab('video');
                                    }}
                                    className="inline-flex items-center gap-1 text-[10px] text-[#dfc471] bg-[#251a13] px-2 py-0.5 rounded-full border border-[#dfc471]/30 cursor-pointer"
                                  >
                                    <Film className="w-2.5 h-2.5" />
                                    <span>1080p Reel</span>
                                  </button>
                                )}
                              </div>
                              {product.hindiName && (
                                <span className="text-xs font-serif text-[#dfc471]/90 shrink-0">
                                  {product.hindiName}
                                </span>
                              )}
                            </div>

                            <h3 className="font-serif text-xl sm:text-2xl font-semibold text-[#f9f6f2] mt-1 leading-snug">
                              <button
                                type="button"
                                onClick={openDetails}
                                className="text-left hover:text-[#dfc471] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] rounded"
                              >
                                {product.name}
                              </button>
                            </h3>
                            <p className={`mt-1.5 text-xs sm:text-sm text-[#d5c4b4]/90 line-clamp-2 ${viewMode === 'list' ? 'max-w-2xl leading-relaxed' : ''}`}>
                              {product.description}
                            </p>

                            {/* Price & Stock */}
                            <div className="mt-3.5 rounded-xl px-3.5 py-2.5 bg-[#1c120c]/70 border border-[#38281d] flex flex-wrap items-center justify-between gap-3">
                              <div>
                                <div className="text-[10px] uppercase tracking-wider text-[#d5c4b4]/75">
                                  {selectedPack.weightLabel} Pack Price
                                </div>
                                <div className="flex items-baseline flex-wrap gap-2 mt-0.5">
                                  <span className="font-sans font-bold text-xl text-[#dfc471] tabular-nums">
                                    {formatINR(packPrice)}
                                  </span>
                                  {cardHasValidDiscount && (
                                    <>
                                      <span className="text-xs line-through text-[#d5c4b4]/60 tabular-nums font-normal">
                                        {formatINR(cardUnitMrp)}
                                      </span>
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#dfc471]/15 text-[#dfc471] border border-[#dfc471]/30">
                                        {cardDiscountPercent}% OFF
                                      </span>
                                    </>
                                  )}
                                  <span className="text-xs font-normal text-[#d5c4b4]/80">
                                    / {selectedPack.weightLabel}
                                  </span>
                                </div>
                              </div>
                              <div className="text-right shrink-0 flex flex-col items-end gap-1">
                                <span
                                  className={`block text-[11px] font-semibold ${
                                    isCardOutOfStock
                                      ? 'text-rose-400'
                                      : hasInventoryAvailable
                                      ? 'text-emerald-400'
                                      : 'text-amber-300'
                                  }`}
                                >
                                  {isCardOutOfStock
                                    ? (isNonSuratUnavailable ? '• Unavailable' : '• Out of Stock')
                                    : hasInventoryAvailable
                                    ? (isNonSuratAuthUser ? '✓ Ready Stock (Non-Surat)' : '✓ Available in Inventory')
                                    : isNonSuratOnDemand
                                    ? '• Available On Demand'
                                    : '• Fresh Dispatch'}
                                </span>
                                {inventoryQty !== null && (
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums border ${
                                      hasInventoryAvailable
                                        ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-300'
                                        : 'bg-[#251a13] border-[#38281d] text-[#d5c4b4]'
                                    }`}
                                  >
                                    Qty: {formatInventoryQty(inventoryQty, product.unit)}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Pack Size Selector Pills (250g, 500g, 1kg, or Admin-created packs) */}
                            <div className="mt-3.5">
                              <span className="block text-[11px] uppercase tracking-wider text-[#d5c4b4]/80 mb-1.5">
                                Select Pack Size
                              </span>
                              <div
                                className="flex flex-wrap gap-1.5"
                                role="group"
                                aria-label={`Pack options for ${product.name}`}
                              >
                                {packs.map(pack => {
                                  const isSelected = pack.id === selectedPack.id;
                                  const pPrice = getEffectivePackPrice(pack);
                                  const isPackUnavailable = Boolean(
                                    isSuratUser && !isPackVariantAvailable(product, pack)
                                  );
                                  return (
                                    <button
                                      key={pack.id}
                                      type="button"
                                      onClick={() =>
                                        setSelectedPackIdByProduct(prev => ({
                                          ...prev,
                                          [product.id]: pack.id,
                                        }))
                                      }
                                      aria-pressed={isSelected}
                                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                                        isSelected
                                          ? 'bg-[#dfc471] text-[#0d0805] border-[#dfc471] font-semibold shadow-sm'
                                          : 'bg-[#1c120c] text-[#e5d8cc] border-[#38281d] hover:border-[#dfc471]/60'
                                      } ${isPackUnavailable && !isSelected ? 'opacity-60' : ''}`}
                                    >
                                      <span>{pack.weightLabel}</span>
                                      <span className="ml-1 opacity-80 tabular-nums">
                                        ({formatINR(pPrice)})
                                      </span>
                                      {isPackUnavailable && (
                                        <span className="ml-1 text-[10px] text-rose-400 font-semibold">
                                          (Out)
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>

                          {/* Pack Quantity Stepper & Add CTA */}
                          <div className="pt-3.5 mt-3.5 border-t border-[#251a13] space-y-2.5">
                            {/* Stock Limit Notice for Surat Patrons */}
                            {isPackAtMax && maxAvailablePacks > 0 && maxAvailablePacks < 999 && (
                              <div className="flex items-center justify-between px-2.5 py-1 rounded-md bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-300 font-medium">
                                <span>Max {maxAvailablePacks} {maxAvailablePacks === 1 ? 'pack' : 'packs'} available in stock</span>
                                <span className="text-[10px] text-amber-400/80 uppercase font-semibold">Limit reached</span>
                              </div>
                            )}

                            <div className={`flex flex-col gap-3 ${viewMode === 'list' ? 'sm:flex-row sm:items-center sm:justify-between' : ''}`}>
                              <div className={`flex items-center justify-between gap-3 ${viewMode === 'list' ? 'sm:justify-start' : ''}`}>
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-xs text-[#d5c4b4] shrink-0">Packs:</span>
                                  <div className="inline-flex items-center bg-[#251a13] border border-[#38281d] rounded-lg p-0.5 shrink-0">
                                    <button
                                      type="button"
                                      aria-label={`Decrease packs of ${product.name} (${selectedPack.weightLabel})`}
                                      onClick={() =>
                                        handleDraftPackCountChange(product.id, selectedPack.id, -1)
                                      }
                                      className="w-7 h-7 flex items-center justify-center text-[#d5c4b4] hover:text-white cursor-pointer"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="w-14 sm:w-16 text-center text-xs font-semibold text-[#f9f6f2] tabular-nums px-0.5">
                                      {draftQty} × {selectedPack.weightLabel}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={isCardOutOfStock || isPackAtMax}
                                      aria-label={`Increase packs of ${product.name} (${selectedPack.weightLabel})`}
                                      onClick={() => {
                                        if (isPackAtMax) {
                                          setStockLimitAlert(`Only ${maxAvailablePacks} packet${maxAvailablePacks === 1 ? '' : 's'} of ${selectedPack.weightLabel} available in stock.`);
                                          return;
                                        }
                                        handleDraftPackCountChange(product.id, selectedPack.id, 1);
                                      }}
                                      className={`w-7 h-7 flex items-center justify-center ${
                                        isCardOutOfStock || isPackAtMax
                                          ? 'text-[#dfc471]/30 cursor-not-allowed'
                                          : 'text-[#dfc471] hover:text-white cursor-pointer'
                                      }`}
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>

                                <div className="flex items-baseline gap-1.5 shrink-0 text-right">
                                  {cardHasValidDiscount && (
                                    <span className="text-[11px] line-through text-[#d5c4b4]/60 tabular-nums font-normal">
                                      {formatINR(Math.round(cardUnitMrp * draftQty))}
                                    </span>
                                  )}
                                  <span className="text-xs sm:text-sm font-bold text-[#dfc471] tabular-nums">
                                    = {formatINR(Math.round(packPrice * draftQty))}
                                  </span>
                                </div>
                              </div>

                              {isCardOutOfStock ? (
                                <button
                                  type="button"
                                  disabled
                                  className={`py-3 rounded-full text-xs font-semibold tracking-wider uppercase bg-[#18120d] text-[#888B83] border border-[#38281d] flex items-center justify-center gap-2 cursor-not-allowed shadow-none ${
                                    viewMode === 'list' ? 'w-full sm:w-auto sm:min-w-[210px] sm:px-6 shrink-0' : 'w-full'
                                  }`}
                                >
                                  <Ban className="w-3.5 h-3.5 text-[#888B83]" />
                                  <span>{isNonSuratUnavailable ? 'Unavailable' : 'Out of Stock'}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleAddPackToCart(product, selectedPack);
                                  }}
                                  className={`py-3 rounded-full text-xs font-semibold tracking-wider uppercase transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                                    viewMode === 'list' ? 'w-full sm:w-auto sm:min-w-[230px] sm:px-6 shrink-0' : 'w-full'
                                  } ${
                                    isJustAdded
                                      ? 'bg-emerald-600 text-white'
                                      : inCartQty > 0
                                      ? 'bg-[#251a13] text-[#dfc471] border border-[#dfc471]/60 hover:bg-[#dfc471] hover:text-[#0d0805]'
                                      : 'bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 shadow-lg'
                                  }`}
                                >
                                  {isJustAdded ? (
                                    <Check className="w-4 h-4" />
                                  ) : (
                                    <ShoppingBag className="w-4 h-4" />
                                  )}
                                  <span>
                                    {inCartQty > 0
                                      ? `Update ${selectedPack.weightLabel} & Checkout`
                                      : `Add ${selectedPack.weightLabel} Pack & Checkout`}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </article>
                    </ScrollReveal>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Mobile Slide-Over Filter Drawer */}
      {mobileFiltersOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0d0805]/80 backdrop-blur-sm flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-filter-title"
          onClick={() => setMobileFiltersOpen(false)}
        >
          <div
            className="w-full max-w-xs bg-[#150d09] border-r border-[#38281d] h-full flex flex-col shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-[#38281d]">
              <h2 id="mobile-filter-title" className="font-serif text-xl text-[#f9f6f2]">
                Filters
              </h2>
              <button
                type="button"
                aria-label="Close filters"
                onClick={() => setMobileFiltersOpen(false)}
                className="p-2 rounded-lg text-[#d5c4b4] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {renderFilterPanel('mobile')}
            </div>
            <div className="shrink-0 p-4 border-t border-[#38281d] bg-[#150d09]">
              <button
                type="button"
                onClick={() => {
                  setMobileFiltersOpen(false);
                  scrollToCatalogResults();
                }}
                className="w-full py-3 rounded-full text-xs font-semibold uppercase tracking-wider bg-[#dfc471] text-[#0d0805] cursor-pointer"
              >
                Show {filteredProducts.length} Harvests
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Product Detail Modal with Pack Size & Quantity Selector */}
      {detailProduct && detailSelectedPack && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-[#0d0805]/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-modal-title"
          onClick={() => setDetailProduct(null)}
        >
          <div
            className="relative w-full max-w-4xl bg-[#150d09] border border-[#dfc471]/40 rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[96vh] sm:max-h-[92vh] flex flex-col my-auto"
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Close product details"
              onClick={() => setDetailProduct(null)}
              className="absolute top-4 right-4 z-30 p-2.5 rounded-full bg-[#0d0805]/85 text-[#d5c4b4] hover:text-[#dfc471] border border-[#38281d] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="overflow-y-auto p-4 sm:p-8 space-y-4 sm:space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                <div className="space-y-3">
                  {detailProduct.videoUrl && (
                    <div className="flex items-center gap-1.5 p-1 bg-[#1c120c] rounded-xl border border-[#38281d] w-fit">
                      <button
                        type="button"
                        onClick={() => setDetailMediaTab('photos')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          detailMediaTab === 'photos'
                            ? 'bg-[#dfc471] text-[#0d0805]'
                            : 'text-[#d5c4b4]/75'
                        }`}
                      >
                        Photos
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailMediaTab('video')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          detailMediaTab === 'video'
                            ? 'bg-[#dfc471] text-[#0d0805]'
                            : 'text-[#d5c4b4]/75'
                        }`}
                      >
                        Harvest Reel
                      </button>
                    </div>
                  )}

                  {detailMediaTab === 'photos' || !detailProduct.videoUrl ? (
                    <div className="space-y-3">
                      <div className="relative aspect-square rounded-2xl overflow-hidden bg-[#1c120c] border border-[#38281d] group/modalImg">
                        <img
                          src={
                            detailProduct.image ||
                            (detailProduct.gallery && detailProduct.gallery[0]) ||
                            DEFAULT_FALLBACK_IMG
                          }
                          alt={detailProduct.name}
                          referrerPolicy="no-referrer"
                          onError={e => {
                            const img = e.currentTarget;
                            if (img.dataset.fallbackApplied) return;
                            img.dataset.fallbackApplied = '1';
                            img.src = detailProduct.fallbackImage || DEFAULT_FALLBACK_IMG;
                          }}
                          className="w-full h-full object-cover"
                        />

                        {/* Premium Quality Badge */}
                        <div className="rh-media-pill absolute top-3 left-3 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0d0805]/85 backdrop-blur-md border border-[#dfc471]/40 text-[#dfc471] text-xs font-medium shadow-lg pointer-events-none">
                          <Crown className="w-3.5 h-3.5 text-[#C6A15B]" />
                          <span>Premium Quality</span>
                        </div>

                        {/* Wishlist Heart Toggle */}
                        <button
                          type="button"
                          onClick={e => handleToggleWishlist(detailProduct.id, e)}
                          aria-label={wishlistIds.has(detailProduct.id) ? `Remove ${detailProduct.name} from wishlist` : `Save ${detailProduct.name} to wishlist`}
                          className="rh-media-pill absolute top-3 right-3 z-20 w-9 h-9 rounded-full bg-[#0d0805]/85 backdrop-blur-md border border-[#dfc471]/40 flex items-center justify-center text-[#dfc471] hover:bg-[#dfc471] hover:text-[#0d0805] transition-all cursor-pointer shadow-lg"
                        >
                          <Heart className={`w-4 h-4 ${wishlistIds.has(detailProduct.id) ? 'fill-current' : ''}`} />
                        </button>

                        {/* Out of Stock Luxury Glass Overlay */}
                        {isDetailOutOfStock && (
                          <div className="absolute inset-0 z-20 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px] pointer-events-none">
                            <div className="px-6 py-5 rounded-2xl bg-[#0d0805]/92 border border-[#dfc471]/60 shadow-[0_12px_40px_rgba(0,0,0,0.95),0_0_25px_rgba(223,196,113,0.25)] backdrop-blur-md text-center max-w-[260px] w-full flex flex-col items-center">
                              <div className="relative inline-flex items-center justify-center mb-2">
                                <svg className="w-12 h-12 text-[#dfc471] drop-shadow-[0_2px_10px_rgba(223,196,113,0.3)]" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M24 7 L40 15 L24 23 L8 15 Z" />
                                  <path d="M8 15 L8 33 L24 41 L24 23" />
                                  <path d="M40 15 L40 33 L24 41" />
                                  <path d="M24 15 L24 23" />
                                  <circle cx="34" cy="34" r="8.5" className="fill-[#150d09] stroke-[#dfc471]" strokeWidth="2.5" />
                                  <line x1="28" y1="28" x2="40" y2="40" className="stroke-[#dfc471]" strokeWidth="2.5" />
                                </svg>
                              </div>
                              <span className="font-serif text-2xl font-bold text-[#f9f6f2] tracking-tight">
                                Out of Stock
                              </span>
                              <span className="text-xs text-[#dfc471]/85 font-serif italic mt-1">
                                — Currently unavailable —
                              </span>
                            </div>
                          </div>
                        )}

                        {/* + Zoom Button */}
                        <button
                          type="button"
                          onClick={() => setIsDetailZoomed(true)}
                          aria-label="Zoom product image"
                          className="rh-media-pill absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0d0805]/85 backdrop-blur-md border border-[#38281d] hover:border-[#dfc471]/60 text-xs text-[#ede4dc] transition-all cursor-pointer shadow-lg"
                        >
                          <Maximize2 className="w-3.5 h-3.5 text-[#C6A15B]" />
                          <span>+ Zoom</span>
                        </button>
                      </div>

                      {/* Trust Features Strip below Image */}
                      <div className="grid grid-cols-3 gap-2 py-3 px-2 border border-[#38281d] bg-[#120a07] rounded-xl">
                        <div className="flex items-center gap-1.5 text-center justify-center text-[#dfc471]/90">
                          <Leaf className="w-4 h-4 text-[#dfc471] shrink-0" />
                          <span className="text-[11px] leading-tight font-medium text-[#ede4dc]/90">
                            100% Natural & Pure
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-center justify-center text-[#dfc471]/90 border-x border-[#38281d] px-1">
                          <ShieldCheck className="w-4 h-4 text-[#dfc471] shrink-0" />
                          <span className="text-[11px] leading-tight font-medium text-[#ede4dc]/90">
                            No Preservatives
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-center justify-center text-[#dfc471]/90">
                          <Sparkles className="w-4 h-4 text-[#dfc471] shrink-0" />
                          <span className="text-[11px] leading-tight font-medium text-[#ede4dc]/90">
                            Rich in Nutrition
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="relative aspect-square rounded-2xl overflow-hidden bg-black border border-[#dfc471]/40">
                      <video
                        ref={detailVideoRef}
                        src={detailProduct.videoUrl}
                        autoPlay
                        loop
                        muted={isDetailVideoMuted}
                        playsInline
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        aria-label={isDetailVideoMuted ? 'Unmute video' : 'Mute video'}
                        onClick={() => setIsDetailVideoMuted(m => !m)}
                        className="absolute bottom-3 right-3 p-2.5 rounded-full bg-[#0d0805]/85 text-[#ede4dc] cursor-pointer"
                      >
                        {isDetailVideoMuted ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <div className="text-xs uppercase tracking-wider text-[#dfc471] font-semibold">
                    {detailProduct.grade} • {detailProduct.origin}
                  </div>
                  <h2 id="detail-modal-title" className="font-serif text-2xl sm:text-3xl text-[#f9f6f2] font-semibold">
                    {detailProduct.name}
                  </h2>
                  <p className="text-sm text-[#d5c4b4]/90 leading-relaxed">{detailProduct.description}</p>

                  {/* Active Pack Price + Discount + Stock Status + Stepper */}
                  {(() => {
                    const draftQty = getDraftQty(detailProduct.id, detailSelectedPack.id);
                    const effectiveUnitSellingPrice = getEffectivePackPrice(detailSelectedPack);
                    const isSuratCustomer = Boolean(!user || !hasShippingCity || isSuratUser);
                    const defaultDiscountPercent = isSuratCustomer ? 25 : 40;
                    const maxDetailStock = isSuratUser
                      ? (getAvailablePackCount(detailProduct, detailSelectedPack) ?? 999)
                      : 999;
                    const detailBreakdown = getProductPackBreakdown(detailProduct, detailPacks);
                    const isDetailPackAtMax = Boolean(isSuratUser && draftQty >= maxDetailStock);

                    let unitMrp: number;
                    let discountPercent: number;

                    if (
                      detailSelectedPack.discountPrice &&
                      detailSelectedPack.discountPrice > 0 &&
                      detailSelectedPack.discountPrice < detailSelectedPack.sellingPrice
                    ) {
                      unitMrp = detailSelectedPack.sellingPrice;
                      discountPercent = Math.round(
                        ((unitMrp - detailSelectedPack.discountPrice) / unitMrp) * 100
                      );
                    } else {
                      unitMrp = Math.round(
                        effectiveUnitSellingPrice / (1 - defaultDiscountPercent / 100)
                      );
                      discountPercent = defaultDiscountPercent;
                    }

                    const currentTotal = effectiveUnitSellingPrice * draftQty;
                    const mrpTotal = unitMrp * draftQty;
                    const hasValidDiscount = mrpTotal > currentTotal && discountPercent > 0;

                    return (
                      <div className="space-y-4">
                        {/* Price & Stock Row */}
                        <div className="flex items-baseline flex-wrap gap-2.5 pt-1">
                          <span className="font-bold text-2xl sm:text-3xl text-[#dfc471] tabular-nums">
                            {formatINR(effectiveUnitSellingPrice)}
                          </span>
                          {hasValidDiscount && (
                            <>
                              <span className="text-sm sm:text-base text-[#d5c4b4]/60 line-through tabular-nums font-normal">
                                {formatINR(unitMrp)}
                              </span>
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider bg-[#dfc471]/15 text-[#dfc471] border border-[#dfc471]/30">
                                {discountPercent}% OFF
                              </span>
                            </>
                          )}
                          <span className="text-[#888B83]/60 px-0.5">|</span>
                          <span
                            className={`text-xs font-semibold flex items-center gap-1.5 flex-wrap ${
                              isDetailOutOfStock ? 'text-rose-400' : 'text-emerald-400'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${isDetailOutOfStock ? 'bg-rose-400' : 'bg-emerald-400'}`} />
                            {isDetailOutOfStock ? '• Out of Stock' : '• In Stock'}
                            {(() => {
                              const detailQty = getProductInventoryQty(detailProduct);
                              if (detailQty === null) return null;
                              return (
                                <span className="ml-1 px-2 py-0.5 rounded-full text-[10px] bg-emerald-950/60 border border-emerald-500/35 text-emerald-300 tabular-nums">
                                  Inventory: {formatInventoryQty(detailQty, detailProduct.unit)}
                                </span>
                              );
                            })()}
                          </span>
                        </div>

                        {detailBreakdown.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5" aria-label={`Available packet breakdown for ${detailProduct.name}`}>
                            {detailBreakdown.map(pb => (
                              <span
                                key={pb.weightLabel}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono leading-none border ${
                                  pb.available
                                    ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-300'
                                    : 'bg-red-950/40 border-red-500/35 text-rose-400'
                                }`}
                              >
                                <span className="font-semibold">{pb.weightLabel}:</span>
                                <span>{pb.count} pk</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {/* SELECT VARIANT */}
                        <div className="space-y-2 pt-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="uppercase tracking-wider text-[#dfc471] font-semibold text-xs">
                              Select Variant
                            </span>
                            <span className="text-[11px] text-[#d5c4b4]/75">
                              SKU: {detailSelectedPack.sku}
                            </span>
                          </div>
                          <div
                            className="grid grid-cols-3 gap-2"
                            role="group"
                            aria-label={`Select pack weight for ${detailProduct.name}`}
                          >
                            {detailPacks.map(pack => {
                              const isSelected = pack.id === detailSelectedPack.id;
                              const pPrice = getEffectivePackPrice(pack);
                              const isPackOut = Boolean(
                                isSuratUser &&
                                !isPackVariantAvailable(detailProduct, pack)
                              );
                              return (
                                <button
                                  key={pack.id}
                                  type="button"
                                  onClick={() =>
                                    setSelectedPackIdByProduct(prev => ({
                                      ...prev,
                                      [detailProduct.id]: pack.id,
                                    }))
                                  }
                                  aria-pressed={isSelected}
                                  className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#dfc471] ${
                                    isSelected
                                      ? 'bg-[#dfc471] text-[#0d0805] border-[#dfc471] shadow-md font-bold'
                                      : 'bg-[#1c120c] text-[#ede4dc] border-[#38281d] hover:border-[#dfc471]/60'
                                  } ${isPackOut ? 'opacity-65' : ''}`}
                                >
                                  <div className="text-xs font-bold flex items-center justify-center gap-1">
                                    <span>{pack.weightLabel}</span>
                                    {isPackOut && (
                                      <span className="text-[9px] text-rose-400 font-normal">(Out)</span>
                                    )}
                                  </div>
                                  <div
                                    className={`text-[11px] tabular-nums ${
                                      isSelected ? 'text-[#0d0805]/90' : 'text-[#dfc471]'
                                    }`}
                                  >
                                    {formatINR(pPrice)}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* QUANTITY */}
                        <div className="space-y-2 pt-1">
                          <span className="uppercase tracking-wider text-[#dfc471] font-semibold text-xs block">
                            Quantity
                          </span>
                          <div className="p-3 sm:p-4 rounded-2xl bg-[#1c120c] border border-[#38281d] space-y-2.5">
                            <div className="flex items-center justify-between gap-3">
                              <div className={`inline-flex items-center bg-[#251a13] border border-[#38281d] rounded-xl p-1 shrink-0 ${isDetailOutOfStock ? 'opacity-50' : ''}`}>
                                <button
                                  type="button"
                                  disabled={isDetailOutOfStock}
                                  aria-label="Decrease pack quantity"
                                  onClick={() =>
                                    !isDetailOutOfStock &&
                                    handleDraftPackCountChange(
                                      detailProduct.id,
                                      detailSelectedPack.id,
                                      -1
                                    )
                                  }
                                  className="w-8 h-8 flex items-center justify-center text-[#d5c4b4] hover:text-white disabled:cursor-not-allowed cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-16 text-center text-xs font-semibold text-[#f9f6f2] tabular-nums">
                                  {draftQty} pack{draftQty > 1 ? 's' : ''}
                                </span>
                                <button
                                  type="button"
                                  disabled={isDetailOutOfStock || isDetailPackAtMax}
                                  aria-label="Increase pack quantity"
                                  onClick={() => {
                                    if (isDetailPackAtMax) {
                                      setStockLimitAlert(`Only ${maxDetailStock} packet${maxDetailStock === 1 ? '' : 's'} of ${detailSelectedPack.weightLabel} available in stock.`);
                                      return;
                                    }
                                    !isDetailOutOfStock &&
                                    handleDraftPackCountChange(
                                      detailProduct.id,
                                      detailSelectedPack.id,
                                      1
                                    );
                                  }}
                                  className={`w-8 h-8 flex items-center justify-center ${
                                    isDetailOutOfStock || isDetailPackAtMax
                                      ? 'text-[#dfc471]/30 cursor-not-allowed'
                                      : 'text-[#dfc471] hover:text-white cursor-pointer'
                                  }`}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <div className="text-right shrink-0">
                                <span className="text-xs text-[#d5c4b4]/75 mr-1.5">Total :</span>
                                <span className="font-bold text-lg sm:text-xl text-[#dfc471] tabular-nums">
                                  {formatINR(currentTotal)}
                                </span>
                              </div>
                            </div>

                            {/* Stock Limit Notice for Surat Patrons */}
                            {isDetailPackAtMax && typeof detailSelectedPack.stock === 'number' && detailSelectedPack.stock > 0 && (
                              <div className="flex items-center justify-between px-2.5 py-1 rounded-md bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-300 font-medium">
                                <span>Max {detailSelectedPack.stock} {detailSelectedPack.stock === 1 ? 'pack' : 'packs'} available in stock</span>
                                <span className="text-[10px] text-amber-400/80 uppercase font-semibold">Limit reached</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Action CTA */}
                        {isDetailOutOfStock ? (
                          <button
                            type="button"
                            disabled
                            className="w-full py-3.5 sm:py-4 rounded-full text-xs sm:text-sm font-semibold uppercase tracking-wider bg-[#18120d] text-[#888B83] border border-[#38281d] flex items-center justify-center gap-2 cursor-not-allowed shadow-none"
                          >
                            <Ban className="w-4 h-4 text-[#888B83]" />
                            <span>Out of Stock</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              handleAddPackToCart(detailProduct, detailSelectedPack);
                              setDetailProduct(null);
                            }}
                            className="w-full py-3.5 sm:py-4 rounded-full text-xs sm:text-sm font-semibold uppercase tracking-wider bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 cursor-pointer shadow-lg transition-all"
                          >
                            Add {detailSelectedPack.weightLabel} Pack to Bag
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-[#1c120c] border border-[#38281d] space-y-2 text-xs">
                <div className="flex items-center gap-2 text-[#dfc471] font-semibold uppercase">
                  <MapPin className="w-4 h-4" />
                  <span>Jammu Provenance Story</span>
                </div>
                <p className="text-[#ede4dc]/90 leading-relaxed">{detailProduct.jammuStory}</p>
              </div>

              {detailProduct.nutrition?.calories && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-[#1c120c] border border-[#38281d]">
                    <span className="text-[#d5c4b4]/70 block">Energy</span>
                    <span className="font-bold text-[#f9f6f2]">
                      {detailProduct.nutrition.calories}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#1c120c] border border-[#38281d]">
                    <span className="text-[#d5c4b4]/70 block">Protein</span>
                    <span className="font-bold text-[#f9f6f2]">
                      {detailProduct.nutrition.protein}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#1c120c] border border-[#38281d] col-span-2">
                    <span className="text-[#d5c4b4]/70 block">Key Bioactive</span>
                    <span className="font-semibold text-[#dfc471]">
                      {detailProduct.nutrition.keyNutrient}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* High-res Image Zoom Modal */}
            {isDetailZoomed && (
              <div
                className="fixed inset-0 z-[60] bg-black/92 backdrop-blur-md flex items-center justify-center p-4"
                onClick={() => setIsDetailZoomed(false)}
              >
                <div className="relative max-w-3xl max-h-[90vh]" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    aria-label="Close zoom preview"
                    onClick={() => setIsDetailZoomed(false)}
                    className="absolute -top-12 right-0 p-2 text-white hover:text-[#dfc471] cursor-pointer"
                  >
                    <X className="w-6 h-6" />
                  </button>
                  <img
                    src={
                      detailProduct.image ||
                      (detailProduct.gallery && detailProduct.gallery[0]) ||
                      DEFAULT_FALLBACK_IMG
                    }
                    alt={detailProduct.name}
                    className="max-w-full max-h-[85vh] object-contain rounded-2xl border border-[#dfc471]/40 shadow-2xl"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating Sticky Mobile Bag Bar */}
      {totalCartCount > 0 && !detailProduct && (
        <div className="lg:hidden fixed bottom-4 inset-x-3 z-40 animate-in fade-in slide-in-from-bottom-3 duration-200">
          <button
            type="button"
            onClick={() => onOpenCart?.()}
            className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] font-semibold text-xs tracking-wider uppercase flex items-center justify-between shadow-[0_8px_30px_rgba(0,0,0,0.85)] border border-[#fffcf5]/30 cursor-pointer active:scale-[0.98] transition-all"
            aria-label={`View checkout bag with ${totalCartCount} items, total ${formatINR(subtotal)}`}
          >
            <span className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#0d0805]" />
              <span>View Bag ({totalCartCount} {totalCartCount === 1 ? 'item' : 'items'})</span>
            </span>
            <span className="font-bold tabular-nums text-sm">
              {formatINR(subtotal)} →
            </span>
          </button>
        </div>
      )}
      {/* Floating Stock Limit Alert Toast */}
      {stockLimitAlert && (
        <div className="fixed bottom-24 sm:bottom-8 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#1c120c]/95 border border-[#dfc471] text-amber-200 shadow-2xl text-xs sm:text-sm font-medium flex items-center gap-2 backdrop-blur-md animate-in fade-in slide-in-from-bottom-2">
          <AlertCircle className="w-4 h-4 text-[#dfc471] shrink-0" />
          <span>{stockLimitAlert}</span>
        </div>
      )}
    </div>
  );
}
