import mongoose, { Connection, Model, Schema } from 'mongoose';
import { BRAND_CONFIG, getVariantStockUnits, isSuratCity, parsePackPieces, parseWeightGrams, PRODUCTS_SEED } from '../../shared/catalogSeed.ts';
import {
  AVAILABILITY_MODES,
  INVENTORY_TYPES,
  NON_SURAT_REQUEST_STATUSES,
  PROCUREMENT_STATUSES,
} from '../../shared/dualInventory.ts';
import { DEFAULT_NAVBAR_ITEMS, normalizeNavbarItems } from '../../shared/navbarDefaults.ts';
import { AppConfig } from '../config.ts';
import { DEFAULT_EMAIL_TEMPLATES } from '../emails/defaultTemplates.ts';
import { hashPassword, normalizeEmail } from '../utils/crypto.ts';

export const ALL_ADMIN_PERMISSIONS = [
  'dashboard',
  'products',
  'categories',
  'inventory',
  'orders',
  'customers',
  'suppliers',
  'purchases',
  'sales',
  'expenses',
  'coupons',
  'reports',
  'communications',
  'support',
  'marketing',
  'staff',
  'settings',
] as const;

export type AdminPermission = (typeof ALL_ADMIN_PERMISSIONS)[number];

export const PERMISSION_DEFINITIONS: Array<{
  key: AdminPermission;
  label: string;
  module: string;
  description: string;
}> = [
    { key: 'dashboard', label: 'Dashboard', module: 'Overview', description: 'View KPI summary and analytics charts' },
    { key: 'products', label: 'Products', module: 'Catalog', description: 'Manage products, SKUs, and weight variants' },
    { key: 'categories', label: 'Categories', module: 'Catalog', description: 'Manage dry-fruit product categories' },
    { key: 'inventory', label: 'Inventory', module: 'Warehouse', description: 'Manage stock levels, batches, and audit logs' },
    { key: 'orders', label: 'Orders', module: 'Fulfillment', description: 'Process orders, dispatch AWB, invoices, returns' },
    { key: 'customers', label: 'Customers', module: 'CRM', description: 'View customer profiles, spend, and segments' },
    { key: 'suppliers', label: 'Suppliers', module: 'Procurement', description: 'Manage dry-fruit growers and vendor payables' },
    { key: 'purchases', label: 'Purchases', module: 'Procurement', description: 'Create POs and receive inventory stock' },
    { key: 'sales', label: 'Sales & Revenue', module: 'Finance', description: 'Inspect sales, COGS, GST, and P&L statements' },
    { key: 'expenses', label: 'Expenses', module: 'Finance', description: 'Record and categorize operating expenses' },
    { key: 'coupons', label: 'Coupons', module: 'Growth', description: 'Manage promotional codes and discounts' },
    { key: 'reports', label: 'Reports', module: 'Analytics', description: 'Preview and export PDF, Excel, and CSV reports' },
    { key: 'communications', label: 'Communications', module: 'Messaging', description: 'Manage email templates, logs, and suppressions' },
    { key: 'support', label: 'Customer Service', module: 'Concierge', description: 'Review customer service tickets, attachments, and send custom replies' },
    { key: 'marketing', label: 'Marketing', module: 'Growth', description: 'Run festival & product launch email campaigns' },
    { key: 'staff', label: 'Staff Management', module: 'Security', description: 'Manage admin/staff roles & permissions' },
    { key: 'settings', label: 'Settings', module: 'System', description: 'Configure website storefront & business/tax rules' },
  ];

export const DEFAULT_EMAIL_PREFERENCES = {
  transactional: {
    orderConfirmation: true,
    shipmentUpdates: true,
    deliveryUpdates: true,
    cancellationAndRefund: true,
    accountSecurity: true,
  },
  marketing: {
    newProductAnnouncements: true,
    festivalOffers: true,
    promotionalDiscounts: true,
    specialCampaigns: true,
    newsletter: true,
  },
};

export const DEFAULT_CATEGORIES = [
  { id: 'cat_almonds', name: 'Almonds (Badam)', slug: 'almonds', storefrontGroup: 'nuts', description: 'High-oil Kashmiri & Mamra almonds' },
  { id: 'cat_cashews', name: 'Cashews (Kaju)', slug: 'cashews', storefrontGroup: 'nuts', description: 'Jumbo W-240 ivory whole cashews' },
  { id: 'cat_pistachios', name: 'Pistachios (Pista)', slug: 'pistachios', storefrontGroup: 'nuts', description: 'Wood-roasted smiling emerald pistachios' },
  { id: 'cat_walnuts', name: 'Walnuts (Akhrot)', slug: 'walnuts', storefrontGroup: 'nuts', description: 'Wild Chenab Valley & Kishtwar walnut kernels' },
  { id: 'cat_raisins', name: 'Raisins (Kishmish)', slug: 'raisins', storefrontGroup: 'dried-fruits', description: 'Earthen shade-cured seedless raisins' },
  { id: 'cat_figs', name: 'Figs (Anjeer)', slug: 'figs', storefrontGroup: 'dried-fruits', description: 'Sun-cured sweet mountain figs' },
  { id: 'cat_berries_seeds', name: 'Berries & Seeds', slug: 'berries-and-seeds', storefrontGroup: 'dried-fruits', description: 'Antioxidant-rich dried berries, plums & superfood seeds' },
  { id: 'cat_dates_honey', name: 'Dates & Honey', slug: 'dates-and-honey', storefrontGroup: 'dried-fruits', description: 'Royal Arabian dates & pure wild Himalayan honey' },
  { id: 'cat_oils', name: 'Oil', slug: 'oil', storefrontGroup: 'nuts', description: 'Pure cold-pressed Almond, Walnut, Apricot & Kalonji oils' },
  { id: 'cat_spices', name: 'Spices', slug: 'spices', storefrontGroup: 'saffron', description: 'Pure Kashmiri spices, whole aromatics, saffron & authentic hing' },
  { id: 'cat_mix', name: 'Premium Dry Fruit Mix', slug: 'premium-mix', storefrontGroup: 'nuts', description: 'Curated signature trail & vitality assortments' },
  { id: 'cat_hampers', name: 'Gift Hampers', slug: 'gift-hampers', storefrontGroup: 'saffron', description: 'Royal velvet & walnut-wood gifting chests' },
  { id: 'cat_other', name: 'Other Products', slug: 'other', storefrontGroup: 'saffron', description: 'Pure Kashmiri Mongra Saffron & specialty reserves' },
];

export const DEFAULT_BUSINESS_SETTINGS = {
  businessName: 'Seth And Sons DryFruits',
  businessAddress: 'D - 315 Sentosa Heights , Bhimrad Road , Althan , Surat - 395007',
  gstin: '01AABCA4819K1Z5',
  contactNumber: '+91 6356038361',
  businessEmail: 'aseth9588@gmail.com',
  currency: 'INR ₹',
  defaultGstRate: 0,
  invoicePrefix: 'AS-INV',
  nextInvoiceNumber: 1001,
  defaultShippingCharge: 120,
  freeShippingThreshold: 5000,
  notificationPreferences: {
    lowStockAlerts: true,
    newOrderAlerts: true,
    expiryAlerts: true,
    supplierPaymentAlerts: true,
  },
};

export const DEFAULT_WEBSITE_SETTINGS = {
  logoUrl: BRAND_CONFIG.logoPath,
  faviconUrl: BRAND_CONFIG.logoPath,
  brandName: BRAND_CONFIG.name,
  tagline: 'A Legacy of Quality & Taste',
  heroBanners: BRAND_CONFIG.heroVideos,
  featuredProductIds: ['kaju', 'badam', 'kesar'],
  welcomeEnabled: true,
  welcomeEyebrow: 'New Launch • Royal Harvest Reserve',
  welcomeTitle: 'Welcome to Seth And Sons DryFruits',
  welcomeSubtitle: 'Discover our latest hand-graded Jammu & Kashmir harvest, curated fresh for discerning tables.',
  welcomeCtaLabel: 'Enter Website',
  newlyLaunchedProductIds: [] as string[],
  newlyAddedSectionEnabled: true,
  newlyAddedSectionTitle: 'Newly Added Products',
  newlyAddedProductIds: [] as string[],
  seasonalTheme: 'normal' as 'normal' | 'christmas' | 'new_year_2027',
  navbarItems: DEFAULT_NAVBAR_ITEMS,
  promotionalSections: [
    {
      title: 'Direct Jammu & Kashmir Provenance',
      subtitle: 'Hand-graded harvests cured in traditional earthen cellars.',
      active: true,
    },
  ],
  footerAbout: 'Three generations of royal grading rooted in Jammu & Kashmir.',
  contactPhone: BRAND_CONFIG.displayPhone,
  contactEmail: BRAND_CONFIG.supportEmail,
  dispatchLocation: BRAND_CONFIG.dispatchLocation,
  socialLinks: {
    instagram: 'https://instagram.com/sethandsonsdryfruits',
    facebook: 'https://facebook.com/sethandsonsdryfruits',
    whatsapp: BRAND_CONFIG.whatsappBusinessNumber,
  },
  shippingInfo: 'Orders above ₹5,000 ship complimentary across India within 3–5 business days.',
  returnPolicy: 'Unopened vacuum-sealed packs may be returned within 7 days of delivery.',
  privacyPolicy: 'Customer data is encrypted and used strictly for verified order fulfillment and consented updates.',
  termsAndConditions: 'All authentic dry-fruit harvests are graded in Jammu and sold subject to batch availability.',
};

const PRODUCT_CATEGORY_MAP: Record<string, { catId: string; sku: string; purchasePrice: number; stock: number; minAlert: number }> = {
  kaju: { catId: 'cat_cashews', sku: 'AS-KAJ-W240', purchasePrice: 980, stock: 42, minAlert: 10 },
  badam: { catId: 'cat_almonds', sku: 'AS-BAD-MAM', purchasePrice: 790, stock: 55, minAlert: 12 },
  kishmish: { catId: 'cat_raisins', sku: 'AS-KIS-GRN', purchasePrice: 460, stock: 38, minAlert: 10 },
  akhrot: { catId: 'cat_walnuts', sku: 'AS-AKH-KSH', purchasePrice: 540, stock: 30, minAlert: 8 },
  pista: { catId: 'cat_pistachios', sku: 'AS-PIS-JMB', purchasePrice: 1680, stock: 8, minAlert: 10 },
  kesar: { catId: 'cat_other', sku: 'AS-KES-MNG', purchasePrice: 255, stock: 180, minAlert: 50 },
  'akhrot-best': { catId: 'cat_walnuts', sku: 'AS-WAL-BST-03', purchasePrice: 599, stock: 10, minAlert: 3 },
  'akhrot-brown-giri': { catId: 'cat_walnuts', sku: 'AS-WAL-BRN', purchasePrice: 599, stock: 10, minAlert: 3 },
  'akhrot-kashmiri-medium': { catId: 'cat_walnuts', sku: 'AS-WAL-MED-05', purchasePrice: 379, stock: 10, minAlert: 3 },
  'akhrot-kashmiri-small': { catId: 'cat_walnuts', sku: 'AS-WAL-SML-06', purchasePrice: 279, stock: 10, minAlert: 3 },
  'akhrot-milky-white': { catId: 'cat_walnuts', sku: 'AS-WAL-MLK-01', purchasePrice: 879, stock: 10, minAlert: 3 },
  'akhrot-organic': { catId: 'cat_walnuts', sku: 'AS-WAL-ORG-04', purchasePrice: 479, stock: 10, minAlert: 3 },
  'akhrot-7star-kernels': { catId: 'cat_walnuts', sku: 'AS-WAL-7STAR', purchasePrice: 1239, stock: 10, minAlert: 3 },
  'akhrot-quarter-giri': { catId: 'cat_walnuts', sku: 'AS-WAL-QTR', purchasePrice: 849, stock: 10, minAlert: 3 },
  'akhrot-super-jumbo': { catId: 'cat_walnuts', sku: 'AS-WAL-JMB-02', purchasePrice: 649, stock: 10, minAlert: 3 },
  'akhrot-tukda-giri': { catId: 'cat_walnuts', sku: 'AS-WAL-TKD', purchasePrice: 759, stock: 10, minAlert: 3 },
  'akhrot-3star-kernels': { catId: 'cat_walnuts', sku: 'AS-WAL-3STAR', purchasePrice: 699, stock: 10, minAlert: 3 },
  'akhrot-4star-kernels': { catId: 'cat_walnuts', sku: 'AS-WAL-4STAR', purchasePrice: 799, stock: 10, minAlert: 3 },
  'akhrot-5star-kernels': { catId: 'cat_walnuts', sku: 'AS-WAL-5STAR', purchasePrice: 1059, stock: 10, minAlert: 3 },
  'kaju-best': { catId: 'cat_cashews', sku: 'AS-KAJ-BST', purchasePrice: 999, stock: 10, minAlert: 3 },
  'kaju-super-jumbo': { catId: 'cat_cashews', sku: 'AS-KAJ-JMB', purchasePrice: 1359, stock: 10, minAlert: 3 },
  'kaju-super': { catId: 'cat_cashews', sku: 'AS-KAJ-SUP', purchasePrice: 1099, stock: 10, minAlert: 3 },
  'pista-classic': { catId: 'cat_pistachios', sku: 'AS-PIS-CLS', purchasePrice: 1859, stock: 10, minAlert: 3 },
  'pista-kernels': { catId: 'cat_pistachios', sku: 'AS-PIS-KRN', purchasePrice: 2999, stock: 10, minAlert: 3 },
  'pista-premium': { catId: 'cat_pistachios', sku: 'AS-PIS-PRM', purchasePrice: 1999, stock: 10, minAlert: 3 },
  'kishmish-afghani': { catId: 'cat_raisins', sku: 'AS-KIS-AFG', purchasePrice: 559, stock: 10, minAlert: 3 },
  'kishmish-black': { catId: 'cat_raisins', sku: 'AS-KIS-BLK', purchasePrice: 599, stock: 10, minAlert: 3 },
  'kishmish-green': { catId: 'cat_raisins', sku: 'AS-KIS-GRN-02', purchasePrice: 599, stock: 10, minAlert: 3 },
  'kishmish-munaka': { catId: 'cat_raisins', sku: 'AS-KIS-MNK', purchasePrice: 799, stock: 10, minAlert: 3 },
  'anjeer-jammu': { catId: 'cat_figs', sku: 'AS-ANJ-JMU', purchasePrice: 999, stock: 10, minAlert: 3 },
  'anjeer-afghani': { catId: 'cat_figs', sku: 'AS-ANJ-AFG', purchasePrice: 1099, stock: 10, minAlert: 3 },
  'anjeer-best': { catId: 'cat_figs', sku: 'AS-ANJ-BST', purchasePrice: 1299, stock: 10, minAlert: 3 },
  'anjeer-juicy-jumbo': { catId: 'cat_figs', sku: 'AS-ANJ-JMB', purchasePrice: 1999, stock: 10, minAlert: 3 },
  'berry-aaloo-bhakhara': { catId: 'cat_berries_seeds', sku: 'AS-BRY-PLM', purchasePrice: 899, stock: 10, minAlert: 3 },
  'seed-basil': { catId: 'cat_berries_seeds', sku: 'AS-SED-BSL', purchasePrice: 519, stock: 10, minAlert: 3 },
  'berry-blackberry': { catId: 'cat_berries_seeds', sku: 'AS-BRY-BLK', purchasePrice: 799, stock: 10, minAlert: 3 },
  'berry-blueberry': { catId: 'cat_berries_seeds', sku: 'AS-BRY-BLU', purchasePrice: 1599, stock: 10, minAlert: 3 },
  'seed-chia': { catId: 'cat_berries_seeds', sku: 'AS-SED-CHA', purchasePrice: 559, stock: 10, minAlert: 3 },
  'berry-cranberry': { catId: 'cat_berries_seeds', sku: 'AS-BRY-CRN', purchasePrice: 699, stock: 10, minAlert: 3 },
  'seed-apricot': { catId: 'cat_berries_seeds', sku: 'AS-SED-APR', purchasePrice: 659, stock: 10, minAlert: 3 },
  'berry-dry-cherry': { catId: 'cat_berries_seeds', sku: 'AS-BRY-CHR', purchasePrice: 799, stock: 10, minAlert: 3 },
  'berry-dry-kiwi': { catId: 'cat_berries_seeds', sku: 'AS-BRY-KIW', purchasePrice: 599, stock: 10, minAlert: 3 },
  'seed-flax': { catId: 'cat_berries_seeds', sku: 'AS-SED-FLX', purchasePrice: 239, stock: 10, minAlert: 3 },
  'seed-muskmelon': { catId: 'cat_berries_seeds', sku: 'AS-SED-MMS', purchasePrice: 1199, stock: 10, minAlert: 3 },
  'seed-pumpkin': { catId: 'cat_berries_seeds', sku: 'AS-SED-PMP', purchasePrice: 699, stock: 10, minAlert: 3 },
  'berry-roseberry': { catId: 'cat_berries_seeds', sku: 'AS-BRY-RSB', purchasePrice: 599, stock: 10, minAlert: 3 },
  'berry-seedless-apricot': { catId: 'cat_berries_seeds', sku: 'AS-BRY-APR', purchasePrice: 1399, stock: 10, minAlert: 3 },
  'berry-strawberry': { catId: 'cat_berries_seeds', sku: 'AS-BRY-STR', purchasePrice: 959, stock: 10, minAlert: 3 },
  'seed-sunflower': { catId: 'cat_berries_seeds', sku: 'AS-SED-SUN-02', purchasePrice: 359, stock: 10, minAlert: 3 },
  'honey-acacia': { catId: 'cat_dates_honey', sku: 'AS-HNY-ACA', purchasePrice: 699, stock: 10, minAlert: 3 },
  'dates-ajwa': { catId: 'cat_dates_honey', sku: 'AS-DAT-AJW', purchasePrice: 1399, stock: 10, minAlert: 3 },
  'dates-arabian': { catId: 'cat_dates_honey', sku: 'AS-DAT-ARB', purchasePrice: 499, stock: 10, minAlert: 3 },
  'dates-fard-premium': { catId: 'cat_dates_honey', sku: 'AS-DAT-FRD', purchasePrice: 499, stock: 10, minAlert: 3 },
  'honey-gulkand': { catId: 'cat_dates_honey', sku: 'AS-HNY-GLK-01', purchasePrice: 299, stock: 10, minAlert: 3 },
  'dates-kalmi': { catId: 'cat_dates_honey', sku: 'AS-DAT-KLM', purchasePrice: 799, stock: 10, minAlert: 3 },
  'honey-kesar': { catId: 'cat_dates_honey', sku: 'AS-HNY-KES', purchasePrice: 799, stock: 10, minAlert: 3 },
  'honey-kashmiri': { catId: 'cat_dates_honey', sku: 'AS-HNY-KSH', purchasePrice: 449, stock: 10, minAlert: 3 },
  'dates-shuara': { catId: 'cat_dates_honey', sku: 'AS-DAT-SHR', purchasePrice: 399, stock: 10, minAlert: 3 },
  'oil-almond-100ml': { catId: 'cat_oils', sku: 'AS-OIL-ALM-01', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'oil-apricot-100ml': { catId: 'cat_oils', sku: 'AS-OIL-APR-03', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'oil-kalonji-100ml': { catId: 'cat_oils', sku: 'AS-OIL-KAL-04', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'oil-walnut-100ml': { catId: 'cat_oils', sku: 'AS-OIL-WAL-02', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'badam-kagzi-shell': { catId: 'cat_almonds', sku: 'AS-BAD-KGZ', purchasePrice: 499, stock: 10, minAlert: 3 },
  'badam-california-giri': { catId: 'cat_almonds', sku: 'AS-BAD-CAL', purchasePrice: 1159, stock: 10, minAlert: 3 },
  'badam-chapti-giri': { catId: 'cat_almonds', sku: 'AS-BAD-CHP', purchasePrice: 1079, stock: 10, minAlert: 3 },
  'badam-hanuman-mamra': { catId: 'cat_almonds', sku: 'AS-BAD-HNM', purchasePrice: 899, stock: 10, minAlert: 3 },
  'badam-kashmiri-giri': { catId: 'cat_almonds', sku: 'AS-BAD-KSH', purchasePrice: 1039, stock: 10, minAlert: 3 },
  'badam-kashmiri-malai': { catId: 'cat_almonds', sku: 'AS-BAD-MLI', purchasePrice: 1039, stock: 10, minAlert: 3 },
  'badam-kashmiri-mamra': { catId: 'cat_almonds', sku: 'AS-BAD-KMR', purchasePrice: 699, stock: 10, minAlert: 3 },
  'badam-shahi-kesari': { catId: 'cat_almonds', sku: 'AS-BAD-SHK', purchasePrice: 1559, stock: 10, minAlert: 3 },
  'spice-hing-powder': { catId: 'cat_spices', sku: 'AS-SPC-HNG-02', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'spice-kashmiri-mirch-powder': { catId: 'cat_spices', sku: 'AS-SPC-KMP', purchasePrice: 579, stock: 10, minAlert: 3 },
  'spice-kashmiri-sabut-mirch': { catId: 'cat_spices', sku: 'AS-SPC-KSM', purchasePrice: 879, stock: 10, minAlert: 3 },
  'spice-masala-tikki': { catId: 'cat_spices', sku: 'AS-SPC-MTK', purchasePrice: 180, stock: 1000, minAlert: 250 },
  'spice-dalchini': { catId: 'cat_spices', sku: 'AS-SPC-DLC', purchasePrice: 779, stock: 10, minAlert: 3 },
  'spice-kali-mirch': { catId: 'cat_spices', sku: 'AS-SPC-KLM', purchasePrice: 1199, stock: 10, minAlert: 3 },
  'spice-laung': { catId: 'cat_spices', sku: 'AS-SPC-LNG', purchasePrice: 1399, stock: 10, minAlert: 3 },
  'spice-pure-hing': { catId: 'cat_spices', sku: 'AS-SPC-HNG-01', purchasePrice: 179, stock: 1000, minAlert: 200 },
  'spice-shah-zeera': { catId: 'cat_spices', sku: 'AS-SPC-SZR', purchasePrice: 1399, stock: 10, minAlert: 3 },
  // Superfoods, Gourmet Nuts & Artisanal Kashmiri Teas
  'sup-dhingri-mushroom': { catId: 'cat_other', sku: 'AS-SUP-DNG', purchasePrice: 1599, stock: 10, minAlert: 3 },
  'sup-hazelnut-kernels': { catId: 'cat_other', sku: 'AS-SUP-HZL', purchasePrice: 2599, stock: 10, minAlert: 3 },
  'sup-healthy-mix': { catId: 'cat_mix', sku: 'AS-MIX-HLT', purchasePrice: 759, stock: 10, minAlert: 3 },
  'sup-himalayan-garlic': { catId: 'cat_other', sku: 'AS-SUP-HMG', purchasePrice: 1399, stock: 10, minAlert: 3 },
  'sup-instant-kahwa': { catId: 'cat_other', sku: 'AS-TEA-IKW-04', purchasePrice: 249, stock: 1000, minAlert: 250 },
  'sup-masala-chai': { catId: 'cat_other', sku: 'AS-TEA-KMC-02', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'sup-sugar-free-kahwa': { catId: 'cat_other', sku: 'AS-TEA-SFK-01', purchasePrice: 219, stock: 1000, minAlert: 140 },
  'sup-mix-seeds-berries': { catId: 'cat_berries_seeds', sku: 'AS-MIX-MSB', purchasePrice: 599, stock: 10, minAlert: 3 },
  'sup-pecans': { catId: 'cat_other', sku: 'AS-SUP-PEC', purchasePrice: 1199, stock: 10, minAlert: 3 },
  'sup-pecans-kernels': { catId: 'cat_other', sku: 'AS-SUP-PCK', purchasePrice: 2399, stock: 10, minAlert: 3 },
  'sup-green-tea': { catId: 'cat_other', sku: 'AS-TEA-PGT-03', purchasePrice: 199, stock: 1000, minAlert: 200 },
  // Himalayan Wellness, Kesar Infusions, Chilgoza & Gourmet Reserves
  'elachi-cardamom': { catId: 'cat_spices', sku: 'AS-SPC-ELC', purchasePrice: 5999, stock: 10, minAlert: 3 },
  'himalayan-shilajit-resin': { catId: 'cat_other', sku: 'AS-SHL-RSN-01', purchasePrice: 779, stock: 1000, minAlert: 150 },
  'himalayan-shilajit-tea': { catId: 'cat_other', sku: 'AS-SHL-TEA-01', purchasePrice: 369, stock: 1000, minAlert: 200 },
  'kashmiri-bhaderwahi-rajma': { catId: 'cat_other', sku: 'AS-SUP-KBR-01', purchasePrice: 249, stock: 10, minAlert: 3 },
  'kesar-attar-6ml': { catId: 'cat_other', sku: 'AS-KES-ATR-04', purchasePrice: 179, stock: 1000, minAlert: 120 },
  'kesar-cream-50gm': { catId: 'cat_other', sku: 'AS-KES-CRM-02', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'kesar-flower-1gm': { catId: 'cat_other', sku: 'AS-KES-FLW-02', purchasePrice: 299, stock: 1000, minAlert: 100 },
  'kesar-handcrafted-soap': { catId: 'cat_other', sku: 'AS-KES-SOP-01', purchasePrice: 199, stock: 1000, minAlert: 200 },
  'kesar-petal-1gm': { catId: 'cat_other', sku: 'AS-KES-PTL-01', purchasePrice: 279, stock: 1000, minAlert: 100 },
  'kesar-scrub-100gm': { catId: 'cat_other', sku: 'AS-KES-SCR-03', purchasePrice: 249, stock: 1000, minAlert: 200 },
  'chilgoza-kernels': { catId: 'cat_other', sku: 'AS-CHG-KRN', purchasePrice: 7999, stock: 10, minAlert: 3 },
  'chilgoza-with-shell': { catId: 'cat_other', sku: 'AS-CHG-SHL', purchasePrice: 5999, stock: 10, minAlert: 3 },
  'walnut-cracker': { catId: 'cat_other', sku: 'AS-ACC-WCR-01', purchasePrice: 299, stock: 10, minAlert: 3 },
};

const baseOpts = { id: false, versionKey: false } as const;

function createModels(conn: Connection) {
  const RoleSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      name: { type: String, required: true, unique: true },
      label: { type: String, required: true },
      description: { type: String, default: '' },
      defaultPermissions: { type: [String], default: [] },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );

  const PermissionSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      key: { type: String, required: true, unique: true },
      label: { type: String, required: true },
      module: { type: String, required: true },
      description: { type: String, default: '' },
    },
    baseOpts
  );

  const CustomerSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true, index: true },
      pendingEmail: { type: String, default: null },
      emailVerified: { type: Boolean, default: false },
      emailVerifiedAt: { type: String, default: null },
      phone: { type: String, default: '', index: true },
      passwordHash: { type: String, default: '' },
      role: { type: String, enum: ['customer', 'admin'], default: 'customer', index: true },
      adminRole: { type: String, enum: ['super_admin', 'staff', null], default: null },
      permissions: { type: [String], default: [] },
      isActive: { type: Boolean, default: true, index: true },
      internalNotes: { type: String, default: '' },
      profilePicture: { type: String, default: null },
      tier: { type: String, default: 'Privileged Patron' },
      loyaltyPoints: { type: Number, default: 0 },
      loyaltyDeficit: { type: Number, default: 0 },
      marketingConsent: { type: Boolean, default: false },
      marketingConsentAt: { type: String, default: null },
      consentSource: { type: String, default: null },
      unsubscribedAt: { type: String, default: null },
      emailPreferences: { type: Schema.Types.Mixed, default: () => ({ ...DEFAULT_EMAIL_PREFERENCES }) },
      googleId: { type: String, sparse: true, unique: true },
      googleLinkedAt: { type: String, default: null },
      failedLoginAttempts: { type: Number, default: 0 },
      lockedUntil: { type: String, default: null },
      lastVerificationSentAt: { type: String, default: null },
      isOneTime: { type: Boolean, default: false, index: true },
      isNonLoggedIn: { type: Boolean, default: false, index: true },
      source: { type: String, default: 'web', index: true },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const CustomerAddressSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      label: { type: String, default: 'Home' },
      fullName: { type: String, required: true },
      phone: { type: String, required: true },
      houseFlat: { type: String, default: '' },
      streetArea: { type: String, default: '' },
      addressLine: { type: String, required: true },
      city: { type: String, required: true },
      state: { type: String, required: true },
      pincode: { type: String, required: true },
      country: { type: String, default: 'India' },
      isDefault: { type: Boolean, default: false },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const SessionSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      tokenHash: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      rememberMe: { type: Boolean, default: false },
      userAgent: { type: String, default: '' },
      ipAddress: { type: String, default: '' },
      expiresAt: { type: String, required: true, index: true },
      revokedAt: { type: String, default: null, index: true },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );

  const VerificationTokenSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      emailTarget: { type: String, required: true },
      purpose: { type: String, enum: ['email_verify', 'email_change', 'admin_login_otp'], default: 'email_verify' },
      tokenHash: { type: String, required: true, unique: true, index: true },
      attempts: { type: Number, default: 0 },
      expiresAt: { type: String, required: true },
      usedAt: { type: String, default: null },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );

  const PasswordResetTokenSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      tokenHash: { type: String, required: true, unique: true, index: true },
      expiresAt: { type: String, required: true },
      usedAt: { type: String, default: null },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );

  const CategorySchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      name: { type: String, required: true, unique: true },
      slug: { type: String, required: true, unique: true },
      storefrontGroup: { type: String, default: 'nuts' },
      description: { type: String, default: '' },
      displayOrder: { type: Number, default: 0 },
      active: { type: Boolean, default: true },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const ProductSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      name: { type: String, required: true, index: true },
      hindiName: { type: String, default: null },
      subtitle: { type: String, required: true },
      sku: { type: String, default: null, index: true },
      barcode: { type: String, default: null },
      purchasePrice: { type: Number, default: 0 },
      suratPrice: { type: Number, default: null },
      price: { type: Number, required: true },
      discountPrice: { type: Number, default: null },
      gstRate: { type: Number, default: 0 },
      stock: { type: Number, default: 25, index: true },
      minStockAlert: { type: Number, default: 5 },
      unit: { type: String, enum: ['kg', 'gram', 'ml', 'piece'], default: 'kg' },
      weightLabel: { type: String, default: '1kg' },
      step: { type: Number, default: 1 },
      minQty: { type: Number, default: 1 },
      category: { type: String, required: true },
      categoryId: { type: String, default: null, index: true },
      image: { type: String, required: true },
      images: { type: [String], default: [] },
      gallery: { type: [String], default: [] },
      fallbackImage: { type: String, default: null },
      videoUrl: { type: String, default: null },
      videoDetails: { type: Schema.Types.Mixed, default: null },
      description: { type: String, required: true },
      origin: { type: String, required: true },
      grade: { type: String, required: true },
      expiryDate: { type: String, default: null },
      storageInstructions: { type: String, default: 'Cool dry airtight storage' },
      featured: { type: Boolean, default: false, index: true },
      features: { type: [String], default: [] },
      variants: { type: [String], default: [] },
      tasteProfile: { type: String, default: 'Balanced heritage sweetness and crunch' },
      jammuStory: { type: String, default: 'Hand-graded in Jammu Heritage Cellars.' },
      inStock: { type: Boolean, default: true },
      harvestSeason: { type: String, default: '2026 Autumn Crop' },
      nutrition: { type: Schema.Types.Mixed, default: {} },
      status: { type: String, default: 'published', index: true },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  ProductSchema.index({ status: 1, createdAt: 1 });
  ProductSchema.index({ status: 1, category: 1 });

  const ProductVariantSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      productId: { type: String, required: true, index: true },
      weightLabel: { type: String, required: true },
      sku: { type: String, required: true },
      purchasePrice: { type: Number, default: 0 },
      suratPrice: { type: Number, default: null },
      sellingPrice: { type: Number, required: true },
      discountPrice: { type: Number, default: null },
      stock: { type: Number, default: 0 },
      active: { type: Boolean, default: true },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  ProductVariantSchema.index({ productId: 1, active: 1 });
  ProductVariantSchema.index({ active: 1, sellingPrice: 1 });

  const InventorySchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      productId: { type: String, required: true, index: true },
      inventoryType: { type: String, enum: [...INVENTORY_TYPES], default: 'SURAT', required: true, index: true },
      sku: { type: String, default: '' },
      isEnabled: { type: Boolean, default: true, index: true },
      availabilityMode: {
        type: String,
        enum: [...AVAILABILITY_MODES],
        default: 'READY_STOCK',
        index: true,
      },
      stockQuantity: { type: Number, default: 0 },
      availableQuantity: { type: Number, default: 0 },
      reservedQuantity: { type: Number, default: 0 },
      minStockAlert: { type: Number, default: 5 },
      minimumStockAlert: { type: Number, default: 5 },
      maximumOrderQuantity: { type: Number, default: null },
      estimatedProcurementDays: { type: Number, default: 3 },
      estimatedDeliveryDays: { type: Number, default: 5 },
      adminNotes: { type: String, default: '' },
      purchaseCost: { type: Number, default: 0 },
      valuation: { type: Number, default: 0 },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  InventorySchema.index({ productId: 1, inventoryType: 1 }, { unique: true });
  InventorySchema.index({ inventoryType: 1, isEnabled: 1, availabilityMode: 1 });

  const InventoryBatchSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      productId: { type: String, required: true, index: true },
      inventoryType: { type: String, enum: [...INVENTORY_TYPES], default: 'SURAT', index: true },
      supplierId: { type: String, default: null },
      purchaseId: { type: String, default: null },
      procurementId: { type: String, default: null },
      batchNumber: { type: String, required: true },
      quantity: { type: Number, required: true },
      remainingQty: { type: Number, required: true },
      purchaseCost: { type: Number, default: 0 },
      expiryDate: { type: String, default: null, index: true },
      notes: { type: String, default: '' },
      receivedAt: { type: String, required: true, index: true },
    },
    baseOpts
  );

  const InventoryTransactionSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      productId: { type: String, required: true, index: true },
      inventoryType: { type: String, enum: [...INVENTORY_TYPES], default: 'SURAT', index: true },
      variantId: { type: String, default: null },
      movementType: { type: String, required: true, index: true },
      transactionType: { type: String, default: 'STOCK_ADJUSTMENT', index: true },
      quantity: { type: Number, required: true },
      quantityChanged: { type: Number, default: 0 },
      previousStock: { type: Number, required: true },
      updatedStock: { type: Number, required: true },
      previousAvailableQuantity: { type: Number, default: 0 },
      newAvailableQuantity: { type: Number, default: 0 },
      previousReservedQuantity: { type: Number, default: 0 },
      newReservedQuantity: { type: Number, default: 0 },
      unitCost: { type: Number, default: 0 },
      batchNumber: { type: String, default: null },
      relatedOrderId: { type: String, default: null, index: true },
      relatedRequestId: { type: String, default: null, index: true },
      relatedProcurementId: { type: String, default: null, index: true },
      reason: { type: String, required: true },
      performedBy: { type: String, default: 'System' },
      adminId: { type: String, default: null },
      adminName: { type: String, default: 'System' },
      timestamp: { type: String, required: true, index: true },
    },
    baseOpts
  );
  InventoryTransactionSchema.index({ inventoryType: 1, productId: 1, timestamp: -1 });

  const SupplierSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      supplierName: { type: String, required: true },
      businessName: { type: String, default: '' },
      contactPerson: { type: String, default: '' },
      phone: { type: String, required: true },
      email: { type: String, default: '' },
      address: { type: String, default: '' },
      gstin: { type: String, default: '' },
      gstStateCode: { type: String, default: '' },
      gstStateName: { type: String, default: '' },
      gstPan: { type: String, default: '' },
      gstChecksumValid: { type: Boolean, default: null },
      gstTurnoverSlab: { type: String, default: '' },
      gstProfile: { type: Schema.Types.Mixed, default: null },
      gstReturns: { type: [Schema.Types.Mixed], default: [] },
      gstFilingFrequency: { type: Schema.Types.Mixed, default: null },
      gstProfileMeta: { type: Schema.Types.Mixed, default: null },
      gstReturnsMeta: { type: Schema.Types.Mixed, default: null },
      gstLastSyncedAt: { type: String, default: null },
      gstLastSyncStatus: { type: String, default: null },
      gstLastSyncError: { type: String, default: null },
      gstRetryAfterSeconds: { type: Number, default: null },
      gstQuotaRemaining: { type: Number, default: null },
      gstQuotaLimit: { type: Number, default: null },
      gstQuotaWindow: { type: String, default: null },
      paymentTerms: { type: String, default: 'Net 15 Days' },
      outstandingBalance: { type: Number, default: 0 },
      vendorProductRates: { type: [Schema.Types.Mixed], default: [] },
      notes: { type: String, default: '' },
      active: { type: Boolean, default: true },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const PurchaseSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      purchaseNumber: { type: String, required: true, unique: true, index: true },
      supplierId: { type: String, required: true, index: true },
      inventoryType: { type: String, enum: [...INVENTORY_TYPES], default: 'SURAT', index: true },
      relatedRequestId: { type: String, default: null, index: true },
      relatedOrderNumber: { type: String, default: null, index: true },
      purchaseDate: { type: String, required: true, index: true },
      subtotal: { type: Number, default: 0 },
      gstAmount: { type: Number, default: 0 },
      additionalExpenses: { type: Number, default: 0 },
      shippingBreakdown: { type: [Schema.Types.Mixed], default: [] },
      totalAmount: { type: Number, default: 0 },
      paymentStatus: { type: String, enum: ['pending', 'partial', 'paid'], default: 'pending' },
      paidAmount: { type: Number, default: 0 },
      invoiceFile: { type: String, default: null },
      invoiceFiles: { type: [Schema.Types.Mixed], default: [] },
      notes: { type: String, default: '' },
      tracking: { type: Schema.Types.Mixed, default: null },
      status: { type: String, enum: ['ordered', 'received', 'cancelled'], default: 'ordered' },
      receivedAt: { type: String, default: null },
      createdBy: { type: String, default: null },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const PurchaseItemSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      purchaseId: { type: String, required: true, index: true },
      productId: { type: String, required: true },
      productName: { type: String, required: true },
      quantity: { type: Number, required: true },
      purchasePrice: { type: Number, required: true },
      gstRate: { type: Number, default: 0 },
      totalCost: { type: Number, required: true },
      batchNumber: { type: String, default: null },
      expiryDate: { type: String, default: null },
      inventoryType: { type: String, enum: [...INVENTORY_TYPES, null], default: null },
      sourceRef: { type: String, default: null },
      sourceSupplierName: { type: String, default: null },
    },
    baseOpts
  );

  const ExpenseSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      category: { type: String, required: true, index: true },
      title: { type: String, required: true },
      amount: { type: Number, required: true },
      expenseDate: { type: String, required: true, index: true },
      vendor: { type: String, default: '' },
      paymentMode: { type: String, default: 'UPI' },
      receiptUrl: { type: String, default: null },
      notes: { type: String, default: '' },
      createdBy: { type: String, default: null },
      productId: { type: String, default: null },
      productName: { type: String, default: null },
      categoryId: { type: String, default: null },
      categoryName: { type: String, default: null },
      sampleWeight: { type: Number, default: null },
      sampleUnit: { type: String, default: null },
      sampleGrams: { type: Number, default: null },
      costPerKg: { type: Number, default: null },
      recipientName: { type: String, default: null },
      companyName: { type: String, default: null },
      miscExpenseAmount: { type: Number, default: 0 },
      miscExpenseNote: { type: String, default: '' },
      miscExpenses: [
        {
          amount: { type: Number, default: 0 },
          note: { type: String, default: '' },
        },
      ],
      samplingItems: [
        {
          productId: { type: String, default: null },
          productName: { type: String, default: null },
          categoryId: { type: String, default: null },
          categoryName: { type: String, default: null },
          sampleWeight: { type: Number, default: null },
          sampleUnit: { type: String, default: null },
          sampleGrams: { type: Number, default: null },
          costPerKg: { type: Number, default: null },
          itemCost: { type: Number, default: null },
        },
      ],
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const OrderSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      orderNumber: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      orderType: { type: String, enum: ['standard', 'custom'], default: 'standard' },
      status: { type: String, default: 'placed', index: true },
      paymentMethod: { type: String, default: 'Concierge Invoice / COD' },
      paymentStatus: { type: String, default: 'pending', index: true },
      subtotal: { type: Number, required: true },
      discountAmount: { type: Number, default: 0 },
      comboDiscountAmount: { type: Number, default: 0 },
      comboDetails: { type: Schema.Types.Mixed, default: null },
      couponCode: { type: String, default: null },
      idempotencyKey: { type: String, default: null, index: true },
      shippingCharge: { type: Number, default: 0 },
      appliedProfitMargin: { type: Number, default: 25 },
      shippingCity: { type: String, default: '' },
      taxAmount: { type: Number, default: 0 },
      totalAmount: { type: Number, required: true },
      pnlLossAmount: { type: Number, default: 0 },
      pnlLossNotes: { type: String, default: '' },
      costOfGoods: { type: Number, default: 0 },
      deliveryAddress: { type: Schema.Types.Mixed, required: true },
      customerSnapshot: { type: Schema.Types.Mixed, required: true },
      instructions: { type: String, default: '' },
      internalNotes: { type: String, default: '' },
      orderSource: { type: String, default: 'online', index: true },
      fulfillmentSource: {
        type: String,
        enum: [...INVENTORY_TYPES],
        default: 'SURAT',
        index: true,
      },
      relatedRequestId: { type: String, default: null, index: true },
      needsProcurement: { type: Boolean, default: false, index: true },
      procurementAllocationStatus: {
        type: String,
        enum: ['NONE', 'AWAITING_PO', 'PO_CREATED', 'ALLOCATED'],
        default: 'NONE',
      },
      linkedPurchaseIds: { type: [String], default: [] },
      paymentScreenshotUrl: { type: String, default: null },
      paymentReference: { type: String, default: null },
      estimatedDeliveryEstimate: { type: String, default: null },
      confirmedAt: { type: String, default: null },
      deliveredAt: { type: String, default: null },
      cancelledAt: { type: String, default: null },
      cancellationReason: { type: String, default: null },
      returnedAt: { type: String, default: null },
      returnReason: { type: String, default: null },
      refundStatus: { type: String, default: 'none' },
      refundAmount: { type: Number, default: null },
      refundedPaise: { type: Number, default: 0 },
      refundMethod: { type: String, default: null },
      refundReferenceId: { type: String, default: null },
      refundDate: { type: String, default: null },
      refundBankEta: { type: String, default: null },
      billUpdatedAt: { type: String, default: null },
      billUpdateNote: { type: String, default: null },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  OrderSchema.index(
    { customerId: 1, idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
  );
  OrderSchema.index({ customerId: 1, createdAt: -1 });
  OrderSchema.index({ status: 1, createdAt: -1 });
  OrderSchema.index({ paymentStatus: 1, createdAt: -1 });
  OrderSchema.index({ fulfillmentSource: 1, createdAt: -1 });
  OrderSchema.index({ updatedAt: -1 });

  const OrderItemSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      orderId: { type: String, required: true, index: true },
      productId: { type: String, required: true, index: true },
      variantId: { type: String, default: null },
      weightLabel: { type: String, default: null },
      productName: { type: String, required: true },
      productImage: { type: String, required: true },
      category: { type: String, required: true },
      unit: { type: String, required: true },
      purchasePrice: { type: Number, default: 0 },
      baseCostPrice: { type: Number, default: 0 },
      appliedProfitMargin: { type: Number, default: 25 },
      unitPrice: { type: Number, required: true },
      quantity: { type: Number, required: true },
      stockQuantity: { type: Number, default: null },
      subtotal: { type: Number, required: true },
      allocationStatus: {
        type: String,
        enum: ['ALLOCATED', 'PENDING_PROCUREMENT'],
        default: 'ALLOCATED',
      },
      allocatedQuantity: { type: Number, default: 0 },
    },
    baseOpts
  );
  OrderItemSchema.index({ productId: 1, variantId: 1 });

  const OrderShipmentSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      orderId: { type: String, required: true, unique: true, index: true },
      courierPartner: { type: String, required: true },
      trackingNumber: { type: String, required: true, index: true },
      trackingUrl: { type: String, default: null },
      dispatchDate: { type: String, required: true },
      estimatedDeliveryDate: { type: String, default: null },
      shipmentNotes: { type: String, default: null },
      updatedBy: { type: String, required: true },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const OrderStatusHistorySchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      orderId: { type: String, required: true, index: true },
      previousStatus: { type: String, default: null },
      newStatus: { type: String, required: true },
      updatedBy: { type: String, required: true },
      notes: { type: String, default: null },
      timestamp: { type: String, required: true, index: true },
    },
    baseOpts
  );

  const PaymentSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      paymentType: {
        type: String,
        enum: ['order_payment', 'order_refund', 'supplier_payment'],
        required: true,
        index: true,
      },
      referenceId: { type: String, required: true, index: true },
      orderNumber: { type: String, default: null },
      purchaseId: { type: String, default: null },
      customerId: { type: String, default: null },
      supplierId: { type: String, default: null },
      amount: { type: Number, required: true },
      method: { type: String, default: 'UPI / Bank' },
      status: { type: String, default: 'completed' },
      transactionRef: { type: String, default: null },
      notes: { type: String, default: '' },
      recordedBy: { type: String, default: 'System' },
      createdAt: { type: String, required: true, index: true },
    },
    baseOpts
  );
  PaymentSchema.index(
    { transactionRef: 1 },
    {
      unique: true,
      partialFilterExpression: { transactionRef: { $type: 'string' } },
    }
  );
  PaymentSchema.index({ referenceId: 1, paymentType: 1 });
  PaymentSchema.index({ customerId: 1, createdAt: -1 });

  const CouponSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      code: { type: String, required: true, unique: true, uppercase: true, index: true },
      title: { type: String, required: true },
      description: { type: String, default: '' },
      discountType: { type: String, enum: ['percentage', 'flat'], required: true },
      discountValue: { type: Number, required: true },
      minOrderValue: { type: Number, default: 0 },
      maxDiscount: { type: Number, default: null },
      startDate: { type: String, default: null },
      endDate: { type: String, default: null },
      applicableProducts: { type: [String], default: [] },
      usageLimit: { type: Number, default: null },
      usedCount: { type: Number, default: 0 },
      targetCustomerId: { type: String, default: null, index: true },
      targetEmail: { type: String, default: null, index: true },
      active: { type: Boolean, default: true, index: true },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );

  const WishlistItemSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      productId: { type: String, required: true },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );
  WishlistItemSchema.index({ customerId: 1, productId: 1 }, { unique: true });

  const CustomerNotificationSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      type: { type: String, required: true },
      title: { type: String, required: true },
      message: { type: String, required: true },
      relatedOrderId: { type: String, default: null },
      isRead: { type: Boolean, default: false },
      createdAt: { type: String, required: true, index: true },
    },
    baseOpts
  );

  const AdminNotificationSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      type: { type: String, required: true, index: true },
      title: { type: String, required: true },
      message: { type: String, required: true },
      severity: { type: String, default: 'info' },
      entityType: { type: String, default: null },
      entityId: { type: String, default: null },
      isRead: { type: Boolean, default: false, index: true },
      createdAt: { type: String, required: true, index: true },
    },
    baseOpts
  );

  const SupportTicketSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      ticketNumber: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, default: null, index: true },
      name: { type: String, required: true },
      email: { type: String, required: true, index: true },
      phone: { type: String, default: '' },
      category: { type: String, default: 'Order Issue' },
      orderNumber: { type: String, default: null },
      subject: { type: String, required: true },
      description: { type: String, required: true },
      attachments: { type: [Schema.Types.Mixed], default: [] },
      adminAttachments: { type: [Schema.Types.Mixed], default: [] },
      status: {
        type: String,
        enum: ['open', 'in_review', 'responded', 'resolved', 'closed'],
        default: 'open',
        index: true,
      },
      priority: {
        type: String,
        enum: ['normal', 'high', 'urgent'],
        default: 'normal',
      },
      adminNotes: { type: String, default: '' },
      replies: { type: [Schema.Types.Mixed], default: [] },
      lastRepliedAt: { type: String, default: null },
      lastRepliedBy: { type: String, default: null },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const EmailTemplateSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      templateKey: { type: String, required: true, unique: true, index: true },
      templateName: { type: String, required: true },
      category: { type: String, enum: ['transactional', 'marketing'], required: true },
      subject: { type: String, required: true },
      htmlContent: { type: String, required: true },
      textContent: { type: String, required: true },
      variables: { type: [String], default: [] },
      enabled: { type: Boolean, default: true },
      updatedAt: { type: String, required: true },
      updatedBy: { type: String, default: null },
    },
    baseOpts
  );

  const EmailLogSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      idempotencyKey: { type: String, sparse: true, unique: true },
      recipient: { type: String, required: true, index: true },
      customerId: { type: String, default: null, index: true },
      emailType: { type: String, required: true },
      subject: { type: String, required: true },
      htmlBody: { type: String, default: '' },
      textBody: { type: String, default: '' },
      provider: { type: String, required: true },
      providerMessageId: { type: String, default: null, index: true },
      previewUrl: { type: String, default: null },
      relatedOrderId: { type: String, default: null, index: true },
      campaignId: { type: String, default: null, index: true },
      status: { type: String, default: 'queued', index: true },
      attempts: { type: Number, default: 0 },
      errorMessage: { type: String, default: null },
      opensCount: { type: Number, default: 0 },
      clicksCount: { type: Number, default: 0 },
      scheduledAt: { type: String, default: null },
      sentAt: { type: String, default: null },
      deliveredAt: { type: String, default: null },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const EmailJobSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      idempotencyKey: { type: String, sparse: true, unique: true },
      emailLogId: { type: String, required: true, index: true },
      jobType: { type: String, required: true },
      payload: { type: Schema.Types.Mixed, default: {} },
      status: { type: String, default: 'pending', index: true },
      attempts: { type: Number, default: 0 },
      maxAttempts: { type: Number, default: 5 },
      nextRunAt: { type: String, required: true, index: true },
      lastError: { type: String, default: null },
      campaignId: { type: String, default: null, index: true },
      createdAt: { type: String, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  EmailJobSchema.index({ status: 1, nextRunAt: 1, createdAt: 1 });

  const EmailSuppressionSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      email: { type: String, required: true, unique: true, index: true },
      reason: { type: String, required: true },
      bounceCount: { type: Number, default: 1 },
      details: { type: String, default: null },
      suppressedAt: { type: String, required: true },
    },
    baseOpts
  );

  const EmailUnsubscribeSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, default: null, index: true },
      email: { type: String, required: true },
      unsubscribeTokenHash: { type: String, required: true, unique: true, index: true },
      unsubscribedAt: { type: String, default: null },
      reason: { type: String, default: null },
      createdAt: { type: String, required: true },
    },
    baseOpts
  );

  const MarketingCampaignSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      campaignName: { type: String, required: true },
      campaignType: { type: String, required: true },
      festivalName: { type: String, default: null },
      productId: { type: String, default: null },
      subject: { type: String, required: true },
      content: { type: String, required: true },
      bannerImage: { type: String, default: null },
      discountPercentage: { type: Number, default: null },
      couponCode: { type: String, default: null },
      idempotencyKey: { type: String, default: null, index: true },
      startDate: { type: String, default: null },
      endDate: { type: String, default: null },
      applicableProducts: { type: [String], default: [] },
      minOrderValue: { type: Number, default: 0 },
      maxDiscount: { type: Number, default: null },
      ctaText: { type: String, default: 'Shop Royal Harvests' },
      ctaUrl: { type: String, default: '/catalog' },
      targetSegment: { type: String, default: 'all_opted_in' },
      segmentCategory: { type: String, default: null },
      status: { type: String, default: 'draft', index: true },
      totalRecipients: { type: Number, default: 0 },
      sentCount: { type: Number, default: 0 },
      failedCount: { type: Number, default: 0 },
      scheduledAt: { type: String, default: null, index: true },
      sentAt: { type: String, default: null },
      approvedBy: { type: String, default: null },
      approvedAt: { type: String, default: null },
      createdBy: { type: String, required: true },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const SiteSettingSchema = new Schema(
    {
      key: { type: String, required: true, unique: true, index: true },
      value: { type: Schema.Types.Mixed, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const BusinessSettingSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      data: { type: Schema.Types.Mixed, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const WebsiteSettingSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      data: { type: Schema.Types.Mixed, required: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const AuditLogSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      actorId: { type: String, default: null, index: true },
      actorEmail: { type: String, default: null },
      action: { type: String, required: true, index: true },
      entityType: { type: String, required: true },
      entityId: { type: String, default: null },
      details: { type: Schema.Types.Mixed, default: {} },
      ipAddress: { type: String, default: '' },
      createdAt: { type: String, required: true, index: true },
    },
    baseOpts
  );

  const IdempotencyRecordSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      idempotencyKey: { type: String, required: true, index: true },
      requestFingerprint: { type: String, required: true },
      status: {
        type: String,
        enum: ['processing', 'completed', 'failed', 'recovering'],
        default: 'processing',
        index: true,
      },
      orderId: { type: String, default: null },
      orderNumber: { type: String, default: null },
      responseSnapshot: { type: Schema.Types.Mixed, default: null },
      lockedUntil: { type: String, required: true },
      recoveryMetadata: { type: Schema.Types.Mixed, default: null },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  IdempotencyRecordSchema.index(
    { customerId: 1, idempotencyKey: 1 },
    { unique: true }
  );

  const CouponReservationSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      couponId: { type: String, required: true, index: true },
      couponCode: { type: String, required: true, uppercase: true, index: true },
      customerId: { type: String, required: true, index: true },
      orderId: { type: String, default: null, index: true },
      idempotencyKey: { type: String, default: null, index: true },
      status: {
        type: String,
        enum: ['claimed', 'consumed', 'released', 'expired'],
        default: 'claimed',
        index: true,
      },
      discountAmount: { type: Number, default: 0 },
      claimedAt: { type: String, required: true },
      expiresAt: { type: String, required: true },
      consumedAt: { type: String, default: null },
      releasedAt: { type: String, default: null },
      releaseReason: { type: String, default: null },
      retryCount: { type: Number, default: 0 },
      lastError: { type: String, default: null },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  CouponReservationSchema.index({ customerId: 1, couponId: 1, status: 1 });
  CouponReservationSchema.index({ idempotencyKey: 1, status: 1 });

  const InventoryOperationSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      orderId: { type: String, default: null, index: true },
      orderNumber: { type: String, default: null },
      customerId: { type: String, required: true, index: true },
      inventoryType: { type: String, enum: [...INVENTORY_TYPES], default: 'SURAT', index: true },
      idempotencyKey: { type: String, default: null, index: true },
      couponReservationId: { type: String, default: null },
      items: [
        {
          productId: { type: String, required: true },
          variantId: { type: String, default: null },
          packWeight: { type: Number, required: true },
          quantity: { type: Number, required: true },
          weightDeducted: { type: Number, required: true },
          previousStock: { type: Number, default: 0 },
          updatedStock: { type: Number, default: 0 },
        },
      ],
      status: {
        type: String,
        enum: [
          'initiated',
          'reserved',
          'order_created',
          'committed',
          'compensation_pending',
          'compensated',
          'recovery_required',
        ],
        default: 'initiated',
        index: true,
      },
      leaseExpiresAt: { type: String, required: true, index: true },
      recoveryAttempts: { type: Number, default: 0 },
      lastRecoveryError: { type: String, default: null },
      recoveryClaimedBy: { type: String, default: null, index: true },
      recoveryClaimedAt: { type: String, default: null },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  InventoryOperationSchema.index({ status: 1, leaseExpiresAt: 1 });

  const RefundOperationSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      orderId: { type: String, required: true, index: true },
      orderNumber: { type: String, required: true, index: true },
      customerId: { type: String, default: null, index: true },
      idempotencyKey: { type: String, required: true, unique: true, index: true },
      amount: { type: Number, required: true },
      amountPaise: { type: Number, required: true },
      currency: { type: String, default: 'INR' },
      status: {
        type: String,
        enum: ['requested', 'processing', 'succeeded', 'failed', 'cancelled', 'reconciliation_required'],
        default: 'requested',
        index: true,
      },
      paymentMethod: { type: String, default: 'UPI / Bank' },
      refundReferenceId: { type: String, default: null, index: true },
      refundBankEta: { type: String, default: null },
      reason: { type: String, default: 'Customer requested refund' },
      gatewayResponse: { type: Schema.Types.Mixed, default: null },
      failureReason: { type: String, default: null },
      retryCount: { type: Number, default: 0 },
      initiatedBy: { type: String, default: 'System' },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  RefundOperationSchema.index({ orderNumber: 1, status: 1 });
  RefundOperationSchema.index({ orderId: 1, status: 1 });
  RefundOperationSchema.index({ status: 1, createdAt: -1 });

  const LoyaltyLedgerSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      customerId: { type: String, required: true, index: true },
      orderId: { type: String, default: null, index: true },
      orderNumber: { type: String, default: null },
      transactionType: {
        type: String,
        enum: ['earned', 'redeemed', 'reversed', 'expired', 'adjustment', 'opening_balance'],
        required: true,
        index: true,
      },
      pointsDelta: { type: Number, required: true },
      balanceAfter: { type: Number, required: true },
      reversalDeficit: { type: Number, default: 0 },
      deficitOffset: { type: Number, default: 0 },
      status: {
        type: String,
        enum: ['posted', 'pending', 'cancelled'],
        default: 'posted',
        index: true,
      },
      reason: { type: String, default: '' },
      relatedTransactionId: { type: String, default: null, index: true },
      idempotencyKey: { type: String, required: true, index: true },
      createdAt: { type: String, required: true, index: true },
    },
    baseOpts
  );
  LoyaltyLedgerSchema.index({ customerId: 1, idempotencyKey: 1 }, { unique: true });
  LoyaltyLedgerSchema.index({ customerId: 1, createdAt: -1 });

  const PaymentWebhookEventSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      eventId: { type: String, required: true, index: true },
      gateway: { type: String, required: true, index: true },
      eventType: { type: String, required: true, index: true },
      orderNumber: { type: String, default: null, index: true },
      amount: { type: Number, default: null },
      status: {
        type: String,
        enum: ['received', 'processing', 'processed', 'ignored', 'failed'],
        default: 'received',
        index: true,
      },
      processingStartedAt: { type: String, default: null },
      retryCount: { type: Number, default: 0 },
      payload: { type: Schema.Types.Mixed, default: {} },
      error: { type: String, default: null },
      receivedAt: { type: String, required: true, index: true },
      processedAt: { type: String, default: null },
    },
    baseOpts
  );
  PaymentWebhookEventSchema.index({ gateway: 1, eventId: 1 }, { unique: true });
  PaymentWebhookEventSchema.index({ status: 1, receivedAt: 1 });

  const AdminQuickNoteSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      adminId: { type: String, required: true, index: true },
      title: { type: String, required: true },
      description: { type: String, default: '' },
      pinned: { type: Boolean, default: false, index: true },
      status: { type: String, enum: ['note', 'pending', 'done'], default: 'note' },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true, index: true },
    },
    baseOpts
  );
  AdminQuickNoteSchema.index({ adminId: 1, pinned: -1, updatedAt: -1 });

  const CartSessionSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      openCartKey: { type: String, default: null },
      customerId: { type: String, default: null, index: true },
      visitorToken: { type: String, default: null, index: true },
      customerName: { type: String, default: '' },
      customerEmail: { type: String, default: '' },
      customerPhone: { type: String, default: '' },
      items: { type: [Schema.Types.Mixed], default: [] },
      cartTotal: { type: Number, default: 0 },
      status: {
        type: String,
        enum: ['active', 'abandoned', 'recovered', 'expired'],
        default: 'active',
        index: true,
      },
      lastActivityAt: { type: String, required: true, index: true },
      abandonedAt: { type: String, default: null, index: true },
      recoveredAt: { type: String, default: null },
      recoveredOrderId: { type: String, default: null },
      recoveredOrderNumber: { type: String, default: null },
      recoveredAmount: { type: Number, default: 0 },
      expiredAt: { type: String, default: null },
      followUpCount: { type: Number, default: 0 },
      lastFollowUpAt: { type: String, default: null },
      followUps: { type: [Schema.Types.Mixed], default: [] },
      isTest: { type: Boolean, default: false, index: true },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  CartSessionSchema.index(
    { openCartKey: 1 },
    { unique: true, partialFilterExpression: { openCartKey: { $type: 'string' } } }
  );
  CartSessionSchema.index(
    { recoveredOrderId: 1 },
    { unique: true, partialFilterExpression: { recoveredOrderId: { $type: 'string' } } }
  );
  CartSessionSchema.index({ customerId: 1, status: 1, updatedAt: -1 });
  CartSessionSchema.index({ status: 1, lastActivityAt: -1 });

  const AdminCrmSettingSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      data: { type: Schema.Types.Mixed, required: true },
      updatedBy: { type: String, default: null },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );

  const SegmentCampaignLogSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      campaignType: { type: String, enum: ['whatsapp_campaign', 'segment_offer'], required: true, index: true },
      segmentKey: { type: String, required: true, index: true },
      title: { type: String, required: true },
      messageTemplate: { type: String, default: '' },
      offerCode: { type: String, default: null },
      discountType: { type: String, default: null },
      discountValue: { type: Number, default: null },
      minOrderValue: { type: Number, default: 0 },
      validDays: { type: Number, default: null },
      idempotencyKey: { type: String, default: null },
      targetCount: { type: Number, default: 0 },
      eligibleCount: { type: Number, default: 0 },
      skippedOptOutCount: { type: Number, default: 0 },
      skippedMissingPhoneCount: { type: Number, default: 0 },
      appliedCount: { type: Number, default: 0 },
      recipients: { type: [Schema.Types.Mixed], default: [] },
      createdByAdminId: { type: String, required: true },
      createdByAdminName: { type: String, required: true },
      createdAt: { type: String, required: true, index: true },
    },
    baseOpts
  );
  SegmentCampaignLogSchema.index(
    { idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
  );

  const NonSuratOrderRequestSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      requestNumber: { type: String, required: true, unique: true, index: true },
      idempotencyKey: { type: String, default: null, index: true },
      customerId: { type: String, required: true, index: true },
      customerName: { type: String, required: true },
      customerEmail: { type: String, required: true, index: true },
      customerPhone: { type: String, default: '' },
      deliveryAddress: { type: Schema.Types.Mixed, required: true },
      addressText: { type: String, default: '' },
      city: { type: String, required: true, index: true },
      state: { type: String, default: '' },
      postalCode: { type: String, default: '' },
      country: { type: String, default: 'India' },
      fulfillmentSource: { type: String, enum: ['NON_SURAT'], default: 'NON_SURAT', required: true },
      productId: { type: String, required: true, index: true },
      productName: { type: String, required: true },
      productSku: { type: String, default: '' },
      productImage: { type: String, default: '' },
      variantId: { type: String, default: null },
      weightLabel: { type: String, default: null },
      unit: { type: String, default: 'kg' },
      requestedQuantity: { type: Number, required: true },
      packQuantity: { type: Number, default: 1 },
      sellingPrice: { type: Number, required: true },
      items: { type: [Schema.Types.Mixed], default: [] },
      subtotal: { type: Number, required: true },
      discountAmount: { type: Number, default: 0 },
      comboDiscountAmount: { type: Number, default: 0 },
      comboDetails: { type: Schema.Types.Mixed, default: null },
      couponCode: { type: String, default: null },
      shippingCharges: { type: Number, default: 0 },
      taxAmount: { type: Number, default: 0 },
      taxRate: { type: Number, default: 0 },
      estimatedOrderTotal: { type: Number, required: true },
      paymentMethod: { type: String, default: 'Concierge Invoice / COD' },
      paymentStatus: { type: String, default: 'not_captured' },
      instructions: { type: String, default: '' },
      status: {
        type: String,
        enum: [...NON_SURAT_REQUEST_STATUSES],
        default: 'PENDING_ADMIN_REVIEW',
        index: true,
      },
      procurementRequired: { type: Boolean, default: false, index: true },
      relatedProcurementId: { type: String, default: null, index: true },
      stockReserved: { type: Boolean, default: false },
      allocatedQuantity: { type: Number, default: 0 },
      convertedOrderId: { type: String, default: null, index: true },
      convertedOrderNumber: { type: String, default: null },
      expiresAt: { type: String, default: null, index: true },
      adminNotes: { type: String, default: '' },
      rejectionReason: { type: String, default: null },
      cancellationReason: { type: String, default: null },
      reviewedBy: { type: String, default: null },
      reviewedAt: { type: String, default: null },
      approvedBy: { type: String, default: null },
      approvedAt: { type: String, default: null },
      allocatedBy: { type: String, default: null },
      allocatedAt: { type: String, default: null },
      customerConfirmedAt: { type: String, default: null },
      confirmedAt: { type: String, default: null },
      rejectedBy: { type: String, default: null },
      rejectedAt: { type: String, default: null },
      cancelledBy: { type: String, default: null },
      cancelledAt: { type: String, default: null },
      dispatchedAt: { type: String, default: null },
      completedAt: { type: String, default: null },
      auditTrail: { type: [Schema.Types.Mixed], default: [] },
      sentNotificationKeys: { type: [String], default: [] },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  NonSuratOrderRequestSchema.index(
    { customerId: 1, idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
  );
  NonSuratOrderRequestSchema.index({ status: 1, createdAt: -1 });
  NonSuratOrderRequestSchema.index({ productId: 1, status: 1 });
  NonSuratOrderRequestSchema.index({ city: 1, createdAt: -1 });

  const ProcurementRecordSchema = new Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      procurementNumber: { type: String, required: true, unique: true, index: true },
      relatedRequestId: { type: String, default: null, index: true },
      relatedRequestNumber: { type: String, default: null },
      relatedPurchaseId: { type: String, default: null, index: true },
      mergedIntoPurchaseId: { type: String, default: null, index: true },
      mergedIntoPurchaseNumber: { type: String, default: null },
      mergedAt: { type: String, default: null },
      inventoryType: { type: String, enum: ['NON_SURAT'], default: 'NON_SURAT', required: true },
      productId: { type: String, required: true, index: true },
      productName: { type: String, required: true },
      sku: { type: String, default: '' },
      requiredQuantity: { type: Number, required: true },
      supplierId: { type: String, default: null, index: true },
      supplierName: { type: String, default: '' },
      purchaseQuantity: { type: Number, required: true },
      receivedQuantity: { type: Number, default: 0 },
      customWeightValue: { type: Number, default: null },
      customWeightUnit: { type: String, enum: ['kg', 'gms', 'ml', 'piece', null], default: null },
      purchaseCost: { type: Number, default: 0 },
      itemSubtotal: { type: Number, default: 0 },
      shippingCharges: { type: Number, default: 0 },
      totalCost: { type: Number, default: 0 },
      isCustomAmount: { type: Boolean, default: false },
      customTotalAmount: { type: Number, default: null },
      expectedArrivalDate: { type: String, default: null },
      actualArrivalDate: { type: String, default: null },
      status: {
        type: String,
        enum: [...PROCUREMENT_STATUSES],
        default: 'PENDING',
        index: true,
      },
      supplierInvoiceNumber: { type: String, default: '' },
      notes: { type: String, default: '' },
      tracking: { type: Schema.Types.Mixed, default: null },
      receiptHistory: { type: [Schema.Types.Mixed], default: [] },
      createdById: { type: String, default: null },
      createdByName: { type: String, default: 'System' },
      createdAt: { type: String, required: true, index: true },
      updatedAt: { type: String, required: true },
    },
    baseOpts
  );
  ProcurementRecordSchema.index({ status: 1, createdAt: -1 });
  ProcurementRecordSchema.index({ productId: 1, status: 1 });

  function getOrCompile<T>(name: string, schema: Schema<T>): Model<T> {
    return (conn.models[name] as Model<T>) || conn.model<T>(name, schema);
  }

  return {
    Role: getOrCompile('Role', RoleSchema),
    Permission: getOrCompile('Permission', PermissionSchema),
    Customer: getOrCompile('Customer', CustomerSchema),
    CustomerAddress: getOrCompile('CustomerAddress', CustomerAddressSchema),
    Session: getOrCompile('Session', SessionSchema),
    VerificationToken: getOrCompile('VerificationToken', VerificationTokenSchema),
    PasswordResetToken: getOrCompile('PasswordResetToken', PasswordResetTokenSchema),
    Category: getOrCompile('Category', CategorySchema),
    Product: getOrCompile('Product', ProductSchema),
    ProductVariant: getOrCompile('ProductVariant', ProductVariantSchema),
    Inventory: getOrCompile('Inventory', InventorySchema),
    InventoryBatch: getOrCompile('InventoryBatch', InventoryBatchSchema),
    InventoryTransaction: getOrCompile('InventoryTransaction', InventoryTransactionSchema),
    Supplier: getOrCompile('Supplier', SupplierSchema),
    Purchase: getOrCompile('Purchase', PurchaseSchema),
    PurchaseItem: getOrCompile('PurchaseItem', PurchaseItemSchema),
    Expense: getOrCompile('Expense', ExpenseSchema),
    Order: getOrCompile('Order', OrderSchema),
    OrderItem: getOrCompile('OrderItem', OrderItemSchema),
    OrderShipment: getOrCompile('OrderShipment', OrderShipmentSchema),
    OrderStatusHistory: getOrCompile('OrderStatusHistory', OrderStatusHistorySchema),
    Payment: getOrCompile('Payment', PaymentSchema),
    Coupon: getOrCompile('Coupon', CouponSchema),
    WishlistItem: getOrCompile('WishlistItem', WishlistItemSchema),
    CustomerNotification: getOrCompile('CustomerNotification', CustomerNotificationSchema),
    AdminNotification: getOrCompile('AdminNotification', AdminNotificationSchema),
    SupportTicket: getOrCompile('SupportTicket', SupportTicketSchema),
    EmailTemplate: getOrCompile('EmailTemplate', EmailTemplateSchema),
    EmailLog: getOrCompile('EmailLog', EmailLogSchema),
    EmailJob: getOrCompile('EmailJob', EmailJobSchema),
    EmailSuppression: getOrCompile('EmailSuppression', EmailSuppressionSchema),
    EmailUnsubscribe: getOrCompile('EmailUnsubscribe', EmailUnsubscribeSchema),
    MarketingCampaign: getOrCompile('MarketingCampaign', MarketingCampaignSchema),
    SiteSetting: getOrCompile('SiteSetting', SiteSettingSchema),
    BusinessSetting: getOrCompile('BusinessSetting', BusinessSettingSchema),
    WebsiteSetting: getOrCompile('WebsiteSetting', WebsiteSettingSchema),
    AuditLog: getOrCompile('AuditLog', AuditLogSchema),
    IdempotencyRecord: getOrCompile('IdempotencyRecord', IdempotencyRecordSchema),
    CouponReservation: getOrCompile('CouponReservation', CouponReservationSchema),
    InventoryOperation: getOrCompile('InventoryOperation', InventoryOperationSchema),
    RefundOperation: getOrCompile('RefundOperation', RefundOperationSchema),
    LoyaltyLedger: getOrCompile('LoyaltyLedger', LoyaltyLedgerSchema),
    PaymentWebhookEvent: getOrCompile('PaymentWebhookEvent', PaymentWebhookEventSchema),
    AdminQuickNote: getOrCompile('AdminQuickNote', AdminQuickNoteSchema),
    CartSession: getOrCompile('CartSession', CartSessionSchema),
    AdminCrmSetting: getOrCompile('AdminCrmSetting', AdminCrmSettingSchema),
    SegmentCampaignLog: getOrCompile('SegmentCampaignLog', SegmentCampaignLogSchema),
    NonSuratOrderRequest: getOrCompile('NonSuratOrderRequest', NonSuratOrderRequestSchema),
    ProcurementRecord: getOrCompile('ProcurementRecord', ProcurementRecordSchema),
  };
}

export type MongoModels = ReturnType<typeof createModels>;

export interface MongoDatabase {
  conn: Connection;
  models: MongoModels;
  close: () => Promise<void>;
  isReplicaSet: boolean;
}

export async function connectDatabase(mongoUri: string): Promise<MongoDatabase> {
  const conn = mongoose.createConnection(mongoUri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 20,
  });
  conn.on('error', err => {
    console.error('[MongoDB] Connection error:', err instanceof Error ? err.message : err);
  });
  await conn.asPromise();
  const models = createModels(conn);
  try {
    const invIndexes = await models.Inventory.collection.indexes().catch(() => []);
    for (const idx of invIndexes) {
      if (idx.name === 'productId_1' && idx.unique) {
        await models.Inventory.collection.dropIndex('productId_1').catch(() => {});
      }
    }
  } catch {
    // Non-fatal if collection does not exist yet
  }
  await Promise.all(Object.values(models).map(m => m.syncIndexes().catch(() => { })));

  let isReplicaSet = false;
  try {
    const adminDb = conn.db?.admin();
    if (adminDb) {
      const serverStatus = await adminDb.command({ hello: 1 }).catch(() => null);
      isReplicaSet = Boolean(serverStatus?.setName || serverStatus?.hosts || serverStatus?.isreplicaset);
    }
  } catch {
    isReplicaSet = false;
  }

  return {
    conn,
    models,
    isReplicaSet,
    async close() {
      await conn.close();
    },
  };
}

function normalizeBusinessSettings(raw?: Record<string, any>): typeof DEFAULT_BUSINESS_SETTINGS {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_BUSINESS_SETTINGS,
    ...src,
    defaultGstRate:
      typeof src.defaultGstRate === 'number' && Number.isFinite(src.defaultGstRate)
        ? src.defaultGstRate
        : Number(src.defaultGstRate ?? DEFAULT_BUSINESS_SETTINGS.defaultGstRate) || 0,
    nextInvoiceNumber:
      typeof src.nextInvoiceNumber === 'number' && Number.isFinite(src.nextInvoiceNumber)
        ? Math.max(1, Math.round(src.nextInvoiceNumber))
        : DEFAULT_BUSINESS_SETTINGS.nextInvoiceNumber,
    defaultShippingCharge:
      typeof src.defaultShippingCharge === 'number' && Number.isFinite(src.defaultShippingCharge)
        ? Math.max(0, src.defaultShippingCharge)
        : Number(src.defaultShippingCharge ?? DEFAULT_BUSINESS_SETTINGS.defaultShippingCharge) || 0,
    freeShippingThreshold:
      typeof src.freeShippingThreshold === 'number' && Number.isFinite(src.freeShippingThreshold)
        ? Math.max(0, src.freeShippingThreshold)
        : Number(src.freeShippingThreshold ?? DEFAULT_BUSINESS_SETTINGS.freeShippingThreshold) || 0,
    notificationPreferences: {
      ...DEFAULT_BUSINESS_SETTINGS.notificationPreferences,
      ...(src.notificationPreferences && typeof src.notificationPreferences === 'object'
        ? src.notificationPreferences
        : {}),
    },
  };
}

function normalizeWebsiteSettings(raw?: Record<string, any>): typeof DEFAULT_WEBSITE_SETTINGS {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_WEBSITE_SETTINGS,
    ...src,
    heroBanners: Array.isArray(src.heroBanners)
      ? src.heroBanners.map(String)
      : [...DEFAULT_WEBSITE_SETTINGS.heroBanners],
    featuredProductIds: Array.isArray(src.featuredProductIds)
      ? src.featuredProductIds.map(String)
      : [...DEFAULT_WEBSITE_SETTINGS.featuredProductIds],
    welcomeEnabled:
      typeof src.welcomeEnabled === 'boolean'
        ? src.welcomeEnabled
        : DEFAULT_WEBSITE_SETTINGS.welcomeEnabled,
    welcomeEyebrow:
      typeof src.welcomeEyebrow === 'string'
        ? src.welcomeEyebrow
        : DEFAULT_WEBSITE_SETTINGS.welcomeEyebrow,
    welcomeTitle:
      typeof src.welcomeTitle === 'string' && src.welcomeTitle.trim()
        ? src.welcomeTitle
        : DEFAULT_WEBSITE_SETTINGS.welcomeTitle,
    welcomeSubtitle:
      typeof src.welcomeSubtitle === 'string'
        ? src.welcomeSubtitle
        : DEFAULT_WEBSITE_SETTINGS.welcomeSubtitle,
    welcomeCtaLabel:
      typeof src.welcomeCtaLabel === 'string' && src.welcomeCtaLabel.trim()
        ? src.welcomeCtaLabel
        : DEFAULT_WEBSITE_SETTINGS.welcomeCtaLabel,
    newlyLaunchedProductIds: Array.isArray(src.newlyLaunchedProductIds)
      ? src.newlyLaunchedProductIds.map(String).filter(Boolean)
      : [...DEFAULT_WEBSITE_SETTINGS.newlyLaunchedProductIds],
    newlyAddedSectionEnabled:
      typeof src.newlyAddedSectionEnabled === 'boolean'
        ? src.newlyAddedSectionEnabled
        : DEFAULT_WEBSITE_SETTINGS.newlyAddedSectionEnabled,
    newlyAddedSectionTitle:
      typeof src.newlyAddedSectionTitle === 'string' && src.newlyAddedSectionTitle.trim()
        ? src.newlyAddedSectionTitle.trim()
        : DEFAULT_WEBSITE_SETTINGS.newlyAddedSectionTitle,
    newlyAddedProductIds: Array.isArray(src.newlyAddedProductIds)
      ? src.newlyAddedProductIds.map(String).filter(Boolean)
      : [...DEFAULT_WEBSITE_SETTINGS.newlyAddedProductIds],
    seasonalTheme:
      src.seasonalTheme === 'christmas'
        ? 'christmas'
        : src.seasonalTheme === 'new_year_2027'
          ? 'new_year_2027'
          : 'normal',
    navbarItems: Array.isArray(src.navbarItems)
      ? normalizeNavbarItems(src.navbarItems)
      : DEFAULT_WEBSITE_SETTINGS.navbarItems.map(item => ({ ...item })),
    promotionalSections: Array.isArray(src.promotionalSections)
      ? src.promotionalSections
      : [...DEFAULT_WEBSITE_SETTINGS.promotionalSections],
    socialLinks: {
      ...DEFAULT_WEBSITE_SETTINGS.socialLinks,
      ...(src.socialLinks && typeof src.socialLinks === 'object' ? src.socialLinks : {}),
    },
  };
}

export async function getBusinessSettingsDoc(db: MongoDatabase): Promise<typeof DEFAULT_BUSINESS_SETTINGS> {
  const row = await db.models.BusinessSetting.findOne({ id: 'singleton' }).lean();
  if (row?.data && typeof row.data === 'object') {
    return normalizeBusinessSettings(row.data as Record<string, any>);
  }
  const siteRow = await db.models.SiteSetting.findOne({ key: 'business_settings' }).lean();
  if (siteRow?.value && typeof siteRow.value === 'object') {
    return normalizeBusinessSettings(siteRow.value as Record<string, any>);
  }
  return normalizeBusinessSettings();
}

export async function getWebsiteSettingsDoc(db: MongoDatabase): Promise<typeof DEFAULT_WEBSITE_SETTINGS> {
  const row = await db.models.WebsiteSetting.findOne({ id: 'singleton' }).lean();
  if (row?.data && typeof row.data === 'object') {
    return normalizeWebsiteSettings(row.data as Record<string, any>);
  }
  const siteRow = await db.models.SiteSetting.findOne({ key: 'website_settings' }).lean();
  if (siteRow?.value && typeof siteRow.value === 'object') {
    return normalizeWebsiteSettings(siteRow.value as Record<string, any>);
  }
  return normalizeWebsiteSettings();
}

export async function syncProductVariantsStock(
  db: MongoDatabase,
  productId: string,
  newProductStock: number,
  unit?: string,
  nowIso?: string
): Promise<void> {
  const now = nowIso || new Date().toISOString();
  const prod = await db.models.Product.findOne({ id: productId }).lean();
  if (!prod) return;
  const prodUnit = (unit || prod.unit || 'kg') as 'kg' | 'gram' | 'ml' | 'piece';
  const variants = await db.models.ProductVariant.find({ productId }).lean();
  if (!variants || variants.length === 0) return;

  if (newProductStock <= 0) {
    await db.models.ProductVariant.updateMany(
      { productId },
      { $set: { stock: 0, updatedAt: now } }
    );
    return;
  }

  for (const v of variants) {
    const packUnits = Math.max(0.0001, getVariantStockUnits(String(v.weightLabel || '1kg'), prodUnit));
    const maxPackable = Math.max(0, Math.floor(newProductStock / packUnits));

    await db.models.ProductVariant.updateOne(
      { id: v.id },
      { $set: { stock: maxPackable, updatedAt: now } }
    );
  }
}

export function getInventoryBaseUnitsPerPack(prod: {
  unit?: string | null;
  weightLabel?: string | null;
}): number {
  if (prod.unit === 'ml') {
    return parseWeightGrams(String(prod.weightLabel || '100ml')) || 100;
  }
  if (prod.unit === 'gram') {
    return parseWeightGrams(String(prod.weightLabel || '1g')) || 1;
  }
  return 1;
}

/**
 * Resolve inventory valuation strictly from the pool's stored purchase-cost basis
 * (falling back to product.purchasePrice only when no pool record/cost exists yet).
 * Never derives valuation from selling price.
 */
export function resolveInventoryPoolValuation(
  prod: { unit?: string | null; weightLabel?: string | null; purchasePrice?: number | null },
  qty: number,
  inv?: {
    valuation?: number | null;
    purchaseCost?: number | null;
    stockQuantity?: number | null;
    availableQuantity?: number | null;
    reservedQuantity?: number | null;
  } | null
): number {
  const safeQty = Math.max(0, Number(qty) || 0);
  if (safeQty <= 0) return 0;
  const baseUnits = Math.max(1, getInventoryBaseUnitsPerPack(prod));

  if (inv) {
    const invTotalQty = Math.max(
      0,
      Number(inv.availableQuantity ?? inv.stockQuantity ?? 0) + Number(inv.reservedQuantity ?? 0)
    );
    const invAvailQty = Math.max(0, Number(inv.availableQuantity ?? inv.stockQuantity ?? 0));
    if (
      typeof inv.valuation === 'number' &&
      Number.isFinite(inv.valuation) &&
      (Math.abs(invTotalQty - safeQty) <= 0.001 || Math.abs(invAvailQty - safeQty) <= 0.001)
    ) {
      return Math.max(0, Math.round(inv.valuation));
    }
    if (typeof inv.purchaseCost === 'number' && Number.isFinite(inv.purchaseCost) && inv.purchaseCost >= 0) {
      return Math.max(0, Math.round((safeQty / baseUnits) * inv.purchaseCost));
    }
  }

  return Math.max(0, Math.round((safeQty / baseUnits) * Math.max(0, Number(prod.purchasePrice || 0))));
}

export interface SyncInventoryOptions {
  incomingQuantity?: number;
  incomingUnitCost?: number;
  revertQuantity?: number;
  revertUnitCost?: number;
  allowCostOverrideOnZeroStock?: boolean;
  fallbackPurchaseCost?: number;
}

export async function syncInventoryRecord(
  db: MongoDatabase,
  productId: string,
  options?: SyncInventoryOptions
): Promise<void> {
  const prod = await db.models.Product.findOne({ id: productId }).lean();
  if (!prod) return;

  const stockQuantity = Math.max(0, Number(prod.stock || 0));
  const catalogPurchaseCost = Math.max(0, Number(prod.purchasePrice || 0));
  const minAlert = Number(prod.minStockAlert ?? 5);
  const baseUnitsPerPack = Math.max(1, getInventoryBaseUnitsPerPack(prod));

  const existingInv = await db.models.Inventory.findOne({
    productId,
    inventoryType: 'SURAT',
  }).lean();

  let purchaseCost = catalogPurchaseCost;
  let valuation = Math.round((stockQuantity / baseUnitsPerPack) * catalogPurchaseCost);

  if (existingInv) {
    const prevStock = Math.max(0, Number(existingInv.availableQuantity ?? existingInv.stockQuantity ?? 0));
    const hasExistingCost =
      typeof existingInv.purchaseCost === 'number' &&
      Number.isFinite(existingInv.purchaseCost) &&
      existingInv.purchaseCost > 0;
    const prevCost = hasExistingCost
      ? Number(existingInv.purchaseCost)
      : Math.max(0, Number(options?.fallbackPurchaseCost ?? catalogPurchaseCost));
    const hasStoredValuation =
      typeof existingInv.valuation === 'number' &&
      Number.isFinite(existingInv.valuation) &&
      (existingInv.valuation > 0 || prevStock === 0 || (existingInv.purchaseCost === 0 && catalogPurchaseCost === 0));
    const prevVal = hasStoredValuation
      ? Math.max(0, Number(existingInv.valuation))
      : Math.max(0, Math.round((prevStock / baseUnitsPerPack) * prevCost));

    if (typeof options?.incomingQuantity === 'number' && options.incomingQuantity > 0) {
      const incCost =
        typeof options.incomingUnitCost === 'number' && Number.isFinite(options.incomingUnitCost)
          ? Math.max(0, options.incomingUnitCost)
          : catalogPurchaseCost;
      if (prevStock <= 0) {
        purchaseCost = incCost;
        valuation = stockQuantity > 0 ? Math.max(0, Math.round((stockQuantity / baseUnitsPerPack) * incCost)) : 0;
      } else {
        const addedVal = (options.incomingQuantity / baseUnitsPerPack) * incCost;
        valuation = stockQuantity > 0 ? Math.max(0, Math.round(prevVal + addedVal)) : 0;
        purchaseCost =
          stockQuantity > 0 ? Number(((valuation * baseUnitsPerPack) / stockQuantity).toFixed(4)) : prevCost;
      }
    } else if (
      typeof options?.revertQuantity === 'number' &&
      options.revertQuantity > 0 &&
      typeof options.revertUnitCost === 'number' &&
      Number.isFinite(options.revertUnitCost)
    ) {
      if (stockQuantity <= 0) {
        valuation = 0;
        purchaseCost = prevCost;
      } else {
        const removedVal = (options.revertQuantity / baseUnitsPerPack) * Math.max(0, options.revertUnitCost);
        valuation = Math.max(0, Math.round(prevVal - removedVal));
        purchaseCost = Number(((valuation * baseUnitsPerPack) / stockQuantity).toFixed(4));
      }
    } else if (stockQuantity <= 0) {
      valuation = 0;
      purchaseCost =
        prevStock === 0 && options?.allowCostOverrideOnZeroStock ? catalogPurchaseCost : prevCost;
    } else if (stockQuantity === prevStock) {
      // Price or metadata edit without stock change: preserve existing purchase-cost inventory valuation
      purchaseCost = prevCost;
      valuation = prevVal;
    } else if (stockQuantity < prevStock) {
      // Stock sold or reduced: preserve purchase-cost basis and reduce valuation proportionally
      purchaseCost = prevCost;
      valuation =
        prevStock > 0 && prevVal > 0
          ? Math.max(0, Math.round((stockQuantity / prevStock) * prevVal))
          : Math.max(0, Math.round((stockQuantity / baseUnitsPerPack) * prevCost));
    } else {
      // Order return / cancellation restoring stock without incoming PO cost
      const restoredQty = stockQuantity - prevStock;
      purchaseCost = prevCost;
      valuation = Math.max(0, Math.round(prevVal + (restoredQty / baseUnitsPerPack) * prevCost));
    }
  }

  await db.models.Inventory.updateOne(
    { productId, inventoryType: 'SURAT' },
    {
      $set: {
        sku: prod.sku || '',
        inventoryType: 'SURAT',
        stockQuantity,
        availableQuantity: stockQuantity,
        minStockAlert: minAlert,
        minimumStockAlert: minAlert,
        purchaseCost,
        valuation,
        updatedAt: new Date().toISOString(),
      },
      $setOnInsert: {
        id: `inv_${productId}`,
        productId,
        isEnabled: true,
        availabilityMode: 'READY_STOCK',
        reservedQuantity: 0,
        maximumOrderQuantity: null,
        estimatedProcurementDays: 1,
        estimatedDeliveryDays: 2,
        adminNotes: '',
      },
    },
    { upsert: true }
  );
  await syncProductVariantsStock(db, productId, stockQuantity, prod.unit);
}

/**
 * Idempotent Dual Inventory migration:
 * 1. Drops legacy unique index on Inventory.productId if still present.
 * 2. Backfills legacy Inventory documents to inventoryType='SURAT' preserving stock quantities.
 * 3. Ensures every Product has independent SURAT & NON_SURAT Inventory records (without resetting stock).
 * 4. Backfills Order.fulfillmentSource where missing from validated city rules.
 */
export async function migrateDualInventory(db: MongoDatabase): Promise<{
  legacyBackfilled: number;
  suratEnsured: number;
  nonSuratCreated: number;
  ordersBackfilled: number;
}> {
  const now = new Date().toISOString();
  let legacyBackfilled = 0;
  let suratEnsured = 0;
  let nonSuratCreated = 0;
  let ordersBackfilled = 0;

  try {
    const indexes = await db.models.Inventory.collection.indexes().catch(() => []);
    for (const idx of indexes) {
      if (idx.name === 'productId_1' && idx.unique) {
        await db.models.Inventory.collection.dropIndex('productId_1').catch(() => {});
      }
    }
    await db.models.Inventory.syncIndexes().catch(() => {});
  } catch {
    // ignore index migration errors on fresh DB
  }

  // Backfill any legacy Inventory docs missing inventoryType -> 'SURAT' without touching quantities
  const legacyInvDocs = await db.models.Inventory.find({
    $or: [{ inventoryType: { $exists: false } }, { inventoryType: null }],
  }).lean();
  for (const doc of legacyInvDocs) {
    const qty = Number((doc as any).availableQuantity ?? doc.stockQuantity ?? 0);
    const minAlert = Number((doc as any).minimumStockAlert ?? doc.minStockAlert ?? 5);
    await db.models.Inventory.updateOne(
      { id: doc.id },
      {
        $set: {
          inventoryType: 'SURAT',
          isEnabled: (doc as any).isEnabled ?? true,
          availabilityMode: (doc as any).availabilityMode || 'READY_STOCK',
          availableQuantity: qty,
          reservedQuantity: Number((doc as any).reservedQuantity ?? 0),
          minimumStockAlert: minAlert,
          minStockAlert: minAlert,
          updatedAt: doc.updatedAt || now,
        },
      }
    );
    legacyBackfilled += 1;
  }

  // Ensure every catalog product has isolated SURAT and NON_SURAT inventory records
  const products = await db.models.Product.find(
    {},
    { id: 1, sku: 1, stock: 1, minStockAlert: 1, purchasePrice: 1, unit: 1, weightLabel: 1, _id: 0 }
  ).lean();

  for (const p of products) {
    const prodStock = Number(p.stock || 0);
    const minAlert = Number(p.minStockAlert ?? 5);
    const baseUnits =
      p.unit === 'ml'
        ? parseWeightGrams(String(p.weightLabel || '100ml')) || 100
        : p.unit === 'gram'
          ? parseWeightGrams(String(p.weightLabel || '1g')) || 1
          : 1;
    const suratValuation = Math.round((prodStock / baseUnits) * Number(p.purchasePrice || 0));

    const suratRes = await db.models.Inventory.updateOne(
      { productId: p.id, inventoryType: 'SURAT' },
      {
        $setOnInsert: {
          id: `inv_${p.id}`,
          productId: p.id,
          inventoryType: 'SURAT',
          sku: p.sku || '',
          isEnabled: true,
          availabilityMode: 'READY_STOCK',
          stockQuantity: prodStock,
          availableQuantity: prodStock,
          reservedQuantity: 0,
          minStockAlert: minAlert,
          minimumStockAlert: minAlert,
          maximumOrderQuantity: null,
          estimatedProcurementDays: 1,
          estimatedDeliveryDays: 2,
          adminNotes: '',
          purchaseCost: Number(p.purchasePrice || 0),
          valuation: suratValuation,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
    if (suratRes.upsertedCount > 0) {
      suratEnsured += 1;
    } else {
      const existingSurat = await db.models.Inventory.findOne(
        { productId: p.id, inventoryType: 'SURAT' },
        { availableQuantity: 1, stockQuantity: 1, purchaseCost: 1, valuation: 1, _id: 0 }
      ).lean();
      if (existingSurat) {
        const invQty = Number(existingSurat.availableQuantity ?? existingSurat.stockQuantity ?? 0);
        if (Math.abs(invQty - prodStock) > 0.001) {
          await syncInventoryRecord(db, p.id);
        } else if (
          prodStock > 0 &&
          Number(existingSurat.purchaseCost || 0) > 0 &&
          Number(existingSurat.purchaseCost) === Number(p.purchasePrice || 0)
        ) {
          const invCost = Number(existingSurat.purchaseCost);
          const [latestBatch, batchAtInvCost, poAtInvCost, stockInAtInvCost] = await Promise.all([
            db.models.InventoryBatch.findOne(
              { productId: p.id, $or: [{ inventoryType: 'SURAT' }, { inventoryType: { $exists: false } }, { inventoryType: null }] },
              { purchaseCost: 1, _id: 0 }
            )
              .sort({ receivedAt: -1 })
              .lean(),
            db.models.InventoryBatch.exists({ productId: p.id, purchaseCost: invCost }),
            db.models.PurchaseItem.exists({ productId: p.id, purchasePrice: invCost }),
            db.models.InventoryTransaction.exists({
              productId: p.id,
              movementType: { $in: ['stock_in', 'purchase_receive'] },
              unitCost: invCost,
            }),
          ]);
          const batchCost = Number(latestBatch?.purchaseCost || 0);
          if (batchCost > 0 && batchCost < invCost && !batchAtInvCost && !poAtInvCost && !stockInAtInvCost) {
            const nextVal = Math.max(0, Math.round((prodStock / baseUnits) * batchCost));
            await db.models.Inventory.updateOne(
              { productId: p.id, inventoryType: 'SURAT' },
              { $set: { purchaseCost: batchCost, valuation: nextVal, updatedAt: now } }
            );
          }
        }
      }
    }

    // Independent NON_SURAT record: defaults to 0 available stock and ON_DEMAND so Non-Surat patrons can request any product
    const nsRes = await db.models.Inventory.updateOne(
      { productId: p.id, inventoryType: 'NON_SURAT' },
      {
        $setOnInsert: {
          id: `inv_nonsurat_${p.id}`,
          productId: p.id,
          inventoryType: 'NON_SURAT',
          sku: p.sku || '',
          isEnabled: true,
          availabilityMode: 'ON_DEMAND',
          stockQuantity: 0,
          availableQuantity: 0,
          reservedQuantity: 0,
          minStockAlert: minAlert,
          minimumStockAlert: minAlert,
          maximumOrderQuantity: null,
          estimatedProcurementDays: 3,
          estimatedDeliveryDays: 5,
          adminNotes: '',
          purchaseCost: Number(p.purchasePrice || 0),
          valuation: 0,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
    if (nsRes.upsertedCount > 0) nonSuratCreated += 1;
  }

  // Backfill Order.fulfillmentSource idempotently where missing
  const legacyOrders = await db.models.Order.find(
    { $or: [{ fulfillmentSource: { $exists: false } }, { fulfillmentSource: null }] },
    { id: 1, shippingCity: 1, deliveryAddress: 1, _id: 0 }
  ).lean();
  for (const ord of legacyOrders) {
    let addr: any = {};
    if (typeof ord.deliveryAddress === 'string') {
      try {
        addr = JSON.parse(ord.deliveryAddress);
      } catch {
        addr = {};
      }
    } else if (ord.deliveryAddress && typeof ord.deliveryAddress === 'object') {
      addr = ord.deliveryAddress;
    }
    const city = String(addr.city || ord.shippingCity || '');
    const inferredSource = isSuratCity(city) ? 'SURAT' : 'NON_SURAT';
    await db.models.Order.updateOne(
      { id: ord.id },
      { $set: { fulfillmentSource: inferredSource } }
    );
    ordersBackfilled += 1;
  }

  return { legacyBackfilled, suratEnsured, nonSuratCreated, ordersBackfilled };
}

export async function syncAllIndexes(
  db: MongoDatabase
): Promise<{ synced: string[]; errors: Array<{ model: string; error: string }> }> {
  const synced: string[] = [];
  const errors: Array<{ model: string; error: string }> = [];
  for (const [name, model] of Object.entries(db.models)) {
    try {
      await (model as any).syncIndexes();
      synced.push(name);
    } catch (err: any) {
      errors.push({ model: name, error: err?.message || String(err) });
    }
  }
  return { synced, errors };
}

export async function seedDatabase(db: MongoDatabase, config: AppConfig): Promise<void> {
  const now = new Date().toISOString();
  const { models } = db;
  const includeDemoSeed = config.nodeEnv === 'test';

  // 1. Seed Roles & Permissions
  await models.Role.updateOne(
    { id: 'role_super_admin' },
    {
      $setOnInsert: {
        id: 'role_super_admin',
        name: 'super_admin',
        label: 'Super Admin',
        description: 'Unrestricted access to all storefront, ERP, financial, and staff settings.',
        defaultPermissions: [...ALL_ADMIN_PERMISSIONS],
        createdAt: now,
      },
    },
    { upsert: true }
  );
  await models.Role.updateOne(
    { id: 'role_staff' },
    {
      $setOnInsert: {
        id: 'role_staff',
        name: 'staff',
        label: 'Staff Operator',
        description: 'Scoped operational access constrained by assigned permissions.',
        defaultPermissions: ['dashboard', 'orders'],
        createdAt: now,
      },
    },
    { upsert: true }
  );
  for (const p of PERMISSION_DEFINITIONS) {
    await models.Permission.updateOne(
      { key: p.key },
      { $setOnInsert: { id: `perm_${p.key}`, ...p } },
      { upsert: true }
    );
  }

  // 2. Seed Site, Website & Business Settings
  await models.SiteSetting.updateOne(
    { key: 'brand_logo_url' },
    { $setOnInsert: { key: 'brand_logo_url', value: BRAND_CONFIG.emailLogoUrl, updatedAt: now } },
    { upsert: true }
  );
  await models.SiteSetting.updateOne(
    { key: 'brand_logo_url', value: { $in: [BRAND_CONFIG.logoPath, ''] } },
    { $set: { value: BRAND_CONFIG.emailLogoUrl, updatedAt: now } }
  );
  await models.SiteSetting.updateOne(
    { key: 'tracking_enabled' },
    { $setOnInsert: { key: 'tracking_enabled', value: config.emailTrackingEnabled, updatedAt: now } },
    { upsert: true }
  );
  await models.SiteSetting.updateOne(
    { key: 'business_settings' },
    { $setOnInsert: { key: 'business_settings', value: DEFAULT_BUSINESS_SETTINGS, updatedAt: now } },
    { upsert: true }
  );
  await models.SiteSetting.updateOne(
    { key: 'website_settings' },
    { $setOnInsert: { key: 'website_settings', value: DEFAULT_WEBSITE_SETTINGS, updatedAt: now } },
    { upsert: true }
  );
  await models.BusinessSetting.updateOne(
    { id: 'singleton' },
    { $setOnInsert: { id: 'singleton', data: DEFAULT_BUSINESS_SETTINGS, updatedAt: now } },
    { upsert: true }
  );
  await models.WebsiteSetting.updateOne(
    { id: 'singleton' },
    { $setOnInsert: { id: 'singleton', data: DEFAULT_WEBSITE_SETTINGS, updatedAt: now } },
    { upsert: true }
  );

  const [deletedProdRow, deletedCatRow] = await Promise.all([
    models.SiteSetting.findOne({ key: 'deleted_seed_product_ids' }).lean(),
    models.SiteSetting.findOne({ key: 'deleted_seed_category_ids' }).lean(),
  ]);
  const deletedProductIds = new Set<string>(
    Array.isArray(deletedProdRow?.value) ? deletedProdRow.value.map(String) : []
  );
  const deletedCategoryIds = new Set<string>(
    Array.isArray(deletedCatRow?.value) ? deletedCatRow.value.map(String) : []
  );

  // 3. Seed Dry Fruit Categories (safe upsert for new catalog categories & clean up obsolete empty ones)
  for (let i = 0; i < DEFAULT_CATEGORIES.length; i++) {
    const cat = DEFAULT_CATEGORIES[i];
    if (deletedCategoryIds.has(cat.id)) continue;
    await models.Category.updateOne(
      { id: cat.id },
      {
        $setOnInsert: {
          ...cat,
          displayOrder: i + 1,
          active: true,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }
  for (const obsoleteCatId of ['cat_dates', 'cat_seeds']) {
    const inUse = await models.Product.countDocuments({ categoryId: obsoleteCatId });
    if (inUse === 0) {
      await models.Category.deleteOne({ id: obsoleteCatId });
    }
  }

  // Ensure idempotent migration for legacy single-pool Inventory & Orders
  await migrateDualInventory(db);

  // 4. Seed Storefront Catalog Products, Weight Variants & Inventory (safe upsert for new catalog additions, skipping permanently deleted IDs)
  const futureExpiry = new Date(Date.now() + 270 * 86400_000).toISOString().slice(0, 10);
  for (const p of PRODUCTS_SEED) {
    if (deletedProductIds.has(p.id)) continue;
    const meta = PRODUCT_CATEGORY_MAP[p.id] || {
      catId: 'cat_other',
      sku: `AS-${p.id.toUpperCase()}`,
      purchasePrice: Math.round(p.price * 0.65),
      stock: 25,
      minAlert: 5,
    };
    const isFeatured = ['kaju', 'badam', 'kesar'].includes(p.id);
    const gallery = [p.image];

    const resolvedWeightLabel =
      p.weightLabel || (p.unit === 'gram' ? '1g' : p.unit === 'ml' ? '100ml' : p.unit === 'piece' ? '1 Piece' : '1kg');
    const initialSeedStock = meta.stock;

    await models.Product.updateOne(
      { id: p.id },
      {
        $setOnInsert: {
          id: p.id,
          name: p.name,
          hindiName: p.hindiName || null,
          subtitle: p.subtitle,
          sku: meta.sku,
          barcode: null,
          purchasePrice: meta.purchasePrice,
          price: p.price,
          discountPrice: null,
          gstRate: 0,
          stock: initialSeedStock,
          minStockAlert: meta.minAlert,
          unit: p.unit,
          weightLabel: resolvedWeightLabel,
          step: p.step,
          minQty: p.minQty,
          category: p.category,
          categoryId: meta.catId,
          image: p.image,
          images: gallery,
          gallery,
          fallbackImage: p.fallbackImage || null,
          videoUrl: p.videoUrl || null,
          videoDetails: p.videoDetails || null,
          description: p.description,
          origin: p.origin,
          grade: p.grade,
          expiryDate: futureExpiry,
          storageInstructions: 'Store in airtight container in a cool, dry place below 22°C.',
          featured: isFeatured,
          features: p.features || [],
          variants: p.variants || [],
          tasteProfile: p.tasteProfile,
          jammuStory: p.jammuStory,
          inStock: Boolean(p.inStock ?? true),
          harvestSeason: p.harvestSeason,
          nutrition: p.nutrition,
          status: p.status || 'published',
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    // Backfill image/gallery only if a product has an empty/missing image (never overwrite Admin or Canva image updates across deploys)
    await models.Product.updateOne(
      {
        id: p.id,
        $or: [{ image: { $exists: false } }, { image: '' }, { image: null }],
      },
      {
        $set: {
          image: p.image,
          images: gallery,
          gallery,
          fallbackImage: p.fallbackImage || null,
          updatedAt: now,
        },
      }
    );

    const basePackUnits =
      p.unit === 'piece'
        ? parsePackPieces(resolvedWeightLabel)
        : p.unit === 'gram'
          ? parseWeightGrams(resolvedWeightLabel) || 1
          : p.unit === 'ml'
            ? parseWeightGrams(resolvedWeightLabel) || 100
            : 1;

    const weights =
      p.unit === 'piece'
        ? (Array.isArray(p.variants) && p.variants.length > 0 ? p.variants : [resolvedWeightLabel]).map(label => {
          const pcs = parsePackPieces(label);
          return { label, mult: pcs / basePackUnits, units: pcs };
        })
        : p.unit === 'gram' && basePackUnits > 1 && Array.isArray(p.variants) && p.variants.length > 0
          ? p.variants
            .map(label => {
              const grams = parseWeightGrams(label);
              return grams ? { label, mult: grams / basePackUnits, units: grams } : null;
            })
            .filter((w): w is { label: string; mult: number; units: number } => Boolean(w))
          : p.unit === 'gram'
            ? [
              { label: '1g', mult: 1, units: 1 },
              { label: '2g', mult: 2, units: 2 },
              { label: '5g', mult: 5, units: 5 },
            ]
            : p.unit === 'ml' && basePackUnits !== 100 && Array.isArray(p.variants) && p.variants.length > 0
              ? p.variants
                .map(label => {
                  const ml = parseWeightGrams(label);
                  return ml ? { label, mult: ml / basePackUnits, units: ml } : null;
                })
                .filter((w): w is { label: string; mult: number; units: number } => Boolean(w))
              : p.unit === 'ml'
                ? [
                  { label: '100ml', mult: 1, units: 100 },
                  { label: '250ml', mult: 2.5, units: 250 },
                  { label: '500ml', mult: 5, units: 500 },
                  { label: '1000ml', mult: 10, units: 1000 },
                ]
                : Array.isArray(p.variants) && p.variants.includes('100g')
                  ? [
                    { label: '100g', mult: 0.1, units: 0.1 },
                    { label: '250g', mult: 0.25, units: 0.25 },
                    { label: '500g', mult: 0.5, units: 0.5 },
                    { label: '1kg', mult: 1, units: 1 },
                  ]
                  : [
                    { label: '250g', mult: 0.25, units: 0.25 },
                    { label: '500g', mult: 0.5, units: 0.5 },
                    { label: '1kg', mult: 1, units: 1 },
                  ];

    for (const w of weights) {
      const varId = `var_${p.id}_${w.label}`;
      await models.ProductVariant.updateOne(
        { id: varId },
        {
          $setOnInsert: {
            id: varId,
            productId: p.id,
            weightLabel: w.label,
            sku: `${meta.sku}-${w.label.toUpperCase()}`,
            purchasePrice: Math.round(meta.purchasePrice * w.mult),
            sellingPrice: Math.round(p.price * w.mult),
            stock:
              p.unit === 'ml' || (p.unit === 'gram' && basePackUnits > 1) || p.unit === 'piece'
                ? Math.max(1, Math.floor(initialSeedStock / w.units))
                : Math.max(5, Math.round(initialSeedStock / 2)),
            active: true,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    }

    const initValuation = Math.round((initialSeedStock / basePackUnits) * meta.purchasePrice);

    await models.Inventory.updateOne(
      { productId: p.id, inventoryType: 'SURAT' },
      {
        $setOnInsert: {
          id: `inv_${p.id}`,
          productId: p.id,
          inventoryType: 'SURAT',
          sku: meta.sku,
          isEnabled: true,
          availabilityMode: 'READY_STOCK',
          stockQuantity: initialSeedStock,
          availableQuantity: initialSeedStock,
          reservedQuantity: 0,
          minStockAlert: meta.minAlert,
          minimumStockAlert: meta.minAlert,
          maximumOrderQuantity: null,
          estimatedProcurementDays: 1,
          estimatedDeliveryDays: 2,
          adminNotes: '',
          purchaseCost: meta.purchasePrice,
          valuation: initValuation,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    await models.Inventory.updateOne(
      { productId: p.id, inventoryType: 'NON_SURAT' },
      {
        $setOnInsert: {
          id: `inv_nonsurat_${p.id}`,
          productId: p.id,
          inventoryType: 'NON_SURAT',
          sku: meta.sku,
          isEnabled: true,
          availabilityMode: 'ON_DEMAND',
          stockQuantity: 0,
          availableQuantity: 0,
          reservedQuantity: 0,
          minStockAlert: meta.minAlert,
          minimumStockAlert: meta.minAlert,
          maximumOrderQuantity: null,
          estimatedProcurementDays: 3,
          estimatedDeliveryDays: 5,
          adminNotes: '',
          purchaseCost: meta.purchasePrice,
          valuation: 0,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    if (includeDemoSeed) {
      await models.InventoryBatch.updateOne(
        { id: `batch_${p.id}_init` },
        {
          $setOnInsert: {
            id: `batch_${p.id}_init`,
            productId: p.id,
            batchNumber: `JMU-2026-${p.id.slice(0, 3).toUpperCase()}`,
            quantity: meta.stock,
            remainingQty: meta.stock,
            purchaseCost: meta.purchasePrice,
            expiryDate: futureExpiry,
            notes: 'Opening Jammu cellar harvest stock',
            receivedAt: now,
          },
        },
        { upsert: true }
      );
    }
  }

  // Repair any gram-unit product whose base price was saved at its 1kg variant rate while weightLabel stayed '1g'
  const mismatchedGramProducts = await models.Product.find({
    unit: 'gram',
    weightLabel: { $in: ['1g', null, ''] },
    price: { $gte: 50000 },
  }).lean();
  for (const prod of mismatchedGramProducts) {
    const kgVariant = await models.ProductVariant.findOne({
      productId: prod.id,
      weightLabel: { $regex: /^1\s*kg$/i },
    }).lean();
    if (kgVariant && Math.abs(Number(kgVariant.sellingPrice) - Number(prod.price)) <= 5) {
      await models.Product.updateOne(
        { id: prod.id },
        { $set: { weightLabel: '1kg', updatedAt: now } }
      );
      await syncInventoryRecord(db, prod.id);
    }
  }

  // 5. Seed all Email Templates (customer & admin transactional + marketing)
  for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
    await models.EmailTemplate.updateOne(
      { templateKey: tpl.templateKey },
      {
        $setOnInsert: {
          id: `tpl_${tpl.templateKey}`,
          templateKey: tpl.templateKey,
          templateName: tpl.templateName,
          category: tpl.category,
          subject: tpl.subject,
          htmlContent: tpl.htmlContent,
          textContent: tpl.textContent,
          variables: tpl.variables,
          enabled: true,
          updatedAt: now,
          updatedBy: 'system',
        },
      },
      { upsert: true }
    );
  }

  // 6. Test-only Sample Coupons
  if (includeDemoSeed) {
    await models.Coupon.updateOne(
      { id: 'cpn_welcome10' },
      {
        $setOnInsert: {
          id: 'cpn_welcome10',
          code: 'JAMMU10',
          title: 'Heritage Welcome Privilege',
          description: '10% off your first verified order from our Jammu harvest cellars (up to ₹500).',
          discountType: 'percentage',
          discountValue: 10,
          minOrderValue: 1000,
          maxDiscount: 500,
          startDate: null,
          endDate: null,
          applicableProducts: [],
          active: true,
          createdAt: now,
        },
      },
      { upsert: true }
    );
    await models.Coupon.updateOne(
      { id: 'cpn_festive250' },
      {
        $setOnInsert: {
          id: 'cpn_festive250',
          code: 'SETH250',
          title: 'Royal Harvest Reserve Benefit',
          description: 'Flat ₹250 off orders above ₹2,500 on almonds, walnuts, cashews & saffron.',
          discountType: 'flat',
          discountValue: 250,
          minOrderValue: 2500,
          maxDiscount: 250,
          startDate: null,
          endDate: null,
          applicableProducts: [],
          active: true,
          createdAt: now,
        },
      },
      { upsert: true }
    );
  }

  // 7. Seed Super Admin & keep configured adminSeedEmail promoted as active Super Admin
  const targetAdminEmail = normalizeEmail(config.adminSeedEmail);
  const existingAdmin = await models.Customer.findOne({ role: 'admin' }).lean();
  const rootAdmin = await models.Customer.findOne({ id: 'cust_admin_root' }).lean();
  const existingTargetUser = await models.Customer.findOne({ email: targetAdminEmail }).lean();

  if (!existingAdmin && !existingTargetUser) {
    const adminHash = await hashPassword(config.adminSeedPassword);
    await models.Customer.create({
      id: 'cust_admin_root',
      name: 'Seth And Sons Admin',
      email: targetAdminEmail,
      emailVerified: true,
      emailVerifiedAt: now,
      phone: '9876543210',
      passwordHash: adminHash,
      role: 'admin',
      adminRole: 'super_admin',
      permissions: [...ALL_ADMIN_PERMISSIONS],
      isActive: true,
      tier: 'Super Admin',
      loyaltyPoints: 0,
      marketingConsent: false,
      consentSource: 'system',
      emailPreferences: DEFAULT_EMAIL_PREFERENCES,
      createdAt: now,
      updatedAt: now,
    });
  } else if (existingTargetUser) {
    // Ensure configured admin email is Super Admin (even if previously registered as a customer)
    await models.Customer.updateOne(
      { id: existingTargetUser.id },
      {
        $set: {
          role: 'admin',
          adminRole: 'super_admin',
          permissions: [...ALL_ADMIN_PERMISSIONS],
          emailVerified: true,
          emailVerifiedAt: existingTargetUser.emailVerifiedAt || now,
          isActive: true,
          tier: 'Super Admin',
          updatedAt: now,
        },
      }
    );
    // Remove default placeholder root admin if it uses an outdated default seed email
    if (
      rootAdmin &&
      rootAdmin.id !== existingTargetUser.id &&
      rootAdmin.email === 'admin@asuleshseth.com' &&
      targetAdminEmail !== 'admin@asuleshseth.com'
    ) {
      await models.Customer.deleteOne({ id: 'cust_admin_root' });
    }
  } else if (rootAdmin && rootAdmin.email !== targetAdminEmail) {
    await models.Customer.updateOne(
      { id: 'cust_admin_root' },
      {
        $set: {
          email: targetAdminEmail,
          emailVerified: true,
          emailVerifiedAt: rootAdmin.emailVerifiedAt || now,
          adminRole: 'super_admin',
          permissions: [...ALL_ADMIN_PERMISSIONS],
          isActive: true,
          updatedAt: now,
        },
      }
    );
  } else if (existingAdmin && (!existingAdmin.adminRole || !existingAdmin.permissions?.length)) {
    await models.Customer.updateMany(
      { role: 'admin' },
      { $set: { adminRole: 'super_admin', permissions: [...ALL_ADMIN_PERMISSIONS], isActive: true } }
    );
  }

  // 8. Test-only Demo Verified Patron + Sample Order (disabled in dev/prod)
  if (includeDemoSeed) {
    const existingPatron = await models.Customer.findOne({ email: 'vikram.seth@heritage.in' }).lean();
    if (!existingPatron) {
      const patronHash = await hashPassword('Patron@2026!');
      await models.Customer.create({
        id: 'cust_demo_vikram',
        name: 'Vikramaditya Seth',
        email: 'vikram.seth@heritage.in',
        emailVerified: true,
        emailVerifiedAt: now,
        phone: '9812345678',
        passwordHash: patronHash,
        role: 'customer',
        isActive: true,
        tier: 'Heritage Circle Member',
        loyaltyPoints: 350,
        marketingConsent: true,
        marketingConsentAt: now,
        consentSource: 'registration',
        emailPreferences: DEFAULT_EMAIL_PREFERENCES,
        createdAt: now,
        updatedAt: now,
      });

      await models.LoyaltyLedger.updateOne(
        { id: 'loyalty_seed_demo_vikram' },
        {
          $setOnInsert: {
            id: 'loyalty_seed_demo_vikram',
            customerId: 'cust_demo_vikram',
            orderId: null,
            orderNumber: null,
            transactionType: 'opening_balance',
            pointsDelta: 350,
            balanceAfter: 350,
            status: 'posted',
            reason: 'Opening legacy patronage points',
            idempotencyKey: 'seed_opening_demo_vikram',
            createdAt: now,
          },
        },
        { upsert: true }
      );

      await models.CustomerAddress.updateOne(
        { id: 'addr_demo_vikram' },
        {
          $setOnInsert: {
            id: 'addr_demo_vikram',
            customerId: 'cust_demo_vikram',
            label: 'Heritage Home',
            fullName: 'Vikramaditya Seth',
            phone: '9812345678',
            addressLine: '24/B Heritage Enclave, Circular Road',
            city: 'Jammu',
            state: 'Jammu & Kashmir',
            pincode: '180001',
            isDefault: true,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      const twoDaysAgo = new Date(Date.now() - 86400000 * 2).toISOString();
      const oneDayAgo = new Date(Date.now() - 86400000).toISOString();

      await models.Order.updateOne(
        { id: 'ord_demo_4819' },
        {
          $setOnInsert: {
            id: 'ord_demo_4819',
            orderNumber: 'AS-REQ-2026-4819',
            customerId: 'cust_demo_vikram',
            orderType: 'standard',
            status: 'confirmed',
            paymentMethod: 'Concierge Invoice / COD',
            paymentStatus: 'pending',
            subtotal: 3588,
            discountAmount: 0,
            couponCode: null,
            shippingCharge: 0,
            taxAmount: 0,
            totalAmount: 3588,
            costOfGoods: 2345,
            deliveryAddress: {
              fullName: 'Vikramaditya Seth',
              mobileNumber: '9812345678',
              whatsappNumber: '9812345678',
              email: 'vikram.seth@heritage.in',
              deliveryAddress: '24/B Heritage Enclave, Circular Road',
              city: 'Jammu',
              state: 'Jammu & Kashmir',
              pincode: '180001',
            },
            customerSnapshot: {
              id: 'cust_demo_vikram',
              name: 'Vikramaditya Seth',
              email: 'vikram.seth@heritage.in',
              phone: '9812345678',
            },
            instructions: 'Vacuum tin seal requested for saffron',
            estimatedDeliveryEstimate: '3-5 Business Days',
            confirmedAt: oneDayAgo,
            createdAt: twoDaysAgo,
            updatedAt: oneDayAgo,
          },
        },
        { upsert: true }
      );

      await models.OrderItem.updateOne(
        { id: 'oi_demo_1' },
        {
          $setOnInsert: {
            id: 'oi_demo_1',
            orderId: 'ord_demo_4819',
            productId: 'badam',
            productName: 'Shell Mamara Badam',
            productImage: '/assets/aistudio/2a3c89dd1edf49b4c54431c043fd7a29_4031e226.jpg',
            category: 'nuts',
            unit: 'kg',
            purchasePrice: 790,
            unitPrice: 1200,
            quantity: 2,
            subtotal: 2400,
          },
        },
        { upsert: true }
      );
      await models.OrderItem.updateOne(
        { id: 'oi_demo_2' },
        {
          $setOnInsert: {
            id: 'oi_demo_2',
            orderId: 'ord_demo_4819',
            productId: 'kesar',
            productName: 'Kesar (Saffron)',
            productImage: '/assets/aistudio/089d9d032b3d8ce5adc25c5bd337bbe4_4cc41a23.jpg',
            category: 'saffron',
            unit: 'gram',
            purchasePrice: 255,
            unitPrice: 396,
            quantity: 3,
            subtotal: 1188,
          },
        },
        { upsert: true }
      );
      await models.OrderStatusHistory.updateOne(
        { id: 'osh_demo_1' },
        {
          $setOnInsert: {
            id: 'osh_demo_1',
            orderId: 'ord_demo_4819',
            previousStatus: null,
            newStatus: 'placed',
            updatedBy: 'Vikramaditya Seth',
            notes: 'Order received through Jammu harvest storefront',
            timestamp: twoDaysAgo,
          },
        },
        { upsert: true }
      );
      await models.OrderStatusHistory.updateOne(
        { id: 'osh_demo_2' },
        {
          $setOnInsert: {
            id: 'osh_demo_2',
            orderId: 'ord_demo_4819',
            previousStatus: 'placed',
            newStatus: 'confirmed',
            updatedBy: 'Seth And Sons Admin',
            notes: 'Harvest batch verified and queued for vacuum tin sealing',
            timestamp: oneDayAgo,
          },
        },
        { upsert: true }
      );
    }

    // 9. Test-only Sample Suppliers, Expense & Notifications
    const suppCount = await models.Supplier.countDocuments();
    if (suppCount === 0) {
      await models.Supplier.create([
        {
          id: 'sup_pir_panjal',
          supplierName: 'Pir Panjal Growers Collective',
          businessName: 'Pir Panjal Orchards & Curing Co.',
          contactPerson: 'Ghulam Nabi Bhat',
          phone: '9419011223',
          email: 'orchards@pirpanjal.in',
          address: 'Pampore & Pulwama Saffron Belt, J&K',
          gstin: '01AABCP1234M1Z2',
          paymentTerms: 'Net 15 Days',
          outstandingBalance: 0,
          notes: 'Primary Mongra saffron & highland Mamra almond grower',
          active: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'sup_chenab_walnut',
          supplierName: 'Chenab Valley Walnut Traders',
          businessName: 'Kishtwar Snow-White Kernels LLP',
          contactPerson: 'Harshvardhan Thakur',
          phone: '9419144556',
          email: 'supply@chenabwalnuts.in',
          address: 'Kishtwar Mandi, Jammu & Kashmir',
          gstin: '01AAACC9981P1Z8',
          paymentTerms: 'Net 30 Days',
          outstandingBalance: 0,
          notes: 'Wild-pollinated light amber walnut halves & jumbo cashews',
          active: true,
          createdAt: now,
          updatedAt: now,
        },
      ]);

      await models.Expense.updateOne(
        { id: 'exp_seed_1' },
        {
          $setOnInsert: {
            id: 'exp_seed_1',
            category: 'Packaging',
            title: 'Custom Gold-Foiled Vacuum Pouches & Tins',
            amount: 4800,
            expenseDate: now.slice(0, 10),
            vendor: 'Jammu Heritage Printers',
            paymentMode: 'Bank Transfer',
            notes: 'Monthly velvet & kraft box packaging replenishment',
            createdBy: 'system',
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      await models.AdminNotification.updateOne(
        { id: 'anotif_seed_lowstock' },
        {
          $setOnInsert: {
            id: 'anotif_seed_lowstock',
            type: 'low_stock',
            title: 'Low Stock Alert: Pista (Pistachios)',
            message: 'Available stock (8 kg) is below minimum alert threshold (10 kg).',
            severity: 'warning',
            entityType: 'product',
            entityId: 'pista',
            isRead: false,
            createdAt: now,
          },
        },
        { upsert: true }
      );

      await models.AdminNotification.updateOne(
        { id: 'anotif_seed_order' },
        {
          $setOnInsert: {
            id: 'anotif_seed_order',
            type: 'new_order',
            title: 'Order #AS-REQ-2026-4819 Confirmed',
            message: 'Awaiting packing & courier AWB assignment.',
            severity: 'info',
            entityType: 'order',
            entityId: 'AS-REQ-2026-4819',
            isRead: false,
            createdAt: now,
          },
        },
        { upsert: true }
      );
    }
  }
}

