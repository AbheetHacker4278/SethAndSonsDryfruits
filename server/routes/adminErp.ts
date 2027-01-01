import crypto from 'node:crypto';
import path from 'node:path';
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  BRAND_CONFIG,
  calculateDynamicSellingPrice,
  calculateOrderShippingCharge,
  calculateProfitMetrics,
  getProductBaseCost,
  getVariantBaseCost,
  getVariantStockUnits,
  isSuratCity,
  OTHER_CITY_MARGIN_PERCENT,
  parseWeightGrams,
  resolveTierSellingPrice,
  SURAT_MARGIN_PERCENT,
} from '../../shared/catalogSeed.ts';
import { buildNoOrderFollowUpCopy, computeDaysSinceCreated } from '../../shared/customerFollowUp.ts';
import { normalizeInventoryType } from '../../shared/dualInventory.ts';
import { isSafeNavPath, normalizeNavbarItems } from '../../shared/navbarDefaults.ts';
import {
  appendPurchaseTrackingMilestone,
  buildNextPurchaseTrackingState,
  handleAppendEntityTrackingUpdate,
  handleUpsertEntityTracking,
  optionalPurchaseTrackingSchema,
  type TrackingEntityAdapter,
} from '../utils/purchaseTracking.ts';
import {
  ALL_ADMIN_PERMISSIONS,
  DEFAULT_BUSINESS_SETTINGS,
  DEFAULT_EMAIL_PREFERENCES,
  DEFAULT_WEBSITE_SETTINGS,
  getBusinessSettingsDoc,
  getWebsiteSettingsDoc,
  MongoDatabase,
  resolveInventoryPoolValuation,
  syncInventoryRecord,
  syncProductVariantsStock,
} from '../db/mongo.ts';
import {
  adjustNonSuratStockAtomic,
  deductNonSuratStockAtomic,
  ensureNonSuratInventoryRecord,
  resolveServerFulfillmentSource,
  restoreNonSuratStockAtomic,
  updateNonSuratAvailabilitySettings,
} from '../services/dualInventoryService.ts';
import {
  checkAndEmitExpiryNotifications,
  clearResolvedStockAlerts,
  createAdminNotification,
  emitStockAlertIfNeeded,
  escapeRegex,
  logAudit,
  requireAdmin,
  requirePermission,
  requireSuperAdmin,
} from '../middleware/security.ts';
import { MediaStorageService } from '../services/cloudinaryService.ts';
import { EmailTransport } from '../services/emailProvider.ts';
import { EmailQueueService } from '../services/emailQueue.ts';
import { EmailService } from '../services/emailService.ts';
import {
  generateCsvString,
  generateExcelBuffer,
  generateHydratedOrderInvoicePdf,
  generateOrderInvoicePdf,
  generatePdfBuffer,
  type ReportTableData,
} from '../services/exportService.ts';
import {
  generateProductCatalogExcelBuffer,
  type PriceListTier,
} from '../services/productExcelService.ts';
import { generateAdminEmailDraft, LlmDraftError } from '../services/llmEmailService.ts';
import {
  GstServiceError,
  JAMKU_GST_APIDOCS_URL,
  syncSupplierGstFromJamku,
} from '../services/gstService.ts';
import { normalizeGstin, validateGstin } from '../../shared/gstin.ts';
import {
  escapeHtml,
  generateSecureToken,
  hashPassword,
  isValidEmail,
  isValidMobile,
  normalizeEmail,
  normalizeMobile,
  validatePasswordStrength,
} from '../utils/crypto.ts';
import { AppConfig, loadConfig } from '../config.ts';

const inFlightGstSync = new Map<string, Promise<any>>();

function resolveGstRuntimeConfig(
  config?: AppConfig
): Pick<AppConfig, 'gstRapidApiKey' | 'gstRapidApiHost' | 'gstApiBaseUrl'> {
  if (config?.nodeEnv === 'test') {
    return {
      gstRapidApiKey: config.gstRapidApiKey || '',
      gstRapidApiHost: config.gstRapidApiHost || 'gst-return-status.p.rapidapi.com',
      gstApiBaseUrl: config.gstApiBaseUrl || 'https://gst-return-status.p.rapidapi.com',
    };
  }
  const fresh = loadConfig();
  return {
    gstRapidApiKey: fresh.gstRapidApiKey || config?.gstRapidApiKey || '',
    gstRapidApiHost: fresh.gstRapidApiHost || config?.gstRapidApiHost || 'gst-return-status.p.rapidapi.com',
    gstApiBaseUrl: fresh.gstApiBaseUrl || config?.gstApiBaseUrl || 'https://gst-return-status.p.rapidapi.com',
  };
}
import { ctaButtonHtml, wrapInBrandEmailLayout } from '../emails/brandLayout.ts';
import { hydrateOrder } from './orders.ts';
import { invalidatePublicCache, parseProductRow } from './public.ts';
import {
  buildSalesExportPayload,
  compareTwoDatesPnl,
  getDailyPnlReport,
  getHistoricalPnlReport,
  resolveOrderItemCost,
} from '../utils/salesPnlAnalytics.ts';
import {
  buildProductPerformanceExport,
  compareProductsPerformance,
  getIndividualProductPerformance,
  getProductPerformanceReport,
} from '../utils/productPerformanceAnalytics.ts';

function makeUploader(allowPdf = false) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const mimes = allowPdf
        ? ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
        : ['image/png', 'image/jpeg', 'image/webp'];
      if (mimes.includes(file.mimetype)) cb(null, true);
      else cb(new Error('Unsupported file format.'));
    },
  });
}

const productImgUpload = makeUploader(false);
const invoiceDocUpload = makeUploader(true);
const receiptUpload = makeUploader(true);
const paymentProofUpload = makeUploader(true);

const ALLOWED_BROADCAST_ATTACHMENT_EXTS = [
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.ppt', '.pptx', '.zip',
];

const ALLOWED_BROADCAST_ATTACHMENT_MIMES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'application/csv',
  'text/plain',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
];

function isImageMime(mime: string, name: string): boolean {
  const m = (mime || '').toLowerCase();
  const ext = path.extname(name || '').toLowerCase();
  return (
    m.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.ico'].includes(ext)
  );
}

const MAX_EMAIL_IMAGE_BYTES = 1_000_000; // Email image attachments must be strictly under 1 MB

const broadcastDocUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB per file
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_BROADCAST_ATTACHMENT_MIMES.includes(file.mimetype) || ALLOWED_BROADCAST_ATTACHMENT_EXTS.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file format. Supported: Images (PNG, JPG, WEBP) and Documents (PDF, Word, Excel, CSV, TXT, ZIP).'));
    }
  },
});

function maybeBroadcastMultipart(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) {
    broadcastDocUpload.array('attachments', 5)(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Each attachment must be 10 MB or smaller.' });
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          res.status(400).json({ error: 'You can upload at most 5 attachments.' });
          return;
        }
        res.status(400).json({ error: err.message || 'Invalid attachment upload.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    });
    return;
  }
  next();
}

interface BroadcastEmailAttachment {
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  publicId?: string;
  content?: string;
}

function generateEmailAttachmentsHtml(
  attachments: BroadcastEmailAttachment[],
  baseUrl?: string,
  options?: { hideImageCaption?: boolean; linkImagesToUrl?: string }
): {
  imagesHtml: string;
  docsHtml: string;
} {
  if (!attachments || attachments.length === 0) {
    return { imagesHtml: '', docsHtml: '' };
  }

  const images = attachments.filter(a => isImageMime(a.mimeType, a.filename));
  const docs = attachments.filter(a => !isImageMime(a.mimeType, a.filename));
  const resolvedLink = (() => {
    const raw = (options?.linkImagesToUrl || '').trim();
    if (!raw) return '';
    if (raw.startsWith('/')) {
      return baseUrl ? `${baseUrl.replace(/\/+$/, '')}${raw}` : raw;
    }
    if (/^https?:\/\//i.test(raw)) return raw;
    return '';
  })();

  let imagesHtml = '';
  if (images.length > 0) {
    imagesHtml = `
      <div style="margin:${options?.hideImageCaption ? '4px 0 16px 0' : '20px 0 24px 0'};">
        ${images
        .map(
          img => {
            const safeImgUrl = baseUrl && !img.url.startsWith('http') && !img.url.startsWith('data:')
              ? `${baseUrl.replace(/\/+$/, '')}/${img.url.replace(/^\/+/, '')}`
              : img.url;
            const hrefUrl = resolvedLink || safeImgUrl;
            const captionHtml = options?.hideImageCaption
              ? ''
              : `<div style="font-size:12px;color:#888B83;margin-top:6px;font-style:italic;">${escapeHtml(img.filename)}</div>`;
            return `
          <div style="margin:${options?.hideImageCaption ? '8px 0' : '16px 0'};text-align:center;">
            <a href="${escapeHtml(hrefUrl)}" target="_blank" style="text-decoration:none;display:inline-block;">
              <img src="${escapeHtml(safeImgUrl)}" alt="${escapeHtml(img.filename)}" style="max-width:100%;height:auto;border-radius:12px;border:1px solid #E9E4D9;box-shadow:0 4px 14px rgba(0,0,0,0.06);display:block;margin:0 auto;" />
            </a>
            ${captionHtml}
          </div>
        `;
          }
        )
        .join('')}
      </div>
    `;
  }

  let docsHtml = '';
  if (docs.length > 0) {
    docsHtml = `
      <div style="margin:24px 0;padding:16px 20px;background-color:#F8F6F0;border:1px solid #E9E4D9;border-radius:12px;">
        <div style="font-size:12px;font-weight:700;color:#183D32;margin-bottom:12px;text-transform:uppercase;letter-spacing:1px;">
          Attached Documents &amp; Files (${docs.length})
        </div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;">
          ${docs
        .map(
          doc => {
            const ext = path.extname(doc.filename || '').toLowerCase();
            const extLabel = ext ? ext.replace('.', '').toUpperCase() : 'DOC';
            const safeDownloadUrl = baseUrl
              ? `${baseUrl.replace(/\/+$/, '')}/api/media/attachment?url=${encodeURIComponent(doc.url)}&name=${encodeURIComponent(doc.filename)}&download=1`
              : doc.url;
            const sizeLabel = doc.sizeBytes && doc.sizeBytes > 0
              ? `${Math.max(1, Math.round(doc.sizeBytes / 1024))} KB`
              : '';
            return `
            <tr>
              <td style="padding:10px 0;border-bottom:1px solid #EAE6DB;">
                <div style="font-size:14px;font-weight:600;color:#183D32;margin-bottom:4px;">
                  📄 <span style="display:inline-block;padding:1px 6px;margin-right:6px;background-color:#064E3B;color:#DFC471;border-radius:4px;font-size:10px;font-weight:bold;letter-spacing:0.5px;">${escapeHtml(extLabel)}</span>
                  ${escapeHtml(doc.filename)}
                  ${sizeLabel ? `<span style="font-size:11px;color:#888B83;font-weight:normal;margin-left:6px;">(${sizeLabel})</span>` : ''}
                </div>
                <div style="margin-top:6px;">
                  <a href="${escapeHtml(safeDownloadUrl)}" target="_blank" download="${escapeHtml(doc.filename)}" style="display:inline-block;padding:6px 14px;background-color:#183D32;color:#FFFFFF;text-decoration:none;border-radius:6px;font-size:12px;font-weight:600;letter-spacing:0.3px;">
                    Download ${escapeHtml(extLabel)} &rarr;
                  </a>
                </div>
              </td>
            </tr>
          `;
          }
        )
        .join('')}
        </table>
      </div>
    `;
  }

  return { imagesHtml, docsHtml };
}

const erpProductSchema = z.object({
  name: z.string().trim().min(2, 'Product name must be at least 2 characters'),
  hindiName: z.string().trim().optional().nullable(),
  subtitle: z.string().trim().optional().default('Jammu Heritage Reserve'),
  sku: z.string().trim().optional().default(''),
  barcode: z.string().trim().optional().nullable(),
  purchasePrice: z.coerce.number().finite('Purchase cost must be a valid number').min(0, 'Purchase cost cannot be negative').default(0),
  suratPrice: z.preprocess(
    v => (v === '' || v === undefined || v === null ? null : Number(v)),
    z.number().finite('Surat price must be a valid number').nonnegative('Surat price cannot be negative').nullable()
  ).optional(),
  price: z.coerce.number().finite('Non-Surat selling price must be a valid number').positive('Non-Surat selling price must be greater than 0'),
  discountPrice: z.preprocess(
    v => (v === '' || v === undefined || v === null ? null : Number(v)),
    z.number().finite('Discount price must be a valid number').min(0, 'Discount price cannot be negative').nullable()
  ).optional(),
  gstRate: z.coerce.number().finite('GST rate must be a valid number').min(0, 'GST rate cannot be negative').max(28, 'GST rate cannot exceed 28%').default(0),
  stock: z.coerce.number().finite('Stock must be a valid number').min(0, 'Stock cannot be negative').default(0),
  minStockAlert: z.coerce.number().finite('Min stock alert must be a valid number').min(0, 'Min stock alert cannot be negative').default(5),
  unit: z.enum(['kg', 'gram', 'ml', 'piece']).default('kg'),
  weightLabel: z.string().trim().optional().default('1kg'),
  categoryId: z.string().trim().min(1, 'Please select a product category'),
  image: z.string().trim().optional(),
  images: z.array(z.string().trim()).optional(),
  description: z.string().trim().min(3, 'Product description must be at least 3 characters'),
  origin: z.string().trim().optional().default('Jammu & Kashmir Orchards'),
  grade: z.string().trim().optional().default('Royal Grade A++'),
  expiryDate: z.string().trim().optional().nullable(),
  storageInstructions: z.string().trim().optional().default('Store in a cool, dry airtight container.'),
  featured: z.boolean().optional().default(false),
  status: z.enum(['draft', 'published']).default('published'),
  weightVariants: z
    .array(
      z.object({
        id: z.string().trim().optional().nullable(),
        weightLabel: z.string().trim().min(1, 'Variant weight label is required'),
        sku: z.string().trim().optional().default(''),
        purchasePrice: z.coerce.number().finite('Variant cost must be a valid number').min(0, 'Variant cost cannot be negative').default(0),
        suratPrice: z.preprocess(
          v => (v === '' || v === undefined || v === null ? null : Number(v)),
          z.number().finite('Variant Surat price must be a valid number').nonnegative('Variant Surat price cannot be negative').nullable()
        ).optional(),
        sellingPrice: z.coerce.number().finite('Variant Non-Surat price must be a valid number').positive('Variant Non-Surat selling price must be greater than 0'),
        discountPrice: z.preprocess(
          v => (v === '' || v === undefined || v === null ? null : Number(v)),
          z.number().finite('Variant discount price must be a valid number').min(0, 'Variant discount price cannot be negative').nullable()
        ).optional(),
        stock: z.coerce.number().finite('Variant stock must be a valid number').min(0, 'Variant stock cannot be negative').default(0),
        active: z.boolean().optional().default(true),
      })
    )
    .optional()
    .default([]),
});

function formatProductZodError(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'Invalid product data.';
  const pathParts = issue.path || [];
  if (pathParts[0] === 'weightVariants' && typeof pathParts[1] === 'number') {
    const field = String(pathParts[2] || 'value');
    return `Variant #${pathParts[1] + 1} (${field}): ${issue.message}`;
  }
  const fieldName = pathParts.length > 0 ? pathParts.join('.') : '';
  return fieldName && !issue.message.toLowerCase().includes(fieldName.toLowerCase())
    ? `${fieldName}: ${issue.message}`
    : issue.message;
}

function inferStateFromCity(city: string): string {
  const c = city.trim().toLowerCase();
  if (['surat', 'ahmedabad', 'vadodara', 'rajkot', 'gandhinagar', 'bhavnagar', 'jamnagar', 'junagadh', 'anand', 'navsari', 'vapi', 'bharuch', 'morbi'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Gujarat';
  }
  if (['jammu', 'srinagar', 'anantnag', 'baramulla', 'udhampur', 'katra', 'kathua', 'sopore', 'pulwama'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Jammu & Kashmir';
  }
  if (['mumbai', 'pune', 'nagpur', 'nashik', 'thane', 'navi mumbai', 'aurangabad', 'solapur', 'kolhapur', 'amravati'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Maharashtra';
  }
  if (['delhi', 'new delhi', 'central delhi', 'south delhi', 'west delhi', 'north delhi', 'east delhi'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Delhi';
  }
  if (['bengaluru', 'bangalore', 'mysuru', 'mysore', 'hubli', 'mangaluru', 'mangalore', 'belgaum'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Karnataka';
  }
  if (['hyderabad', 'secunderabad', 'warangal', 'nizamabad', 'karimnagar'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Telangana';
  }
  if (['chennai', 'coimbatore', 'madurai', 'tiruchirappalli', 'salem', 'tiruppur', 'vellore'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Tamil Nadu';
  }
  if (['kolkata', 'howrah', 'darjeeling', 'siliguri', 'durgapur', 'asansol'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'West Bengal';
  }
  if (['jaipur', 'jodhpur', 'udaipur', 'kota', 'bikaner', 'ajmer', 'bhilwara', 'alwar'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Rajasthan';
  }
  if (['lucknow', 'kanpur', 'varanasi', 'agra', 'noida', 'greater noida', 'ghaziabad', 'prayagraj', 'allahabad', 'meerut', 'bareilly', 'aligarh', 'moradabad', 'gorakhpur'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Uttar Pradesh';
  }
  if (['chandigarh'].some(k => c === k)) {
    return 'Chandigarh';
  }
  if (['amritsar', 'ludhiana', 'jalandhar', 'patiala', 'bathinda', 'mohali'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Punjab';
  }
  if (['gurugram', 'gurgaon', 'faridabad', 'panipat', 'ambala', 'karnal', 'rohtak', 'hisar'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Haryana';
  }
  if (['indore', 'bhopal', 'gwalior', 'jabalpur', 'ujjain'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Madhya Pradesh';
  }
  if (['patna', 'gaya', 'bhagalpur', 'muzaffarpur'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Bihar';
  }
  if (['kochi', 'cochin', 'thiruvananthapuram', 'trivandrum', 'kozhikode', 'calicut', 'thrissur'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Kerala';
  }
  if (['dehradun', 'haridwar', 'rishikesh', 'haldwani', 'roorkee', 'nainital'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Uttarakhand';
  }
  if (['shimla', 'manali', 'dharamshala', 'kullu', 'mandi', 'solan'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Himachal Pradesh';
  }
  if (['bhubaneswar', 'cuttack', 'rourkela', 'puri', 'sambalpur'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Odisha';
  }
  if (['guwahati', 'silchar', 'dibrugarh', 'jorhat'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Assam';
  }
  if (['raipur', 'bilaspur', 'bhilai', 'durg'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Chhattisgarh';
  }
  if (['ranchi', 'jamshedpur', 'dhanbad', 'bokaro'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Jharkhand';
  }
  if (['panaji', 'margao', 'vasco da gama', 'mapusa'].some(k => c === k || c.startsWith(k + ' ') || c.includes(' ' + k))) {
    return 'Goa';
  }
  return '';
}

function normalizeStateName(rawState: unknown, rawCity: unknown): string {
  const s = typeof rawState === 'string' ? rawState.trim() : '';
  const c = typeof rawCity === 'string' ? rawCity.trim() : '';
  if (!s && c) {
    const inferred = inferStateFromCity(c);
    if (inferred) return inferred;
  }
  if (!s) return 'Other';
  const lower = s.toLowerCase();
  if (lower.includes('jammu') || lower.includes('kashmir') || lower === 'j&k') return 'Jammu & Kashmir';
  if (lower.includes('gujarat') || lower.includes('gujrat')) return 'Gujarat';
  if (lower.includes('maharashtra') || lower.includes('maharastra')) return 'Maharashtra';
  if (lower.includes('delhi')) return 'Delhi';
  if (lower.includes('karnataka') || lower.includes('bangalore') || lower.includes('bengaluru')) return 'Karnataka';
  if (lower.includes('telangana')) return 'Telangana';
  if (lower.includes('tamil')) return 'Tamil Nadu';
  if (lower.includes('bengal')) return 'West Bengal';
  if (lower.includes('rajasthan')) return 'Rajasthan';
  if (lower.includes('uttar pradesh') || lower === 'up') return 'Uttar Pradesh';
  if (lower.includes('punjab')) return 'Punjab';
  if (lower.includes('haryana')) return 'Haryana';
  if (lower.includes('madhya pradesh') || lower === 'mp') return 'Madhya Pradesh';
  if (lower.includes('kerala')) return 'Kerala';
  if (lower.includes('uttarakhand')) return 'Uttarakhand';
  if (lower.includes('himachal')) return 'Himachal Pradesh';
  if (lower.includes('bihar')) return 'Bihar';
  if (lower.includes('odisha') || lower.includes('orissa')) return 'Odisha';
  if (lower.includes('assam')) return 'Assam';
  if (lower.includes('goa')) return 'Goa';
  if (lower.includes('chandigarh')) return 'Chandigarh';

  return s
    .split(/\s+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function normalizeCityName(rawCity: unknown): string {
  if (typeof rawCity !== 'string' || !rawCity.trim()) return 'Other';
  const clean = rawCity.trim();
  const lower = clean.toLowerCase();
  if (lower === 'surat' || lower.startsWith('surat ') || lower.endsWith(' surat') || lower.includes('surat,')) return 'Surat';
  if (lower.includes('jammu')) return 'Jammu';
  if (lower.includes('srinagar')) return 'Srinagar';
  if (lower.includes('mumbai') || lower.includes('bombay')) return 'Mumbai';
  if (lower.includes('delhi')) return lower.includes('new') ? 'New Delhi' : 'Delhi';
  if (lower.includes('bangalore') || lower.includes('bengaluru')) return 'Bengaluru';
  if (lower.includes('hyderabad')) return 'Hyderabad';
  if (lower.includes('chennai') || lower.includes('madras')) return 'Chennai';
  if (lower.includes('kolkata') || lower.includes('calcutta')) return 'Kolkata';
  if (lower.includes('pune')) return 'Pune';
  if (lower.includes('ahmedabad')) return 'Ahmedabad';
  if (lower.includes('vadodara') || lower.includes('baroda')) return 'Vadodara';
  if (lower.includes('jaipur')) return 'Jaipur';
  if (lower.includes('lucknow')) return 'Lucknow';
  if (lower.includes('chandigarh')) return 'Chandigarh';
  if (lower.includes('gurgaon') || lower.includes('gurugram')) return 'Gurugram';
  if (lower.includes('noida')) return 'Noida';

  return clean
    .split(/\s+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

export function createAdminErpRouter(
  db: MongoDatabase,
  transport: EmailTransport,
  queue: EmailQueueService,
  mediaStorage: MediaStorageService,
  emailService?: EmailService,
  config?: AppConfig
) {
  const router = Router();
  router.use(requireAdmin);

  function getRequestOrigin(req: any, fallback: string): string {
    const forwardedHost = (req.headers?.['x-forwarded-host'] || req.headers?.host || '').toString();
    if (forwardedHost && !forwardedHost.includes('localhost') && !forwardedHost.includes('127.0.0.1')) {
      const proto = (req.headers?.['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).toString();
      return `${proto}://${forwardedHost}`.replace(/\/+$/, '');
    }
    return fallback;
  }

  async function getBrandLogoUrl(): Promise<string> {
    const row = await db.models.SiteSetting.findOne({ key: 'brand_logo_url' }).lean();
    let logoPath = BRAND_CONFIG.emailLogoUrl;
    if (typeof row?.value === 'string' && row.value.trim().length > 0) {
      logoPath = row.value.trim();
    }
    return logoPath;
  }

  async function syncVariants(
    productId: string,
    variants: z.infer<typeof erpProductSchema>['weightVariants'],
    now: string,
    fallbackSkuPrefix?: string
  ) {
    await db.models.ProductVariant.deleteMany({ productId });
    if (variants.length > 0) {
      const basePrefix = (fallbackSkuPrefix || 'AS-PROD').trim().toUpperCase();
      await db.models.ProductVariant.insertMany(
        variants.map(v => {
          const cleanWeight = String(v.weightLabel || '1KG').replace(/[^a-zA-Z0-9]+/g, '').toUpperCase() || 'UNIT';
          const resolvedSku = v.sku && v.sku.trim() ? v.sku.trim() : `${basePrefix}-${cleanWeight}`;
          return {
            id: v.id && v.id.startsWith('var_') ? v.id : `var_${crypto.randomUUID()}`,
            productId,
            weightLabel: v.weightLabel,
            sku: resolvedSku,
            purchasePrice: v.purchasePrice,
            suratPrice: typeof v.suratPrice === 'number' && v.suratPrice > 0 ? v.suratPrice : null,
            sellingPrice: v.sellingPrice,
            discountPrice: v.discountPrice ?? null,
            stock: v.stock,
            active: Boolean(v.active),
            createdAt: now,
            updatedAt: now,
          };
        })
      );
    }
  }

  async function applyPurchaseToInventory(purchaseId: string, adminId: string, adminName: string) {
    const purchase = await db.models.Purchase.findOne({ id: purchaseId }).lean();
    if (!purchase) return;

    const targetPool = normalizeInventoryType((purchase as any).inventoryType, 'SURAT');
    const items = await db.models.PurchaseItem.find({ purchaseId }).lean();
    const now = new Date().toISOString();

    for (const it of items) {
      const prod = await db.models.Product.findOne({ id: it.productId }).lean();
      if (!prod) continue;
      const itemPool = normalizeInventoryType((it as any).inventoryType, targetPool);

      if (itemPool === 'NON_SURAT') {
        await adjustNonSuratStockAtomic(db, {
          productId: it.productId,
          movementType: 'stock_in',
          quantity: Number(it.quantity || 0),
          unitCost: it.purchasePrice,
          batchNumber: it.batchNumber || `PO-${purchase.purchaseNumber}`,
          expiryDate: it.expiryDate || null,
          reason: `Non-Surat Purchase #${purchase.purchaseNumber} received`,
          performedBy: adminName,
          adminId,
          transactionType: 'PURCHASE_RECEIVED',
        });
        continue;
      }

      const prevStock = Number(prod.stock || 0);
      const nextStock = Number((prevStock + it.quantity).toFixed(3));
      const batchId = `batch_${crypto.randomUUID()}`;

      await db.models.InventoryBatch.create({
        id: batchId,
        productId: it.productId,
        inventoryType: 'SURAT',
        purchaseId: purchase.id,
        supplierId: purchase.supplierId,
        batchNumber: it.batchNumber || `PO-${purchase.purchaseNumber}`,
        quantity: it.quantity,
        remainingQty: it.quantity,
        purchaseCost: it.purchasePrice,
        expiryDate: it.expiryDate || null,
        notes: `Received via Purchase #${purchase.purchaseNumber}`,
        receivedAt: now,
      });

      await db.models.Product.updateOne(
        { id: it.productId },
        { $set: { stock: nextStock, inStock: nextStock > 0, updatedAt: now } }
      );
      await syncInventoryRecord(db, it.productId, {
        incomingQuantity: it.quantity,
        incomingUnitCost: it.purchasePrice,
      });
      await clearResolvedStockAlerts(db, it.productId, nextStock, Number(prod.minStockAlert ?? 5));

      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: it.productId,
        inventoryType: 'SURAT',
        movementType: 'purchase_receive',
        transactionType: 'PURCHASE_RECEIVED',
        quantity: it.quantity,
        quantityChanged: it.quantity,
        previousStock: prevStock,
        updatedStock: nextStock,
        previousAvailableQuantity: prevStock,
        newAvailableQuantity: nextStock,
        unitCost: it.purchasePrice,
        batchNumber: it.batchNumber || `PO-${purchase.purchaseNumber}`,
        reason: `Purchase #${purchase.purchaseNumber} received`,
        performedBy: adminName,
        adminId,
        adminName,
        timestamp: now,
      });
    }

    const unpaid = Math.max(0, Number(purchase.totalAmount) - Number(purchase.paidAmount));
    if (unpaid > 0) {
      await db.models.Supplier.updateOne(
        { id: purchase.supplierId },
        { $inc: { outstandingBalance: unpaid }, $set: { updatedAt: now } }
      );
      await createAdminNotification(db, {
        type: 'supplier_payment_due',
        title: `Supplier Balance Due: PO #${purchase.purchaseNumber}`,
        message: `₹${unpaid.toLocaleString('en-IN')} pending payment to supplier.`,
        severity: 'warning',
        entityType: 'purchase',
        entityId: purchase.purchaseNumber,
      });
    }
  }

  async function reversePurchaseFromInventory(purchaseId: string, adminId: string, adminName: string, reasonLabel: string) {
    const purchase = await db.models.Purchase.findOne({ id: purchaseId }).lean();
    if (!purchase) return;
    const targetPool = normalizeInventoryType((purchase as any).inventoryType, 'SURAT');
    const items = await db.models.PurchaseItem.find({ purchaseId }).lean();
    const now = new Date().toISOString();

    for (const it of items) {
      const prod = await db.models.Product.findOne({ id: it.productId }).lean();
      if (!prod) continue;
      const itemPool = normalizeInventoryType((it as any).inventoryType, targetPool);

      if (itemPool === 'NON_SURAT') {
        await adjustNonSuratStockAtomic(db, {
          productId: it.productId,
          movementType: 'stock_out',
          quantity: Number(it.quantity || 0),
          unitCost: it.purchasePrice,
          batchNumber: it.batchNumber || `PO-${purchase.purchaseNumber}`,
          reason: `${reasonLabel} (PO #${purchase.purchaseNumber})`,
          performedBy: adminName,
          adminId,
          transactionType: 'MANUAL_CORRECTION',
        });
        continue;
      }

      const prevStock = Number(prod.stock || 0);
      const nextStock = Math.max(0, Number((prevStock - Number(it.quantity || 0)).toFixed(3)));
      await db.models.Product.updateOne(
        { id: it.productId },
        { $set: { stock: nextStock, inStock: nextStock > 0, updatedAt: now } }
      );
      await syncInventoryRecord(db, it.productId, {
        revertQuantity: Number(it.quantity || 0),
        revertUnitCost: Number(it.purchasePrice || 0),
      });
      await emitStockAlertIfNeeded(
        db,
        { id: prod.id, name: prod.name, unit: prod.unit, stock: nextStock, minStockAlert: prod.minStockAlert },
        reasonLabel
      );
      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: it.productId,
        inventoryType: 'SURAT',
        movementType: 'adjustment',
        transactionType: 'MANUAL_CORRECTION',
        quantity: Number(it.quantity || 0),
        quantityChanged: -Number(it.quantity || 0),
        previousStock: prevStock,
        updatedStock: nextStock,
        previousAvailableQuantity: prevStock,
        newAvailableQuantity: nextStock,
        unitCost: it.purchasePrice,
        batchNumber: it.batchNumber || `PO-${purchase.purchaseNumber}`,
        reason: `${reasonLabel} (PO #${purchase.purchaseNumber})`,
        performedBy: adminName,
        adminId,
        adminName,
        timestamp: now,
      });
    }

    await db.models.InventoryBatch.deleteMany({ purchaseId });

    const unpaid = Math.max(0, Number(purchase.totalAmount) - Number(purchase.paidAmount));
    if (unpaid > 0) {
      const sup = await db.models.Supplier.findOne({ id: purchase.supplierId }).lean();
      if (sup) {
        const nextBal = Math.max(0, Number(sup.outstandingBalance || 0) - unpaid);
        await db.models.Supplier.updateOne(
          { id: purchase.supplierId },
          { $set: { outstandingBalance: nextBal, updatedAt: now } }
        );
      }
    }
  }

  async function computeFinanceMetrics(from?: string, to?: string) {
    const orderFilter: Record<string, unknown> = {};
    if (from || to) {
      const range: Record<string, string> = {};
      if (from) range.$gte = from;
      if (to) range.$lte = `${to}T23:59:59.999Z`;
      orderFilter.createdAt = range;
    }

    const orders = await db.models.Order.find(orderFilter).lean();

    let grossSales = 0;
    let totalDiscounts = 0;
    let totalRefunds = 0;
    let gstCollected = 0;
    let cogs = 0;
    let manualOrderLosses = 0;

    for (const o of orders) {
      const st = String(o.status);
      if (st === 'cancelled' || st === 'returned') {
        totalRefunds += Number(o.refundAmount || 0);
        continue;
      }
      grossSales += Number(o.subtotal || 0) + Number(o.shippingCharge || 0);
      totalDiscounts += Number(o.discountAmount || 0);
      gstCollected += Number(o.taxAmount || 0);
      totalRefunds += Number(o.refundAmount || 0);
      cogs += Number(o.costOfGoods || 0);
      manualOrderLosses += Math.max(0, Number(o.pnlLossAmount || 0));
    }

    // Deduct manual order losses directly from Net Sales (no double-deduction in operatingExpenses)
    const netSales = Math.max(0, grossSales - totalDiscounts - totalRefunds - manualOrderLosses);

    const poFilter: Record<string, unknown> = { status: { $ne: 'cancelled' } };
    if (from || to) {
      const range: Record<string, string> = {};
      if (from) range.$gte = from.slice(0, 10);
      if (to) range.$lte = to.slice(0, 10);
      poFilter.purchaseDate = range;
    }
    const purchases = await db.models.Purchase.find(poFilter, { totalAmount: 1, _id: 0 }).lean();
    const purchaseCosts = purchases.reduce((s, p) => s + Number(p.totalAmount || 0), 0);

    const expFilter: Record<string, unknown> = {};
    if (from || to) {
      const range: Record<string, string> = {};
      if (from) range.$gte = from.slice(0, 10);
      if (to) range.$lte = to.slice(0, 10);
      expFilter.expenseDate = range;
    }
    const expDocs = await db.models.Expense.find(expFilter, { category: 1, amount: 1, _id: 0 }).lean();
    const catTotals = new Map<string, number>();
    for (const e of expDocs) {
      catTotals.set(e.category, (catTotals.get(e.category) || 0) + Number(e.amount || 0));
    }
    const expRows = Array.from(catTotals.entries()).map(([category, total]) => ({ category, total }));

    const operatingExpenses = expRows.reduce((s, r) => s + r.total, 0);
    const grossProfit = netSales - cogs;
    const netProfit = grossProfit - operatingExpenses;

    return {
      grossSales: Math.round(grossSales),
      totalDiscounts: Math.round(totalDiscounts),
      totalRefunds: Math.round(totalRefunds),
      netSales: Math.round(netSales),
      gstCollected: Math.round(gstCollected),
      cogs: Math.round(cogs),
      purchaseCosts: Math.round(purchaseCosts),
      operatingExpenses: Math.round(operatingExpenses),
      manualOrderLosses: Math.round(manualOrderLosses),
      estimatedGrossProfit: Math.round(grossProfit),
      estimatedNetProfit: Math.round(netProfit),
      expensesByCategory: expRows,
    };
  }

function formatIstYmd(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function shiftCalendarYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getIstDayBoundsMs(ymd: string): { startMs: number; endMs: number } {
  return {
    startMs: Date.parse(`${ymd}T00:00:00.000+05:30`),
    endMs: Date.parse(`${ymd}T23:59:59.999+05:30`),
  };
}

  // =============================================
  // 1. DASHBOARD ANALYTICS, SEARCH & NOTIFICATIONS
  // =============================================
  router.get('/dashboard/analytics', requirePermission('dashboard'), async (req, res) => {
    const period = String(req.query.period || 'monthly');
    const nowMs = Date.now();
    const todayYmd = formatIstYmd(new Date(nowMs));
    const rawAsOf = typeof req.query.asOfDate === 'string' ? req.query.asOfDate.trim() : '';
    let selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawAsOf) && !Number.isNaN(Date.parse(`${rawAsOf}T00:00:00.000+05:30`))
      ? rawAsOf
      : todayYmd;
    if (selectedDate > todayYmd) {
      selectedDate = todayYmd;
    }

    const prevDate = shiftCalendarYmd(selectedDate, -1);
    const selectedBounds = getIstDayBoundsMs(selectedDate);
    const prevBounds = getIstDayBoundsMs(prevDate);
    const todayBounds = getIstDayBoundsMs(todayYmd);

    const thirtyDaysAgo = new Date(nowMs - 30 * 86400_000).toISOString();
    const sixtyDaysAgo = new Date(nowMs - 60 * 86400_000).toISOString();
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();

    await checkAndEmitExpiryNotifications(db);

    const [ordersList, productsList, categoriesList, customersList, emailLogs, expensesList, orderItemsList, upcomingCampaigns, batchesList, suratInvDocs, queueStats] =
      await Promise.all([
        db.models.Order.find({}, { _id: 0 }).sort({ createdAt: -1 }).lean(),
        db.models.Product.find({}, { _id: 0 }).lean(),
        db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean(),
        db.models.Customer.find({ role: 'customer' }, { id: 1, createdAt: 1, _id: 0 }).lean(),
        db.models.EmailLog.find({}, { status: 1, _id: 0 }).lean(),
        db.models.Expense.find({}, { amount: 1, expenseDate: 1, _id: 0 }).lean(),
        db.models.OrderItem.find({}, { _id: 0 }).lean(),
        db.models.MarketingCampaign.find(
          { status: { $in: ['draft', 'scheduled'] } },
          { id: 1, campaignName: 1, campaignType: 1, festivalName: 1, scheduledAt: 1, status: 1, createdAt: 1, _id: 0 }
        )
          .sort({ scheduledAt: 1, createdAt: 1 })
          .limit(3)
          .lean(),
        db.models.InventoryBatch.find({ remainingQty: { $gt: 0 } }, { expiryDate: 1, _id: 0 }).lean(),
        db.models.Inventory.find(
          { inventoryType: 'SURAT' },
          { productId: 1, valuation: 1, purchaseCost: 1, stockQuantity: 1, availableQuantity: 1, _id: 0 }
        ).lean(),
        queue.getQueueStats(),
      ]);

    const activeOrders = ordersList.filter(o => !['cancelled', 'returned'].includes(o.status));
    const parsedActiveOrders = activeOrders.map(o => {
      const lossAmount = Math.max(0, Number(o.pnlLossAmount || 0));
      const grossAmount = Number(o.totalAmount || 0);
      return {
        order: o,
        ts: Date.parse(String(o.createdAt || '')),
        grossAmount,
        lossAmount,
        amount: Math.max(0, grossAmount - lossAmount),
      };
    });

    const revCurr = parsedActiveOrders
      .filter(x => String(x.order.createdAt) >= thirtyDaysAgo)
      .reduce((s, x) => s + x.amount, 0);
    const revPrev = parsedActiveOrders
      .filter(x => String(x.order.createdAt) >= sixtyDaysAgo && String(x.order.createdAt) < thirtyDaysAgo)
      .reduce((s, x) => s + x.amount, 0);

    const growthPercent =
      revPrev > 0 ? Math.round(((revCurr - revPrev) / revPrev) * 1000) / 10 : revCurr > 0 ? 100 : 0;

    const totalRevenue = parsedActiveOrders.reduce((s, x) => s + x.amount, 0);
    const totalLossDeductedAllTime = parsedActiveOrders.reduce((s, x) => s + x.lossAmount, 0);

    const summarizeCutoff = (cutoffEndMs: number, dayStartMs: number) => {
      let cumulativeRevenue = 0;
      let cumulativeGrossRevenue = 0;
      let cumulativeLossDeducted = 0;
      let cumulativeOrders = 0;
      let dayRevenue = 0;
      let dayGrossRevenue = 0;
      let dayLossDeducted = 0;
      let dayOrders = 0;
      let dayLossOrders = 0;
      for (const item of parsedActiveOrders) {
        if (Number.isFinite(item.ts) && item.ts <= cutoffEndMs) {
          cumulativeRevenue += item.amount;
          cumulativeGrossRevenue += item.grossAmount;
          cumulativeLossDeducted += item.lossAmount;
          cumulativeOrders += 1;
          if (item.ts >= dayStartMs) {
            dayRevenue += item.amount;
            dayGrossRevenue += item.grossAmount;
            dayLossDeducted += item.lossAmount;
            dayOrders += 1;
            if (item.lossAmount > 0) dayLossOrders += 1;
          }
        }
      }
      return {
        cumulativeRevenue: Math.round(cumulativeRevenue),
        cumulativeGrossRevenue: Math.round(cumulativeGrossRevenue),
        cumulativeLossDeducted: Math.round(cumulativeLossDeducted),
        cumulativeOrders,
        dayRevenue: Math.round(dayRevenue),
        dayGrossRevenue: Math.round(dayGrossRevenue),
        dayLossDeducted: Math.round(dayLossDeducted),
        dayOrders,
        dayLossOrders,
      };
    };

    const todaySummary = summarizeCutoff(todayBounds.endMs, todayBounds.startMs);
    const selectedSummary = summarizeCutoff(selectedBounds.endMs, selectedBounds.startMs);
    const prevSummary = summarizeCutoff(prevBounds.endMs, prevBounds.startMs);

    const validTsList = parsedActiveOrders.map(x => x.ts).filter(ts => Number.isFinite(ts));
    const earliestOrderDate =
      validTsList.length > 0 ? formatIstYmd(new Date(Math.min(...validTsList))) : todayYmd;

    const cumulativeHistory = Array.from({ length: 7 }, (_, offset) => {
      const dateYmd = shiftCalendarYmd(selectedDate, -offset);
      const bounds = getIstDayBoundsMs(dateYmd);
      const summary = summarizeCutoff(bounds.endMs, bounds.startMs);
      return {
        date: dateYmd,
        totalRevenue: summary.cumulativeRevenue,
        grossTotalRevenue: summary.cumulativeGrossRevenue,
        totalLossDeducted: summary.cumulativeLossDeducted,
        dayRevenue: summary.dayRevenue,
        dayGrossRevenue: summary.dayGrossRevenue,
        dayLossDeducted: summary.dayLossDeducted,
        dayLossOrders: summary.dayLossOrders,
        totalOrders: summary.cumulativeOrders,
        dayOrders: summary.dayOrders,
        isCurrentDate: dateYmd === todayYmd,
        isSelectedDate: dateYmd === selectedDate,
        isPreviousToSelected: dateYmd === prevDate,
      };
    });
    const completedOrders = ordersList.filter(o => o.status === 'delivered').length;
    const pendingOrders = ordersList.filter(o =>
      ['placed', 'pending', 'confirmed', 'processing', 'packed'].includes(o.status)
    ).length;

    // Delivered orders whose payment is still pending (all-time active receivables)
    const parseOrderSnapshot = (rawSnap: unknown) =>
      (typeof rawSnap === 'string'
        ? (() => {
            try {
              return JSON.parse(rawSnap);
            } catch {
              return {};
            }
          })()
        : rawSnap || {}) as { name?: string; email?: string; phone?: string };

    const deliveredPendingOrders = ordersList.filter(o => {
      const ordStatus = String(o.status || '').trim().toLowerCase();
      const payStatus = String(o.paymentStatus || 'pending').trim().toLowerCase();
      const isDelivered = ordStatus === 'delivered' || ordStatus === 'completed';
      const isPayPending = !['paid', 'refunded', 'partially_refunded'].includes(payStatus);
      return isDelivered && isPayPending;
    });

    const deliveredPendingAmount = deliveredPendingOrders.reduce(
      (sum, o) => sum + Math.max(0, Number(o.totalAmount || 0)),
      0
    );

    const deliveredPendingByCustomer = new Map<
      string,
      {
        customerKey: string;
        customerId: string | null;
        customerName: string;
        customerPhone: string;
        totalPendingAmount: number;
        orderCount: number;
        orderNumbers: string[];
        paymentStatuses: string[];
      }
    >();

    for (const o of deliveredPendingOrders) {
      const snap = parseOrderSnapshot(o.customerSnapshot);
      const custName = String(snap.name || 'Patron').trim() || 'Patron';
      const custEmail = String(snap.email || '').trim().toLowerCase();
      const custPhone = String(snap.phone || '').trim();
      const custId = o.customerId ? String(o.customerId) : null;
      const key = custId || custEmail || custPhone || `name:${custName.toLowerCase()}`;
      const amt = Math.max(0, Number(o.totalAmount || 0));
      const existing = deliveredPendingByCustomer.get(key) || {
        customerKey: key,
        customerId: custId,
        customerName: custName,
        customerPhone: custPhone,
        totalPendingAmount: 0,
        orderCount: 0,
        orderNumbers: [],
        paymentStatuses: [],
      };
      existing.totalPendingAmount += amt;
      existing.orderCount += 1;
      existing.orderNumbers.push(String(o.orderNumber));
      const ps = String(o.paymentStatus || 'pending').trim().toLowerCase();
      if (!existing.paymentStatuses.includes(ps)) existing.paymentStatuses.push(ps);
      deliveredPendingByCustomer.set(key, existing);
    }

    const deliveredPendingCustomers = Array.from(deliveredPendingByCustomer.values())
      .map(c => ({
        ...c,
        totalPendingAmount: Number(c.totalPendingAmount.toFixed(2)),
      }))
      .sort((a, b) => b.totalPendingAmount - a.totalPendingAmount);

    const activeProducts = productsList.filter(p => p.status === 'published').length;
    const outOfStock = productsList.filter(p => Number(p.stock || 0) <= 0).length;
    const lowStock = productsList.filter(
      p => Number(p.stock || 0) > 0 && Number(p.stock || 0) <= Number(p.minStockAlert ?? 5)
    ).length;
    const suratInvDashMap = new Map(suratInvDocs.map(i => [i.productId, i]));
    const valuation = productsList.reduce((s, p) => {
      return s + resolveInventoryPoolValuation(p, Number(p.stock || 0), suratInvDashMap.get(p.id));
    }, 0);
    const totalStockQty = productsList.reduce((s, p) => s + Number(p.stock || 0), 0);

    const orderCountsByCust = new Map<string, number>();
    for (const o of ordersList) {
      if (o.status !== 'cancelled') {
        orderCountsByCust.set(o.customerId, (orderCountsByCust.get(o.customerId) || 0) + 1);
      }
    }
    const newThisMonth = customersList.filter(c => c.createdAt >= monthStart).length;
    const returningCount = customersList.filter(c => (orderCountsByCust.get(c.id) || 0) >= 2).length;

    const deliveredEmails = emailLogs.filter(l => l.status === 'sent' || l.status === 'delivered').length;

    // Group revenue/profit series by period
    const seriesMap = new Map<string, { label: string; revenue: number; cost: number; orders: number }>();
    for (const o of activeOrders) {
      const d = new Date(o.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      let key = '';
      if (period === 'daily') {
        key = d.toISOString().slice(0, 10);
      } else if (period === 'weekly') {
        const weekStart = new Date(d);
        weekStart.setDate(d.getDate() - d.getDay());
        key = `Wk ${weekStart.toISOString().slice(5, 10)}`;
      } else if (period === 'yearly') {
        key = String(d.getFullYear());
      } else {
        key = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
      }
      const prev = seriesMap.get(key) || { label: key, revenue: 0, cost: 0, orders: 0 };
      const orderLoss = Math.max(0, Number(o.pnlLossAmount || 0));
      prev.revenue += Math.max(0, Number(o.totalAmount || 0) - orderLoss);
      prev.cost += Number(o.costOfGoods || 0);
      prev.orders += 1;
      seriesMap.set(key, prev);
    }

    const revenueSeries = Array.from(seriesMap.values())
      .reverse()
      .slice(-12)
      .map(s => ({ ...s, profit: Math.max(0, s.revenue - s.cost) }));

    // Profit vs Expense Comparison monthly
    const pveMap = new Map<string, { month: string; grossProfit: number; expenses: number }>();
    for (const o of activeOrders) {
      const ym = String(o.createdAt).slice(0, 7);
      const cur = pveMap.get(ym) || { month: ym, grossProfit: 0, expenses: 0 };
      const orderLoss = Math.max(0, Number(o.pnlLossAmount || 0));
      cur.grossProfit += Number(o.subtotal || 0) - Number(o.discountAmount || 0) - orderLoss - Number(o.costOfGoods || 0);
      pveMap.set(ym, cur);
    }
    for (const e of expensesList) {
      const ym = String(e.expenseDate || '').slice(0, 7);
      if (!ym) continue;
      const cur = pveMap.get(ym) || { month: ym, grossProfit: 0, expenses: 0 };
      cur.expenses += Number(e.amount || 0);
      pveMap.set(ym, cur);
    }
    const profitVsExpense = Array.from(pveMap.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-6)
      .map(r => ({ ...r, netProfit: Math.round(r.grossProfit - r.expenses) }));

    const activeOrderIds = new Set(activeOrders.map(o => o.id));
    const catNameMap = new Map(categoriesList.map(c => [c.id, c.name]));
    const prodMap = new Map(productsList.map(p => [p.id, p]));

    const bestSellingMap = new Map<
      string,
      { productId: string; productName: string; productImage: string; unitsSold: number; revenue: number }
    >();
    const catRevMap = new Map<string, { category: string; revenue: number; units: number }>();

    for (const oi of orderItemsList) {
      if (!activeOrderIds.has(oi.orderId)) continue;
      const bs = bestSellingMap.get(oi.productId) || {
        productId: oi.productId,
        productName: oi.productName,
        productImage: oi.productImage,
        unitsSold: 0,
        revenue: 0,
      };
      bs.unitsSold += Number(oi.quantity || 0);
      bs.revenue += Number(oi.subtotal || 0);
      bestSellingMap.set(oi.productId, bs);

      const p = prodMap.get(oi.productId);
      const catLabel = (p?.categoryId && catNameMap.get(p.categoryId)) || oi.category;
      const cr = catRevMap.get(catLabel) || { category: catLabel, revenue: 0, units: 0 };
      cr.revenue += Number(oi.subtotal || 0);
      cr.units += Number(oi.quantity || 0);
      catRevMap.set(catLabel, cr);
    }

    const bestSellingProducts = Array.from(bestSellingMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
    const categoryRevenue = Array.from(catRevMap.values()).sort((a, b) => b.revenue - a.revenue);

    const statusCountMap = new Map<string, number>();
    for (const o of ordersList) {
      statusCountMap.set(o.status, (statusCountMap.get(o.status) || 0) + 1);
    }
    const orderStatusDistribution = Array.from(statusCountMap.entries()).map(([status, count]) => ({
      status,
      count,
    }));

    const custAcqMap = new Map<string, number>();
    for (const c of customersList) {
      const m = String(c.createdAt).slice(0, 7);
      custAcqMap.set(m, (custAcqMap.get(m) || 0) + 1);
    }
    const customerAcquisition = Array.from(custAcqMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12)
      .map(([month, customers]) => ({ month, customers }));

    const recentOrders = ordersList.slice(0, 6).map(o => {
      const snap = (
        typeof o.customerSnapshot === 'string'
          ? (() => {
            try {
              return JSON.parse(o.customerSnapshot);
            } catch {
              return {};
            }
          })()
          : o.customerSnapshot || {}
      ) as { name?: string };
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        customerName: snap.name || 'Patron',
        totalAmount: o.totalAmount,
        status: o.status,
        createdAt: o.createdAt,
      };
    });

    const expensesTotal = expensesList.reduce((s, e) => s + Number(e.amount || 0), 0);
    const expiringThreshold = new Date(nowMs + 45 * 86400_000).toISOString().slice(0, 10);
    const expiringSoonCount = batchesList.filter(b => b.expiryDate && b.expiryDate <= expiringThreshold).length;

    res.json({
      kpis: {
        revenue: {
          total: selectedSummary.cumulativeRevenue,
          allTimeTotal: Math.round(totalRevenue),
          allTimeGrossTotal: Math.round(totalRevenue + totalLossDeductedAllTime),
          totalLossDeducted: Math.round(totalLossDeductedAllTime),
          tillCurrentDate: todaySummary.cumulativeRevenue,
          tillSelectedDate: selectedSummary.cumulativeRevenue,
          selectedGrossRevenue: selectedSummary.cumulativeGrossRevenue,
          selectedLossDeducted: selectedSummary.cumulativeLossDeducted,
          tillPreviousDate: prevSummary.cumulativeRevenue,
          previousLossDeducted: prevSummary.cumulativeLossDeducted,
          dayRevenue: selectedSummary.dayRevenue,
          dayGrossRevenue: selectedSummary.dayGrossRevenue,
          dayLossDeducted: selectedSummary.dayLossDeducted,
          dayLossOrdersCount: selectedSummary.dayLossOrders,
          previousDayRevenue: prevSummary.dayRevenue,
          previousDayLossDeducted: prevSummary.dayLossDeducted,
          selectedDate,
          previousDate: prevDate,
          currentDate: todayYmd,
          isCurrentDate: selectedDate === todayYmd,
          earliestOrderDate,
          selectedOrdersCount: selectedSummary.cumulativeOrders,
          previousOrdersCount: prevSummary.cumulativeOrders,
          dayOrdersCount: selectedSummary.dayOrders,
          current30d: Math.round(revCurr),
          previous30d: Math.round(revPrev),
          growthPercent,
        },
        orders: {
          total: ordersList.length,
          completed: completedOrders,
          pending: pendingOrders,
        },
        deliveredPendingPayment: {
          totalAmount: Number(deliveredPendingAmount.toFixed(2)),
          orderCount: deliveredPendingOrders.length,
          customerCount: deliveredPendingCustomers.length,
          customers: deliveredPendingCustomers.slice(0, 12),
        },
        products: {
          active: activeProducts,
          outOfStock,
          lowStock,
        },
        customers: {
          total: customersList.length,
          newThisMonth,
          returning: returningCount,
        },
        inventory: {
          valuation: Math.round(valuation),
          totalStockQty,
          lowStockAlerts: lowStock + outOfStock,
          expiringSoonCount,
        },
        expensesTotal: Math.round(expensesTotal),
        email: {
          totalSent: emailLogs.length,
          deliveryRate:
            emailLogs.length > 0 ? Math.round((deliveredEmails / emailLogs.length) * 1000) / 10 : 100,
        },
      },
      charts: {
        revenueSeries,
        cumulativeRevenueHistory: cumulativeHistory,
        profitVsExpense,
        bestSellingProducts,
        categoryRevenue,
        orderStatusDistribution,
        customerAcquisition,
      },
      recentOrders,
      upcomingCampaigns,
      provider: transport.getSummary(),
      queue: queueStats,
    });
  });

  router.get(
    ['/analytics/order-locations', '/order-locations'],
    requirePermission('orders'),
    async (req, res) => {
      const period = String(req.query.period || 'all');
      const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined;
      const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;

      const filter: Record<string, unknown> = {
        status: { $nin: ['cancelled'] },
      };

      if (from || to) {
        const range: Record<string, string> = {};
        if (from) range.$gte = from;
        if (to) range.$lte = to.length === 10 ? `${to}T23:59:59.999Z` : to;
        filter.createdAt = range;
      } else if (period === '30d') {
        filter.createdAt = { $gte: new Date(Date.now() - 30 * 86400_000).toISOString() };
      } else if (period === '90d') {
        filter.createdAt = { $gte: new Date(Date.now() - 90 * 86400_000).toISOString() };
      } else if (period === 'year' || period === 'this_year') {
        const startOfYear = new Date(new Date().getFullYear(), 0, 1).toISOString();
        filter.createdAt = { $gte: startOfYear };
      }

      const orders = await db.models.Order.find(filter, { _id: 0 }).sort({ createdAt: -1 }).lean();

      // State aggregation map
      const stateMap = new Map<
        string,
        {
          state: string;
          orderCount: number;
          totalRevenue: number;
          customerIds: Set<string>;
          cityMap: Map<string, number>;
          latestOrderAt: string;
        }
      >();

      // City aggregation map
      const cityMap = new Map<
        string,
        {
          city: string;
          state: string;
          orderCount: number;
          totalRevenue: number;
          customerIds: Set<string>;
          isSurat: boolean;
          latestOrderAt: string;
        }
      >();

      let totalOrders = 0;
      let totalRevenue = 0;
      let suratOrders = 0;
      let suratRevenue = 0;
      let otherCitiesOrders = 0;
      let otherCitiesRevenue = 0;
      const allCustomers = new Set<string>();

      for (const o of orders) {
        let addr: any = {};
        if (typeof o.deliveryAddress === 'string') {
          try {
            addr = JSON.parse(o.deliveryAddress);
          } catch { }
        } else if (o.deliveryAddress && typeof o.deliveryAddress === 'object') {
          addr = o.deliveryAddress;
        }

        const rawCity = addr.city || o.shippingCity || '';
        const rawState = addr.state || '';
        const city = normalizeCityName(rawCity);
        const state = normalizeStateName(rawState, rawCity);
        const custId = String(o.customerId || addr.email || addr.mobileNumber || o.id);
        const orderAmount = Number(o.totalAmount || 0);
        const orderDate = String(o.createdAt || '');

        totalOrders += 1;
        totalRevenue += orderAmount;
        allCustomers.add(custId);

        const isSurat = isSuratCity(city);
        if (isSurat) {
          suratOrders += 1;
          suratRevenue += orderAmount;
        } else {
          otherCitiesOrders += 1;
          otherCitiesRevenue += orderAmount;
        }

        // State record
        let stRec = stateMap.get(state);
        if (!stRec) {
          stRec = {
            state,
            orderCount: 0,
            totalRevenue: 0,
            customerIds: new Set(),
            cityMap: new Map(),
            latestOrderAt: orderDate,
          };
          stateMap.set(state, stRec);
        }
        stRec.orderCount += 1;
        stRec.totalRevenue += orderAmount;
        stRec.customerIds.add(custId);
        stRec.cityMap.set(city, (stRec.cityMap.get(city) || 0) + 1);
        if (!stRec.latestOrderAt || orderDate > stRec.latestOrderAt) {
          stRec.latestOrderAt = orderDate;
        }

        // City record
        const cityKey = `${city.toLowerCase()}::${state.toLowerCase()}`;
        let ctRec = cityMap.get(cityKey);
        if (!ctRec) {
          ctRec = {
            city,
            state,
            orderCount: 0,
            totalRevenue: 0,
            customerIds: new Set(),
            isSurat,
            latestOrderAt: orderDate,
          };
          cityMap.set(cityKey, ctRec);
        }
        ctRec.orderCount += 1;
        ctRec.totalRevenue += orderAmount;
        ctRec.customerIds.add(custId);
        if (!ctRec.latestOrderAt || orderDate > ctRec.latestOrderAt) {
          ctRec.latestOrderAt = orderDate;
        }
      }

      // Convert and sort states
      const states = Array.from(stateMap.values())
        .map(st => {
          const topCities = Array.from(st.cityMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([c, count]) => ({ city: c, count }));

          const orderShare = totalOrders > 0 ? Math.round((st.orderCount / totalOrders) * 1000) / 10 : 0;
          const revenueShare = totalRevenue > 0 ? Math.round((st.totalRevenue / totalRevenue) * 1000) / 10 : 0;
          const averageOrderValue = st.orderCount > 0 ? Math.round(st.totalRevenue / st.orderCount) : 0;

          return {
            state: st.state,
            orderCount: st.orderCount,
            totalRevenue: st.totalRevenue,
            uniqueCustomers: st.customerIds.size,
            averageOrderValue,
            orderShare,
            revenueShare,
            topCities,
            latestOrderAt: st.latestOrderAt,
          };
        })
        .sort((a, b) => b.orderCount - a.orderCount || b.totalRevenue - a.totalRevenue);

      // Convert and sort cities
      const cities = Array.from(cityMap.values())
        .map(ct => {
          const orderShare = totalOrders > 0 ? Math.round((ct.orderCount / totalOrders) * 1000) / 10 : 0;
          const revenueShare = totalRevenue > 0 ? Math.round((ct.totalRevenue / totalRevenue) * 1000) / 10 : 0;
          const averageOrderValue = ct.orderCount > 0 ? Math.round(ct.totalRevenue / ct.orderCount) : 0;

          return {
            city: ct.city,
            state: ct.state,
            orderCount: ct.orderCount,
            totalRevenue: ct.totalRevenue,
            uniqueCustomers: ct.customerIds.size,
            averageOrderValue,
            orderShare,
            revenueShare,
            isSurat: ct.isSurat,
            latestOrderAt: ct.latestOrderAt,
          };
        })
        .sort((a, b) => b.orderCount - a.orderCount || b.totalRevenue - a.totalRevenue);

      const summary = {
        totalOrders,
        totalRevenue,
        totalCustomers: allCustomers.size,
        totalStates: states.length,
        totalCities: cities.length,
        topState: states[0] || null,
        topCity: cities[0] || null,
        suratOrders,
        suratRevenue,
        otherCitiesOrders,
        otherCitiesRevenue,
        averageOrderValue: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
      };

      res.json({
        period,
        summary,
        states,
        cities,
      });
    }
  );

  router.get('/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ orders: [], products: [], customers: [], suppliers: [] });
      return;
    }
    const rx = new RegExp(escapeRegex(q), 'i');
    const [orders, products, customers, suppliers] = await Promise.all([
      db.models.Order.find(
        { $or: [{ orderNumber: rx }, { 'customerSnapshot.name': rx }, { 'customerSnapshot.email': rx }] },
        { id: 1, orderNumber: 1, status: 1, totalAmount: 1, customerSnapshot: 1, _id: 0 }
      )
        .limit(5)
        .lean(),
      db.models.Product.find(
        { $or: [{ name: rx }, { sku: rx }] },
        { id: 1, name: 1, sku: 1, price: 1, stock: 1, _id: 0 }
      )
        .limit(5)
        .lean(),
      db.models.Customer.find(
        { role: 'customer', $or: [{ name: rx }, { email: rx }, { phone: rx }] },
        { id: 1, name: 1, email: 1, phone: 1, _id: 0 }
      )
        .limit(5)
        .lean(),
      db.models.Supplier.find(
        { $or: [{ supplierName: rx }, { businessName: rx }] },
        { id: 1, supplierName: 1, businessName: 1, _id: 0 }
      )
        .limit(5)
        .lean(),
    ]);

    res.json({ orders, products, customers, suppliers });
  });

  router.get('/notifications', async (_req, res) => {
    await checkAndEmitExpiryNotifications(db);

    const [zeroStockProds, lowStockCount, nonSuratInvRows, biz, clearedSetting] = await Promise.all([
      db.models.Product.find(
        { status: 'published', stock: { $lte: 0 } },
        { id: 1, name: 1, sku: 1, unit: 1, stock: 1, minStockAlert: 1, _id: 0 }
      )
        .sort({ name: 1 })
        .lean(),
      db.models.Product.countDocuments({
        status: 'published',
        stock: { $gt: 0 },
        $expr: { $lte: ['$stock', { $ifNull: ['$minStockAlert', 5] }] },
      }).catch(() => 0),
      db.models.Inventory.find(
        { inventoryType: 'NON_SURAT' },
        { productId: 1, isEnabled: 1, availabilityMode: 1, availableQuantity: 1, _id: 0 }
      ).lean(),
      getBusinessSettingsDoc(db),
      db.models.SiteSetting.findOne({ key: 'admin_notifications_cleared_meta' }).lean(),
    ]);

    const clearedMeta = (clearedSetting?.value && typeof clearedSetting.value === 'object'
      ? clearedSetting.value
      : null) as { countSnapshot?: number; clearedAt?: string } | null;

    const outOfStockCount = zeroStockProds.length;
    const nonSuratOutOfStockCount = nonSuratInvRows.filter(
      (ns: any) => ns.isEnabled === false || ns.availabilityMode === 'UNAVAILABLE' || Number(ns.availableQuantity ?? 0) <= 0
    ).length;

    const shouldSuppressZeroStockRespawn =
      clearedMeta &&
      typeof clearedMeta.countSnapshot === 'number' &&
      outOfStockCount <= clearedMeta.countSnapshot;

    if (outOfStockCount > 0 && !shouldSuppressZeroStockRespawn && biz.notificationPreferences?.lowStockAlerts !== false) {
      const existingOutNotifs = await db.models.AdminNotification.countDocuments({
        type: 'out_of_stock',
        isRead: false,
      });
      if (existingOutNotifs === 0) {
        const previewNames = zeroStockProds
          .slice(0, 3)
          .map(p => p.name)
          .join(', ');
        await createAdminNotification(db, {
          type: 'out_of_stock',
          title: `Out of Stock Alert: ${outOfStockCount} product${outOfStockCount === 1 ? '' : 's'} at 0`,
          message:
            outOfStockCount === 1
              ? `${previewNames} has reached 0 stock. Restock via Purchases or Products.`
              : `${previewNames}${outOfStockCount > 3 ? ` +${outOfStockCount - 3} more` : ''} at 0 stock. Restock via Purchases.`,
          severity: 'critical',
          entityType: 'inventory',
          entityId: 'summary_zero_stock',
        });
      }
    }

    const [notifications, unreadCount] = await Promise.all([
      db.models.AdminNotification.find({}, { _id: 0 }).sort({ createdAt: -1 }).limit(40).lean(),
      db.models.AdminNotification.countDocuments({ isRead: false }),
    ]);

    res.json({
      notifications,
      unreadCount,
      stockAlerts: {
        outOfStockCount,
        lowStockCount,
        nonSuratOutOfStockCount,
        outOfStockItems: zeroStockProds.slice(0, 12),
        clearedAt: clearedMeta?.clearedAt || null,
      },
    });
  });

  router.post('/notifications/read', async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    if (id) {
      await db.models.AdminNotification.updateOne({ id }, { $set: { isRead: true } });
    } else {
      await db.models.AdminNotification.updateMany({}, { $set: { isRead: true } });
    }
    res.json({ ok: true });
  });

  const handleClearAllNotifications = async (req: Request, res: Response) => {
    const now = new Date().toISOString();
    const zeroCount = await db.models.Product.countDocuments({
      status: 'published',
      stock: { $lte: 0 },
    });
    await db.models.AdminNotification.deleteMany({});
    await db.models.SiteSetting.updateOne(
      { key: 'admin_notifications_cleared_meta' },
      {
        $set: {
          key: 'admin_notifications_cleared_meta',
          value: { countSnapshot: zeroCount, clearedAt: now },
          updatedAt: now,
        },
      },
      { upsert: true }
    );
    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'admin_notifications_cleared',
      entityType: 'notification',
      entityId: 'all',
      details: { countSnapshot: zeroCount },
      ipAddress: req.ip || '',
    });
    res.json({ ok: true, message: 'All notifications cleared.', clearedAt: now });
  };

  router.delete('/notifications', handleClearAllNotifications);
  router.post('/notifications/clear', handleClearAllNotifications);

  // =============================================
  // 2. PRODUCTS, VARIANTS & CATEGORIES CRUD
  router.get('/erp/products/export', requirePermission('products'), async (req, res) => {
    try {
      const rawTier = String(req.query.tier || 'surat').trim().toLowerCase();
      if (rawTier !== 'surat' && rawTier !== 'non_surat' && rawTier !== 'non-surat' && rawTier !== 'nonsurat') {
        res.status(400).json({ error: 'Invalid tier. Choose "surat" or "non_surat".' });
        return;
      }
      const tier: PriceListTier = rawTier === 'surat' ? 'SURAT' : 'NON_SURAT';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'published';

      const [allProductRows, variantsAll, cats, biz] = await Promise.all([
        db.models.Product.find({}, { _id: 0 }).sort({ name: 1 }).lean(),
        db.models.ProductVariant.find({}, { _id: 0 }).lean(),
        db.models.Category.find({}, { id: 1, name: 1, slug: 1, _id: 0 }).lean(),
        getBusinessSettingsDoc(db),
      ]);

      const filteredProducts = allProductRows.filter((r: any) => {
        if (rawStatus === 'published' && r.status !== 'published') return false;
        if (rawStatus === 'draft' && r.status !== 'draft') return false;
        if (categoryId && categoryId !== 'all' && String(r.categoryId || '') !== categoryId) return false;
        if (search) {
          const hay = `${r.name || ''} ${r.sku || ''} ${r.origin || ''} ${r.category || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      const buffer = await generateProductCatalogExcelBuffer({
        products: filteredProducts.map((r: any) => ({
          id: String(r.id),
          name: String(r.name || ''),
          unit: String(r.unit || 'kg'),
          weightLabel: r.weightLabel ? String(r.weightLabel) : null,
          price: Number(r.price || 0),
          suratPrice: r.suratPrice != null && Number(r.suratPrice) > 0 ? Number(r.suratPrice) : null,
          purchasePrice: Number(r.purchasePrice || 0),
          category: String(r.category || ''),
          categoryId: r.categoryId ? String(r.categoryId) : null,
          image: r.image ? String(r.image) : null,
          fallbackImage: r.fallbackImage ? String(r.fallbackImage) : null,
          status: String(r.status || 'published'),
          sku: r.sku ? String(r.sku) : null,
        })),
        variants: variantsAll.map((v: any) => ({
          productId: String(v.productId),
          weightLabel: String(v.weightLabel || ''),
          sellingPrice: Number(v.sellingPrice || 0),
          suratPrice: v.suratPrice != null && Number(v.suratPrice) > 0 ? Number(v.suratPrice) : null,
          purchasePrice: Number(v.purchasePrice || 0),
          active: v.active !== false,
        })),
        categories: cats.map((c: any) => ({
          id: String(c.id),
          name: String(c.name || ''),
          slug: c.slug ? String(c.slug) : undefined,
        })),
        tier,
        businessName: String(biz?.businessName || 'Seth And Sons DryFruits'),
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      const tierSlug = tier === 'SURAT' ? 'surat' : 'non-surat';
      const filename = `seth-and-sons-${tierSlug}-price-list-${dateTag}.xlsx`;

      await logAudit(db, {
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'products_catalog_exported',
        entityType: 'product',
        entityId: tier,
        details: { tier, count: filteredProducts.length, status: rawStatus, categoryId: categoryId || 'all' },
        ipAddress: req.ip || '',
      });

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate Excel price list.' });
    }
  });

  // =============================================
  router.get('/erp/products', (req, res, next) => {
    if (req.user?.adminRole === 'super_admin' || req.user?.permissions?.includes('products') || req.user?.permissions?.includes('orders') || req.user?.permissions?.includes('expenses') || req.user?.permissions?.includes('purchases')) {
      next();
    } else {
      res.status(403).json({ error: 'Access denied. Missing products, orders, expenses, or purchases permission.' });
    }
  }, async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const availability = typeof req.query.availability === 'string' ? req.query.availability.trim() : 'all';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = req.query.limit ? Math.max(1, Math.min(100, Number(req.query.limit))) : 0;

    const [allProductRows, variantsAll, cats, nonSuratInvRows, suratInvRows] = await Promise.all([
      db.models.Product.find({}, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.ProductVariant.find({}, { _id: 0 }).sort({ sellingPrice: 1 }).lean(),
      db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean(),
      db.models.Inventory.find(
        { inventoryType: 'NON_SURAT' },
        { productId: 1, availableQuantity: 1, reservedQuantity: 1, isEnabled: 1, availabilityMode: 1, _id: 0 }
      ).lean(),
      db.models.Inventory.find(
        { inventoryType: 'SURAT' },
        { productId: 1, isEnabled: 1, availabilityMode: 1, _id: 0 }
      ).lean(),
    ]);

    const catMap = new Map(cats.map(c => [c.id, c.name]));
    const nsMap = new Map(nonSuratInvRows.map((i: any) => [String(i.productId), i]));
    const sInvMap = new Map(suratInvRows.map((i: any) => [String(i.productId), i]));

    const enrichedAll = allProductRows.map(r => {
      const base = parseProductRow(r);
      const prodVariants = variantsAll.filter(v => v.productId === r.id);
      const ns = nsMap.get(String(r.id));
      const sInv = sInvMap.get(String(r.id));
      const suratStock = Number(r.stock ?? 0);
      const suratOnDemand = Boolean(sInv && sInv.isEnabled !== false && sInv.availabilityMode === 'ON_DEMAND');
      const nonSuratStock = Number(ns?.availableQuantity ?? 0);
      const nonSuratEnabled = ns ? ns.isEnabled !== false : true;
      const nonSuratMode = (ns?.availabilityMode as string) || 'ON_DEMAND';
      const isAvailableSurat = (suratStock > 0 && r.inStock !== false) || suratOnDemand;
      const isAvailableNonSurat = nonSuratEnabled && nonSuratMode !== 'UNAVAILABLE' && nonSuratStock > 0;
      const baseCost = getProductBaseCost(base);
      const prodWeight =
        parseWeightGrams(base.weightLabel || (r.unit === 'gram' ? '1g' : '1kg')) ||
        (r.unit === 'gram' ? 1 : 1000);
      const effectiveNonSuratPrice = Number(base.price || 0) || calculateDynamicSellingPrice(baseCost, 40, prodWeight);
      const effectiveSuratPrice =
        r.suratPrice != null && Number(r.suratPrice) > 0
          ? Number(r.suratPrice)
          : calculateDynamicSellingPrice(baseCost, 25, prodWeight);
      const prodSuratMetrics = calculateProfitMetrics(effectiveSuratPrice, baseCost);
      const prodNonSuratMetrics = calculateProfitMetrics(effectiveNonSuratPrice, baseCost);

      return {
        ...base,
        suratPrice: r.suratPrice != null && Number(r.suratPrice) > 0 ? Number(r.suratPrice) : null,
        profitSummary: {
          costPrice: baseCost,
          suratPrice: effectiveSuratPrice,
          nonSuratPrice: effectiveNonSuratPrice,
          suratProfitAmount: prodSuratMetrics.profitAmount,
          suratProfitPercent: prodSuratMetrics.profitPercent,
          nonSuratProfitAmount: prodNonSuratMetrics.profitAmount,
          nonSuratProfitPercent: prodNonSuratMetrics.profitPercent,
        },
        suratStock,
        suratOnDemand,
        suratMode: sInv?.availabilityMode || (suratStock > 0 ? 'READY_STOCK' : 'UNAVAILABLE'),
        nonSuratStock,
        nonSuratReserved: Number(ns?.reservedQuantity ?? 0),
        nonSuratEnabled,
        nonSuratMode,
        isAvailableSurat,
        isAvailableNonSurat,
        categoryName: r.categoryId ? catMap.get(String(r.categoryId)) || String(r.category) : String(r.category),
        weightVariants: prodVariants.map(v => {
          const vw = parseWeightGrams(String(v.weightLabel)) || 1000;
          let vCost = getVariantBaseCost(v as any);
          if ((!vCost || vCost <= 0) && baseCost > 0) {
            vCost = Number(((baseCost / prodWeight) * vw).toFixed(2));
          }
          const vNonSurat = Number(v.sellingPrice || 0) || calculateDynamicSellingPrice(vCost, 40, vw);
          const vSurat =
            v.suratPrice != null && Number(v.suratPrice) > 0
              ? Number(v.suratPrice)
              : calculateDynamicSellingPrice(vCost, 25, vw);
          const vSuratMetrics = calculateProfitMetrics(vSurat, vCost);
          const vNonSuratMetrics = calculateProfitMetrics(vNonSurat, vCost);
          return {
            ...v,
            suratPrice: v.suratPrice != null && Number(v.suratPrice) > 0 ? Number(v.suratPrice) : null,
            active: Boolean(v.active),
            profitSummary: {
              costPrice: vCost,
              suratPrice: vSurat,
              nonSuratPrice: vNonSurat,
              suratProfitAmount: vSuratMetrics.profitAmount,
              suratProfitPercent: vSuratMetrics.profitPercent,
              nonSuratProfitAmount: vNonSuratMetrics.profitAmount,
              nonSuratProfitPercent: vNonSuratMetrics.profitPercent,
            },
          };
        }),
      };
    });

    const summary = {
      totalProducts: enrichedAll.length,
      activeProducts: enrichedAll.filter(p => p.status === 'published').length,
      suratAvailableCount: enrichedAll.filter(p => p.isAvailableSurat).length,
      suratOutOfStockCount: enrichedAll.filter(p => !p.isAvailableSurat).length,
      nonSuratAvailableCount: enrichedAll.filter(p => p.isAvailableNonSurat).length,
      nonSuratOutOfStockCount: enrichedAll.filter(p => !p.isAvailableNonSurat).length,
    };

    const filtered = enrichedAll.filter(p => {
      if (status && status !== 'all' && p.status !== status) return false;
      if (categoryId && categoryId !== 'all' && p.categoryId !== categoryId) return false;
      if (availability === 'surat_available' && !p.isAvailableSurat) return false;
      if (availability === 'surat_oos' && p.isAvailableSurat) return false;
      if (availability === 'non_surat_available' && !p.isAvailableNonSurat) return false;
      if (availability === 'non_surat_oos' && p.isAvailableNonSurat) return false;
      if (availability === 'both_oos' && (p.isAvailableSurat || p.isAvailableNonSurat)) return false;
      if (!search) return true;
      const hay = `${p.name} ${p.sku || ''} ${p.categoryName} ${p.origin}`.toLowerCase();
      return hay.includes(search);
    });

    const total = filtered.length;
    const sliced = limit > 0 ? filtered.slice((page - 1) * limit, page * limit) : filtered;

    res.json({
      products: sliced,
      summary,
      pagination: {
        page,
        limit: limit || total,
        total,
        totalPages: limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1,
      },
    });
  });

  async function makeProductAvailableInPool(
    prod: any,
    pool: 'SURAT' | 'NON_SURAT',
    qty: number,
    admin: { id: string; name: string },
    activateIfDraft: boolean
  ): Promise<{ updatedStock: number; onDemand: boolean }> {
    const now = new Date().toISOString();
    if (pool === 'SURAT') {
      // Do NOT add or modify Surat stock: mark product available in Surat as On-Demand procurement.
      const prevStock = Number(prod.stock || 0);
      const updateSet: Record<string, unknown> = {
        inStock: true,
        updatedAt: now,
      };
      if (activateIfDraft && prod.status !== 'published') {
        updateSet.status = 'published';
      }
      await db.models.Product.updateOne({ id: prod.id }, { $set: updateSet });
      const existingSuratInv = await db.models.Inventory.findOne({
        productId: prod.id,
        inventoryType: 'SURAT',
      }).lean();
      if (existingSuratInv) {
        await db.models.Inventory.updateOne(
          { id: existingSuratInv.id },
          {
            $set: {
              isEnabled: true,
              availabilityMode: 'ON_DEMAND',
              updatedAt: now,
            },
          }
        );
      } else {
        await db.models.Inventory.create({
          id: `inv_${crypto.randomUUID()}`,
          productId: prod.id,
          inventoryType: 'SURAT',
          availableQuantity: prevStock,
          reservedQuantity: 0,
          reorderLevel: Number(prod.minStockAlert ?? 5),
          costPrice: Number(prod.purchasePrice || 0),
          isEnabled: true,
          availabilityMode: 'ON_DEMAND',
          createdAt: now,
          updatedAt: now,
        });
      }
      return { updatedStock: prevStock, onDemand: true };
    }

    const safeQty = Number(Math.max(0.01, qty).toFixed(2));
    await updateNonSuratAvailabilitySettings(db, {
      productId: prod.id,
      isEnabled: true,
      availabilityMode: 'READY_STOCK',
    });
    const resAdj = await adjustNonSuratStockAtomic(db, {
      productId: prod.id,
      movementType: 'stock_in',
      quantity: safeQty,
      unitCost: Number(prod.purchasePrice || 0),
      reason: 'Marked available in Non-Surat warehouse from Product Catalog',
      performedBy: admin.name,
      adminId: admin.id,
      transactionType: 'STOCK_ADJUSTMENT',
    });
    if (activateIfDraft && prod.status !== 'published') {
      await db.models.Product.updateOne({ id: prod.id }, { $set: { status: 'published', updatedAt: now } });
    }
    return { updatedStock: resAdj.updatedStock, onDemand: false };
  }

  router.post('/erp/products/bulk-make-available', requirePermission('products'), async (req, res) => {
    const schema = z.object({
      pool: z.enum(['SURAT', 'NON_SURAT']),
      quantity: z.number().positive().optional(),
      activateIfDraft: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk make-available request' });
      return;
    }
    const { pool, quantity, activateIfDraft } = parsed.data;
    const [allProds, nsInvs, sInvs] = await Promise.all([
      db.models.Product.find({}, { _id: 0 }).lean(),
      db.models.Inventory.find({ inventoryType: 'NON_SURAT' }, { _id: 0 }).lean(),
      db.models.Inventory.find({ inventoryType: 'SURAT' }, { _id: 0 }).lean(),
    ]);
    const nsMap = new Map(nsInvs.map((i: any) => [String(i.productId), i]));
    const sInvMap = new Map(sInvs.map((i: any) => [String(i.productId), i]));
    const targets = allProds.filter((p: any) => {
      if (pool === 'SURAT') {
        const sInv = sInvMap.get(String(p.id));
        const sOnDemand = Boolean(sInv && sInv.isEnabled !== false && sInv.availabilityMode === 'ON_DEMAND');
        return (Number(p.stock ?? 0) <= 0 || p.inStock === false) && !sOnDemand;
      }
      const ns = nsMap.get(String(p.id));
      const enabled = ns ? ns.isEnabled !== false : true;
      const mode = ns?.availabilityMode || 'ON_DEMAND';
      const qty = Number(ns?.availableQuantity ?? 0);
      return !enabled || mode === 'UNAVAILABLE' || qty <= 0;
    });

    for (const prod of targets) {
      const qtyToAdd = pool === 'SURAT' ? 0 : quantity ?? (prod.unit === 'gram' || prod.unit === 'ml' ? 250 : 10);
      await makeProductAvailableInPool(prod, pool, qtyToAdd, { id: req.user!.id, name: req.user!.name }, activateIfDraft);
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: `bulk_make_available_${pool.toLowerCase()}`,
      entityType: 'product',
      entityId: pool,
      details: { count: targets.length, quantity: pool === 'SURAT' ? 'on_demand_no_qty' : (quantity ?? 'default') },
      ipAddress: req.ip || '',
    });
    invalidatePublicCache();

    res.json({
      message:
        pool === 'SURAT'
          ? `${targets.length} out-of-stock product${targets.length === 1 ? '' : 's'} enabled in Surat (On-Demand — stock unchanged).`
          : `${targets.length} out-of-stock product${targets.length === 1 ? '' : 's'} made available in Non-Surat.`,
      updatedCount: targets.length,
    });
  });

  router.post('/erp/products/:id/make-available', requirePermission('products'), async (req, res) => {
    const schema = z.object({
      pool: z.enum(['SURAT', 'NON_SURAT']),
      quantity: z.number().nonnegative().optional(),
      activateIfDraft: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid make-available request' });
      return;
    }
    const prod = await db.models.Product.findOne({ id: req.params.id }).lean();
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const { pool, quantity, activateIfDraft } = parsed.data;
    if (pool === 'NON_SURAT' && quantity !== undefined && quantity <= 0) {
      res.status(400).json({ error: 'Quantity must be greater than 0 for Non-Surat warehouse.' });
      return;
    }
    const qtyToAdd = pool === 'SURAT' ? 0 : quantity ?? (prod.unit === 'gram' || prod.unit === 'ml' ? 250 : 10);
    const { updatedStock, onDemand } = await makeProductAvailableInPool(
      prod,
      pool,
      qtyToAdd,
      { id: req.user!.id, name: req.user!.name },
      activateIfDraft
    );

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: `product_made_available_${pool.toLowerCase()}`,
      entityType: 'product',
      entityId: prod.id,
      details: { pool, quantityAdded: qtyToAdd, updatedQty: updatedStock, onDemand },
      ipAddress: req.ip || '',
    });
    invalidatePublicCache();

    res.json({
      message:
        pool === 'SURAT'
          ? `${prod.name} is now available in Surat (On-Demand — awaiting PO on order).`
          : `${prod.name} is now available in Non-Surat (${updatedStock} ${prod.unit}).`,
      pool,
      updatedStock,
      onDemand,
    });
  });

  router.post(
    '/products/upload-image',
    requirePermission('products'),
    productImgUpload.single('image'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload a PNG, JPEG, or WEBP image.' });
        return;
      }
      try {
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: req.file.buffer,
          filename: req.file.originalname,
          folder: 'products',
          mimeType: req.file.mimetype,
          resourceType: 'image',
        });
        res.json({ imageUrl: uploaded.url, publicId: uploaded.publicId });
      } catch (err) {
        const sc = (err as { statusCode?: number }).statusCode || 500;
        res.status(sc).json({ error: err instanceof Error ? err.message : 'Cloudinary upload failed.' });
      }
    }
  );

  router.post(
    '/erp/products/:id/upload-image',
    requirePermission('products'),
    productImgUpload.single('image'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload a PNG, JPEG, or WEBP image.' });
        return;
      }
      const prod = await db.models.Product.findOne({ id: req.params.id }).lean();
      if (!prod) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      try {
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: req.file.buffer,
          filename: req.file.originalname || `${prod.sku || prod.id}.webp`,
          folder: 'products',
          mimeType: req.file.mimetype,
          resourceType: 'image',
        });
        const newImageUrl = uploaded.url;
        const existingImages = Array.isArray(prod.images)
          ? prod.images.filter((url: unknown) => typeof url === 'string' && url !== prod.image)
          : [];
        const existingGallery = Array.isArray(prod.gallery)
          ? prod.gallery.filter((url: unknown) => typeof url === 'string' && url !== prod.image)
          : [];

        const updated = await db.models.Product.findOneAndUpdate(
          { id: prod.id },
          {
            $set: {
              image: newImageUrl,
              images: [newImageUrl, ...existingImages],
              gallery: [newImageUrl, ...existingGallery],
              updatedAt: new Date().toISOString(),
            },
          },
          { returnDocument: 'after' }
        ).lean();

        invalidatePublicCache();
        await logAudit(db, {
          actorId: req.user?.id || 'admin',
          actorEmail: req.user?.email || 'admin@sethandsons.com',
          action: 'product_image_uploaded',
          entityType: 'product',
          entityId: prod.id,
          details: {
            previousImage: prod.image,
            newImageUrl,
            sizeBytes: req.file.size || req.file.buffer.length,
          },
          ipAddress: req.ip || '',
        });

        res.json({ imageUrl: newImageUrl, publicId: uploaded.publicId, product: updated });
      } catch (err) {
        const sc = (err as { statusCode?: number }).statusCode || 500;
        res.status(sc).json({ error: err instanceof Error ? err.message : 'Product image upload failed.' });
      }
    }
  );

  router.post('/erp/products', requirePermission('products'), async (req, res) => {
    const parsed = erpProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatProductZodError(parsed.error) });
      return;
    }
    const d = parsed.data;
    const cat = await db.models.Category.findOne({ id: d.categoryId }).lean();
    if (!cat) {
      res.status(400).json({ error: 'Selected category was not found. Please refresh and choose a valid category.' });
      return;
    }
    const storefrontCat = cat.storefrontGroup || 'nuts';
    const baseSlug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
    let id = `${baseSlug}-${crypto.randomInt(100, 999)}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const exists = await db.models.Product.exists({ id });
      if (!exists) break;
      id = `${baseSlug}-${crypto.randomInt(1000, 9999)}`;
    }
    const sku = d.sku?.trim() || `AS-${baseSlug.slice(0, 6).toUpperCase().replace(/-/g, '') || 'PROD'}-${crypto.randomInt(10, 99)}`;
    const subtitle = d.subtitle?.trim() || 'Jammu Heritage Reserve';
    const origin = d.origin?.trim() || 'Jammu & Kashmir Orchards';
    const grade = d.grade?.trim() || 'Royal Grade A++';
    const storageInstructions = d.storageInstructions?.trim() || 'Store in a cool, dry airtight container.';
    const img = d.image || '/assets/aistudio/00c7c9248fdf2e9e3c775c5368483218_ceac05b8.jpg';
    const imgs = d.images?.length ? d.images : [img];
    const now = new Date().toISOString();

    await db.models.Product.create({
      id,
      name: d.name,
      hindiName: d.hindiName || null,
      subtitle,
      sku,
      barcode: d.barcode || null,
      purchasePrice: d.purchasePrice,
      suratPrice: typeof d.suratPrice === 'number' && d.suratPrice > 0 ? d.suratPrice : null,
      price: d.price,
      discountPrice: d.discountPrice ?? null,
      gstRate: d.gstRate,
      stock: d.stock,
      minStockAlert: d.minStockAlert,
      unit: d.unit,
      weightLabel: d.weightLabel || '1kg',
      step: d.unit === 'gram' || d.unit === 'piece' ? 1 : d.unit === 'ml' ? 100 : 0.5,
      minQty: d.unit === 'gram' || d.unit === 'piece' ? 1 : d.unit === 'ml' ? 100 : 0.5,
      category: storefrontCat,
      categoryId: d.categoryId,
      image: img,
      images: imgs,
      gallery: imgs,
      description: d.description,
      origin,
      grade,
      expiryDate: d.expiryDate || null,
      storageInstructions,
      featured: Boolean(d.featured),
      features: ['Direct Jammu Provenance', 'Zero Preservatives'],
      variants: d.weightVariants.map(v => v.weightLabel),
      tasteProfile: 'Artisanal heritage taste',
      jammuStory: 'Curated directly in Jammu & Kashmir.',
      inStock: d.stock > 0,
      harvestSeason: 'Current Harvest',
      nutrition: { calories: '560 kcal / 100g', protein: '16g', keyNutrient: 'Natural Oils', minerals: 'Magnesium, Vitamin E', healthPillars: [] },
      status: d.status,
      createdAt: now,
      updatedAt: now,
    });

    await syncInventoryRecord(db, id);
    await ensureNonSuratInventoryRecord(db, id);
    if (d.weightVariants.length > 0) {
      await syncVariants(id, d.weightVariants, now, sku);
    }

    if (d.stock > 0) {
      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: id,
        movementType: 'stock_in',
        quantity: d.stock,
        previousStock: 0,
        updatedStock: d.stock,
        unitCost: d.purchasePrice,
        reason: 'Opening product stock',
        adminId: req.user!.id,
        adminName: req.user!.name,
        timestamp: now,
      });
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'product_created',
      entityType: 'product',
      entityId: id,
      details: { name: d.name, sku, price: d.price, suratPrice: d.suratPrice ?? null, stock: d.stock },
      ipAddress: req.ip || '',
    });
    invalidatePublicCache();

    res.status(201).json({ message: 'Product created.', id });
  });

  router.put('/erp/products/:id', requirePermission('products'), async (req, res) => {
    const existing = await db.models.Product.findOne({ id: req.params.id }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const parsed = erpProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatProductZodError(parsed.error) });
      return;
    }
    const d = parsed.data;
    const cat = await db.models.Category.findOne({ id: d.categoryId }).lean();
    const storefrontCat = cat?.storefrontGroup || String(existing.category || 'nuts');
    const now = new Date().toISOString();
    const img = d.image || String(existing.image);
    const imgs = d.images?.length ? d.images : [img];
    const resolvedSubtitle = d.subtitle?.trim() || String(existing.subtitle || 'Jammu Heritage Reserve');
    const resolvedOrigin = d.origin?.trim() || String(existing.origin || 'Jammu & Kashmir Orchards');
    const resolvedGrade = d.grade?.trim() || String(existing.grade || 'Royal Grade A++');
    const resolvedStorage = d.storageInstructions?.trim() || String(existing.storageInstructions || 'Store in a cool, dry airtight container.');

    await db.models.Product.updateOne(
      { id: req.params.id },
      {
        $set: {
          name: d.name,
          hindiName: d.hindiName || null,
          subtitle: resolvedSubtitle,
          sku: d.sku?.trim() || existing.sku || null,
          barcode: d.barcode || null,
          purchasePrice: d.purchasePrice,
          suratPrice: typeof d.suratPrice === 'number' && d.suratPrice > 0 ? d.suratPrice : null,
          price: d.price,
          discountPrice: d.discountPrice ?? null,
          gstRate: d.gstRate,
          stock: d.stock,
          minStockAlert: d.minStockAlert,
          unit: d.unit,
          weightLabel: d.weightLabel,
          category: storefrontCat,
          categoryId: d.categoryId,
          image: img,
          images: imgs,
          gallery: imgs,
          description: d.description,
          origin: resolvedOrigin,
          grade: resolvedGrade,
          expiryDate: d.expiryDate || null,
          storageInstructions: resolvedStorage,
          featured: Boolean(d.featured),
          variants: d.weightVariants.map(v => v.weightLabel),
          inStock: d.stock > 0,
          status: d.status,
          updatedAt: now,
        },
      }
    );

    const prevStock = Number(existing.stock || 0);
    await syncInventoryRecord(db, req.params.id, {
      ...(d.stock > prevStock
        ? { incomingQuantity: d.stock - prevStock, incomingUnitCost: d.purchasePrice }
        : {}),
      allowCostOverrideOnZeroStock: true,
      fallbackPurchaseCost: Number(existing.purchasePrice || 0),
    });
    await syncVariants(req.params.id, d.weightVariants, now, String(d.sku?.trim() || existing.sku || 'AS-PROD'));

    if (d.stock !== prevStock) {
      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: req.params.id,
        movementType: 'adjustment',
        quantity: Math.abs(d.stock - prevStock),
        previousStock: prevStock,
        updatedStock: d.stock,
        unitCost: d.purchasePrice,
        reason: 'Updated in product editor',
        adminId: req.user!.id,
        adminName: req.user!.name,
        timestamp: now,
      });
    }
    await emitStockAlertIfNeeded(
      db,
      { id: req.params.id, name: d.name, unit: d.unit, stock: d.stock, minStockAlert: d.minStockAlert },
      'product update'
    );

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'product_updated',
      entityType: 'product',
      entityId: req.params.id,
      details: { name: d.name, price: d.price, suratPrice: d.suratPrice ?? null, stock: d.stock },
      ipAddress: req.ip || '',
    });
    invalidatePublicCache();

    res.json({ message: 'Product updated.' });
  });

  router.post('/erp/products/:id/duplicate', requirePermission('products'), async (req, res) => {
    const src = await db.models.Product.findOne({ id: req.params.id }, { _id: 0 }).lean();
    if (!src) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const newId = `${String(src.id)}-copy-${crypto.randomInt(100, 999)}`;
    const now = new Date().toISOString();

    await db.models.Product.create({
      ...src,
      id: newId,
      name: `${src.name} (Copy)`,
      sku: `${src.sku || src.id}-COPY-${crypto.randomInt(10, 99)}`,
      barcode: null,
      featured: false,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    });
    await syncInventoryRecord(db, newId);

    res.status(201).json({ message: 'Product duplicated as draft.', id: newId });
  });

  router.patch('/erp/products/:id/status', requirePermission('products'), async (req, res) => {
    const status = req.body?.status === 'draft' ? 'draft' : 'published';
    const upd = await db.models.Product.updateOne(
      { id: req.params.id },
      { $set: { status, updatedAt: new Date().toISOString() } }
    );
    if (upd.matchedCount === 0) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    invalidatePublicCache();
    res.json({ message: `Product ${status === 'published' ? 'activated' : 'deactivated'}.`, status });
  });

  const productDetailsPatchSchema = z.object({
    name: z.string().trim().min(2, 'Product name must be at least 2 characters').max(160, 'Product name is too long'),
    description: z.string().trim().min(3, 'Description must be at least 3 characters').max(3000, 'Description is too long'),
    origin: z.string().trim().min(2, 'Origin must be at least 2 characters').max(200, 'Origin is too long').optional(),
    purchasePrice: z.number().finite().min(0, 'Cost price cannot be negative').optional(),
    suratPrice: z.number().finite().nonnegative('Surat price cannot be negative').nullable().optional(),
    price: z.number().finite().positive('Non-Surat price must be greater than zero').optional(),
    weightVariants: z
      .array(
        z.object({
          id: z.string().trim().optional(),
          weightLabel: z.string().trim().min(1),
          purchasePrice: z.number().finite().min(0, 'Variant cost price cannot be negative'),
          suratPrice: z.number().finite().nonnegative('Variant Surat price cannot be negative').nullable().optional(),
          sellingPrice: z.number().finite().positive('Variant Non-Surat price must be greater than zero'),
        })
      )
      .optional(),
  });

  router.patch('/erp/products/:id/details', requirePermission('products'), async (req, res) => {
    const existing = await db.models.Product.findOne({ id: req.params.id }, { _id: 0 }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const parsed = productDetailsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid product details.' });
      return;
    }
    const { name, description, origin, purchasePrice, suratPrice, price, weightVariants } = parsed.data;
    const now = new Date().toISOString();
    const updateFields: Record<string, unknown> = { name, description, updatedAt: now };
    if (origin !== undefined) {
      updateFields.origin = origin;
    }
    if (purchasePrice !== undefined) {
      updateFields.purchasePrice = purchasePrice;
    }
    if (suratPrice !== undefined) {
      updateFields.suratPrice = suratPrice !== null && suratPrice > 0 ? suratPrice : null;
    }
    if (price !== undefined) {
      updateFields.price = price;
    }
    const updated = await db.models.Product.findOneAndUpdate(
      { id: req.params.id },
      { $set: updateFields },
      { returnDocument: 'after', projection: { _id: 0 } }
    ).lean();

    let updatedVariantCount = 0;
    if (Array.isArray(weightVariants) && weightVariants.length > 0) {
      for (const v of weightVariants) {
        const variantFilter = v.id
          ? { id: v.id, productId: req.params.id }
          : { productId: req.params.id, weightLabel: v.weightLabel };
        const updRes = await db.models.ProductVariant.updateOne(variantFilter, {
          $set: {
            purchasePrice: v.purchasePrice,
            suratPrice: typeof v.suratPrice === 'number' && v.suratPrice > 0 ? v.suratPrice : null,
            sellingPrice: v.sellingPrice,
            updatedAt: now,
          },
        });
        updatedVariantCount += updRes.matchedCount || 0;
      }
    }

    const latestVariants = await db.models.ProductVariant.find(
      { productId: req.params.id },
      { _id: 0 }
    )
      .sort({ sellingPrice: 1 })
      .lean();

    const baseProd = updated ? parseProductRow(updated) : parseProductRow(existing);
    const baseCost = getProductBaseCost(baseProd);
    const prodWeight =
      parseWeightGrams(baseProd.weightLabel || (baseProd.unit === 'gram' ? '1g' : '1kg')) ||
      (baseProd.unit === 'gram' ? 1 : 1000);
    const effectiveNonSuratPrice =
      Number(baseProd.price || 0) || calculateDynamicSellingPrice(baseCost, 40, prodWeight);
    const effectiveSuratPrice =
      updated?.suratPrice != null && Number(updated.suratPrice) > 0
        ? Number(updated.suratPrice)
        : calculateDynamicSellingPrice(baseCost, 25, prodWeight);
    const prodSuratMetrics = calculateProfitMetrics(effectiveSuratPrice, baseCost);
    const prodNonSuratMetrics = calculateProfitMetrics(effectiveNonSuratPrice, baseCost);

    const enrichedVariants = latestVariants.map(v => {
      const vw = parseWeightGrams(String(v.weightLabel)) || 1000;
      let vCost = getVariantBaseCost(v as any);
      if ((!vCost || vCost <= 0) && baseCost > 0) {
        vCost = Number(((baseCost / prodWeight) * vw).toFixed(2));
      }
      const vNonSurat = Number(v.sellingPrice || 0) || calculateDynamicSellingPrice(vCost, 40, vw);
      const vSurat =
        v.suratPrice != null && Number(v.suratPrice) > 0
          ? Number(v.suratPrice)
          : calculateDynamicSellingPrice(vCost, 25, vw);
      const vSuratMetrics = calculateProfitMetrics(vSurat, vCost);
      const vNonSuratMetrics = calculateProfitMetrics(vNonSurat, vCost);
      return {
        ...v,
        suratPrice: v.suratPrice != null && Number(v.suratPrice) > 0 ? Number(v.suratPrice) : null,
        active: Boolean(v.active),
        profitSummary: {
          costPrice: vCost,
          suratPrice: vSurat,
          nonSuratPrice: vNonSurat,
          suratProfitAmount: vSuratMetrics.profitAmount,
          suratProfitPercent: vSuratMetrics.profitPercent,
          nonSuratProfitAmount: vNonSuratMetrics.profitAmount,
          nonSuratProfitPercent: vNonSuratMetrics.profitPercent,
        },
      };
    });

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'product_details_updated',
      entityType: 'product',
      entityId: req.params.id,
      details: {
        previousName: existing.name,
        name,
        descriptionChanged: existing.description !== description,
        ...(origin !== undefined ? { previousOrigin: existing.origin, origin } : {}),
        ...(purchasePrice !== undefined ? { previousPurchasePrice: existing.purchasePrice, purchasePrice } : {}),
        ...(suratPrice !== undefined ? { previousSuratPrice: existing.suratPrice ?? null, suratPrice } : {}),
        ...(price !== undefined ? { previousPrice: existing.price, price } : {}),
        ...(updatedVariantCount > 0 ? { updatedVariantCount } : {}),
      },
      ipAddress: req.ip || '',
    });
    invalidatePublicCache();
    res.json({
      message: 'Product details updated.',
      product: updated
        ? {
            ...updated,
            suratPrice: updated.suratPrice != null && Number(updated.suratPrice) > 0 ? Number(updated.suratPrice) : null,
            profitSummary: {
              costPrice: baseCost,
              suratPrice: effectiveSuratPrice,
              nonSuratPrice: effectiveNonSuratPrice,
              suratProfitAmount: prodSuratMetrics.profitAmount,
              suratProfitPercent: prodSuratMetrics.profitPercent,
              nonSuratProfitAmount: prodNonSuratMetrics.profitAmount,
              nonSuratProfitPercent: prodNonSuratMetrics.profitPercent,
            },
            weightVariants: enrichedVariants,
          }
        : updated,
    });
  });

  async function recordDeletedSeedId(settingKey: string, id: string) {
    const row = await db.models.SiteSetting.findOne({ key: settingKey }).lean();
    const prevIds = Array.isArray(row?.value) ? row.value.map(String) : [];
    if (!prevIds.includes(id)) {
      await db.models.SiteSetting.updateOne(
        { key: settingKey },
        { $set: { key: settingKey, value: [...prevIds, id], updatedAt: new Date().toISOString() } },
        { upsert: true }
      );
    }
  }

  router.delete('/erp/products/:id', requirePermission('products'), async (req, res) => {
    const refInPurchase = await db.models.PurchaseItem.countDocuments({ productId: req.params.id });
    if (refInPurchase > 0) {
      await db.models.Product.updateOne(
        { id: req.params.id },
        { $set: { status: 'draft', updatedAt: new Date().toISOString() } }
      );
      res.json({ message: 'Product archived to draft (referenced by historical purchase records).' });
      return;
    }
    const del = await db.models.Product.deleteOne({ id: req.params.id });
    if (del.deletedCount === 0) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    await Promise.all([
      db.models.ProductVariant.deleteMany({ productId: req.params.id }),
      db.models.Inventory.deleteMany({ productId: req.params.id }),
      db.models.InventoryBatch.deleteMany({ productId: req.params.id }),
      recordDeletedSeedId('deleted_seed_product_ids', req.params.id),
    ]);
    invalidatePublicCache();
    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'product_deleted',
      entityType: 'product',
      entityId: req.params.id,
      ipAddress: req.ip || '',
    });
    res.json({ message: 'Product permanently deleted.' });
  });

  // Categories CRUD
  router.get('/categories', (req, res, next) => {
    if (req.user?.adminRole === 'super_admin' || req.user?.permissions?.includes('categories') || req.user?.permissions?.includes('products') || req.user?.permissions?.includes('expenses') || req.user?.permissions?.includes('purchases')) {
      next();
    } else {
      res.status(403).json({ error: 'Access denied. Missing categories permission.' });
    }
  }, async (_req, res) => {
    const [cats, products] = await Promise.all([
      db.models.Category.find({}, { _id: 0 }).sort({ displayOrder: 1, name: 1 }).lean(),
      db.models.Product.find({}, { categoryId: 1, _id: 0 }).lean(),
    ]);
    const counts = new Map<string, number>();
    for (const p of products) {
      if (p.categoryId) counts.set(p.categoryId, (counts.get(p.categoryId) || 0) + 1);
    }
    res.json({
      categories: cats.map(c => ({
        ...c,
        active: Boolean(c.active),
        productCount: counts.get(c.id) || 0,
      })),
    });
  });

  router.post('/categories', requirePermission('categories'), async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const storefrontGroup = ['nuts', 'saffron', 'dried-fruits'].includes(req.body?.storefrontGroup)
      ? req.body.storefrontGroup
      : 'nuts';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (name.length < 2) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const id = `cat_${slug}_${crypto.randomInt(10, 99)}`;
    const now = new Date().toISOString();
    try {
      await db.models.Category.create({
        id,
        name,
        slug: `${slug}-${crypto.randomInt(10, 99)}`,
        storefrontGroup,
        description,
        displayOrder: 50,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      res.status(201).json({ message: 'Category created.', id });
    } catch (err: any) {
      if (err?.code === 11000) {
        res.status(400).json({ error: `Category "${name}" already exists.` });
        return;
      }
      throw err;
    }
  });

  router.put('/categories/:id', requirePermission('categories'), async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const active = req.body?.active !== false;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const storefrontGroup = ['nuts', 'saffron', 'dried-fruits'].includes(req.body?.storefrontGroup)
      ? req.body.storefrontGroup
      : 'nuts';
    await db.models.Category.updateOne(
      { id: req.params.id },
      { $set: { name, description, storefrontGroup, active, updatedAt: new Date().toISOString() } }
    );
    res.json({ message: 'Category updated.' });
  });

  router.delete('/categories/:id', requirePermission('categories'), async (req, res) => {
    await db.models.Product.updateMany({ categoryId: req.params.id }, { $set: { categoryId: 'cat_other' } });
    await db.models.Category.deleteOne({ id: req.params.id });
    await recordDeletedSeedId('deleted_seed_category_ids', req.params.id);
    res.json({ message: 'Category permanently deleted.' });
  });

  // =============================================
  // 3. INVENTORY & BATCH MANAGEMENT
  // =============================================
  router.get('/inventory/overview', requirePermission('inventory'), async (_req, res) => {
    await checkAndEmitExpiryNotifications(db);

    const [rawProducts, batchDocs, txDocs, suppliers, categoryDocs, variantDocs, suratInvDocs] = await Promise.all([
      db.models.Product.find(
        {},
        {
          id: 1,
          name: 1,
          sku: 1,
          unit: 1,
          weightLabel: 1,
          categoryId: 1,
          image: 1,
          fallbackImage: 1,
          stock: 1,
          minStockAlert: 1,
          purchasePrice: 1,
          price: 1,
          expiryDate: 1,
          status: 1,
          _id: 0,
        }
      )
        .sort({ stock: 1 })
        .lean(),
      db.models.InventoryBatch.find().select('-_id').sort({ expiryDate: 1, receivedAt: -1 }).lean(),
      db.models.InventoryTransaction.find().select('-_id').sort({ timestamp: -1 }).limit(100).lean(),
      db.models.Supplier.find({}, { id: 1, supplierName: 1, _id: 0 }).lean(),
      db.models.Category.find({}, { id: 1, name: 1, displayOrder: 1, _id: 0 })
        .sort({ displayOrder: 1 })
        .lean(),
      db.models.ProductVariant.find({}, { _id: 0 }).lean(),
      db.models.Inventory.find(
        { inventoryType: 'SURAT' },
        { productId: 1, valuation: 1, purchaseCost: 1, stockQuantity: 1, availableQuantity: 1, _id: 0 }
      ).lean(),
    ]);

    const catMap = new Map(categoryDocs.map(c => [c.id, c.name]));
    const suratInvMap = new Map(suratInvDocs.map(i => [i.productId, i]));
    const variantMap = new Map<string, typeof variantDocs>();
    for (const v of variantDocs) {
      const arr = variantMap.get(v.productId) || [];
      arr.push(v);
      variantMap.set(v.productId, arr);
    }

    const products = rawProducts.map(p => {
      const sInv = suratInvMap.get(p.id);
      const itemValuation = resolveInventoryPoolValuation(p, Number(p.stock || 0), sInv);
      const effectivePurchaseCost =
        sInv && typeof sInv.purchaseCost === 'number' && Number.isFinite(sInv.purchaseCost) && sInv.purchaseCost > 0
          ? Number(sInv.purchaseCost)
          : Number(p.purchasePrice || 0);

      const pVariants = variantMap.get(p.id) || [];
      const stockVal = Number(p.stock || 0);

      let packetsBreakdown: Array<{ label: string; count: number; inStock: boolean }>;
      if (pVariants.length > 0) {
        packetsBreakdown = pVariants
          .sort((a, b) => (parseWeightGrams(String(a.weightLabel)) ?? 0) - (parseWeightGrams(String(b.weightLabel)) ?? 0))
          .map(v => {
            const packUnits = Math.max(0.0001, getVariantStockUnits(String(v.weightLabel || '1kg'), (p.unit || 'kg') as any));
            const count = Math.max(0, Math.floor(stockVal / packUnits));
            return {
              label: String(v.weightLabel),
              count,
              inStock: count > 0,
            };
          });
      } else if (p.unit === 'kg') {
        packetsBreakdown = [
          { label: '1kg', count: Math.max(0, Math.floor(stockVal / 1)), inStock: stockVal >= 1 },
          { label: '0.5kg', count: Math.max(0, Math.floor(stockVal / 0.5)), inStock: stockVal >= 0.5 },
          { label: '0.250kg', count: Math.max(0, Math.floor(stockVal / 0.25)), inStock: stockVal >= 0.25 },
        ];
      } else {
        packetsBreakdown = [
          { label: p.weightLabel || `1 ${p.unit}`, count: stockVal > 0 ? stockVal : 0, inStock: stockVal > 0 },
        ];
      }

      return {
        ...p,
        purchasePrice: effectivePurchaseCost,
        categoryName: p.categoryId ? catMap.get(p.categoryId) || 'Other Products' : 'Other Products',
        valuation: itemValuation,
        packetsBreakdown,
      };
    });

    const prodMap = new Map(products.map(p => [p.id, p]));
    const supMap = new Map(suppliers.map(s => [s.id, s.supplierName]));

    const batches = batchDocs.map(b => {
      const p = prodMap.get(b.productId);
      return {
        ...b,
        productName: p?.name || b.productId,
        unit: p?.unit || 'kg',
        supplierName: b.supplierId ? supMap.get(b.supplierId) || '' : '',
      };
    });

    const transactions = txDocs.map(t => {
      const p = prodMap.get(t.productId);
      return {
        ...t,
        productName: p?.name || t.productId,
        unit: p?.unit || 'kg',
      };
    });

    const valuation = products.reduce((sum, p) => sum + Number(p.valuation || 0), 0);
    const totalQuantity = products.reduce((sum, p) => sum + Number(p.stock || 0), 0);
    const lowStock = products.filter(
      p => Number(p.stock || 0) > 0 && Number(p.stock || 0) <= Number(p.minStockAlert ?? 5)
    );
    const outOfStock = products.filter(p => Number(p.stock || 0) <= 0);
    const expCutoff = new Date(Date.now() + 45 * 86400_000).toISOString().slice(0, 10);
    const expiringBatches = batches.filter(
      b => Number(b.remainingQty || 0) > 0 && b.expiryDate && String(b.expiryDate) <= expCutoff
    );

    res.json({
      summary: {
        valuation: Math.round(valuation),
        totalQuantity,
        lowStockCount: lowStock.length,
        outOfStockCount: outOfStock.length,
        expiringBatchesCount: expiringBatches.length,
      },
      categories: categoryDocs,
      products,
      batches,
      transactions,
      alerts: {
        lowStock,
        outOfStock,
        expiringBatches,
      },
    });
  });

  router.post('/inventory/adjust', requirePermission('inventory'), async (req, res) => {
    const schema = z
      .object({
        productId: z.string().trim().optional(),
        productIds: z.array(z.string().trim().min(1)).optional(),
        movementType: z.enum(['stock_in', 'stock_out', 'adjustment']),
        quantity: z.number().nonnegative(),
        reason: z.string().trim().min(2, 'Reason is required for inventory audit trail'),
        unitCost: z.number().min(0).optional(),
        batchNumber: z.string().trim().optional(),
        expiryDate: z.string().trim().optional(),
      })
      .refine(data => Boolean(data.productId || (data.productIds && data.productIds.length > 0)), {
        message: 'At least one product must be selected for stock movement.',
      });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid adjustment input' });
      return;
    }

    const { productId, productIds, movementType, quantity, reason, unitCost, batchNumber, expiryDate } = parsed.data;
    const targetProductIds: string[] = [];
    if (Array.isArray(productIds) && productIds.length > 0) {
      targetProductIds.push(...productIds);
    } else if (productId) {
      targetProductIds.push(productId);
    }
    const uniqueProductIds = Array.from(new Set(targetProductIds.filter(Boolean)));
    if (uniqueProductIds.length === 0) {
      res.status(400).json({ error: 'No valid products provided for stock adjustment.' });
      return;
    }

    const now = new Date().toISOString();
    const results: Array<{ productId: string; productName: string; previousStock: number; updatedStock: number }> = [];

    for (const pId of uniqueProductIds) {
      const prod = await db.models.Product.findOne({ id: pId }).lean();
      if (!prod) continue;

      const prevStock = Number(prod.stock || 0);
      let updatedStock = prevStock;
      if (movementType === 'stock_in') updatedStock = Number((prevStock + quantity).toFixed(3));
      else if (movementType === 'stock_out') updatedStock = Math.max(0, Number((prevStock - quantity).toFixed(3)));
      else updatedStock = Number(quantity.toFixed(3));

      const resolvedBatchNo = batchNumber || `BAT-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;
      if (movementType === 'stock_in') {
        await db.models.InventoryBatch.create({
          id: `batch_${crypto.randomUUID()}`,
          productId: pId,
          batchNumber: resolvedBatchNo,
          quantity,
          remainingQty: quantity,
          purchaseCost: unitCost ?? prod.purchasePrice,
          expiryDate: expiryDate || null,
          notes: reason,
          receivedAt: now,
        });
      }

      await db.models.Product.updateOne(
        { id: pId },
        { $set: { stock: updatedStock, inStock: updatedStock > 0, updatedAt: now } }
      );
      await syncInventoryRecord(db, pId, {
        ...(movementType === 'stock_in'
          ? { incomingQuantity: quantity, incomingUnitCost: unitCost ?? Number(prod.purchasePrice || 0) }
          : movementType === 'adjustment' && updatedStock > prevStock && typeof unitCost === 'number'
            ? { incomingQuantity: updatedStock - prevStock, incomingUnitCost: unitCost }
            : {}),
      });
      await clearResolvedStockAlerts(db, pId, updatedStock, Number(prod.minStockAlert ?? 5));

      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: pId,
        movementType,
        quantity,
        previousStock: prevStock,
        updatedStock,
        unitCost: unitCost ?? prod.purchasePrice,
        batchNumber: movementType === 'stock_in' ? resolvedBatchNo : null,
        reason: uniqueProductIds.length > 1 ? `[Bulk] ${reason}` : reason,
        adminId: req.user!.id,
        adminName: req.user!.name,
        timestamp: now,
      });

      if (updatedStock <= 0) {
        await createAdminNotification(db, {
          type: 'out_of_stock',
          title: `Out of Stock: ${prod.name}`,
          message: `${prod.name} stock reached 0 (${reason}).`,
          severity: 'critical',
          entityType: 'product',
          entityId: pId,
        });
      } else if (updatedStock <= Number(prod.minStockAlert ?? 5)) {
        await createAdminNotification(db, {
          type: 'low_stock',
          title: `Low Stock Alert: ${prod.name}`,
          message: `Stock is ${updatedStock} ${prod.unit} (alert level: ${prod.minStockAlert}).`,
          severity: 'warning',
          entityType: 'product',
          entityId: pId,
        });
      }

      await logAudit(db, {
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        action: `inventory_${movementType}`,
        entityType: 'product',
        entityId: pId,
        details: { previousStock: prevStock, updatedStock, quantity, reason, isBulk: uniqueProductIds.length > 1 },
        ipAddress: req.ip || '',
      });

      results.push({
        productId: pId,
        productName: prod.name,
        previousStock: prevStock,
        updatedStock,
      });
    }

    if (results.length === 0) {
      res.status(404).json({ error: 'None of the specified products were found in catalog.' });
      return;
    }

    await checkAndEmitExpiryNotifications(db);
    invalidatePublicCache();

    res.json({
      message:
        results.length === 1
          ? 'Inventory updated and audit trail recorded.'
          : `Bulk inventory updated for ${results.length} products and audit trail recorded.`,
      count: results.length,
      previousStock: results[0]?.previousStock ?? 0,
      updatedStock: results[0]?.updatedStock ?? 0,
      results,
    });
  });

  // =============================================
  // 4. ORDER PAYMENT STATUS, NOTES, RETURN & PDF INVOICE
  // =============================================
  router.put('/orders/:orderNumber/payment-status', requirePermission('orders'), async (req, res) => {
    const paymentStatus = String(req.body?.paymentStatus || '');
    if (!['pending', 'paid', 'cod', 'refund_pending', 'refunded'].includes(paymentStatus)) {
      res.status(400).json({ error: 'Invalid payment status.' });
      return;
    }
    const row = await db.models.Order.findOne({
      $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const now = new Date().toISOString();
    const updated = await db.models.Order.findOneAndUpdate(
      { id: row.id },
      {
        $set: {
          paymentStatus,
          billUpdatedAt: now,
          billUpdateNote: `Payment status updated to ${paymentStatus.toUpperCase()}`,
          updatedAt: now,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (row.customerId) {
      await db.models.CustomerNotification.create({
        id: `cn_${crypto.randomUUID()}`,
        customerId: row.customerId,
        type: 'order_bill_updated',
        title: `Order #${row.orderNumber} Invoice Updated`,
        message: `Your invoice payment status for Order #${row.orderNumber} was updated to ${paymentStatus.toUpperCase()}.`,
        relatedOrderId: row.orderNumber,
        isRead: false,
        createdAt: now,
      }).catch(() => {});
    }

    if (paymentStatus === 'paid') {
      await db.models.Payment.create({
        id: `pay_${crypto.randomUUID()}`,
        paymentType: 'order_payment',
        referenceId: row.orderNumber,
        orderNumber: row.orderNumber,
        customerId: row.customerId,
        amount: Number(row.totalAmount || 0),
        method: row.paymentMethod,
        status: 'completed',
        notes: `Marked paid by ${req.user!.name}`,
        recordedBy: req.user!.email,
        createdAt: now,
      });

      await createAdminNotification(db, {
        type: 'payment_received',
        title: `Payment Received: #${row.orderNumber}`,
        message: `₹${Number(row.totalAmount).toLocaleString('en-IN')} marked paid by ${req.user!.name}.`,
        severity: 'info',
        entityType: 'order',
        entityId: row.orderNumber,
      });
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'order_payment_status_updated',
      entityType: 'order',
      entityId: row.orderNumber,
      details: { paymentStatus },
      ipAddress: req.ip || '',
    });

    res.json({
      message: 'Payment status updated.',
      order: await hydrateOrder(db, updated as Record<string, unknown>),
    });
  });

  router.put('/orders/:orderNumber/notes', requirePermission('orders'), async (req, res) => {
    const notes = typeof req.body?.internalNotes === 'string' ? req.body.internalNotes.trim() : '';
    const row = await db.models.Order.findOne({
      $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const updated = await db.models.Order.findOneAndUpdate(
      { id: row.id },
      { $set: { internalNotes: notes, updatedAt: new Date().toISOString() } },
      { new: true }
    ).lean();

    res.json({
      message: 'Internal notes saved.',
      order: await hydrateOrder(db, updated as Record<string, unknown>),
    });
  });

  router.post('/orders/:orderNumber/return', requirePermission('orders'), async (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Returned by customer';
    const row = await db.models.Order.findOne({
      $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const now = new Date().toISOString();
    const updated = await db.models.Order.findOneAndUpdate(
      { id: row.id },
      { $set: { status: 'returned', returnedAt: now, returnReason: reason, updatedAt: now } },
      { new: true }
    ).lean();

    await db.models.OrderStatusHistory.create({
      id: `osh_${crypto.randomUUID()}`,
      orderId: String(row.id),
      previousStatus: String(row.status),
      newStatus: 'returned',
      updatedBy: req.user!.name,
      notes: reason,
      timestamp: now,
    });

    const returnSource = ((row as any).fulfillmentSource || resolveServerFulfillmentSource((row as any).shippingCity)) as
      | 'SURAT'
      | 'NON_SURAT';
    const items = await db.models.OrderItem.find({ orderId: String(row.id) }).lean();
    for (const it of items) {
      const restoreQty = Number(it.stockQuantity || it.quantity);
      if (returnSource === 'NON_SURAT') {
        await restoreNonSuratStockAtomic(db, {
          productId: it.productId,
          quantity: restoreQty,
          transactionType: 'RETURN_RECEIVED',
          movementType: 'order_return',
          variantId: it.variantId || null,
          unitCost: it.purchasePrice || 0,
          relatedOrderId: String(row.orderNumber),
          reason: `Non-Surat order returned #${row.orderNumber}`,
          actorId: req.user!.id,
          performedBy: req.user!.name,
          now,
        });
        continue;
      }

      const pRow = await db.models.Product.findOne({ id: it.productId }).lean();
      if (pRow) {
        const prev = Number(pRow.stock || 0);
        const next = Number((prev + restoreQty).toFixed(2));
        await db.models.Product.updateOne(
          { id: it.productId },
          { $set: { stock: next, inStock: true, updatedAt: now } }
        );
        if (it.variantId) {
          await db.models.ProductVariant.updateOne(
            { id: it.variantId },
            { $inc: { stock: it.quantity }, $set: { updatedAt: now } }
          );
        }
        await syncInventoryRecord(db, it.productId);
        await db.models.InventoryTransaction.create({
          id: `invtx_${crypto.randomUUID()}`,
          productId: it.productId,
          inventoryType: 'SURAT',
          variantId: it.variantId || null,
          movementType: 'order_return',
          transactionType: 'RETURN_RECEIVED',
          quantity: restoreQty,
          quantityChanged: restoreQty,
          previousStock: prev,
          updatedStock: next,
          previousAvailableQuantity: prev,
          newAvailableQuantity: next,
          unitCost: it.purchasePrice || 0,
          relatedOrderId: String(row.orderNumber),
          reason: `Order returned #${row.orderNumber}`,
          performedBy: req.user!.name,
          adminId: req.user!.id,
          adminName: req.user!.name,
          timestamp: now,
        });
      }
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'order_returned',
      entityType: 'order',
      entityId: String(row.orderNumber),
      details: { reason },
      ipAddress: req.ip || '',
    });

    res.json({
      message: 'Order marked as returned and inventory restored.',
      order: await hydrateOrder(db, updated as Record<string, unknown>),
    });
  });

  router.get('/orders/:orderNumber/invoice.pdf', requirePermission('orders'), async (req, res) => {
    const row = await db.models.Order.findOne({
      $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const hydrated = (await hydrateOrder(db, row)) as any;
    const biz = await getBusinessSettingsDoc(db);
    const pdfBuf = await generateHydratedOrderInvoicePdf(hydrated, biz);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice-${hydrated.orderNumber}.pdf"`);
    res.send(pdfBuf);
  });

  router.post(
    '/orders/upload-payment-proof',
    requirePermission('orders'),
    paymentProofUpload.single('paymentProof'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload a valid image or PDF payment receipt.' });
        return;
      }
      try {
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: req.file.buffer,
          filename: `payment_${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
          folder: 'sethandsons/orders/payments',
          mimeType: req.file.mimetype,
          resourceType: req.file.mimetype === 'application/pdf' ? 'raw' : 'image',
        });
        res.json({ paymentScreenshotUrl: uploaded.url, publicId: uploaded.publicId });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
      }
    }
  );

  router.post('/orders', requirePermission('orders'), async (req, res) => {
    let body = req.body || {};
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    const orderSource = ['whatsapp', 'phone', 'direct', 'instagram', 'manual'].includes(body.orderSource)
      ? body.orderSource
      : 'whatsapp';

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const customerEmail = typeof body.customerEmail === 'string' && body.customerEmail.trim()
      ? normalizeEmail(body.customerEmail.trim())
      : '';

    if (!customerName || customerName.length < 2) {
      res.status(400).json({ error: 'Customer name is required (min 2 characters).' });
      return;
    }
    if (!customerPhone || customerPhone.length < 5) {
      res.status(400).json({ error: 'Customer contact/phone number is required.' });
      return;
    }

    const deliveryAddress = typeof body.deliveryAddress === 'string' ? body.deliveryAddress.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const state = typeof body.state === 'string' ? body.state.trim() : '';
    const pincode = typeof body.pincode === 'string' ? body.pincode.trim() : '';

    if (!deliveryAddress || !city || !state || !pincode) {
      res.status(400).json({ error: 'Complete delivery address, city, state, and pincode are required.' });
      return;
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Please select at least one product from the catalog.' });
      return;
    }

    const paymentMethodRaw = typeof body.paymentMethod === 'string' ? body.paymentMethod.toLowerCase() : 'upi';
    const paymentMethod = paymentMethodRaw === 'cash' ? 'Cash' : paymentMethodRaw === 'card' ? 'Card' : 'UPI';
    const paymentStatus = ['paid', 'pending', 'cod'].includes(body.paymentStatus) ? body.paymentStatus : 'paid';
    const paymentReference = typeof body.paymentReference === 'string' ? body.paymentReference.trim() : '';
    const paymentScreenshotUrl = typeof body.paymentScreenshotUrl === 'string' ? body.paymentScreenshotUrl.trim() : '';
    const internalNotes = typeof body.internalNotes === 'string' ? body.internalNotes.trim() : '';
    const instructions = typeof body.instructions === 'string' ? body.instructions.trim() : '';

    const now = new Date().toISOString();

    // 1. Lookup or create Customer
    let customer = await db.models.Customer.findOne({
      $or: [{ phone: customerPhone }, ...(customerEmail ? [{ email: customerEmail }] : [])],
    }).lean();

    if (!customer) {
      const generatedEmail = customerEmail || `patron-${customerPhone.replace(/\D/g, '') || Date.now()}@sethandsons.store`;
      const newCustDoc = await db.models.Customer.create({
        id: `cust_${crypto.randomUUID()}`,
        name: customerName,
        phone: customerPhone,
        email: generatedEmail,
        role: 'customer',
        status: 'active',
        emailVerified: true,
        source: orderSource,
        isOneTime: true,
        totalOrders: 0,
        totalSpent: 0,
        createdAt: now,
        updatedAt: now,
      });
      customer = newCustDoc.toObject ? newCustDoc.toObject() : newCustDoc;
    }

    // 2. Resolve items
    const resolvedItems: Array<{
      productId: string;
      variantId: string | null;
      weightLabel: string | null;
      productName: string;
      productImage: string;
      category: string;
      unit: string;
      purchasePrice: number;
      unitPrice: number;
      quantity: number;
      stockQuantity: number | null;
      subtotal: number;
      currentStock: number;
      variantStockRemaining: number | null;
    }> = [];

    let totalCostOfGoods = 0;
    const manualCityMargin = isSuratCity(city) ? SURAT_MARGIN_PERCENT : OTHER_CITY_MARGIN_PERCENT;

    for (const rawItem of rawItems) {
      const prodId = String(rawItem.productId || '').trim();
      const qty = Math.max(0.1, Number(rawItem.quantity || 1));
      if (!prodId) continue;

      const product = await db.models.Product.findOne({ id: prodId }).lean();
      if (!product) {
        res.status(400).json({ error: `Selected product '${prodId}' not found in catalog.` });
        return;
      }

      const prodBaseUnit = ((product.unit as string) === 'gram' || (product.unit as string) === 'ml' || (product.unit as string) === 'piece'
        ? product.unit
        : 'kg') as 'kg' | 'gram' | 'ml' | 'piece';
      const prodWeightGrams = parseWeightGrams(product.weightLabel || (prodBaseUnit === 'gram' ? '1g' : '1kg')) || (prodBaseUnit === 'gram' ? 1 : 1000);
      const basePackUnits = product.weightLabel ? getVariantStockUnits(product.weightLabel, prodBaseUnit) : 1;

      let variantId: string | null = null;
      let weightLabel: string | null = rawItem.weightLabel || null;
      const hasCustomUnitPrice = typeof rawItem.unitPrice === 'number' && rawItem.unitPrice > 0;
      let unitPrice = hasCustomUnitPrice
        ? Number(rawItem.unitPrice)
        : resolveTierSellingPrice({
            storedSellingPrice: product.price,
            storedSuratPrice: (product as any).suratPrice ?? null,
            baseCost: getProductBaseCost(product as any),
            marginPercent: manualCityMargin,
            weightInGrams: prodWeightGrams,
          });
      let purchasePrice = Number(product.purchasePrice || 0);
      let variantStockRemaining: number | null = null;

      if (rawItem.variantId) {
        const variant = await db.models.ProductVariant.findOne({ id: rawItem.variantId, productId: prodId }).lean();
        if (variant) {
          variantId = variant.id;
          weightLabel = variant.weightLabel;
          const varWeightGrams = parseWeightGrams(variant.weightLabel) || 1000;
          if (variant.purchasePrice) {
            purchasePrice = Number(variant.purchasePrice);
          }
          if (!hasCustomUnitPrice) {
            const vCost = getVariantBaseCost(variant as any) || Number(((getProductBaseCost(product as any) / prodWeightGrams) * varWeightGrams).toFixed(2));
            unitPrice = resolveTierSellingPrice({
              storedSellingPrice: variant.sellingPrice || product.price,
              storedSuratPrice: (variant as any).suratPrice ?? null,
              baseCost: vCost,
              marginPercent: manualCityMargin,
              weightInGrams: varWeightGrams,
            });
          }
          variantStockRemaining = Math.max(0, Number(((variant.stock || 0) - qty).toFixed(2)));
        }
      } else if (!hasCustomUnitPrice && weightLabel) {
        const itemWeightGrams = parseWeightGrams(weightLabel) || prodWeightGrams;
        const stockUnitsPerPack = getVariantStockUnits(weightLabel, prodBaseUnit);
        const priceRatio = stockUnitsPerPack / basePackUnits;
        const itemCost = Number((getProductBaseCost(product as any) * priceRatio).toFixed(2));
        const configuredTierBase =
          manualCityMargin === OTHER_CITY_MARGIN_PERCENT
            ? Number(product.price || 0)
            : Number((product as any).suratPrice || 0);
        unitPrice =
          configuredTierBase > 0
            ? Math.round(configuredTierBase * priceRatio)
            : calculateDynamicSellingPrice(itemCost, manualCityMargin, itemWeightGrams);
      }

      const baseUnitsToDeduct = weightLabel
        ? getVariantStockUnits(weightLabel, (product.unit as any) || 'kg') * qty
        : qty;

      const packRatio = (!variantId && weightLabel)
        ? (qty > 0 ? baseUnitsToDeduct / qty : 1)
        : 1;
      const effectivePurchaseCost = Number((purchasePrice * packRatio).toFixed(2));
      const itemSubtotal = Math.round(unitPrice * qty);
      const itemCost = Math.round(effectivePurchaseCost * qty);
      totalCostOfGoods += itemCost;

      resolvedItems.push({
        productId: product.id,
        variantId,
        weightLabel,
        productName: product.name,
        productImage: product.image || '/assets/products/akhrot.jpg',
        category: product.category || 'nuts',
        unit: product.unit || 'kg',
        purchasePrice: effectivePurchaseCost,
        unitPrice,
        quantity: qty,
        stockQuantity: baseUnitsToDeduct,
        subtotal: itemSubtotal,
        currentStock: Number(product.stock || 0),
        variantStockRemaining,
      });
    }

    if (resolvedItems.length === 0) {
      res.status(400).json({ error: 'Please select valid items from the catalog.' });
      return;
    }

    // 3. Compute totals
    const subtotal = resolvedItems.reduce((acc, it) => acc + it.subtotal, 0);
    const shippingCharge =
      typeof body.shippingCharge === 'number' && Number.isFinite(body.shippingCharge)
        ? Math.max(0, body.shippingCharge)
        : calculateOrderShippingCharge(resolvedItems, subtotal, { shippingCity: city });
    const discountAmount = Math.max(0, Math.min(subtotal, Number(body.discountAmount || 0)));
    const totalAmount = Math.max(0, subtotal - discountAmount + shippingCharge);

    const rawLossAmt = body.pnlLossAmount !== undefined && body.pnlLossAmount !== null && body.pnlLossAmount !== ''
      ? Number(body.pnlLossAmount)
      : 0;
    if (!Number.isFinite(rawLossAmt) || rawLossAmt < 0) {
      res.status(400).json({ error: 'Loss amount for P&L must be a non-negative number.' });
      return;
    }
    const pnlLossAmount = Math.round(rawLossAmt * 100) / 100;
    const pnlLossNotes = typeof body.pnlLossNotes === 'string' ? body.pnlLossNotes.trim().slice(0, 500) : '';
    if (pnlLossAmount > 0 && !pnlLossNotes) {
      res.status(400).json({ error: 'Please enter a loss note / reason when recording a P&L loss.' });
      return;
    }

    // 4. Create Order
    const orderNumber = `ORD-${Date.now().toString().slice(-6)}-${crypto.randomInt(100, 999)}`;
    const orderId = `ord_${crypto.randomUUID()}`;

    const deliveryAddressObj = {
      fullName: customerName,
      mobileNumber: customerPhone,
      email: customerEmail || customer.email || '',
      deliveryAddress,
      city,
      state,
      pincode,
    };

    const customerSnapshot = {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
    };

    const manualFulfillmentSource = body.fulfillmentSource
      ? normalizeInventoryType(body.fulfillmentSource, 'SURAT')
      : 'SURAT';

    const createdOrder = await db.models.Order.create({
      id: orderId,
      orderNumber,
      customerId: customer.id,
      orderType: 'standard',
      fulfillmentSource: manualFulfillmentSource,
      shippingCity: city,
      appliedProfitMargin: manualCityMargin,
      status: 'confirmed',
      orderSource,
      paymentMethod,
      paymentStatus,
      paymentReference: paymentReference || null,
      paymentScreenshotUrl: paymentScreenshotUrl || null,
      subtotal,
      discountAmount,
      couponCode: body.couponCode ? String(body.couponCode).trim() : null,
      shippingCharge,
      taxAmount: 0,
      totalAmount,
      pnlLossAmount,
      pnlLossNotes: pnlLossAmount > 0 ? pnlLossNotes : '',
      costOfGoods: totalCostOfGoods,
      deliveryAddress: deliveryAddressObj,
      customerSnapshot,
      instructions,
      internalNotes: internalNotes || `Manual order placed via ${orderSource.toUpperCase()} (logged by admin ${req.user!.email}).`,
      estimatedDeliveryEstimate: '2-4 Business Days',
      confirmedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    // 5. Create OrderItems & Deduct Stock strictly from matching fulfillmentSource pool
    for (const ri of resolvedItems) {
      await db.models.OrderItem.create({
        id: `oi_${crypto.randomUUID()}`,
        orderId,
        productId: ri.productId,
        variantId: ri.variantId,
        weightLabel: ri.weightLabel,
        productName: ri.productName,
        productImage: ri.productImage,
        category: ri.category,
        unit: ri.unit,
        purchasePrice: ri.purchasePrice,
        unitPrice: ri.unitPrice,
        quantity: ri.quantity,
        stockQuantity: ri.stockQuantity,
        subtotal: ri.subtotal,
        allocationStatus: 'ALLOCATED',
        allocatedQuantity: ri.quantity,
      });

      const deductAmt = ri.stockQuantity !== null ? ri.stockQuantity : ri.quantity;
      if (manualFulfillmentSource === 'NON_SURAT') {
        await adjustNonSuratStockAtomic(db, {
          productId: ri.productId,
          movementType: 'stock_out',
          quantity: deductAmt,
          unitCost: ri.purchasePrice,
          reason: `Manual Non-Surat Order #${orderNumber} (${orderSource.toUpperCase()})`,
          performedBy: req.user!.email,
          adminId: req.user!.id,
          transactionType: 'ORDER_DEDUCTION',
        });
        continue;
      }

      const newStock = Math.max(0, Number((ri.currentStock - deductAmt).toFixed(2)));
      await db.models.Product.updateOne(
        { id: ri.productId },
        { $set: { stock: newStock, inStock: newStock > 0, updatedAt: now } }
      );

      if (ri.variantId && ri.variantStockRemaining !== null) {
        await db.models.ProductVariant.updateOne(
          { id: ri.variantId },
          { $set: { stock: ri.variantStockRemaining, updatedAt: now } }
        );
      }

      await syncInventoryRecord(db, ri.productId);

      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: ri.productId,
        inventoryType: 'SURAT',
        variantId: ri.variantId,
        movementType: 'sale',
        transactionType: 'ORDER_DEDUCTION',
        quantity: deductAmt,
        quantityChanged: -deductAmt,
        previousStock: ri.currentStock,
        updatedStock: newStock,
        previousAvailableQuantity: ri.currentStock,
        newAvailableQuantity: newStock,
        unitCost: ri.purchasePrice,
        relatedOrderId: orderNumber,
        reason: `Manual Order #${orderNumber} (${orderSource.toUpperCase()})`,
        performedBy: req.user!.email,
        adminId: req.user!.id,
        adminName: req.user!.email,
        timestamp: now,
      });
    }

    // 6. Create Initial Status History
    await db.models.OrderStatusHistory.create({
      id: `osh_${crypto.randomUUID()}`,
      orderId,
      previousStatus: null,
      newStatus: 'confirmed',
      notes: `Manual order created and confirmed via ${orderSource.toUpperCase()}.`,
      updatedBy: req.user!.email,
      timestamp: now,
    });

    // 7. Update Customer Metrics
    await db.models.Customer.updateOne(
      { id: customer.id },
      {
        $inc: { totalOrders: 1, totalSpent: totalAmount },
        $set: { lastOrderDate: now, updatedAt: now },
      }
    );

    // 8. Audit Log
    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'manual_order_created',
      entityType: 'order',
      entityId: orderNumber,
      details: {
        orderNumber,
        orderSource,
        paymentMethod,
        paymentStatus,
        paymentReference,
        hasScreenshot: Boolean(paymentScreenshotUrl),
        totalAmount,
        itemCount: resolvedItems.length,
      },
      ipAddress: req.ip || '',
    });

    let paymentReminderSent = false;
    let paymentReminderRecipient = '';
    if (Boolean(body.sendPaymentEmail) && paymentStatus !== 'paid') {
      const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
      const reminderResult = await sendOrderPaymentReminder(createdOrder, origin, req.user);
      if (reminderResult.sent) {
        paymentReminderSent = true;
        paymentReminderRecipient = reminderResult.recipient || '';
      }
    }

    const hydrated = (await hydrateOrder(db, createdOrder.toObject ? createdOrder.toObject() : createdOrder)) as any;

    res.status(201).json({
      ok: true,
      message: paymentReminderSent
        ? `Manual order #${orderNumber} created! Payment request email sent to ${paymentReminderRecipient}.`
        : `Manual order #${orderNumber} created successfully.`,
      order: hydrated,
      paymentReminderSent,
      invoiceUrl: `/api/admin/orders/${encodeURIComponent(orderNumber)}/invoice.pdf`,
    });
  });

  router.put('/orders/:orderNumber/payment-proof', requirePermission('orders'), async (req, res) => {
    const orderNumber = req.params.orderNumber;
    const { paymentScreenshotUrl, paymentReference } = req.body || {};
    if (!paymentScreenshotUrl && !paymentReference) {
      res.status(400).json({ error: 'Please provide payment screenshot URL or reference.' });
      return;
    }
    const order = await db.models.Order.findOne({ orderNumber });
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const updateData: Record<string, any> = { updatedAt: new Date().toISOString() };
    if (typeof paymentScreenshotUrl === 'string') updateData.paymentScreenshotUrl = paymentScreenshotUrl.trim();
    if (typeof paymentReference === 'string') updateData.paymentReference = paymentReference.trim();

    await db.models.Order.updateOne({ orderNumber }, { $set: updateData });
    const updated = await db.models.Order.findOne({ orderNumber }).lean();
    const hydrated = await hydrateOrder(db, updated!);

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'order_payment_proof_updated',
      entityType: 'order',
      entityId: orderNumber,
      details: updateData,
      ipAddress: req.ip || '',
    });

    res.json({
      ok: true,
      message: 'Payment screenshot attached to order successfully.',
      order: hydrated,
    });
  });

  async function handleEditOrderBill(req: Request, res: Response) {
    const orderNumber = req.params.orderNumber;
    let body = req.body || {};
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }

    const order = await db.models.Order.findOne({
      $or: [{ orderNumber }, { id: orderNumber }],
    });
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.status === 'cancelled' || order.status === 'returned') {
      res.status(400).json({ error: `Cannot edit a ${order.status} order because its inventory has already been restored.` });
      return;
    }

    const now = new Date().toISOString();
    const existingAddrObj =
      order.deliveryAddress && typeof order.deliveryAddress === 'object'
        ? (order.deliveryAddress as Record<string, any>)
        : {};
    const existingCustObj =
      order.customerSnapshot && typeof order.customerSnapshot === 'object'
        ? (order.customerSnapshot as Record<string, any>)
        : {};

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const customerEmail = typeof body.customerEmail === 'string' && body.customerEmail.trim()
      ? normalizeEmail(body.customerEmail.trim())
      : '';
    const fallbackAddressLine =
      String(existingAddrObj.deliveryAddress || '').trim() ||
      [existingAddrObj.houseFlat, existingAddrObj.streetArea].filter(Boolean).map(String).join(', ').trim();
    const deliveryAddress =
      typeof body.deliveryAddress === 'string' && body.deliveryAddress.trim()
        ? body.deliveryAddress.trim()
        : fallbackAddressLine;
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const state = typeof body.state === 'string' ? body.state.trim() : '';
    const pincode = typeof body.pincode === 'string' ? body.pincode.trim() : '';
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!customerName || !customerPhone || !deliveryAddress || !city || !state || !pincode) {
      res.status(400).json({ error: 'Customer name, phone, and complete delivery address are required.' });
      return;
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'At least one catalog product is required.' });
      return;
    }

    const rawLossAmt = body.pnlLossAmount !== undefined && body.pnlLossAmount !== null && body.pnlLossAmount !== ''
      ? Number(body.pnlLossAmount)
      : 0;
    if (!Number.isFinite(rawLossAmt) || rawLossAmt < 0) {
      res.status(400).json({ error: 'Loss amount for P&L must be a non-negative number.' });
      return;
    }
    const pnlLossAmount = Math.round(rawLossAmt * 100) / 100;
    const pnlLossNotes = typeof body.pnlLossNotes === 'string' ? body.pnlLossNotes.trim().slice(0, 500) : '';
    if (pnlLossAmount > 0 && !pnlLossNotes) {
      res.status(400).json({ error: 'Please enter a loss note / reason when recording a P&L loss.' });
      return;
    }

    const orderSourceNorm = String((order as any).orderSource || 'online').toLowerCase();
    const isManualSource = ['whatsapp', 'phone', 'direct', 'instagram', 'manual'].includes(orderSourceNorm);
    const orderFulfillmentSource = (
      (order as any).fulfillmentSource || resolveServerFulfillmentSource(city || (order as any).shippingCity)
    ) as 'SURAT' | 'NON_SURAT';
    const orderMargin = Number((order as any).appliedProfitMargin ?? (orderFulfillmentSource === 'NON_SURAT' ? 40 : 25));

    const previousTotal = Number(order.totalAmount || 0);
    // 1. Snapshot existing OrderItems for delta calculation before mutating any inventory
    const existingItems = await db.models.OrderItem.find({ orderId: order.id }).lean();
    const previousItemsSummary = existingItems.map(ei => ({
      productId: String(ei.productId),
      productName: String(ei.productName || ei.productId),
      weightLabel: ei.weightLabel || null,
      unit: String(ei.unit || 'kg'),
      quantity: Number(ei.quantity || 1),
      unitPrice: Number(ei.unitPrice || 0),
      subtotal: Number(ei.subtotal || 0),
    }));
    const restoredQtyByProduct = new Map<string, number>();
    const existingProductMeta = new Map<string, { name: string; unitCost: number }>();
    for (const ei of existingItems) {
      if ((ei as any).allocationStatus === 'PENDING_PROCUREMENT') {
        continue;
      }
      const pid = String(ei.productId);
      const qtyToRestore = ei.stockQuantity !== null && ei.stockQuantity !== undefined
        ? Number(ei.stockQuantity)
        : Number(ei.quantity || 1);
      restoredQtyByProduct.set(pid, Number(((restoredQtyByProduct.get(pid) || 0) + qtyToRestore).toFixed(3)));
      if (!existingProductMeta.has(pid)) {
        existingProductMeta.set(pid, {
          name: String(ei.productName || pid),
          unitCost: Number(ei.purchasePrice || 0),
        });
      }
    }

    // 2. Pre-resolve & validate all new items BEFORE changing stock or deleting items
    const resolvedItems: any[] = [];
    const neededQtyByProduct = new Map<string, number>();
    const productCache = new Map<string, any>();
    let totalCostOfGoods = 0;

    for (const rawItem of rawItems) {
      const prodId = String(rawItem.productId || '').trim();
      const qty = Math.max(0.1, Number(rawItem.quantity || 1));
      if (!prodId) continue;

      let product = productCache.get(prodId);
      if (!product) {
        product = await db.models.Product.findOne({ id: prodId }).lean();
        if (!product) {
          res.status(400).json({ error: `Product '${prodId}' not found in catalog.` });
          return;
        }
        productCache.set(prodId, product);
      }

      const prodWeightGrams = parseWeightGrams(product.weightLabel || (product.unit === 'gram' ? '1g' : '1kg')) || (product.unit === 'gram' ? 1 : 1000);
      const hasCustomEditPrice = typeof rawItem.unitPrice === 'number' && rawItem.unitPrice >= 0;
      let variantId: string | null = null;
      let weightLabel: string | null = rawItem.weightLabel || null;
      let unitPrice = hasCustomEditPrice
        ? Number(rawItem.unitPrice)
        : resolveTierSellingPrice({
            storedSellingPrice: product.price,
            storedSuratPrice: (product as any).suratPrice ?? null,
            baseCost: getProductBaseCost(product as any),
            marginPercent: orderMargin,
            weightInGrams: prodWeightGrams,
          });
      let purchasePrice = Number(product.purchasePrice || 0);

      if (rawItem.variantId) {
        const variant = await db.models.ProductVariant.findOne({ id: rawItem.variantId, productId: prodId }).lean();
        if (variant) {
          variantId = variant.id;
          weightLabel = variant.weightLabel;
          const varWeightGrams = parseWeightGrams(variant.weightLabel) || 1000;
          if (variant.purchasePrice) purchasePrice = Number(variant.purchasePrice);
          if (!hasCustomEditPrice) {
            const vCost = getVariantBaseCost(variant as any) || Number(((getProductBaseCost(product as any) / prodWeightGrams) * varWeightGrams).toFixed(2));
            unitPrice = resolveTierSellingPrice({
              storedSellingPrice: variant.sellingPrice || product.price,
              storedSuratPrice: (variant as any).suratPrice ?? null,
              baseCost: vCost,
              marginPercent: orderMargin,
              weightInGrams: varWeightGrams,
            });
          }
        }
      }

      const baseUnitsToDeduct = Number(
        (weightLabel
          ? getVariantStockUnits(weightLabel, (product.unit as any) || 'kg') * qty
          : qty
        ).toFixed(3)
      );

      const packRatio = (!variantId && weightLabel)
        ? (qty > 0 ? baseUnitsToDeduct / qty : 1)
        : 1;
      const effectivePurchaseCost = Number((purchasePrice * packRatio).toFixed(2));
      const itemSubtotal = Math.round(unitPrice * qty);
      const itemCost = Math.round(effectivePurchaseCost * qty);
      totalCostOfGoods += itemCost;

      neededQtyByProduct.set(
        prodId,
        Number(((neededQtyByProduct.get(prodId) || 0) + baseUnitsToDeduct).toFixed(3))
      );

      resolvedItems.push({
        productId: product.id,
        variantId,
        weightLabel,
        productName: product.name,
        productImage: product.image || '/assets/products/akhrot.jpg',
        category: product.category || 'nuts',
        unit: product.unit || 'kg',
        purchasePrice: effectivePurchaseCost,
        baseCostPrice: effectivePurchaseCost,
        appliedProfitMargin: Number(rawItem.appliedProfitMargin ?? orderMargin),
        unitPrice,
        quantity: qty,
        stockQuantity: baseUnitsToDeduct,
        subtotal: itemSubtotal,
        currentStock: Number(product.stock || 0),
      });
    }

    if (resolvedItems.length === 0) {
      res.status(400).json({ error: 'At least one valid catalog product is required.' });
      return;
    }

    // 3. Pre-validate net stock availability for added/replaced/increased items
    const allProductIds = new Set<string>([...restoredQtyByProduct.keys(), ...neededQtyByProduct.keys()]);
    const netStockDeltas: Array<{ productId: string; productName: string; unit: string; delta: number; unitCost: number; minAlert: number }> = [];

    for (const pid of allProductIds) {
      const restored = restoredQtyByProduct.get(pid) || 0;
      const needed = neededQtyByProduct.get(pid) || 0;
      const delta = Number((restored - needed).toFixed(3)); // + => return to stock, - => deduct extra stock
      const prod = productCache.get(pid) || (await db.models.Product.findOne({ id: pid }).lean());
      const prodName = prod?.name || existingProductMeta.get(pid)?.name || pid;
      const prodUnit = prod?.unit || 'kg';
      const unitCost = Number(prod?.purchasePrice ?? existingProductMeta.get(pid)?.unitCost ?? 0);
      const minAlert = Number(prod?.minStockAlert ?? 5);

      if (delta < 0) {
        const extraNeeded = Math.abs(delta);
        if (orderFulfillmentSource === 'NON_SURAT') {
          const nsInv = await ensureNonSuratInventoryRecord(db, pid);
          if (!isManualSource) {
            if (!nsInv || nsInv.isEnabled === false || nsInv.availabilityMode === 'UNAVAILABLE') {
              res.status(400).json({ error: `"${prodName}" is unavailable for Non-Surat fulfillment.` });
              return;
            }
            if (nsInv.availabilityMode === 'READY_STOCK' && Number(nsInv.availableQuantity ?? 0) < extraNeeded) {
              res.status(400).json({
                error: `Insufficient Non-Surat ready stock for "${prodName}". Only ${Number(nsInv.availableQuantity ?? 0)} ${prodUnit} available (additional needed: ${extraNeeded} ${prodUnit}).`,
              });
              return;
            }
          }
        } else if (!isManualSource) {
          const currentStock = Number(prod?.stock || 0);
          if (currentStock < extraNeeded) {
            res.status(400).json({
              error: `Insufficient stock for "${prodName}". Only ${currentStock} ${prodUnit} available (additional needed: ${extraNeeded} ${prodUnit}).`,
            });
            return;
          }
        }
      }

      if (delta !== 0) {
        netStockDeltas.push({ productId: pid, productName: prodName, unit: prodUnit, delta, unitCost, minAlert });
      }
    }

    // 4. Replace OrderItems & apply parallel net Inventory adjustments in matching pool
    await db.models.OrderItem.deleteMany({ orderId: order.id });
    for (const ri of resolvedItems) {
      await db.models.OrderItem.create({
        id: `oi_${crypto.randomUUID()}`,
        orderId: order.id,
        productId: ri.productId,
        variantId: ri.variantId,
        weightLabel: ri.weightLabel,
        productName: ri.productName,
        productImage: ri.productImage,
        category: ri.category,
        unit: ri.unit,
        purchasePrice: ri.purchasePrice,
        baseCostPrice: ri.baseCostPrice,
        appliedProfitMargin: ri.appliedProfitMargin,
        unitPrice: ri.unitPrice,
        quantity: ri.quantity,
        stockQuantity: ri.stockQuantity,
        subtotal: ri.subtotal,
        allocationStatus: 'ALLOCATED',
        allocatedQuantity: ri.quantity,
      });
    }

    const stockAdjustments: Array<{ productId: string; productName: string; delta: number; unit: string; inventoryType: string }> = [];
    for (const chg of netStockDeltas) {
      if (orderFulfillmentSource === 'NON_SURAT') {
        if (chg.delta > 0) {
          await restoreNonSuratStockAtomic(db, {
            productId: chg.productId,
            quantity: chg.delta,
            transactionType: 'STOCK_RELEASED',
            movementType: 'order_return',
            unitCost: chg.unitCost,
            relatedOrderId: orderNumber,
            reason: `Order #${orderNumber} bill modified (+${chg.delta} ${chg.unit} restored)`,
            actorId: req.user?.id || null,
            performedBy: req.user?.email || 'admin',
            now,
          });
        } else {
          const deductAmt = Math.abs(chg.delta);
          const nsInv = await ensureNonSuratInventoryRecord(db, chg.productId);
          if (!isManualSource && nsInv?.availabilityMode === 'READY_STOCK') {
            await deductNonSuratStockAtomic(db, {
              productId: chg.productId,
              quantity: deductAmt,
              unitCost: chg.unitCost,
              relatedOrderId: orderNumber,
              reason: `Order #${orderNumber} bill modified (-${deductAmt} ${chg.unit} deducted)`,
              actorId: req.user?.id || null,
              performedBy: req.user?.email || 'admin',
              now,
            });
          } else {
            await adjustNonSuratStockAtomic(db, {
              productId: chg.productId,
              movementType: 'stock_out',
              quantity: deductAmt,
              unitCost: chg.unitCost,
              relatedOrderId: orderNumber,
              reason: `Order #${orderNumber} bill modified (-${deductAmt} ${chg.unit})`,
              performedBy: req.user?.email || 'admin',
              adminId: req.user?.id || 'admin',
              transactionType: 'ORDER_DEDUCTION',
            });
          }
        }
        stockAdjustments.push({
          productId: chg.productId,
          productName: chg.productName,
          delta: chg.delta,
          unit: chg.unit,
          inventoryType: 'NON_SURAT',
        });
        continue;
      }

      // SURAT pool: update Product.stock, variants, Inventory valuation & InventoryTransaction audit trail
      const prodDoc = await db.models.Product.findOne({ id: chg.productId }).lean();
      if (!prodDoc) continue;
      const prevStock = Number(prodDoc.stock || 0);
      const nextStock =
        chg.delta > 0
          ? Number((prevStock + chg.delta).toFixed(3))
          : Math.max(0, Number((prevStock - Math.abs(chg.delta)).toFixed(3)));

      await db.models.Product.updateOne(
        { id: chg.productId },
        { $set: { stock: nextStock, inStock: nextStock > 0, updatedAt: now } }
      );
      await syncProductVariantsStock(db, chg.productId, nextStock, (prodDoc.unit as any) || 'kg', now);
      await syncInventoryRecord(db, chg.productId);

      if (nextStock > chg.minAlert) {
        await clearResolvedStockAlerts(db, chg.productId, nextStock, chg.minAlert);
      } else {
        await emitStockAlertIfNeeded(
          db,
          { id: chg.productId, name: chg.productName, unit: chg.unit, stock: nextStock, minStockAlert: chg.minAlert },
          `order #${orderNumber} edit`
        );
      }

      await db.models.InventoryTransaction.create({
        id: `invtx_${crypto.randomUUID()}`,
        productId: chg.productId,
        inventoryType: 'SURAT',
        movementType: chg.delta > 0 ? 'order_return' : 'order_deduct',
        transactionType: chg.delta > 0 ? 'ORDER_CANCELLATION' : 'ORDER_DEDUCTION',
        quantity: Math.abs(chg.delta),
        quantityChanged: chg.delta,
        previousStock: prevStock,
        updatedStock: nextStock,
        previousAvailableQuantity: prevStock,
        newAvailableQuantity: nextStock,
        unitCost: chg.unitCost,
        relatedOrderId: orderNumber,
        reason:
          chg.delta > 0
            ? `Order #${orderNumber} bill modified: restored ${chg.delta} ${chg.unit}`
            : `Order #${orderNumber} bill modified: deducted ${Math.abs(chg.delta)} ${chg.unit}`,
        performedBy: req.user?.email || 'admin',
        adminId: req.user?.id || 'admin',
        adminName: req.user?.name || req.user?.email || 'Admin',
        timestamp: now,
      });

      stockAdjustments.push({
        productId: chg.productId,
        productName: chg.productName,
        delta: chg.delta,
        unit: chg.unit,
        inventoryType: 'SURAT',
      });
    }

    if (stockAdjustments.length > 0) {
      invalidatePublicCache();
    }

    // 5. Compute totals
    const subtotal = resolvedItems.reduce((acc, it) => acc + it.subtotal, 0);
    const shippingCharge =
      typeof body.shippingCharge === 'number' && Number.isFinite(body.shippingCharge)
        ? Math.max(0, body.shippingCharge)
        : calculateOrderShippingCharge(resolvedItems, subtotal, { shippingCity: city });
    const discountAmount = Math.max(0, Math.min(subtotal, Number(body.discountAmount || 0)));
    const totalAmount = Math.max(0, subtotal - discountAmount + shippingCharge);

    const deliveryAddressObj = {
      ...existingAddrObj,
      fullName: customerName,
      mobileNumber: customerPhone,
      email: customerEmail || String(existingAddrObj.email || ''),
      deliveryAddress,
      city,
      state,
      pincode,
    };

    const customerSnapshot = {
      ...existingCustObj,
      id: order.customerId,
      name: customerName,
      phone: customerPhone,
      email: customerEmail || String(existingCustObj.email || ''),
    };

    const updateFields: Record<string, any> = {
      deliveryAddress: deliveryAddressObj,
      customerSnapshot,
      shippingCity: city,
      subtotal,
      discountAmount,
      shippingCharge,
      totalAmount,
      costOfGoods: totalCostOfGoods,
      billUpdatedAt: now,
      billUpdateNote: `Bill updated (${resolvedItems.length} item${resolvedItems.length === 1 ? '' : 's'} • Total ₹${totalAmount.toLocaleString('en-IN')})`,
      updatedAt: now,
    };

    if (body.pnlLossAmount !== undefined) {
      updateFields.pnlLossAmount = pnlLossAmount;
      updateFields.pnlLossNotes = pnlLossAmount > 0 ? pnlLossNotes : '';
    }

    if (body.paymentMethod && String(body.paymentMethod).toLowerCase() !== 'keep') {
      const pmRaw = String(body.paymentMethod).toLowerCase();
      if (pmRaw === 'cash') updateFields.paymentMethod = 'Cash';
      else if (pmRaw === 'card') updateFields.paymentMethod = 'Card';
      else if (pmRaw === 'upi') updateFields.paymentMethod = 'UPI';
      else if (pmRaw === 'cod') updateFields.paymentMethod = 'Concierge Invoice / COD';
      else if (pmRaw === 'razorpay') updateFields.paymentMethod = 'Razorpay';
    }
    if (body.paymentStatus && ['paid', 'pending', 'cod'].includes(body.paymentStatus)) {
      updateFields.paymentStatus = body.paymentStatus;
    }
    if (typeof body.paymentReference === 'string') {
      updateFields.paymentReference = body.paymentReference.trim();
    }
    if (typeof body.paymentScreenshotUrl === 'string') {
      updateFields.paymentScreenshotUrl = body.paymentScreenshotUrl.trim();
    }
    if (typeof body.internalNotes === 'string') {
      updateFields.internalNotes = body.internalNotes.trim();
    }

    await db.models.Order.updateOne({ id: order.id }, { $set: updateFields });
    const updatedOrder = await db.models.Order.findOne({ id: order.id }).lean();
    const hydrated = await hydrateOrder(db, updatedOrder!);

    if (order.customerId) {
      await db.models.CustomerNotification.create({
        id: `cn_${crypto.randomUUID()}`,
        customerId: order.customerId,
        type: 'order_bill_updated',
        title: `Order #${order.orderNumber} Bill Updated`,
        message: `Your order bill was updated (${resolvedItems.length} item${resolvedItems.length === 1 ? '' : 's'}, revised total ₹${totalAmount.toLocaleString('en-IN')}). View details in My Orders.`,
        relatedOrderId: order.orderNumber,
        isRead: false,
        createdAt: now,
      }).catch(() => {});
    }

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    let billUpdateEmailSent = false;
    let billUpdateRecipient = '';
    if (emailService && updatedOrder) {
      try {
        const billMailRes = await emailService.sendOrderBillModifiedEmail(updatedOrder as any, {
          previousTotal,
          previousItems: previousItemsSummary,
          originOverride: origin,
        });
        if (billMailRes && !billMailRes.skipped && billMailRes.sent) {
          billUpdateEmailSent = true;
          billUpdateRecipient = billMailRes.recipient || '';
        }
      } catch (err) {
        console.warn('[ADMIN ERP] Failed to dispatch bill modified email:', err);
      }
    }

    let paymentReminderSent = false;
    let paymentReminderRecipient = '';
    if (Boolean(body.sendPaymentEmail) && (updateFields.paymentStatus || order.paymentStatus) !== 'paid') {
      const reminderResult = await sendOrderPaymentReminder(updatedOrder, origin, req.user);
      if (reminderResult.sent) {
        paymentReminderSent = true;
        paymentReminderRecipient = reminderResult.recipient || '';
      }
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: isManualSource ? 'manual_order_edited' : 'order_bill_edited',
      entityType: 'order',
      entityId: order.orderNumber,
      details: {
        previousTotal,
        newTotal: totalAmount,
        itemsCount: resolvedItems.length,
        billUpdateEmailSent,
        paymentReminderSent,
        stockAdjustments,
      },
      ipAddress: req.ip || '',
    });

    res.json({
      ok: true,
      message: paymentReminderSent
        ? `Order #${order.orderNumber} updated! Payment request email sent to ${paymentReminderRecipient}.`
        : billUpdateEmailSent
        ? `Order #${order.orderNumber} bill & inventory updated! Automated email sent to ${billUpdateRecipient}.`
        : `Order #${order.orderNumber} bill & inventory updated successfully.`,
      order: hydrated,
      billUpdateEmailSent,
      billUpdateRecipient,
      paymentReminderSent,
      stockAdjustments,
    });
  }

  router.put('/orders/:orderNumber/manual-edit', requirePermission('orders'), handleEditOrderBill);
  router.put('/orders/:orderNumber/edit', requirePermission('orders'), handleEditOrderBill);

  async function sendOrderPaymentReminder(order: any, origin: string, user: any) {
    try {
      const mailData = await buildPaymentReminderEmail(order, origin);
      if (!mailData.customerEmail) {
        return { sent: false, error: 'No recipient email on file' };
      }
      const job = await queue.enqueue({
        recipient: mailData.customerEmail,
        customerId: order.customerId,
        emailType: 'admin_direct_message',
        relatedOrderId: order.id,
        subject: mailData.subject,
        html: mailData.html,
        text: mailData.text,
      });
      if (job.jobId) {
        await queue.processJobNow(job.jobId);
      }
      await db.models.Order.updateOne(
        { id: order.id },
        { $set: { lastPaymentReminderSentAt: new Date().toISOString() } }
      );
      await logAudit(db, {
        actorId: user?.id || 'admin',
        actorEmail: user?.email || 'admin@sethandsons.com',
        action: 'payment_reminder_sent',
        entityType: 'order',
        entityId: order.orderNumber,
        details: { recipient: mailData.customerEmail, amount: order.totalAmount, trigger: 'manual_order_flow' },
        ipAddress: '',
      });
      return { sent: true, recipient: mailData.customerEmail };
    } catch (err) {
      console.warn('[PAYMENT REMINDER] Failed to dispatch payment email:', err);
      return { sent: false, error: err instanceof Error ? err.message : 'Send failed' };
    }
  }

  // =============================================
  // 4B. UNPAID PAYMENT REQUEST REMINDERS & DIRECT PAYMENT INSTRUCTIONS
  // =============================================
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
    updatedAt?: string;
  }

  const DEFAULT_DIRECT_PAYMENT_INSTRUCTIONS: DirectPaymentInstructionsConfig = {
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

  async function getDirectPaymentInstructions(): Promise<DirectPaymentInstructionsConfig> {
    const row = await db.models.SiteSetting.findOne({ key: 'direct_payment_instructions' }).lean();
    if (row?.value && typeof row.value === 'object') {
      const v = row.value as Record<string, any>;
      return {
        ...DEFAULT_DIRECT_PAYMENT_INSTRUCTIONS,
        ...v,
        deleted: Boolean(v.deleted),
        enabled: v.deleted ? false : typeof v.enabled === 'boolean' ? v.enabled : true,
      };
    }
    return { ...DEFAULT_DIRECT_PAYMENT_INSTRUCTIONS };
  }

  function mergePaymentInstructions(
    base: DirectPaymentInstructionsConfig,
    override?: Partial<DirectPaymentInstructionsConfig> | null
  ): DirectPaymentInstructionsConfig {
    if (!override || typeof override !== 'object') return base;
    const deleted = typeof override.deleted === 'boolean' ? override.deleted : base.deleted;
    const enabled = deleted
      ? false
      : typeof override.enabled === 'boolean'
        ? override.enabled
        : base.enabled;
    return {
      ...base,
      ...override,
      deleted,
      enabled,
    };
  }

  async function resolveOrderCustomer(order: any): Promise<{ key: string; email: string; name: string }> {
    const cSnap = (order.customerSnapshot as any) || {};
    const dAddr = (order.deliveryAddress as any) || {};
    let customerEmail = normalizeEmail(cSnap.email || dAddr.email || '');
    let customerName = String(cSnap.name || dAddr.fullName || '').trim();

    if ((!customerEmail || !customerName) && order.customerId) {
      const cust = await db.models.Customer.findOne({ id: order.customerId }).lean();
      if (cust) {
        if (!customerEmail && cust.email) customerEmail = normalizeEmail(cust.email);
        if (!customerName && cust.name) customerName = String(cust.name).trim();
      }
    }

    const key = customerEmail
      ? `email:${customerEmail}`
      : order.customerId
        ? `id:${String(order.customerId)}`
        : `order:${String(order.orderNumber)}`;

    return {
      key,
      email: customerEmail,
      name: customerName || 'Valued Patron',
    };
  }

  function renderDirectPaymentBlock(
    cfg: DirectPaymentInstructionsConfig,
    totalStr: string
  ): { html: string; text: string } {
    if (!cfg.enabled || cfg.deleted) {
      return { html: '', text: '' };
    }

    const heading = (cfg.heading || '').trim() || 'Direct Payment Instructions';
    const introResolved = (cfg.introTemplate || 'To settle your invoice balance of {amount}, please complete payment via UPI:')
      .replace(/\{amount\}/gi, totalStr);
    const methodLabel = (cfg.methodLabel || '').trim();
    const upiId = (cfg.upiId || '').trim();
    const beneficiary = (cfg.beneficiary || '').trim();
    const footerNote = (cfg.footerNote || '').trim();
    const extraDetails = (cfg.extraDetails || '').trim();

    const html = `
      <!-- Direct Payment Modes -->
      <div style="margin:24px 0;padding:20px;background-color:#FAF8F5;border:1px solid #D9C48C;border-radius:12px;">
        <div style="font-size:12px;font-weight:bold;color:#064e3b;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">
          ${escapeHtml(heading)}
        </div>
        ${
          introResolved
            ? `<div style="font-size:13px;line-height:20px;color:#27332D;margin-bottom:12px;">${escapeHtml(introResolved).replace(escapeHtml(totalStr), `<strong>${escapeHtml(totalStr)}</strong>`)}</div>`
            : ''
        }
        ${
          methodLabel || upiId || beneficiary
            ? `<div style="padding:12px 16px;background-color:#ffffff;border:1px solid #E9E4D9;border-radius:8px;margin-bottom:12px;">
                ${methodLabel ? `<div style="font-size:11px;color:#888B83;text-transform:uppercase;letter-spacing:0.5px;">${escapeHtml(methodLabel)}</div>` : ''}
                ${upiId ? `<div style="font-family:monospace;font-size:16px;font-weight:bold;color:#064e3b;margin:4px 0;">${escapeHtml(upiId)}</div>` : ''}
                ${beneficiary ? `<div style="font-size:11px;color:#5C6058;">Beneficiary: ${escapeHtml(beneficiary)}</div>` : ''}
              </div>`
            : ''
        }
        ${
          extraDetails
            ? `<div style="font-size:12px;color:#183D32;background-color:#ffffff;padding:10px 12px;border-left:3px solid #C8A96B;border-radius:4px;margin-bottom:12px;line-height:18px;">${escapeHtml(extraDetails).replace(/\n/g, '<br/>')}</div>`
            : ''
        }
        ${
          footerNote
            ? `<div style="font-size:12px;color:#5C6058;line-height:18px;">${escapeHtml(footerNote).replace(/\n/g, '<br/>')}</div>`
            : ''
        }
      </div>
    `;

    const textParts = [
      `${heading.toUpperCase()}:`,
      introResolved,
      upiId ? `${methodLabel ? `${methodLabel}: ` : ''}${upiId}` : '',
      beneficiary ? `Beneficiary: ${beneficiary}` : '',
      extraDetails,
      footerNote,
    ].filter(Boolean);

    return {
      html,
      text: `\n${textParts.join('\n')}\n`,
    };
  }

  async function buildConsolidatedPaymentReminderEmail(
    ordersInput: any | any[],
    _baseUrl: string,
    overrideInstructions?: Partial<DirectPaymentInstructionsConfig> | null
  ) {
    const orders = (Array.isArray(ordersInput) ? ordersInput : [ordersInput]).filter(Boolean);
    const primaryOrder = orders[0];
    const isConsolidated = orders.length > 1;
    const customer = await resolveOrderCustomer(primaryOrder);

    const orderIds = orders.map(o => o.id);
    const allItems = await db.models.OrderItem.find({ orderId: { $in: orderIds } }).lean();
    const itemsByOrderId = new Map<string, any[]>();
    for (const it of allItems) {
      const key = String(it.orderId);
      const list = itemsByOrderId.get(key) || [];
      list.push(it);
      itemsByOrderId.set(key, list);
    }

    const savedInstructions = await getDirectPaymentInstructions();
    const effectiveInstructions = mergePaymentInstructions(savedInstructions, overrideInstructions);
    const brandLogoUrl = await getBrandLogoUrl();

    const grandTotalAmount = orders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
    const totalStr = `₹${Math.round(grandTotalAmount).toLocaleString('en-IN')}`;
    const orderNumbers = orders.map(o => String(o.orderNumber));

    let totalItemsCount = 0;
    const textOrderBlocks: string[] = [];

    const ordersHtml = orders
      .map(ord => {
        const ordNum = String(ord.orderNumber);
        const ordItems = itemsByOrderId.get(String(ord.id)) || [];
        totalItemsCount += ordItems.length;

        const formattedOrdDate = new Date(ord.createdAt).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });

        const ordTotalStr = `₹${Math.round(Number(ord.totalAmount || 0)).toLocaleString('en-IN')}`;
        const ordSubtotalStr = `₹${Math.round(Number(ord.subtotal || ord.totalAmount || 0)).toLocaleString('en-IN')}`;
        const ordShippingStr =
          Number(ord.shippingCharge || 0) > 0
            ? `₹${Math.round(Number(ord.shippingCharge)).toLocaleString('en-IN')}`
            : 'FREE';
        const ordDiscountStr =
          Number(ord.discountAmount || 0) > 0
            ? `₹${Math.round(Number(ord.discountAmount)).toLocaleString('en-IN')}`
            : '';

        const itemsRowsHtml = ordItems
          .map(it => {
            const unitPriceStr = `₹${Math.round(Number(it.unitPrice || 0)).toLocaleString('en-IN')}`;
            const subtotalItemStr = `₹${Math.round(Number(it.subtotal || 0)).toLocaleString('en-IN')}`;
            const weightLabel = it.weightLabel || `${it.quantity} ${it.unit || 'unit'}`;
            return `
              <tr style="border-bottom:1px solid #E9E4D9;background-color:#ffffff;">
                <td style="padding:10px 12px;color:#183D32;vertical-align:middle;">
                  <div style="font-weight:600;color:#183D32;font-size:13px;">${escapeHtml(it.productName)}</div>
                  ${it.category ? `<div style="font-size:11px;color:#888B83;margin-top:2px;">Category: ${escapeHtml(it.category)}</div>` : ''}
                </td>
                <td style="padding:10px 12px;text-align:center;color:#4A5951;font-size:12px;vertical-align:middle;">
                  <span style="font-weight:700;color:#183D32;">Qty: ${Number(it.quantity || 1)}</span>
                  <span style="color:#5C6058;"> &bull; ${escapeHtml(weightLabel)}</span>
                  <div style="font-size:11px;color:#888B83;margin-top:2px;">(${Number(it.quantity || 1)} &times; ${unitPriceStr})</div>
                </td>
                <td style="padding:10px 12px;text-align:right;color:#183D32;font-weight:bold;font-size:13px;vertical-align:middle;">
                  ${subtotalItemStr}
                </td>
              </tr>
            `;
          })
          .join('');

        const textItems = ordItems
          .map(it => `  - ${it.productName} | Qty: ${it.quantity} (${it.weightLabel || it.unit || 'unit'}) | ₹${Math.round(Number(it.subtotal || 0))}`)
          .join('\n');
        textOrderBlocks.push(
          `Order #${ordNum} (${formattedOrdDate}) — Due: ${ordTotalStr}\n${textItems || '  - Standard order items'}`
        );

        return `
          <!-- Order Block #${escapeHtml(ordNum)} -->
          <div style="margin:18px 0;border:1px solid #D9C48C;border-radius:10px;overflow:hidden;">
            <div style="padding:12px 16px;background-color:#FDFBF7;border-bottom:1px solid #E9E4D9;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;">
                <tr>
                  <td style="vertical-align:middle;">
                    <div style="font-size:13px;font-weight:bold;color:#183D32;">
                      Order #${escapeHtml(ordNum)}
                    </div>
                    <div style="font-size:11px;color:#888B83;margin-top:2px;">
                      Placed: ${formattedOrdDate} &bull; ${ordItems.length} ${ordItems.length === 1 ? 'Item' : 'Items'}
                    </div>
                  </td>
                  <td style="vertical-align:middle;text-align:right;">
                    <span style="display:inline-block;padding:3px 9px;background-color:#FFF4E5;border:1px solid #FFE2B8;border-radius:20px;color:#B25E09;font-weight:bold;font-size:11px;">
                      ${escapeHtml(ord.paymentMethod || 'Invoice / COD')} (UNPAID)
                    </span>
                    <div style="font-size:14px;font-weight:bold;color:#064e3b;margin-top:4px;">
                      ${ordTotalStr}
                    </div>
                  </td>
                </tr>
              </table>
            </div>

            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;font-size:13px;">
              <thead>
                <tr style="background-color:#064e3b;color:#dfc471;text-align:left;">
                  <th style="padding:9px 12px;font-weight:600;font-size:11px;letter-spacing:0.5px;text-transform:uppercase;">Product Details</th>
                  <th style="padding:9px 12px;font-weight:600;font-size:11px;letter-spacing:0.5px;text-transform:uppercase;text-align:center;">Qty Purchased</th>
                  <th style="padding:9px 12px;font-weight:600;font-size:11px;letter-spacing:0.5px;text-transform:uppercase;text-align:right;">Subtotal</th>
                </tr>
              </thead>
              <tbody>
                ${itemsRowsHtml}
              </tbody>
              <tfoot>
                <tr style="background-color:#FAF8F5;border-top:1px solid #E9E4D9;">
                  <td colspan="2" style="padding:7px 12px;text-align:right;color:#5C6058;font-size:12px;">Subtotal:</td>
                  <td style="padding:7px 12px;text-align:right;color:#183D32;font-size:12px;font-weight:600;">${ordSubtotalStr}</td>
                </tr>
                ${
                  Number(ord.shippingCharge || 0) > 0
                    ? `<tr style="background-color:#FAF8F5;">
                        <td colspan="2" style="padding:4px 12px;text-align:right;color:#5C6058;font-size:12px;">Shipping &amp; Handling:</td>
                        <td style="padding:4px 12px;text-align:right;color:#183D32;font-size:12px;">+${ordShippingStr}</td>
                      </tr>`
                    : ''
                }
                ${
                  Number(ord.discountAmount || 0) > 0
                    ? `<tr style="background-color:#FAF8F5;">
                        <td colspan="2" style="padding:4px 12px;text-align:right;color:#2E7D32;font-size:12px;">Exclusive Privilege Discount:</td>
                        <td style="padding:4px 12px;text-align:right;color:#2E7D32;font-size:12px;">-${ordDiscountStr}</td>
                      </tr>`
                    : ''
                }
                <tr style="background-color:#F5EEDC;border-top:1px solid #C8A96B;">
                  <td colspan="2" style="padding:10px 12px;text-align:right;color:#183D32;font-weight:bold;font-size:12px;text-transform:uppercase;">Order Pending Amount:</td>
                  <td style="padding:10px 12px;text-align:right;color:#064e3b;font-weight:bold;font-size:14px;">${ordTotalStr}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      })
      .join('');

    const formattedPrimaryDate = new Date(primaryOrder.createdAt).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const summaryCardHtml = isConsolidated
      ? `
        <div style="margin:20px 0;padding:18px 20px;background-color:#F5EEDC;border:2px solid #C8A96B;border-radius:12px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;">
            <tr>
              <td style="vertical-align:middle;">
                <div style="font-size:11px;text-transform:uppercase;color:#8F6C2B;font-weight:bold;letter-spacing:1px;">
                  Consolidated Statement &bull; ${orders.length} Pending Orders
                </div>
                <div style="font-size:13px;color:#183D32;margin-top:4px;font-weight:600;">
                  Orders: ${orderNumbers.map(n => `#${escapeHtml(n)}`).join(', ')}
                </div>
              </td>
              <td style="vertical-align:middle;text-align:right;">
                <div style="font-size:11px;text-transform:uppercase;color:#8F6C2B;font-weight:bold;letter-spacing:1px;">
                  Total Outstanding Due
                </div>
                <div style="font-size:22px;font-weight:bold;color:#064e3b;margin-top:2px;">
                  ${totalStr}
                </div>
              </td>
            </tr>
          </table>
        </div>
      `
      : '';

    const grandTotalBannerHtml = isConsolidated
      ? `
        <div style="margin:20px 0;padding:16px 20px;background-color:#064e3b;border:2px solid #C8A96B;border-radius:12px;color:#ffffff;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;">
            <tr>
              <td style="vertical-align:middle;">
                <div style="font-size:11px;text-transform:uppercase;color:#dfc471;font-weight:bold;letter-spacing:1px;">
                  Combined Balance Across ${orders.length} Pending Orders
                </div>
                <div style="font-size:13px;color:#F8F6F0;margin-top:2px;">
                  ${totalItemsCount} total product line(s) awaiting settlement
                </div>
              </td>
              <td style="vertical-align:middle;text-align:right;">
                <div style="font-size:20px;font-weight:bold;color:#dfc471;">
                  ${totalStr}
                </div>
              </td>
            </tr>
          </table>
        </div>
      `
      : '';

    const directPaymentBlock = renderDirectPaymentBlock(effectiveInstructions, totalStr);

    const introParagraph = isConsolidated
      ? `This is a consolidated payment summary for your <strong>${orders.length} pending orders</strong> (${orderNumbers.map(n => `#${escapeHtml(n)}`).join(', ')}), with a combined outstanding balance of <strong>${totalStr}</strong>.`
      : `This is a courteous reminder regarding your recent harvest reservation <strong>#${escapeHtml(String(primaryOrder.orderNumber))}</strong> placed on <strong>${formattedPrimaryDate}</strong>, for which payment remains outstanding.`;

    const bodyHtml = `
      <div style="margin-bottom:20px;">
        <p style="margin:0 0 12px 0;font-size:16px;line-height:24px;color:#183D32;font-weight:600;">
          Namaste ${escapeHtml(customer.name)},
        </p>
        <p style="margin:0 0 16px 0;font-size:14px;line-height:24px;color:#27332D;">
          We hope you are savoring your selections from <strong>Seth And Sons DryFruits</strong>.
        </p>
        <p style="margin:0 0 20px 0;font-size:14px;line-height:24px;color:#27332D;">
          ${introParagraph}
        </p>
      </div>

      ${summaryCardHtml}
      ${ordersHtml}
      ${grandTotalBannerHtml}
      ${directPaymentBlock.html}
    `;

    const subject = isConsolidated
      ? `Payment Request: ${orders.length} Pending Orders (${totalStr} Outstanding) - Seth And Sons DryFruits`
      : `Payment Request: Order #${String(primaryOrder.orderNumber)} (${totalStr}) - Seth And Sons DryFruits`;

    const preheader = isConsolidated
      ? `Consolidated statement for ${orders.length} pending orders totaling ${totalStr}.`
      : `Kindly complete the outstanding balance of ${totalStr} for your harvest reservation #${String(primaryOrder.orderNumber)}.`;

    const html = wrapInBrandEmailLayout({
      brandLogoUrl,
      brandName: BRAND_CONFIG.name,
      supportEmail: BRAND_CONFIG.supportEmail,
      preheader,
      bodyHtml,
    });

    const text = `Namaste ${customer.name},\n\n${
      isConsolidated
        ? `This is a consolidated payment reminder for your ${orders.length} pending orders.`
        : `This is a payment reminder for your order #${String(primaryOrder.orderNumber)} placed on ${formattedPrimaryDate}.`
    }\n\n${textOrderBlocks.join('\n\n')}\n\nTOTAL OUTSTANDING AMOUNT DUE: ${totalStr}${directPaymentBlock.text}\nThank you for choosing Seth And Sons DryFruits.\nSupport: ${BRAND_CONFIG.supportEmail}`;

    return {
      customerKey: customer.key,
      customerName: customer.name,
      customerEmail: customer.email,
      subject,
      html,
      text,
      orderNumber: String(primaryOrder.orderNumber),
      orderNumbers,
      orderCount: orders.length,
      totalAmount: grandTotalAmount,
      totalStr,
      itemsCount: totalItemsCount,
      date: formattedPrimaryDate,
      directPaymentInstructionsUsed: effectiveInstructions,
    };
  }

  // Backward-compatible single-order wrapper
  async function buildPaymentReminderEmail(
    order: any,
    baseUrl: string,
    overrideInstructions?: Partial<DirectPaymentInstructionsConfig> | null
  ) {
    return buildConsolidatedPaymentReminderEmail([order], baseUrl, overrideInstructions);
  }

  router.get('/payment-instructions', requirePermission('orders'), async (_req, res) => {
    const instructions = await getDirectPaymentInstructions();
    res.json({ instructions });
  });

  router.put('/payment-instructions', requirePermission('orders'), async (req, res) => {
    const schema = z.object({
      enabled: z.boolean().optional().default(true),
      heading: z.string().trim().min(1).max(120).optional(),
      introTemplate: z.string().trim().max(400).optional(),
      methodLabel: z.string().trim().max(150).optional(),
      upiId: z.string().trim().max(120).optional(),
      beneficiary: z.string().trim().max(150).optional(),
      footerNote: z.string().trim().max(600).optional(),
      extraDetails: z.string().trim().max(600).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment instructions.' });
      return;
    }

    const current = await getDirectPaymentInstructions();
    const now = new Date().toISOString();
    const updated: DirectPaymentInstructionsConfig = {
      ...current,
      ...parsed.data,
      deleted: false,
      enabled: parsed.data.enabled,
      updatedAt: now,
    };

    await db.models.SiteSetting.updateOne(
      { key: 'direct_payment_instructions' },
      { $set: { value: updated, updatedAt: now } },
      { upsert: true }
    );

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'payment_instructions_updated',
      entityType: 'site_setting',
      entityId: 'direct_payment_instructions',
      details: { enabled: updated.enabled, upiId: updated.upiId },
      ipAddress: req.ip || '',
    });

    res.json({ ok: true, message: 'Direct Payment Instructions updated.', instructions: updated });
  });

  router.delete('/payment-instructions', requirePermission('orders'), async (req, res) => {
    const now = new Date().toISOString();
    const cleared: DirectPaymentInstructionsConfig = {
      enabled: false,
      deleted: true,
      heading: '',
      introTemplate: '',
      methodLabel: '',
      upiId: '',
      beneficiary: '',
      footerNote: '',
      extraDetails: '',
      updatedAt: now,
    };

    await db.models.SiteSetting.updateOne(
      { key: 'direct_payment_instructions' },
      { $set: { value: cleared, updatedAt: now } },
      { upsert: true }
    );

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'payment_instructions_deleted',
      entityType: 'site_setting',
      entityId: 'direct_payment_instructions',
      details: { deleted: true },
      ipAddress: req.ip || '',
    });

    res.json({ ok: true, message: 'Direct Payment Instructions deleted and hidden from customer emails.', instructions: cleared });
  });

  router.post('/orders/preview-payment-reminder', requirePermission('orders'), async (req, res) => {
    const rawOrderNumbers = Array.isArray(req.body?.orderNumbers)
      ? req.body.orderNumbers.map((x: any) => String(x).trim()).filter(Boolean)
      : [];
    const singleOrderNumber = String(req.body?.orderNumber || '').trim();
    const targetNumbers = rawOrderNumbers.length > 0 ? rawOrderNumbers : singleOrderNumber ? [singleOrderNumber] : [];

    if (targetNumbers.length === 0) {
      res.status(400).json({ error: 'orderNumber or orderNumbers is required.' });
      return;
    }

    const matchedOrders = await db.models.Order.find({
      $or: [{ orderNumber: { $in: targetNumbers } }, { id: { $in: targetNumbers } }],
    })
      .sort({ createdAt: -1 })
      .lean();

    if (matchedOrders.length === 0) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const override = req.body?.directPaymentInstructions || null;
    const preview = await buildConsolidatedPaymentReminderEmail(matchedOrders, origin, override);

    res.json({
      html: preview.html,
      subject: preview.subject,
      customerKey: preview.customerKey,
      customerName: preview.customerName,
      customerEmail: preview.customerEmail,
      totalAmount: preview.totalAmount,
      totalStr: preview.totalStr,
      orderNumber: preview.orderNumber,
      orderNumbers: preview.orderNumbers,
      orderCount: preview.orderCount,
      itemsCount: preview.itemsCount,
      date: preview.date,
      directPaymentInstructionsUsed: preview.directPaymentInstructionsUsed,
    });
  });

  router.post('/orders/send-payment-reminders', requirePermission('orders'), async (req, res) => {
    const rawOrderNumbers = req.body?.orderNumbers;
    const globalOverride = req.body?.directPaymentInstructions || null;
    const rawOverrides = req.body?.customerOverrides;
    const customerOverrideMap = new Map<string, Partial<DirectPaymentInstructionsConfig>>();
    if (Array.isArray(rawOverrides)) {
      for (const entry of rawOverrides) {
        if (entry && typeof entry === 'object' && entry.instructions && typeof entry.instructions === 'object') {
          if (typeof entry.customerKey === 'string' && entry.customerKey) {
            customerOverrideMap.set(entry.customerKey, entry.instructions);
          }
          if (typeof entry.customerEmail === 'string' && entry.customerEmail) {
            customerOverrideMap.set(`email:${normalizeEmail(entry.customerEmail)}`, entry.instructions);
          }
        }
      }
    } else if (rawOverrides && typeof rawOverrides === 'object') {
      for (const [k, v] of Object.entries(rawOverrides as Record<string, Partial<DirectPaymentInstructionsConfig>>)) {
        if (v && typeof v === 'object') customerOverrideMap.set(k, v);
      }
    }

    const query: Record<string, any> = {
      paymentStatus: { $in: ['pending', 'unpaid', 'cod'] },
      status: { $nin: ['cancelled', 'returned'] },
    };

    if (Array.isArray(rawOrderNumbers) && rawOrderNumbers.length > 0) {
      query.orderNumber = { $in: rawOrderNumbers.map(String) };
    }

    const eligibleOrders = await db.models.Order.find(query).sort({ createdAt: -1 }).lean();
    if (eligibleOrders.length === 0) {
      res.json({
        dispatchedCount: 0,
        customerCount: 0,
        orderCount: 0,
        totalEligible: 0,
        message: 'No eligible unpaid orders found.',
        results: [],
      });
      return;
    }

    // Group eligible unpaid orders by Customer (so multiple pending orders for one customer become ONE single email)
    const groupedMap = new Map<string, any[]>();
    for (const ord of eligibleOrders) {
      if (ord.paymentStatus === 'paid' || ord.paymentStatus === 'refunded') continue;
      const cust = await resolveOrderCustomer(ord);
      const list = groupedMap.get(cust.key) || [];
      list.push(ord);
      groupedMap.set(cust.key, list);
    }

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const results: Array<{
      customerKey: string;
      orderNumber: string;
      orderNumbers: string[];
      customerEmail: string;
      totalAmount: number;
      status: 'sent' | 'skipped' | 'failed';
      error?: string;
    }> = [];
    let dispatched = 0;
    let totalOrdersNotified = 0;

    for (const [customerKey, custOrders] of groupedMap.entries()) {
      const custOrderNumbers = custOrders.map(o => String(o.orderNumber));
      try {
        const firstCust = await resolveOrderCustomer(custOrders[0]);
        const custOverride =
          customerOverrideMap.get(customerKey) ||
          (firstCust.email ? customerOverrideMap.get(`email:${firstCust.email}`) : undefined) ||
          null;
        const effectiveOverride = custOverride
          ? { ...(globalOverride || {}), ...custOverride }
          : globalOverride;

        const mailData = await buildConsolidatedPaymentReminderEmail(custOrders, origin, effectiveOverride);
        if (!mailData.customerEmail) {
          results.push({
            customerKey,
            orderNumber: custOrderNumbers[0],
            orderNumbers: custOrderNumbers,
            customerEmail: '',
            totalAmount: mailData.totalAmount,
            status: 'skipped',
            error: 'No recipient email on record',
          });
          continue;
        }

        const job = await queue.enqueue({
          recipient: mailData.customerEmail,
          customerId: custOrders[0].customerId,
          emailType: 'admin_direct_message',
          relatedOrderId: custOrders[0].id,
          subject: mailData.subject,
          html: mailData.html,
          text: mailData.text,
        });

        if (job.jobId) {
          await queue.processJobNow(job.jobId);
        }

        const sentAt = new Date().toISOString();
        await db.models.Order.updateMany(
          { id: { $in: custOrders.map(o => o.id) } },
          { $set: { lastPaymentReminderSentAt: sentAt } }
        );

        await logAudit(db, {
          actorId: req.user?.id || 'admin',
          actorEmail: req.user?.email || 'admin@sethandsons.com',
          action: 'payment_reminder_sent',
          entityType: 'order',
          entityId: custOrderNumbers.join(','),
          details: {
            recipient: mailData.customerEmail,
            amount: mailData.totalAmount,
            orderNumbers: custOrderNumbers,
            consolidated: custOrders.length > 1,
            directPaymentVisible: mailData.directPaymentInstructionsUsed.enabled,
          },
          ipAddress: req.ip || '',
        });

        dispatched++;
        totalOrdersNotified += custOrders.length;
        results.push({
          customerKey,
          orderNumber: custOrderNumbers[0],
          orderNumbers: custOrderNumbers,
          customerEmail: mailData.customerEmail,
          totalAmount: mailData.totalAmount,
          status: 'sent',
        });
      } catch (err) {
        results.push({
          customerKey,
          orderNumber: custOrderNumbers[0],
          orderNumbers: custOrderNumbers,
          customerEmail: '',
          totalAmount: 0,
          status: 'failed',
          error: err instanceof Error ? err.message : 'Send failed',
        });
      }
    }

    res.json({
      dispatchedCount: dispatched,
      customerCount: dispatched,
      orderCount: totalOrdersNotified,
      totalEligible: eligibleOrders.length,
      message: `Dispatched ${dispatched} consolidated payment request email(s) covering ${totalOrdersNotified} pending order(s).`,
      results,
    });
  });

  router.post('/orders/:orderNumber/send-payment-reminder', requirePermission('orders'), async (req, res) => {
    const orderNumber = req.params.orderNumber;
    const order = await db.models.Order.findOne({
      $or: [{ orderNumber }, { id: orderNumber }],
    }).lean();

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
      res.status(400).json({ error: 'This order is already marked as paid or refunded.' });
      return;
    }

    if (order.status === 'cancelled' || order.status === 'returned') {
      res.status(400).json({ error: `Cannot send payment request for a ${order.status} order.` });
      return;
    }

    let targetOrders = [order];
    if (req.body?.includeAllPendingForCustomer) {
      const cust = await resolveOrderCustomer(order);
      const allPending = await db.models.Order.find({
        paymentStatus: { $in: ['pending', 'unpaid', 'cod'] },
        status: { $nin: ['cancelled', 'returned'] },
      })
        .sort({ createdAt: -1 })
        .lean();

      const matching: any[] = [];
      for (const candidate of allPending) {
        const candCust = await resolveOrderCustomer(candidate);
        if (candCust.key === cust.key) matching.push(candidate);
      }
      if (matching.length > 0) targetOrders = matching;
    }

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const override = req.body?.directPaymentInstructions || null;
    const mailData = await buildConsolidatedPaymentReminderEmail(targetOrders, origin, override);

    if (!mailData.customerEmail) {
      res.status(400).json({ error: 'No customer email address on file for this order.' });
      return;
    }

    const job = await queue.enqueue({
      recipient: mailData.customerEmail,
      customerId: order.customerId,
      emailType: 'admin_direct_message',
      relatedOrderId: order.id,
      subject: mailData.subject,
      html: mailData.html,
      text: mailData.text,
    });

    if (job.jobId) {
      await queue.processJobNow(job.jobId);
    }

    await db.models.Order.updateMany(
      { id: { $in: targetOrders.map(o => o.id) } },
      { $set: { lastPaymentReminderSentAt: new Date().toISOString() } }
    );

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'payment_reminder_sent',
      entityType: 'order',
      entityId: mailData.orderNumbers.join(','),
      details: {
        recipient: mailData.customerEmail,
        amount: mailData.totalAmount,
        consolidated: targetOrders.length > 1,
      },
      ipAddress: req.ip || '',
    });

    res.json({
      ok: true,
      message: `Payment request reminder sent directly to ${mailData.customerName} (${mailData.customerEmail})${
        targetOrders.length > 1 ? ` — consolidated ${targetOrders.length} orders (${mailData.totalStr})` : ''
      }.`,
      recipient: mailData.customerEmail,
      orderCount: targetOrders.length,
      totalAmount: mailData.totalAmount,
    });
  });

  // =============================================
  // 5. CUSTOMER MANAGEMENT
  // =============================================
  router.get('/customers', (req, res, next) => {
    if (req.user?.adminRole === 'super_admin' || req.user?.permissions?.includes('customers') || req.user?.permissions?.includes('orders')) {
      next();
    } else {
      res.status(403).json({ error: 'Access denied. Missing customers or orders permission.' });
    }
  }, async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const segment = typeof req.query.segment === 'string' ? req.query.segment : 'all';
    const customerType = typeof req.query.customerType === 'string' ? req.query.customerType : 'registered';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = req.query.limit ? Math.max(1, Math.min(100, Number(req.query.limit))) : 0;

    const custFilter: Record<string, any> = { role: 'customer' };
    if (customerType === 'registered') {
      custFilter.isOneTime = { $ne: true };
      custFilter.isNonLoggedIn = { $ne: true };
    } else if (customerType === 'one_time') {
      custFilter.isOneTime = true;
    } else if (customerType === 'non_logged_in') {
      custFilter.isNonLoggedIn = true;
    }

    const resolveCustomerGoogleCategory = (r: any): 'google_direct' | 'google_linked' | 'email_only' => {
      const hasGoogle = Boolean(
        (r.googleId && String(r.googleId).trim()) || String(r.source || '').toLowerCase() === 'google'
      );
      if (!hasGoogle) return 'email_only';
      const hasPassword = Boolean(r.passwordHash && String(r.passwordHash).trim());
      return hasPassword ? 'google_linked' : 'google_direct';
    };

    const [rows, orders, addresses] = await Promise.all([
      db.models.Customer.find(custFilter, { _id: 0 })
        .sort({ createdAt: -1 })
        .lean(),
      db.models.Order.find({}, { customerId: 1, status: 1, totalAmount: 1, createdAt: 1, shippingAddress: 1, _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.CustomerAddress.find({}, { _id: 0 }).sort({ isDefault: -1, updatedAt: -1 }).lean(),
    ]);

    const statsMap = new Map<string, { totalOrders: number; totalSpent: number; lastOrderAt: string | null }>();
    const addressMap = new Map<string, { addressLine: string; city: string; state: string; pincode: string }>();

    for (const o of orders) {
      const cur = statsMap.get(o.customerId) || { totalOrders: 0, totalSpent: 0, lastOrderAt: null };
      if (o.status !== 'cancelled') cur.totalOrders += 1;
      if (o.status !== 'cancelled' && o.status !== 'returned') cur.totalSpent += Number(o.totalAmount || 0);
      if (!cur.lastOrderAt || o.createdAt > cur.lastOrderAt) cur.lastOrderAt = o.createdAt;
      statsMap.set(o.customerId, cur);

      if (o.customerId && o.shippingAddress && !addressMap.has(o.customerId)) {
        addressMap.set(o.customerId, {
          addressLine: (o.shippingAddress as any).address || (o.shippingAddress as any).street || '',
          city: (o.shippingAddress as any).city || '',
          state: (o.shippingAddress as any).state || '',
          pincode: (o.shippingAddress as any).pincode || '',
        });
      }
    }

    for (const a of addresses) {
      if (a.customerId && (!addressMap.has(a.customerId) || a.isDefault)) {
        addressMap.set(a.customerId, {
          addressLine: a.addressLine || `${a.houseFlat || ''} ${a.streetArea || ''}`.trim(),
          city: a.city || '',
          state: a.state || '',
          pincode: a.pincode || '',
        });
      }
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
    const sixtyDaysAgo = new Date(Date.now() - 60 * 86400_000).toISOString();

    const filtered = rows
      .map(r => {
        const st = statsMap.get(r.id) || { totalOrders: 0, totalSpent: 0, lastOrderAt: null };
        const addr = addressMap.get(r.id) || null;
        const googleAuthCategory = resolveCustomerGoogleCategory(r);
        const signedUpWithGoogle = googleAuthCategory !== 'email_only';
        return {
          id: String(r.id),
          name: String(r.name),
          email: String(r.email),
          phone: String(r.phone || ''),
          profilePicture: r.profilePicture ? String(r.profilePicture) : null,
          tier: String(r.tier || ''),
          loyaltyPoints: Number(r.loyaltyPoints || 0),
          internalNotes: String(r.internalNotes || ''),
          createdAt: String(r.createdAt),
          daysSinceCreated: computeDaysSinceCreated(r.createdAt),
          lastOrderAt: st.lastOrderAt,
          emailVerified: Boolean(r.emailVerified),
          isActive: r.isActive === undefined ? true : Boolean(r.isActive),
          marketingConsent: Boolean(r.marketingConsent),
          isOneTime: Boolean(r.isOneTime),
          isNonLoggedIn: Boolean(r.isNonLoggedIn),
          source: String(r.source || 'web'),
          signedUpWithGoogle,
          googleAuthCategory,
          hasGoogleLinked: googleAuthCategory === 'google_linked',
          googleLinkedAt: r.googleLinkedAt ? String(r.googleLinkedAt) : null,
          authProvider:
            googleAuthCategory === 'google_linked'
              ? 'email_google_linked'
              : googleAuthCategory === 'google_direct'
              ? 'google'
              : r.isNonLoggedIn
              ? 'guest_checkout'
              : r.isOneTime
              ? String(r.source || 'manual')
              : 'email',
          totalOrders: st.totalOrders,
          totalSpent: st.totalSpent,
          address: addr,
        };
      })
      .filter(c => {
        if (segment === 'google' && !c.signedUpWithGoogle) return false;
        if (segment === 'google_direct' && c.googleAuthCategory !== 'google_direct') return false;
        if (segment === 'google_linked' && c.googleAuthCategory !== 'google_linked') return false;
        if (segment === 'non_google' && c.signedUpWithGoogle) return false;
        if (segment === 'new' && String(c.createdAt) < thirtyDaysAgo) return false;
        if (segment === 'no_orders' && c.totalOrders > 0) return false;
        if (segment === 'returning' && c.totalOrders < 2) return false;
        if (segment === 'frequent' && c.totalOrders < 2) return false;
        if (segment === 'unverified' && c.emailVerified) return false;
        if (segment === 'vip' && c.totalSpent < 10000 && c.totalOrders < 3) return false;
        if (segment === 'inactive') {
          const last = c.lastOrderAt ? String(c.lastOrderAt) : '';
          if (c.isActive && (!last || last >= sixtyDaysAgo)) return false;
        }
        if (search) {
          const hay = `${c.name} ${c.email} ${c.phone}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    const total = filtered.length;
    const sliced = limit > 0 ? filtered.slice((page - 1) * limit, page * limit) : filtered;

    res.json({
      customers: sliced,
      pagination: {
        page,
        limit: limit || total,
        total,
        totalPages: limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1,
      },
    });
  });

  router.get('/customers/stats', requirePermission('customers'), async (_req, res) => {
    const [customers, orders] = await Promise.all([
      db.models.Customer.find({ role: 'customer' }, { _id: 0 }).lean(),
      db.models.Order.find({}, { customerId: 1, status: 1, totalAmount: 1, createdAt: 1, _id: 0 }).lean(),
    ]);

    const orderStats = new Map<string, { totalOrders: number; totalSpent: number; lastOrderAt: string | null }>();
    for (const o of orders) {
      const cur = orderStats.get(o.customerId) || { totalOrders: 0, totalSpent: 0, lastOrderAt: null };
      if (o.status !== 'cancelled') cur.totalOrders += 1;
      if (o.status !== 'cancelled' && o.status !== 'returned') cur.totalSpent += Number(o.totalAmount || 0);
      if (!cur.lastOrderAt || o.createdAt > cur.lastOrderAt) cur.lastOrderAt = o.createdAt;
      orderStats.set(o.customerId, cur);
    }

    const twoDaysAgo = new Date(Date.now() - 48 * 3600_000).toISOString();
    const registeredCustomers = customers.filter(c => !c.isOneTime && !c.isNonLoggedIn);
    const oneTimeCustomersCount = customers.filter(c => Boolean(c.isOneTime)).length;
    const nonLoggedInCustomersCount = customers.filter(c => Boolean(c.isNonLoggedIn)).length;
    const totalCustomers = registeredCustomers.length;
    let googleDirectCount = 0;
    let googleLinkedCount = 0;
    for (const c of registeredCustomers) {
      const hasGoogle = Boolean(
        (c.googleId && String(c.googleId).trim()) || String(c.source || '').toLowerCase() === 'google'
      );
      if (hasGoogle) {
        const hasPassword = Boolean(c.passwordHash && String(c.passwordHash).trim());
        if (hasPassword) {
          googleLinkedCount += 1;
        } else {
          googleDirectCount += 1;
        }
      }
    }
    const googleSignupCount = googleDirectCount + googleLinkedCount;
    const nonGoogleSignupCount = Math.max(0, totalCustomers - googleSignupCount);
    let verifiedCount = 0;
    let unverifiedCount = 0;
    let unverifiedEligibleForPurge = 0;
    let frequentBuyersCount = 0;
    let frequentBuyersRevenue = 0;
    let totalRepeatOrders = 0;
    let vipCount = 0;
    let noOrderPatronsCount = 0;
    let noOrderAgedCount = 0;

    const frequentList: any[] = [];

    for (const c of registeredCustomers) {
      const isVerified = Boolean(c.emailVerified);
      if (isVerified) {
        verifiedCount++;
      } else {
        unverifiedCount++;
        if (c.createdAt <= twoDaysAgo) {
          unverifiedEligibleForPurge++;
        }
      }

      const st = orderStats.get(c.id) || { totalOrders: 0, totalSpent: 0, lastOrderAt: null };
      if (st.totalOrders === 0) {
        noOrderPatronsCount++;
        if (computeDaysSinceCreated(c.createdAt) >= 7) {
          noOrderAgedCount++;
        }
      }
      if (st.totalOrders >= 2) {
        frequentBuyersCount++;
        frequentBuyersRevenue += st.totalSpent;
        totalRepeatOrders += st.totalOrders;
        frequentList.push({
          id: c.id,
          name: c.name,
          email: c.email,
          phone: c.phone || '',
          profilePicture: c.profilePicture ? String(c.profilePicture) : null,
          tier: c.tier || 'Privileged Patron',
          totalOrders: st.totalOrders,
          totalSpent: st.totalSpent,
          averageOrderValue: st.totalOrders > 0 ? Math.round(st.totalSpent / st.totalOrders) : 0,
          lastOrderAt: st.lastOrderAt,
          createdAt: c.createdAt,
        });
      }

      if (st.totalSpent >= 10000 || st.totalOrders >= 3) {
        vipCount++;
      }
    }

    frequentList.sort((a, b) => b.totalOrders - a.totalOrders || b.totalSpent - a.totalSpent);

    const repeatPurchaseRate = totalCustomers > 0 ? Math.round((frequentBuyersCount / totalCustomers) * 100) : 0;
    const frequentBuyersAov = totalRepeatOrders > 0 ? Math.round(frequentBuyersRevenue / totalRepeatOrders) : 0;

    res.json({
      totalCustomers,
      oneTimeCustomersCount,
      nonLoggedInCustomersCount,
      googleSignupCount,
      googleDirectCount,
      googleLinkedCount,
      nonGoogleSignupCount,
      verifiedCount,
      unverifiedCount,
      unverifiedEligibleForPurge,
      frequentBuyersCount,
      frequentBuyersRevenue,
      frequentBuyersAov,
      repeatPurchaseRate,
      vipCount,
      noOrderPatronsCount,
      noOrderAgedCount,
      topFrequentBuyers: frequentList.slice(0, 20),
    });
  });

  router.post(
    '/customers/upload-attachment',
    requirePermission('customers'),
    (req: Request, res: Response, next: NextFunction) => {
      broadcastDocUpload.single('file')(req, res, (err: unknown) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({ error: 'Attachment file size exceeds the 10 MB limit.' });
            return;
          }
          res.status(400).json({ error: err.message || 'File upload error.' });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid attachment file.' });
      });
    },
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please choose an image, PDF, document, or spreadsheet file to attach.' });
        return;
      }
      try {
        const mime = req.file.mimetype || 'application/octet-stream';
        const isImg = isImageMime(mime, req.file.originalname);
        const byteSize = req.file.size || req.file.buffer.length;
        if (isImg && byteSize >= MAX_EMAIL_IMAGE_BYTES) {
          res.status(400).json({
            error: `Image "${req.file.originalname || 'image'}" is ${(byteSize / 1_000_000).toFixed(2)} MB. Email images must be under 1 MB.`,
            code: 'EMAIL_IMAGE_TOO_LARGE',
          });
          return;
        }
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: req.file.buffer,
          filename: req.file.originalname || 'attachment',
          folder: 'broadcast',
          mimeType: mime,
          resourceType: isImg ? 'image' : 'raw',
        });
        res.json({
          attachment: {
            filename: req.file.originalname || 'attachment',
            url: uploaded.url,
            mimeType: mime,
            sizeBytes: req.file.size || req.file.buffer.length,
            publicId: uploaded.publicId,
            content: req.file.buffer.toString('base64'),
          },
        });
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode || 500;
        res.status(status).json({
          error: err instanceof Error ? err.message : 'Attachment upload to media storage failed.',
        });
      }
    }
  );

  function parseBooleanFlag(val: unknown): boolean {
    return val === true || val === 'true' || val === '1' || val === 1;
  }

  function buildCustomerEmailBodyHtml(opts: {
    recipientName: string;
    message: string;
    ctaText?: string;
    ctaUrl?: string;
    attachments: BroadcastEmailAttachment[];
    origin: string;
    imageOnly: boolean;
  }): { bodyHtml: string; isImageOnly: boolean } {
    const hasImage = opts.attachments.some(a => isImageMime(a.mimeType, a.filename));
    const trimmedMessage = (opts.message || '').trim();
    const isImageOnly = opts.imageOnly || (hasImage && !trimmedMessage);
    const { imagesHtml, docsHtml } = generateEmailAttachmentsHtml(opts.attachments, opts.origin, {
      hideImageCaption: isImageOnly,
      linkImagesToUrl: isImageOnly && opts.ctaUrl ? opts.ctaUrl : undefined,
    });

    let bodyHtml = isImageOnly
      ? `<div style="text-align:center;">${imagesHtml}</div>`
      : `
      <p style="margin:0 0 16px 0;font-size:16px;line-height:24px;color:#183D32;font-weight:600;">
        Namaste ${escapeHtml(opts.recipientName)},
      </p>
      <div style="font-size:15px;line-height:26px;color:#27332D;white-space:pre-wrap;margin-bottom:20px;">
        ${escapeHtml(trimmedMessage).replace(/\n/g, '<br/>')}
      </div>
      ${imagesHtml}
    `;

    if (opts.ctaText && opts.ctaUrl) {
      bodyHtml += `
        <div style="margin:${isImageOnly ? '20px 0 8px' : '28px 0'};text-align:center;">
          ${ctaButtonHtml(opts.ctaText, opts.ctaUrl)}
        </div>
      `;
    }

    if (!isImageOnly || docsHtml) {
      bodyHtml += docsHtml;
    }

    return { bodyHtml, isImageOnly };
  }

  router.post('/customers/preview-email', requirePermission('customers'), maybeBroadcastMultipart, async (req, res) => {
    if (typeof req.body.attachments === 'string') {
      try { req.body.attachments = JSON.parse(req.body.attachments); } catch { }
    }

    const previewSchema = z.object({
      recipientName: z.string().optional().default('Valued Patron'),
      recipientEmail: z.string().optional().default('patron@sethandsons.com'),
      subject: z.string().trim().min(1, 'Subject is required'),
      message: z.string().trim().optional().default(''),
      imageOnly: z.preprocess(parseBooleanFlag, z.boolean()).optional().default(false),
      previewText: z.string().trim().optional(),
      ctaText: z.string().trim().optional(),
      ctaUrl: z.string().trim().optional(),
      attachments: z.array(z.object({
        filename: z.string(),
        url: z.string(),
        mimeType: z.string().optional().default('application/octet-stream'),
        sizeBytes: z.number().optional().default(0),
        publicId: z.string().optional(),
        content: z.string().optional(),
      })).optional(),
    });

    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preview parameters.' });
      return;
    }

    const { recipientName, recipientEmail, subject, message, imageOnly, previewText, ctaText, ctaUrl } = parsed.data;
    const allAttachments: BroadcastEmailAttachment[] = [...(parsed.data.attachments || [])];

    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length > 0) {
      for (const file of files) {
        const mime = file.mimetype || 'application/octet-stream';
        allAttachments.push({
          filename: file.originalname || 'attachment',
          url: `data:${mime};base64,${file.buffer.toString('base64')}`,
          mimeType: mime,
          sizeBytes: file.size || file.buffer.length,
          content: file.buffer.toString('base64'),
        });
      }
    }

    const hasImageAttachment = allAttachments.some(a => isImageMime(a.mimeType, a.filename));
    if (imageOnly && !hasImageAttachment) {
      res.status(400).json({ error: 'Please upload at least one image to preview an image-only email.' });
      return;
    }
    if (!imageOnly && !message && !hasImageAttachment) {
      res.status(400).json({ error: 'Message body is required (or attach an image to send image-only).' });
      return;
    }

    const effectiveAttachments = imageOnly
      ? allAttachments.filter(a => isImageMime(a.mimeType, a.filename))
      : allAttachments;

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const brandLogoUrl = await getBrandLogoUrl();
    const { bodyHtml } = buildCustomerEmailBodyHtml({
      recipientName,
      message,
      ctaText,
      ctaUrl,
      attachments: effectiveAttachments,
      origin,
      imageOnly,
    });

    const html = wrapInBrandEmailLayout({
      brandLogoUrl,
      brandName: BRAND_CONFIG.name,
      supportEmail: BRAND_CONFIG.supportEmail,
      preheader: previewText || subject,
      bodyHtml,
    });

    res.json({
      html,
      subject,
      recipientName,
      recipientEmail,
      attachmentsCount: effectiveAttachments.length,
    });
  });

  router.post('/customers/mass-email', requirePermission('customers'), maybeBroadcastMultipart, async (req, res) => {
    if (typeof req.body.customerIds === 'string') {
      try { req.body.customerIds = JSON.parse(req.body.customerIds); } catch { }
    }
    if (typeof req.body.attachments === 'string') {
      try { req.body.attachments = JSON.parse(req.body.attachments); } catch { }
    }

    const massSchema = z.object({
      segment: z.enum(['all', 'frequent', 'vip', 'unverified', 'inactive', 'no_orders', 'selected']),
      customerIds: z.array(z.string()).optional(),
      subject: z.string().trim().min(2, 'Subject must be at least 2 characters'),
      message: z.string().trim().optional().default(''),
      imageOnly: z.preprocess(parseBooleanFlag, z.boolean()).optional().default(false),
      previewText: z.string().trim().optional(),
      ctaText: z.string().trim().optional(),
      ctaUrl: z.string().trim().optional(),
      attachments: z.array(z.object({
        filename: z.string(),
        url: z.string(),
        mimeType: z.string().optional().default('application/octet-stream'),
        sizeBytes: z.number().optional().default(0),
        publicId: z.string().optional(),
        content: z.string().optional(),
      })).optional(),
    });

    const parsed = massSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid parameters.' });
      return;
    }

    const { segment, customerIds, subject, message, imageOnly, previewText, ctaText, ctaUrl } = parsed.data;
    const allAttachments: BroadcastEmailAttachment[] = [...(parsed.data.attachments || [])];

    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length > 0) {
      for (const file of files) {
        const mime = file.mimetype || 'application/octet-stream';
        const isImg = isImageMime(mime, file.originalname);
        const byteSize = file.size || file.buffer.length;
        if (isImg && byteSize >= MAX_EMAIL_IMAGE_BYTES) {
          res.status(400).json({
            error: `Image "${file.originalname || 'image'}" is ${(byteSize / 1_000_000).toFixed(2)} MB. Email images must be under 1 MB.`,
            code: 'EMAIL_IMAGE_TOO_LARGE',
          });
          return;
        }
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: file.buffer,
          filename: file.originalname || 'attachment',
          folder: 'broadcast',
          mimeType: mime,
          resourceType: isImg ? 'image' : 'raw',
        });
        allAttachments.push({
          filename: file.originalname || 'attachment',
          url: uploaded.url,
          mimeType: mime,
          sizeBytes: file.size || file.buffer.length,
          publicId: uploaded.publicId,
          content: file.buffer.toString('base64'),
        });
      }
    }

    const hasImageAttachment = allAttachments.some(a => isImageMime(a.mimeType, a.filename));
    if (imageOnly && !hasImageAttachment) {
      res.status(400).json({ error: 'Please upload at least one image to send an image-only email.' });
      return;
    }
    if (!imageOnly && !hasImageAttachment && message.length < 5) {
      res.status(400).json({ error: 'Message body must be at least 5 characters (or attach an image to send image-only).' });
      return;
    }
    const effectiveAttachments = imageOnly
      ? allAttachments.filter(a => isImageMime(a.mimeType, a.filename))
      : allAttachments;

    let targetDocs: any[] = [];
    if (segment === 'selected' && customerIds && customerIds.length > 0) {
      targetDocs = await db.models.Customer.find({
        id: { $in: customerIds },
        role: 'customer',
        isNonLoggedIn: { $ne: true },
        email: { $not: /@nonlogined\.local$/i },
      }).lean();
    } else if (segment === 'unverified') {
      targetDocs = await db.models.Customer.find({
        role: 'customer',
        emailVerified: { $ne: true },
        isNonLoggedIn: { $ne: true },
        email: { $not: /@nonlogined\.local$/i },
      }).lean();
    } else {
      const allCustomers = await db.models.Customer.find({
        role: 'customer',
        isNonLoggedIn: { $ne: true },
        email: { $not: /@nonlogined\.local$/i },
      }).lean();
      if (segment === 'all') {
        targetDocs = allCustomers;
      } else {
        const orders = await db.models.Order.find({}, { customerId: 1, status: 1, totalAmount: 1, createdAt: 1, _id: 0 }).lean();
        const counts = new Map<string, { count: number; spend: number; lastOrder: string }>();
        for (const o of orders) {
          const cur = counts.get(o.customerId) || { count: 0, spend: 0, lastOrder: '' };
          if (o.status !== 'cancelled') cur.count++;
          if (o.status !== 'cancelled' && o.status !== 'returned') cur.spend += Number(o.totalAmount || 0);
          if (o.createdAt > cur.lastOrder) cur.lastOrder = o.createdAt;
          counts.set(o.customerId, cur);
        }

        if (segment === 'frequent') {
          targetDocs = allCustomers.filter(c => (counts.get(c.id)?.count || 0) >= 2);
        } else if (segment === 'vip') {
          targetDocs = allCustomers.filter(c => (counts.get(c.id)?.spend || 0) >= 10000 || (counts.get(c.id)?.count || 0) >= 3);
        } else if (segment === 'inactive') {
          const sixtyDaysAgo = new Date(Date.now() - 60 * 86400_000).toISOString();
          targetDocs = allCustomers.filter(c => {
            const last = counts.get(c.id)?.lastOrder || '';
            return !last || last < sixtyDaysAgo;
          });
        } else if (segment === 'no_orders') {
          targetDocs = allCustomers.filter(
            c => !c.isOneTime && (counts.get(c.id)?.count || 0) === 0
          );
        }
      }
    }

    if (targetDocs.length === 0) {
      res.status(400).json({ error: 'No recipients matched the selected segment criteria.' });
      return;
    }

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const brandLogoUrl = await getBrandLogoUrl();

    let dispatched = 0;
    let resolvedImageOnly = imageOnly;
    for (const cust of targetDocs) {
      const { bodyHtml, isImageOnly } = buildCustomerEmailBodyHtml({
        recipientName: cust.name,
        message,
        ctaText,
        ctaUrl,
        attachments: effectiveAttachments,
        origin,
        imageOnly,
      });
      resolvedImageOnly = isImageOnly;

      const html = wrapInBrandEmailLayout({
        brandLogoUrl,
        brandName: BRAND_CONFIG.name,
        supportEmail: BRAND_CONFIG.supportEmail,
        preheader: previewText || subject,
        bodyHtml,
      });

      const textAttachments = effectiveAttachments.length > 0
        ? `\n\nAttachments:\n` + effectiveAttachments.map(a => `- ${a.filename}: ${a.url}`).join('\n')
        : '';

      const textIntro = isImageOnly ? subject : message;
      const job = await queue.enqueue({
        recipient: cust.email,
        customerId: cust.id,
        emailType: 'admin_broadcast',
        subject,
        html,
        text: `${textIntro}\n\n${ctaText && ctaUrl ? `${ctaText}: ${ctaUrl}\n\n` : ''}${textAttachments}\n\nWarm regards,\nSeth And Sons DryFruits`,
        attachments: effectiveAttachments.map(a => ({
          filename: a.filename,
          url: a.url,
          contentType: a.mimeType,
          sizeBytes: a.sizeBytes,
          publicId: a.publicId,
          content: a.content,
        })),
      });

      if (job.jobId) {
        await queue.processJobNow(job.jobId);
      }
      dispatched++;
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'customer_mass_email_sent',
      entityType: 'customer',
      entityId: segment,
      details: { segment, recipientsCount: dispatched, subject, attachmentsCount: effectiveAttachments.length, imageOnly: resolvedImageOnly },
      ipAddress: req.ip || '',
    });

    res.json({
      dispatchedCount: dispatched,
      message: `Mass broadcast successfully delivered to ${dispatched} patrons${effectiveAttachments.length > 0 ? ` with ${effectiveAttachments.length} attachment(s)` : ''}.`,
    });
  });

  // =============================================
  // 5B. ADMIN AI EMAIL DRAFTING (NVIDIA NIM LLM)
  // =============================================
  router.post(
    '/emails/ai-draft',
    (req, res, next) => {
      if (
        req.user?.adminRole === 'super_admin' ||
        req.user?.permissions?.includes('customers') ||
        req.user?.permissions?.includes('marketing') ||
        req.user?.permissions?.includes('orders')
      ) {
        next();
      } else {
        res.status(403).json({ error: 'Access denied. Missing email communication permission.' });
      }
    },
    async (req, res) => {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const modeRaw = typeof req.body?.mode === 'string' ? req.body.mode : 'broadcast';
      const mode: 'broadcast' | 'direct' | 'marketing' =
        modeRaw === 'direct' || modeRaw === 'marketing' ? modeRaw : 'broadcast';
      const toneRaw = typeof req.body?.tone === 'string' ? req.body.tone : 'royal';
      const tone: 'royal' | 'warm' | 'urgent' | 'concise' =
        toneRaw === 'warm' || toneRaw === 'urgent' || toneRaw === 'concise' ? toneRaw : 'royal';
      const segment = typeof req.body?.segment === 'string' ? req.body.segment.trim() : undefined;
      const recipientName =
        typeof req.body?.recipientName === 'string' ? req.body.recipientName.trim() : undefined;

      try {
        const draft = await generateAdminEmailDraft(
          { prompt, mode, segment, recipientName, tone },
          {
            nvidiaApiKey: config?.nvidiaApiKey || '',
            nvidiaNimModel: config?.nvidiaNimModel || 'thinkingmachines/inkling-2-mini',
          }
        );

        await logAudit(db, {
          actorId: req.user?.id || 'admin',
          actorEmail: req.user?.email || 'admin@sethandsons.com',
          action: 'admin_ai_email_drafted',
          entityType: 'customer',
          entityId: segment || mode,
          details: { mode, tone, model: draft.model },
          ipAddress: req.ip || '',
        });

        res.json(draft);
      } catch (err) {
        if (err instanceof LlmDraftError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(502).json({ error: 'Failed to draft email using AI assistant.' });
      }
    }
  );

  router.post('/customers/unverified/remind', requirePermission('customers'), async (req, res) => {
    const unverifiedList = await db.models.Customer.find({
      role: 'customer',
      emailVerified: { $ne: true },
    }).lean();

    if (unverifiedList.length === 0) {
      res.json({ count: 0, message: 'All customer accounts are already verified.' });
      return;
    }

    const brandLogoUrl = await getBrandLogoUrl();
    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 48 * 3600_000).toISOString();

    let sent = 0;
    for (const patron of unverifiedList) {
      const { raw, hash } = generateSecureToken(32);

      await db.models.VerificationToken.deleteMany({ customerId: patron.id, purpose: 'email_verify' });
      await db.models.VerificationToken.create({
        id: `vtok_${crypto.randomUUID()}`,
        customerId: patron.id,
        emailTarget: patron.email,
        purpose: 'email_verify',
        tokenHash: hash,
        expiresAt,
        createdAt: now,
      });

      const verifyUrl = `${origin}/verify-email?token=${raw}`;

      const bodyHtml = `
        <div style="background-color:#FFF8EE;border-left:4px solid #C8A96B;padding:16px;margin-bottom:20px;border-radius:4px;">
          <strong style="color:#8F6C2B;font-size:14px;">Urgent Security Notice: 48-Hour Verification Window</strong>
        </div>
        <p style="margin:0 0 16px 0;font-size:16px;line-height:24px;color:#183D32;font-weight:600;">
          Namaste ${escapeHtml(patron.name)},
        </p>
        <p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:#27332D;">
          Our patron registry indicates that your email address (<strong style="color:#183D32;">${escapeHtml(patron.email)}</strong>) remains unverified.
        </p>
        <p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:#27332D;">
          To safeguard patron security and ensure pristine order fulfillment, <strong>accounts unverified within 48 hours are automatically purged</strong> along with all associated profile data.
        </p>
        <p style="margin:0 0 24px 0;font-size:15px;line-height:24px;color:#27332D;">
          Please confirm your email address immediately by clicking the verification button below:
        </p>
        <div style="margin:28px 0;text-align:center;">
          ${ctaButtonHtml('Verify Email Address Now', verifyUrl)}
        </div>
        <p style="font-size:12px;color:#888B83;line-height:18px;">
          This link is valid for 48 hours. If the button does not work, copy and paste this link into your browser:<br/>
          <a href="${verifyUrl}" style="color:#183D32;word-break:break-all;">${verifyUrl}</a>
        </p>
      `;

      const html = wrapInBrandEmailLayout({
        brandLogoUrl,
        brandName: BRAND_CONFIG.name,
        supportEmail: BRAND_CONFIG.supportEmail,
        preheader: 'Action Required: Verify your email address within 48 hours',
        bodyHtml,
      });

      const job = await queue.enqueue({
        recipient: patron.email,
        customerId: patron.id,
        emailType: 'verification_reminder_urgent',
        subject: 'Action Required: Verify Your Seth And Sons DryFruits Account within 48 Hours',
        html,
        text: `Namaste ${patron.name},\n\nPlease verify your email address within 48 hours or your unverified account will be permanently cleared.\nVerify now: ${verifyUrl}`,
      });

      if (job.jobId) {
        await queue.processJobNow(job.jobId);
      }
      sent++;
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'unverified_reminders_sent',
      entityType: 'customer',
      entityId: 'unverified_all',
      details: { recipientsCount: sent },
      ipAddress: req.ip || '',
    });

    res.json({
      remindedCount: sent,
      message: `Dispatched 48-hour verification reminders to ${sent} unverified patron(s).`,
    });
  });

  router.post('/customers/no-orders/remind', requirePermission('customers'), async (req, res) => {
    const schema = z.object({
      customerId: z.string().trim().min(1).optional(),
      minDays: z.number().int().min(0).max(3650).optional().default(7),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid parameters.' });
      return;
    }

    const { customerId, minDays } = parsed.data;
    const [customers, orders] = await Promise.all([
      customerId
        ? db.models.Customer.find({ id: customerId, role: 'customer' }).lean()
        : db.models.Customer.find({
            role: 'customer',
            isOneTime: { $ne: true },
            isNonLoggedIn: { $ne: true },
            isActive: { $ne: false },
          }).lean(),
      db.models.Order.find({ status: { $ne: 'cancelled' } }, { customerId: 1, _id: 0 }).lean(),
    ]);

    const orderedCustomerIds = new Set(orders.map(o => String(o.customerId)));
    const targets = customers.filter(c => {
      if (!c.email) return false;
      if (customerId) return true;
      if (c.emailVerified !== true) return false;
      if (orderedCustomerIds.has(String(c.id))) return false;
      return computeDaysSinceCreated(c.createdAt) >= minDays;
    });

    if (targets.length === 0) {
      res.json({
        sentCount: 0,
        recipients: [],
        message: customerId
          ? 'Target patron not found or has no email on file.'
          : `No verified patrons with 0 orders found after ${minDays} day(s).`,
      });
      return;
    }

    const brandLogoUrl = await getBrandLogoUrl();
    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');

    let sent = 0;
    const recipients: string[] = [];
    for (const patron of targets) {
      const daysSinceCreated = computeDaysSinceCreated(patron.createdAt);
      const copy = buildNoOrderFollowUpCopy({
        name: patron.name,
        daysSinceCreated,
      });
      const fullCtaUrl = copy.ctaUrl.startsWith('/') ? `${origin}${copy.ctaUrl}` : copy.ctaUrl;

      const bodyHtml = `
        <p style="margin:0 0 16px 0;font-size:16px;line-height:24px;color:#183D32;font-weight:600;">
          Namaste ${escapeHtml(patron.name)},
        </p>
        <div style="font-size:15px;line-height:26px;color:#27332D;white-space:pre-wrap;margin-bottom:20px;">
          ${escapeHtml(copy.message).replace(/\n/g, '<br/>')}
        </div>
        <div style="margin:28px 0;text-align:center;">
          ${ctaButtonHtml(copy.ctaText, fullCtaUrl)}
        </div>
      `;

      const html = wrapInBrandEmailLayout({
        brandLogoUrl,
        brandName: BRAND_CONFIG.name,
        supportEmail: BRAND_CONFIG.supportEmail,
        preheader: copy.previewText,
        bodyHtml,
      });

      const job = await queue.enqueue({
        recipient: patron.email,
        customerId: patron.id,
        emailType: 'no_order_followup',
        subject: copy.subject,
        html,
        text: `Namaste ${patron.name},\n\n${copy.message}\n\n${copy.ctaText}: ${fullCtaUrl}`,
      });

      if (job.jobId) {
        await queue.processJobNow(job.jobId);
      }
      sent++;
      recipients.push(String(patron.email));
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'no_order_followup_sent',
      entityType: 'customer',
      entityId: customerId || 'no_orders_segment',
      details: { minDays, customerId: customerId || null, recipientsCount: sent },
      ipAddress: req.ip || '',
    });

    res.json({
      sentCount: sent,
      recipients,
      message: `Sent auto-written "Why Not Ordering?" email to ${sent} patron(s).`,
    });
  });

  router.post('/customers/unverified/purge', requirePermission('customers'), async (req, res) => {
    const twoDaysAgo = new Date(Date.now() - 48 * 3600_000).toISOString();

    const expiredUnverified = await db.models.Customer.find({
      role: 'customer',
      emailVerified: { $ne: true },
      createdAt: { $lte: twoDaysAgo },
    }).lean();

    if (expiredUnverified.length === 0) {
      res.json({
        purgedCount: 0,
        message: 'No expired unverified accounts found older than 48 hours.',
      });
      return;
    }

    const ids = expiredUnverified.map(c => c.id);
    const emails = expiredUnverified.map(c => c.email);

    // Delete uploaded avatars from Cloudinary
    for (const u of expiredUnverified) {
      if (u.profilePicture) {
        try {
          await mediaStorage.deleteAsset?.({ url: u.profilePicture });
        } catch { }
      }
    }

    // Cascade delete all data related to these unverified accounts
    await Promise.all([
      db.models.CustomerAddress.deleteMany({ customerId: { $in: ids } }),
      db.models.Session.deleteMany({ customerId: { $in: ids } }),
      db.models.VerificationToken.deleteMany({
        $or: [{ customerId: { $in: ids } }, { emailTarget: { $in: emails } }],
      }),
      db.models.CustomerNotification.deleteMany({ customerId: { $in: ids } }),
      db.models.WishlistItem.deleteMany({ customerId: { $in: ids } }),
      db.models.Coupon.deleteMany({ targetCustomerId: { $in: ids } }),
      db.models.Customer.deleteMany({ id: { $in: ids } }),
    ]);

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'unverified_accounts_purged',
      entityType: 'customer',
      entityId: 'purge_batch',
      details: { purgedCount: expiredUnverified.length, purgedCustomerIds: ids },
      ipAddress: req.ip || '',
    });

    res.json({
      purgedCount: expiredUnverified.length,
      message: `Permanently purged ${expiredUnverified.length} expired unverified account(s) and all associated data.`,
    });
  });

  router.get('/customers/export.csv', requirePermission('customers'), async (_req, res) => {
    const [customers, orders] = await Promise.all([
      db.models.Customer.find({ role: 'customer' }, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.Order.find({}, { customerId: 1, status: 1, totalAmount: 1, _id: 0 }).lean(),
    ]);

    const agg = new Map<string, { orders: number; spent: number }>();
    for (const o of orders) {
      const cur = agg.get(o.customerId) || { orders: 0, spent: 0 };
      if (o.status !== 'cancelled') cur.orders += 1;
      if (o.status !== 'cancelled' && o.status !== 'returned') cur.spent += Number(o.totalAmount || 0);
      agg.set(o.customerId, cur);
    }

    const rows = customers.map(c => {
      const s = agg.get(c.id) || { orders: 0, spent: 0 };
      return {
        name: c.name,
        email: c.email,
        phone: c.phone || '',
        emailVerified: c.emailVerified ? 'Yes' : 'No',
        signUpMethod: (() => {
          const hasGoogle = Boolean(
            (c.googleId && String(c.googleId).trim()) || String(c.source || '').toLowerCase() === 'google'
          );
          if (hasGoogle) {
            return Boolean(c.passwordHash && String(c.passwordHash).trim())
              ? 'Email + Google Connected'
              : 'Google Sign-Up';
          }
          return c.isNonLoggedIn
            ? 'Non Logined User (Guest Checkout)'
            : c.isOneTime
            ? `Manual (${String(c.source || 'Direct')})`
            : 'Email Only';
        })(),
        isActive: c.isActive !== false ? 'Active' : 'Inactive',
        totalOrders: s.orders,
        totalSpent: s.spent,
        createdAt: c.createdAt,
        daysSinceCreated: computeDaysSinceCreated(c.createdAt),
      };
    });

    const csv = generateCsvString({
      title: 'Customers Export',
      subtitle: '',
      columns: [
        { header: 'Name', key: 'name' },
        { header: 'Email', key: 'email' },
        { header: 'Phone', key: 'phone' },
        { header: 'Verified', key: 'emailVerified' },
        { header: 'Sign-Up Method', key: 'signUpMethod' },
        { header: 'Active', key: 'isActive' },
        { header: 'Total Orders', key: 'totalOrders' },
        { header: 'Total Spent (INR)', key: 'totalSpent' },
        { header: 'Registered', key: 'createdAt' },
        { header: 'Account Age (Days)', key: 'daysSinceCreated' },
      ],
      rows,
    });
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="customers-export.csv"');
    res.send(csv);
  });

  async function enrichCustomerOrdersWithCogs(hydratedOrders: any[]) {
    if (!hydratedOrders.length) {
      return {
        orders: [] as any[],
        totalCogs: 0,
        totalGrossProfit: 0,
        hasMissingCogs: false,
      };
    }

    const productIds = new Set<string>();
    const variantIds = new Set<string>();
    for (const o of hydratedOrders) {
      for (const it of o.items || []) {
        if (it.productId) productIds.add(String(it.productId));
        if (it.variantId) variantIds.add(String(it.variantId));
      }
    }

    const [prodRows, varRows] = await Promise.all([
      productIds.size > 0
        ? db.models.Product.find(
            { id: { $in: Array.from(productIds) } },
            { id: 1, purchasePrice: 1, unit: 1, _id: 0 }
          ).lean()
        : Promise.resolve([]),
      variantIds.size > 0
        ? db.models.ProductVariant.find(
            { id: { $in: Array.from(variantIds) } },
            { id: 1, purchasePrice: 1, _id: 0 }
          ).lean()
        : Promise.resolve([]),
    ]);

    const prodMap = new Map(prodRows.map((p: any) => [String(p.id), p]));
    const varMap = new Map(varRows.map((v: any) => [String(v.id), v]));

    let totalCogs = 0;
    let totalGrossProfit = 0;
    let hasMissingCogs = false;

    const ordersWithCogs = hydratedOrders.map(o => {
      const st = String(o.status || '');
      const isCancelledOrReturned = st === 'cancelled' || st === 'returned';
      const items = Array.isArray(o.items) ? o.items : [];

      let derivedCogs = 0;
      let orderHasMissingItemCost = false;

      const enrichedItems = items.map((it: any) => {
        const prod = it.productId ? prodMap.get(String(it.productId)) : null;
        const variant = it.variantId ? varMap.get(String(it.variantId)) : null;
        const cRes = resolveOrderItemCost(it, prod, variant);
        derivedCogs += cRes.cost;
        if (cRes.missing) orderHasMissingItemCost = true;
        return {
          ...it,
          itemCogs: isCancelledOrReturned ? 0 : Math.round(cRes.cost),
          cogsMissing: !isCancelledOrReturned && cRes.missing,
        };
      });

      const storedOrderCogs = Number(o.costOfGoods || 0);
      const orderCogs = isCancelledOrReturned
        ? 0
        : storedOrderCogs > 0
          ? Math.round(storedOrderCogs)
          : Math.round(derivedCogs);

      const cogsMissing =
        !isCancelledOrReturned &&
        storedOrderCogs <= 0 &&
        (orderHasMissingItemCost || (items.length === 0 && orderCogs <= 0));

      const grossSales = isCancelledOrReturned
        ? 0
        : Number(o.subtotal || 0) + Number(o.shippingCharge || 0);
      const discounts = isCancelledOrReturned ? 0 : Number(o.discountAmount || 0);
      const refunds = Number(o.refundAmount || 0);
      const netSales = Math.max(0, grossSales - discounts - refunds);
      const grossProfit = isCancelledOrReturned ? 0 : Math.round(netSales - orderCogs);
      const profitMarginPercent =
        !isCancelledOrReturned && netSales > 0
          ? Number(((grossProfit / netSales) * 100).toFixed(1))
          : 0;

      if (!isCancelledOrReturned) {
        totalCogs += orderCogs;
        totalGrossProfit += grossProfit;
        if (cogsMissing) hasMissingCogs = true;
      }

      return {
        ...o,
        items: enrichedItems,
        cogs: orderCogs,
        cogsMissing,
        grossProfit,
        profitMarginPercent,
      };
    });

    return {
      orders: ordersWithCogs,
      totalCogs: Math.round(totalCogs),
      totalGrossProfit: Math.round(totalGrossProfit),
      hasMissingCogs,
    };
  }

  router.get('/customers/:id', requirePermission('customers'), async (req, res) => {
    const cust = await db.models.Customer.findOne({ id: req.params.id, role: 'customer' }, { _id: 0 }).lean();
    if (!cust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const [orders, addresses] = await Promise.all([
      db.models.Order.find({ customerId: req.params.id }, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.CustomerAddress.find({ customerId: req.params.id }, { _id: 0 }).lean(),
    ]);

    const lifetimeSpending = orders
      .filter(o => o.status !== 'cancelled' && o.status !== 'returned')
      .reduce((s, o) => s + Number(o.totalAmount || 0), 0);

    const hydratedOrders = await Promise.all(orders.map(o => hydrateOrder(db, o)));
    const {
      orders: enrichedOrders,
      totalCogs,
      totalGrossProfit,
      hasMissingCogs,
    } = await enrichCustomerOrdersWithCogs(hydratedOrders);

    res.json({
      customer: {
        id: cust.id,
        name: cust.name,
        email: cust.email,
        phone: cust.phone,
        profilePicture: cust.profilePicture ? String(cust.profilePicture) : null,
        emailVerified: Boolean(cust.emailVerified),
        isActive: Boolean(cust.isActive),
        tier: cust.tier,
        loyaltyPoints: cust.loyaltyPoints,
        marketingConsent: Boolean(cust.marketingConsent),
        isOneTime: Boolean(cust.isOneTime),
        isNonLoggedIn: Boolean((cust as any).isNonLoggedIn),
        signedUpWithGoogle: Boolean(
          (cust.googleId && String(cust.googleId).trim()) || String(cust.source || '').toLowerCase() === 'google'
        ),
        googleAuthCategory: (() => {
          const hasGoogle = Boolean(
            (cust.googleId && String(cust.googleId).trim()) || String(cust.source || '').toLowerCase() === 'google'
          );
          if (!hasGoogle) return 'email_only';
          return Boolean(cust.passwordHash && String(cust.passwordHash).trim()) ? 'google_linked' : 'google_direct';
        })(),
        googleLinkedAt: (cust as any).googleLinkedAt ? String((cust as any).googleLinkedAt) : null,
        source: String(cust.source || 'web'),
        internalNotes: cust.internalNotes || '',
        createdAt: cust.createdAt,
        daysSinceCreated: computeDaysSinceCreated(cust.createdAt),
        lifetimeSpending,
        totalCogs,
        totalGrossProfit,
        hasMissingCogs,
      },
      orders: enrichedOrders,
      addresses,
    });
  });

  router.put('/customers/:id', requirePermission('customers'), async (req, res) => {
    const existing = await db.models.Customer.findOne({ id: req.params.id, role: 'customer' }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? normalizeMobile(req.body.phone) : '';
    const tier = typeof req.body?.tier === 'string' ? req.body.tier.trim() : 'Privileged Patron';
    const isActive = req.body?.isActive !== false;
    const internalNotes = typeof req.body?.internalNotes === 'string' ? req.body.internalNotes : '';
    const oldEmail = normalizeEmail(String(existing.email || ''));
    const hasEmailField = typeof req.body?.email === 'string' && req.body.email.trim().length > 0;
    const requestedEmail = hasEmailField ? normalizeEmail(req.body.email) : oldEmail;
    const emailChanged = hasEmailField && requestedEmail !== oldEmail;

    if (name.length < 2) {
      res.status(400).json({ error: 'Name is required.' });
      return;
    }

    if (emailChanged) {
      if (!existing.isOneTime) {
        res.status(400).json({
          error: 'Email can only be changed directly for One-Time customers.',
        });
        return;
      }
      if (!isValidEmail(requestedEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      const conflict = await db.models.Customer.findOne(
        { email: requestedEmail, id: { $ne: existing.id } },
        { id: 1, name: 1, role: 1, _id: 0 }
      ).lean();
      if (conflict) {
        res.status(409).json({
          error: `Another account (${String(conflict.name || requestedEmail)}) already uses this email address.`,
        });
        return;
      }
    }

    const now = new Date().toISOString();
    const updateSet: Record<string, any> = {
      name,
      phone,
      tier,
      isActive,
      internalNotes,
      updatedAt: now,
    };
    if (emailChanged) {
      updateSet.email = requestedEmail;
    }

    await db.models.Customer.updateOne({ id: req.params.id }, { $set: updateSet });

    // For One-Time customers whose email/name/phone changed, keep order snapshots in sync (NO emails sent)
    if (emailChanged) {
      const custOrders = await db.models.Order.find({ customerId: existing.id }, { id: 1, customerSnapshot: 1, _id: 0 }).lean();
      for (const ord of custOrders) {
        const snap = parseCustomerSnapshotSafe(ord.customerSnapshot);
        snap.id = String(existing.id);
        snap.email = requestedEmail;
        snap.name = name;
        snap.phone = phone;
        await db.models.Order.updateOne(
          { id: ord.id },
          { $set: { customerSnapshot: snap, updatedAt: now } }
        );
      }

      await logAudit(db, {
        actorId: req.user?.id || 'admin',
        actorEmail: req.user?.email || 'admin@sethandsons.com',
        action: 'one_time_customer_email_updated',
        entityType: 'customer',
        entityId: String(existing.id),
        details: {
          name,
          oldEmail,
          newEmail: requestedEmail,
          updatedOrdersCount: custOrders.length,
          emailsSent: false,
        },
        ipAddress: req.ip || '',
      });
    }

    res.json({
      message: emailChanged
        ? 'One-Time customer email and record updated (no emails sent).'
        : 'Customer record updated.',
      emailUpdated: emailChanged,
    });
  });

  function parseCustomerSnapshotSafe(raw: any): Record<string, any> {
    if (!raw) return {};
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }
    return typeof raw === 'object' ? { ...raw } : {};
  }

  function escapeRegexLiteral(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  async function findOrdersMatchingEmail(
    cleanEmail: string,
    extraCustomerId?: string | null
  ): Promise<any[]> {
    const escaped = escapeRegexLiteral(cleanEmail);
    const emailExactRegex = new RegExp(`^${escaped}$`, 'i');
    const orClauses: Record<string, any>[] = [
      { 'customerSnapshot.email': emailExactRegex },
      { customerSnapshot: { $regex: `"email"\\s*:\\s*"${escaped}"`, $options: 'i' } },
    ];
    if (extraCustomerId) {
      orClauses.push({ customerId: extraCustomerId });
    }
    const rows = await db.models.Order.find({ $or: orClauses }, { _id: 0 })
      .sort({ createdAt: -1 })
      .lean();
    const seen = new Set<string>();
    const deduped: any[] = [];
    for (const row of rows) {
      const oid = String(row.id || '');
      if (!oid || seen.has(oid)) continue;
      seen.add(oid);
      deduped.push(row);
    }
    return deduped;
  }

  router.get('/customers/:id/separation-preview', requirePermission('customers'), async (req, res) => {
    const source = await db.models.Customer.findOne({ id: req.params.id, role: 'customer' }, { _id: 0 }).lean();
    if (!source) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const rawEmail = typeof req.query.email === 'string' ? req.query.email : '';
    const cleanEmail = normalizeEmail(rawEmail);
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.json({
        email: cleanEmail,
        valid: false,
        sameAsSource: false,
        conflict: null,
        existingOneTimeCustomer: null,
        matchingOrders: [],
        sourceMatchingOrderIds: [],
      });
      return;
    }

    const sourceEmail = normalizeEmail(String(source.email || ''));
    if (cleanEmail === sourceEmail) {
      res.json({
        email: cleanEmail,
        valid: true,
        sameAsSource: true,
        conflict: {
          type: 'source',
          message: 'Separate email must be different from the existing customer email.',
        },
        existingOneTimeCustomer: null,
        matchingOrders: [],
        sourceMatchingOrderIds: [],
      });
      return;
    }

    const existingByEmail = await db.models.Customer.findOne({ email: cleanEmail }, { _id: 0 }).lean();
    let conflict: { type: 'registered' | 'admin' | 'source'; message: string; existingCustomerName?: string } | null = null;
    let existingOneTimeCustomer: {
      id: string;
      name: string;
      email: string;
      phone: string;
      orderCount: number;
    } | null = null;

    if (existingByEmail && existingByEmail.id !== source.id) {
      if (existingByEmail.role !== 'customer') {
        conflict = {
          type: 'admin',
          message: 'This email belongs to an administrator account and cannot be used.',
        };
      } else if (!existingByEmail.isOneTime) {
        conflict = {
          type: 'registered',
          message: `A registered customer account (${String(existingByEmail.name || cleanEmail)}) already exists with this email. Please use a different email address.`,
          existingCustomerName: String(existingByEmail.name || ''),
        };
      } else {
        existingOneTimeCustomer = {
          id: String(existingByEmail.id),
          name: String(existingByEmail.name || ''),
          email: String(existingByEmail.email || cleanEmail),
          phone: String(existingByEmail.phone || ''),
          orderCount: 0,
        };
      }
    }

    const allMatchedOrders = await findOrdersMatchingEmail(
      cleanEmail,
      existingOneTimeCustomer ? existingOneTimeCustomer.id : null
    );

    const sourceMatchingOrderIds: string[] = [];
    const matchingOrders: any[] = [];

    for (const o of allMatchedOrders) {
      if (String(o.customerId || '') === String(source.id)) {
        sourceMatchingOrderIds.push(String(o.id));
        continue;
      }
      if (conflict && conflict.type === 'registered') {
        continue;
      }
      const snap = parseCustomerSnapshotSafe(o.customerSnapshot);
      matchingOrders.push({
        id: String(o.id),
        orderNumber: String(o.orderNumber || o.id),
        status: String(o.status || 'placed'),
        totalAmount: Number(o.totalAmount || 0),
        createdAt: String(o.createdAt || ''),
        customerId: String(o.customerId || ''),
        customerName: String(snap.name || ''),
        alreadyOwnedByOneTime: Boolean(
          existingOneTimeCustomer && String(o.customerId || '') === existingOneTimeCustomer.id
        ),
      });
    }

    if (existingOneTimeCustomer) {
      existingOneTimeCustomer.orderCount = matchingOrders.filter(o => o.alreadyOwnedByOneTime).length;
    }

    res.json({
      email: cleanEmail,
      valid: true,
      sameAsSource: false,
      conflict,
      existingOneTimeCustomer,
      matchingOrders,
      sourceMatchingOrderIds,
    });
  });

  router.post('/customers/:id/separate', requirePermission('customers'), async (req, res) => {
    const source = await db.models.Customer.findOne({ id: req.params.id, role: 'customer' }).lean();
    if (!source) {
      res.status(404).json({ error: 'Source customer not found.' });
      return;
    }

    const sourceOldName = String(source.name || '').trim();
    const sourceName = typeof req.body?.sourceName === 'string' ? req.body.sourceName.trim() : sourceOldName;
    const newName = typeof req.body?.newName === 'string' ? req.body.newName.trim() : '';
    const newEmail = typeof req.body?.newEmail === 'string' ? normalizeEmail(req.body.newEmail) : '';
    const newPhone = typeof req.body?.newPhone === 'string' ? normalizeMobile(req.body.newPhone) : '';
    const rawTransferOrderIds: unknown[] = Array.isArray(req.body?.transferOrderIds) ? req.body.transferOrderIds : [];
    const transferOrderIds = Array.from(
      new Set(rawTransferOrderIds.map(v => String(v || '').trim()).filter(Boolean))
    );

    if (sourceName.length < 2) {
      res.status(400).json({ error: 'Existing customer name must be at least 2 characters.' });
      return;
    }
    if (newName.length < 2) {
      res.status(400).json({ error: 'New user name must be at least 2 characters.' });
      return;
    }
    if (!newEmail || !isValidEmail(newEmail)) {
      res.status(400).json({ error: 'Please enter a valid separate email address for the new user.' });
      return;
    }
    if (newEmail === normalizeEmail(String(source.email || ''))) {
      res.status(400).json({ error: 'The new user email must be different from the existing customer email.' });
      return;
    }
    if (!newPhone || !isValidMobile(newPhone)) {
      res.status(400).json({ error: 'Please enter a valid separate mobile number (10-15 digits) for the new user.' });
      return;
    }

    const existingByEmail = await db.models.Customer.findOne({ email: newEmail }).lean();
    if (existingByEmail && existingByEmail.id === source.id) {
      res.status(400).json({ error: 'The new user email must be different from the existing customer email.' });
      return;
    }
    if (existingByEmail && existingByEmail.role !== 'customer') {
      res.status(409).json({ error: 'This email belongs to an administrator account and cannot be used.' });
      return;
    }
    if (existingByEmail && !existingByEmail.isOneTime) {
      res.status(409).json({
        error: `A registered customer account (${String(existingByEmail.name || newEmail)}) already exists with this email. Please use a separate email address.`,
      });
      return;
    }

    // Verify requested transfer orders belong to the source customer
    const sourceOrders = await db.models.Order.find({ customerId: source.id }, { _id: 0 }).lean();
    const sourceOrderMap = new Map(sourceOrders.map((o: any) => [String(o.id), o]));
    for (const oid of transferOrderIds) {
      if (!sourceOrderMap.has(oid)) {
        res.status(400).json({ error: `Order '${oid}' does not belong to this customer.` });
        return;
      }
    }

    const ordersToTransfer = transferOrderIds
      .map(oid => sourceOrderMap.get(oid))
      .filter(Boolean);
    const transferSet = new Set(transferOrderIds);

    // Find any other orders matching the new email (or already on an existing one-time customer with this email)
    const reusedExistingOneTime = Boolean(existingByEmail && existingByEmail.isOneTime);
    const allEmailMatchedOrders = await findOrdersMatchingEmail(
      newEmail,
      reusedExistingOneTime ? String(existingByEmail!.id) : null
    );
    const autoMountEmailOrders = allEmailMatchedOrders.filter(
      (o: any) => !transferSet.has(String(o.id)) && String(o.customerId || '') !== String(source.id)
    );

    if (ordersToTransfer.length === 0 && autoMountEmailOrders.length === 0) {
      res.status(400).json({
        error: 'Please select at least one order to transfer from the existing customer (or enter an email that matches existing orders).',
      });
      return;
    }

    const now = new Date().toISOString();
    const dateLabel = now.slice(0, 10);

    // Create new one-time customer OR reuse existing one-time customer with same email.
    // STRICTLY NO EMAILS ARE SENT (no welcome email, no verification email, no order alerts).
    let targetCustomer: any;
    if (reusedExistingOneTime && existingByEmail) {
      const mergedNote = [
        String(existingByEmail.internalNotes || '').trim(),
        `Separation merged from ${sourceName} (${source.email}) on ${dateLabel}.`,
      ]
        .filter(Boolean)
        .join('\n');

      await db.models.Customer.updateOne(
        { id: existingByEmail.id },
        {
          $set: {
            name: newName,
            phone: newPhone,
            emailVerified: true,
            isActive: true,
            isOneTime: true,
            marketingConsent: false,
            internalNotes: mergedNote,
            updatedAt: now,
          },
        }
      );
      targetCustomer = {
        ...existingByEmail,
        name: newName,
        phone: newPhone,
        email: newEmail,
        isOneTime: true,
      };
    } else {
      const newCustomerId = `cust_${crypto.randomUUID()}`;
      const created = await db.models.Customer.create({
        id: newCustomerId,
        name: newName,
        email: newEmail,
        phone: newPhone,
        passwordHash: '',
        role: 'customer',
        isActive: true,
        emailVerified: true,
        emailVerifiedAt: now,
        tier: 'Privileged Patron',
        loyaltyPoints: 0,
        marketingConsent: false,
        isOneTime: true,
        source: 'separation',
        internalNotes: `Separated from ${sourceName} (${source.email}) on ${dateLabel}.`,
        createdAt: now,
        updatedAt: now,
      });
      targetCustomer = created.toObject ? created.toObject() : created;
    }

    // Update source customer's name + brief separation note
    const sourceNote = [
      String(source.internalNotes || '').trim(),
      `Separated "${newName}" (${newEmail}) on ${dateLabel} (${ordersToTransfer.length} order${ordersToTransfer.length === 1 ? '' : 's'} transferred).`,
    ]
      .filter(Boolean)
      .join('\n');

    await db.models.Customer.updateOne(
      { id: source.id },
      {
        $set: {
          name: sourceName,
          internalNotes: sourceNote,
          updatedAt: now,
        },
      }
    );

    // If source customer's name was edited, update snapshot name on their remaining orders
    if (sourceName !== sourceOldName) {
      const remainingOrders = sourceOrders.filter((o: any) => !transferSet.has(String(o.id)));
      for (const rem of remainingOrders) {
        const snap = parseCustomerSnapshotSafe(rem.customerSnapshot);
        snap.id = String(source.id);
        snap.name = sourceName;
        if (!snap.email) snap.email = String(source.email || '');
        if (!snap.phone) snap.phone = String(source.phone || '');
        await db.models.Order.updateOne(
          { id: rem.id },
          { $set: { customerSnapshot: snap, updatedAt: now } }
        );
      }
    }

    // Mount transferred orders AND auto-matched email orders onto the one-time customer
    const allOrdersToMount = [...ordersToTransfer, ...autoMountEmailOrders];
    const allMountedOrderIds: string[] = [];

    for (const ord of allOrdersToMount) {
      const oid = String(ord.id);
      allMountedOrderIds.push(oid);
      const snap = parseCustomerSnapshotSafe(ord.customerSnapshot);
      snap.id = String(targetCustomer.id);
      snap.name = newName;
      snap.email = newEmail;
      snap.phone = newPhone;
      await db.models.Order.updateOne(
        { id: oid },
        {
          $set: {
            customerId: String(targetCustomer.id),
            customerSnapshot: snap,
            updatedAt: now,
          },
        }
      );
    }

    if (allMountedOrderIds.length > 0) {
      await db.models.Payment.updateMany(
        {
          referenceId: { $in: allMountedOrderIds },
          paymentType: { $in: ['order_payment', 'order_refund'] },
        },
        { $set: { customerId: String(targetCustomer.id) } }
      );
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'customer_separation',
      entityType: 'customer',
      entityId: String(source.id),
      details: {
        sourceCustomerOldName: sourceOldName,
        sourceCustomerNewName: sourceName,
        newCustomerId: String(targetCustomer.id),
        newCustomerName: newName,
        newCustomerEmail: newEmail,
        newCustomerPhone: newPhone,
        reusedExistingOneTime,
        transferredOrderIds: ordersToTransfer.map((o: any) => String(o.id)),
        autoMountedEmailOrderIds: autoMountEmailOrders.map((o: any) => String(o.id)),
        emailsSent: false,
      },
      ipAddress: req.ip || '',
    });

    res.json({
      message: `Separation saved silently (no emails sent). "${newName}" now holds ${allOrdersToMount.length} order${allOrdersToMount.length === 1 ? '' : 's'} under One-Time Customers.`,
      sourceCustomer: {
        id: String(source.id),
        previousName: sourceOldName,
        name: sourceName,
        email: String(source.email || ''),
      },
      newCustomer: {
        id: String(targetCustomer.id),
        name: newName,
        email: newEmail,
        phone: newPhone,
        isOneTime: true,
        reusedExistingOneTime,
      },
      transferredOrderCount: ordersToTransfer.length,
      transferredOrderNumbers: ordersToTransfer.map((o: any) => String(o.orderNumber || o.id)),
      autoMountedEmailOrderCount: autoMountEmailOrders.length,
      autoMountedEmailOrderNumbers: autoMountEmailOrders.map((o: any) => String(o.orderNumber || o.id)),
      emailsSent: false,
    });
  });

  router.get('/customers/:id/orders', requirePermission('customers'), async (req, res) => {
    const orders = await db.models.Order.find({ customerId: req.params.id }, { _id: 0 })
      .sort({ createdAt: -1 })
      .lean();
    const hydrated = await Promise.all(orders.map(o => hydrateOrder(db, o)));
    const { orders: enrichedOrders } = await enrichCustomerOrdersWithCogs(hydrated);
    res.json({ orders: enrichedOrders });
  });

  router.delete('/customers/:id', requirePermission('customers'), async (req, res) => {
    const target = await db.models.Customer.findOne({ id: req.params.id }).lean();
    if (!target) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    if (target.role === 'admin') {
      res.status(403).json({ error: 'Cannot delete an administrator account via the customer directory.' });
      return;
    }

    if (target.profilePicture) {
      try {
        await mediaStorage.deleteAsset?.({ url: target.profilePicture });
      } catch { }
    }

    await Promise.all([
      db.models.CustomerAddress.deleteMany({ customerId: target.id }),
      db.models.Session.deleteMany({ customerId: target.id }),
      db.models.VerificationToken.deleteMany({
        $or: [{ customerId: target.id }, { emailTarget: target.email }],
      }),
      db.models.CustomerNotification.deleteMany({ customerId: target.id }),
      db.models.WishlistItem.deleteMany({ customerId: target.id }),
      db.models.Coupon.deleteMany({ targetCustomerId: target.id }),
    ]);

    await db.models.Order.updateMany(
      { customerId: target.id },
      { $set: { customerSnapshot: JSON.stringify({ name: '[Deleted Patron]', email: target.email, id: target.id }) } }
    );

    await db.models.Customer.deleteOne({ id: target.id });

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'customer_deleted',
      entityType: 'customer',
      entityId: target.id,
      details: { name: target.name, email: target.email },
      ipAddress: req.ip || '',
    });

    res.json({
      message: `Patron "${target.name}" and all associated data have been permanently deleted.`,
    });
  });

  router.post('/customers/:id/send-email', requirePermission('customers'), maybeBroadcastMultipart, async (req, res) => {
    let target: any = await db.models.Customer.findOne({ id: req.params.id, role: 'customer' }).lean();
    if (!target && req.params.id && req.params.id.length === 24) {
      target = await db.models.Customer.findOne({ _id: req.params.id, role: 'customer' }).lean();
    }
    if (!target) {
      const ord = await db.models.Order.findOne({
        $or: [{ customerId: req.params.id }, { id: req.params.id }, { orderNumber: req.params.id }]
      }).lean();
      if (ord) {
        const cSnap = (ord.customerSnapshot as any) || {};
        const dAddr = (ord.deliveryAddress as any) || {};
        const email = normalizeEmail(cSnap.email || dAddr.email || '');
        if (email) {
          target = {
            id: ord.customerId || ord.id,
            name: (cSnap.name || dAddr.fullName || 'Valued Patron').trim(),
            email,
            role: 'customer',
          };
        }
      }
    }

    if (!target || !target.email) {
      res.status(404).json({ error: 'Customer not found or no valid email on file.' });
      return;
    }

    if (typeof req.body.attachments === 'string') {
      try { req.body.attachments = JSON.parse(req.body.attachments); } catch { }
    }

    const emailSchema = z.object({
      subject: z.string().trim().min(2, 'Subject must be at least 2 characters'),
      message: z.string().trim().optional().default(''),
      imageOnly: z.preprocess(parseBooleanFlag, z.boolean()).optional().default(false),
      previewText: z.string().trim().optional(),
      ctaText: z.string().trim().optional(),
      ctaUrl: z.string().trim().optional(),
      attachments: z.array(z.object({
        filename: z.string(),
        url: z.string(),
        mimeType: z.string().optional().default('application/octet-stream'),
        sizeBytes: z.number().optional().default(0),
        publicId: z.string().optional(),
        content: z.string().optional(),
      })).optional(),
    });

    const parsed = emailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid email parameters.' });
      return;
    }

    const { subject, message, imageOnly, previewText, ctaText, ctaUrl } = parsed.data;
    const allAttachments: BroadcastEmailAttachment[] = [...(parsed.data.attachments || [])];

    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length > 0) {
      for (const file of files) {
        const mime = file.mimetype || 'application/octet-stream';
        const isImg = isImageMime(mime, file.originalname);
        const byteSize = file.size || file.buffer.length;
        if (isImg && byteSize >= MAX_EMAIL_IMAGE_BYTES) {
          res.status(400).json({
            error: `Image "${file.originalname || 'image'}" is ${(byteSize / 1_000_000).toFixed(2)} MB. Email images must be under 1 MB.`,
            code: 'EMAIL_IMAGE_TOO_LARGE',
          });
          return;
        }
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: file.buffer,
          filename: file.originalname || 'attachment',
          folder: 'broadcast',
          mimeType: mime,
          resourceType: isImg ? 'image' : 'raw',
        });
        allAttachments.push({
          filename: file.originalname || 'attachment',
          url: uploaded.url,
          mimeType: mime,
          sizeBytes: file.size || file.buffer.length,
          publicId: uploaded.publicId,
          content: file.buffer.toString('base64'),
        });
      }
    }

    const hasImageAttachment = allAttachments.some(a => isImageMime(a.mimeType, a.filename));
    if (imageOnly && !hasImageAttachment) {
      res.status(400).json({ error: 'Please upload at least one image to send an image-only email.' });
      return;
    }
    if (!imageOnly && !hasImageAttachment && message.length < 5) {
      res.status(400).json({ error: 'Message body must be at least 5 characters (or attach an image to send image-only).' });
      return;
    }
    const effectiveAttachments = imageOnly
      ? allAttachments.filter(a => isImageMime(a.mimeType, a.filename))
      : allAttachments;

    const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');
    const brandLogoUrl = await getBrandLogoUrl();
    const { bodyHtml, isImageOnly } = buildCustomerEmailBodyHtml({
      recipientName: target.name,
      message,
      ctaText,
      ctaUrl,
      attachments: effectiveAttachments,
      origin,
      imageOnly,
    });

    const html = wrapInBrandEmailLayout({
      brandLogoUrl,
      brandName: BRAND_CONFIG.name,
      supportEmail: BRAND_CONFIG.supportEmail,
      preheader: previewText || subject,
      bodyHtml,
    });

    const textAttachments = effectiveAttachments.length > 0
      ? `\n\nAttachments:\n` + effectiveAttachments.map(a => `- ${a.filename}: ${a.url}`).join('\n')
      : '';

    const textIntro = isImageOnly ? subject : message;
    const job = await queue.enqueue({
      recipient: target.email,
      customerId: target.id,
      emailType: 'admin_direct_message',
      subject,
      html,
      text: `${textIntro}\n\n${ctaText && ctaUrl ? `${ctaText}: ${ctaUrl}\n\n` : ''}${textAttachments}\n\nWarm regards,\nSeth And Sons DryFruits`,
      attachments: effectiveAttachments.map(a => ({
        filename: a.filename,
        url: a.url,
        contentType: a.mimeType,
        sizeBytes: a.sizeBytes,
        publicId: a.publicId,
        content: a.content,
      })),
    });

    if (job.jobId) {
      await queue.processJobNow(job.jobId);
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'customer_email_sent',
      entityType: 'customer',
      entityId: target.id,
      details: { email: target.email, subject, attachmentsCount: allAttachments.length },
      ipAddress: req.ip || '',
    });

    res.json({ message: `Custom email dispatched to ${target.name} (${target.email})${allAttachments.length > 0 ? ` with ${allAttachments.length} attachment(s)` : ''}.` });
  });

  router.post('/customers/:id/coupon', requirePermission('customers'), async (req, res) => {
    const cust = await db.models.Customer.findOne({ id: req.params.id, role: 'customer' }).lean();
    if (!cust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const couponSchema = z.object({
      code: z.string().trim().optional(),
      title: z.string().trim().min(2).default('Exclusive Patron Privilege'),
      description: z.string().trim().optional().default(''),
      discountType: z.enum(['percentage', 'flat']),
      discountValue: z.number().positive('Discount value must be greater than zero'),
      minOrderValue: z.number().min(0).default(0),
      maxDiscount: z.number().positive().optional().nullable(),
      usageLimit: z.number().min(1).default(1),
      endDate: z.string().trim().optional().nullable(),
      sendEmail: z.boolean().default(false),
    });

    const parsed = couponSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid coupon details.' });
      return;
    }

    const data = parsed.data;
    const cleanCode = data.code
      ? data.code.toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      : `SETH-${cust.name.split(' ')[0].toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const existingCoupon = await db.models.Coupon.findOne({ code: cleanCode }).lean();
    if (existingCoupon) {
      res.status(400).json({ error: `Coupon code "${cleanCode}" already exists. Please choose a different code.` });
      return;
    }

    const now = new Date().toISOString();
    const newCoupon = await db.models.Coupon.create({
      id: `coup_${crypto.randomUUID()}`,
      code: cleanCode,
      title: data.title,
      description: data.description || `Personal discount exclusively granted to ${cust.name}`,
      discountType: data.discountType,
      discountValue: data.discountValue,
      minOrderValue: data.minOrderValue,
      maxDiscount: data.maxDiscount || null,
      startDate: now,
      endDate: data.endDate || null,
      applicableProducts: [],
      usageLimit: data.usageLimit,
      usedCount: 0,
      targetCustomerId: cust.id,
      targetEmail: cust.email,
      active: true,
      createdAt: now,
    });

    if (data.sendEmail) {
      const brandLogoUrl = await getBrandLogoUrl();
      const discountLabel = data.discountType === 'percentage' ? `${data.discountValue}% OFF` : `₹${data.discountValue} OFF`;
      const expiryText = data.endDate ? `Valid through: ${new Date(data.endDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'No expiry date';
      const origin = getRequestOrigin(req, config?.appUrl || 'http://localhost:3000');

      const bodyHtml = `
        <p style="margin:0 0 16px 0;font-size:16px;line-height:24px;color:#183D32;font-weight:600;">
          Namaste ${escapeHtml(cust.name)},
        </p>
        <p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:#27332D;">
          We are pleased to present you with an exclusive private coupon created specifically for your account.
        </p>
        <div style="background-color:#F8F6F0;border:2px dashed #C8A96B;border-radius:12px;padding:24px;text-align:center;margin:24px 0;">
          <div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#888B83;margin-bottom:8px;">Your Private Code</div>
          <div style="font-size:28px;font-weight:bold;letter-spacing:3px;color:#183D32;font-family:monospace;">${cleanCode}</div>
          <div style="font-size:18px;font-weight:600;color:#C8A96B;margin-top:10px;">${discountLabel}</div>
          <div style="font-size:12px;color:#5C6058;margin-top:8px;">
            ${data.minOrderValue > 0 ? `Minimum order: ₹${data.minOrderValue} • ` : ''}Usage limit: ${data.usageLimit} time(s) • ${expiryText}
          </div>
        </div>
        <div style="margin:28px 0;text-align:center;">
          ${ctaButtonHtml('Shop Our Reserve Now', `${origin}/catalog`)}
        </div>
      `;

      const html = wrapInBrandEmailLayout({
        brandLogoUrl,
        brandName: BRAND_CONFIG.name,
        supportEmail: BRAND_CONFIG.supportEmail,
        preheader: `Exclusive Coupon: Use code ${cleanCode} for ${discountLabel}`,
        bodyHtml,
      });

      const job = await queue.enqueue({
        recipient: cust.email,
        customerId: cust.id,
        emailType: 'targeted_coupon',
        subject: `A Special Gift For You: ${discountLabel} With Code ${cleanCode}`,
        html,
        text: `Namaste ${cust.name},\n\nEnjoy an exclusive discount code: ${cleanCode} (${discountLabel}).\n${expiryText}\n\nShop now: ${origin}/catalog`,
      });

      if (job.jobId) {
        await queue.processJobNow(job.jobId);
      }
    }

    await logAudit(db, {
      actorId: req.user?.id || 'admin',
      actorEmail: req.user?.email || 'admin@sethandsons.com',
      action: 'targeted_coupon_created',
      entityType: 'coupon',
      entityId: newCoupon.id,
      details: {
        customerId: cust.id,
        code: cleanCode,
        discountType: data.discountType,
        discountValue: data.discountValue,
      },
      ipAddress: req.ip || '',
    });

    res.json({
      coupon: newCoupon,
      message: `Exclusive coupon "${cleanCode}" generated for ${cust.name}${data.sendEmail ? ' and emailed to patron' : ''}.`,
    });
  });

  // =============================================
  // 6. SUPPLIERS & PURCHASES
  // =============================================
  router.get('/suppliers', requirePermission('suppliers'), async (_req, res) => {
    const [suppliers, purchases] = await Promise.all([
      db.models.Supplier.find({}, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.Purchase.find({}, { supplierId: 1, status: 1, totalAmount: 1, _id: 0 }).lean(),
    ]);

    const agg = new Map<string, { count: number; volume: number }>();
    for (const p of purchases) {
      const cur = agg.get(p.supplierId) || { count: 0, volume: 0 };
      cur.count += 1;
      if (p.status !== 'cancelled') cur.volume += Number(p.totalAmount || 0);
      agg.set(p.supplierId, cur);
    }

    res.json({
      suppliers: suppliers.map(s => {
        const st = agg.get(s.id) || { count: 0, volume: 0 };
        const normGstin = normalizeGstin(s.gstin);
        const gstCheck = normGstin ? validateGstin(normGstin) : null;
        return {
          ...s,
          gstin: normGstin || String(s.gstin || ''),
          gstStateCode: s.gstStateCode || gstCheck?.stateCode || '',
          gstStateName: s.gstStateName || gstCheck?.stateName || '',
          gstPan: s.gstPan || gstCheck?.pan || '',
          gstChecksumValid:
            typeof s.gstChecksumValid === 'boolean'
              ? s.gstChecksumValid
              : gstCheck
              ? gstCheck.valid
              : null,
          active: Boolean(s.active),
          totalPurchases: st.count,
          totalVolume: st.volume,
        };
      }),
    });
  });

  router.get('/suppliers/gst-config', requirePermission('suppliers'), (_req, res) => {
    const gstCfg = resolveGstRuntimeConfig(config);
    res.json({
      configured: Boolean(gstCfg.gstRapidApiKey?.trim()),
      host: gstCfg.gstRapidApiHost || 'gst-return-status.p.rapidapi.com',
      docsUrl: JAMKU_GST_APIDOCS_URL,
      rapidApiUrl: 'https://rapidapi.com/adarshmadrecha/api/gst-return-status',
    });
  });

  router.post('/suppliers/gst-lookup', requirePermission('suppliers'), async (req, res) => {
    const rawGstin = typeof req.body?.gstin === 'string' ? req.body.gstin : '';
    try {
      const gstCfg = resolveGstRuntimeConfig(config);
      const syncRes = await syncSupplierGstFromJamku(rawGstin, gstCfg);
      res.json(syncRes);
    } catch (err) {
      if (err instanceof GstServiceError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          retryAfterSeconds: err.retryAfterSeconds ?? null,
        });
        return;
      }
      res.status(502).json({ error: 'Unable to lookup GSTIN details right now.' });
    }
  });

  router.post('/suppliers', requirePermission('suppliers'), async (req, res) => {
    const b = req.body || {};
    const supplierName = typeof b.supplierName === 'string' ? b.supplierName.trim() : '';
    const businessName = typeof b.businessName === 'string' ? b.businessName.trim() : supplierName;
    const contactPerson = typeof b.contactPerson === 'string' ? b.contactPerson.trim() : supplierName;
    const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
    if (!supplierName || !phone) {
      res.status(400).json({ error: 'Supplier name and phone are required.' });
      return;
    }
    const cleanGstin = normalizeGstin(b.gstin);
    const gstCheck = cleanGstin ? validateGstin(cleanGstin) : null;
    const id = `sup_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await db.models.Supplier.create({
      id,
      supplierName,
      businessName,
      contactPerson,
      phone,
      email: b.email || '',
      address: b.address || '',
      gstin: cleanGstin,
      gstStateCode: gstCheck?.stateCode || '',
      gstStateName: gstCheck?.stateName || '',
      gstPan: gstCheck?.pan || '',
      gstChecksumValid: gstCheck ? gstCheck.valid : null,
      gstTurnoverSlab: typeof b.gstTurnoverSlab === 'string' ? b.gstTurnoverSlab.trim() : '',
      paymentTerms: b.paymentTerms || 'Net 15 Days',
      outstandingBalance: 0,
      notes: b.notes || '',
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    res.status(201).json({ message: 'Supplier added.', id });
  });

  router.put('/suppliers/:id', requirePermission('suppliers'), async (req, res) => {
    const b = req.body || {};
    const supplierName = typeof b.supplierName === 'string' ? b.supplierName.trim() : '';
    if (!supplierName) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }
    const existing = await db.models.Supplier.findOne({ id: req.params.id }).lean();
    const cleanGstin = normalizeGstin(b.gstin);
    const prevGstin = normalizeGstin(existing?.gstin);
    const gstinChanged = cleanGstin !== prevGstin;
    const gstCheck = cleanGstin ? validateGstin(cleanGstin) : null;

    const updates: Record<string, unknown> = {
      supplierName,
      businessName: b.businessName || supplierName,
      contactPerson: b.contactPerson || supplierName,
      phone: b.phone || '',
      email: b.email || '',
      address: b.address || '',
      gstin: cleanGstin,
      gstStateCode: gstCheck?.stateCode || '',
      gstStateName: gstCheck?.stateName || '',
      gstPan: gstCheck?.pan || '',
      gstChecksumValid: gstCheck ? gstCheck.valid : null,
      paymentTerms: b.paymentTerms || 'Net 15 Days',
      notes: b.notes || '',
      active: b.active !== false,
      updatedAt: new Date().toISOString(),
    };

    if (typeof b.gstTurnoverSlab === 'string') {
      updates.gstTurnoverSlab = b.gstTurnoverSlab.trim();
    }

    if (gstinChanged) {
      updates.gstProfile = null;
      updates.gstReturns = [];
      updates.gstFilingFrequency = null;
      updates.gstProfileMeta = null;
      updates.gstReturnsMeta = null;
      updates.gstLastSyncedAt = null;
      updates.gstLastSyncStatus = null;
      updates.gstLastSyncError = null;
      updates.gstRetryAfterSeconds = null;
    }

    await db.models.Supplier.updateOne({ id: req.params.id }, { $set: updates });
    res.json({ message: 'Supplier updated.' });
  });

  router.post('/suppliers/:id/gst-sync', requirePermission('suppliers'), async (req, res) => {
    const supplier = await db.models.Supplier.findOne({ id: req.params.id }).lean();
    if (!supplier) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }

    const rawGstin =
      typeof req.body?.gstin === 'string' && req.body.gstin.trim()
        ? req.body.gstin
        : supplier.gstin;
    if (!String(rawGstin || '').trim()) {
      res.status(400).json({ error: 'This supplier does not have a GSTIN saved yet.' });
      return;
    }

    try {
      const gstCfg = resolveGstRuntimeConfig(config);
      const cleanKeyGstin = normalizeGstin(String(rawGstin));
      const syncLockKey = `${supplier.id}:${cleanKeyGstin}`;
      let pendingSync = inFlightGstSync.get(syncLockKey);
      if (!pendingSync) {
        pendingSync = syncSupplierGstFromJamku(String(rawGstin), gstCfg).finally(() => {
          inFlightGstSync.delete(syncLockKey);
        });
        inFlightGstSync.set(syncLockKey, pendingSync);
      }
      const syncRes = await pendingSync;

      const profOk = syncRes.profileResult?.ok && syncRes.profileResult.data;
      const retOk = syncRes.returnsResult?.ok && syncRes.returnsResult.data;
      const anyPending = Boolean(syncRes.profileResult?.pending || syncRes.returnsResult?.pending);
      const anyNotFound = Boolean(syncRes.profileResult?.notFound && !profOk);

      const statusLabel =
        profOk && retOk
          ? 'synced'
          : anyPending
          ? 'data_not_ready'
          : anyNotFound
          ? 'not_found'
          : profOk || retOk
          ? 'partial'
          : 'error';

      const syncError =
        (!syncRes.profileResult?.ok ? syncRes.profileResult?.message : null) ||
        (!syncRes.returnsResult?.ok ? syncRes.returnsResult?.message : null) ||
        null;

      const setDoc: Record<string, unknown> = {
        gstin: syncRes.validation.gstin,
        gstStateCode: syncRes.validation.stateCode,
        gstStateName: syncRes.validation.stateName || '',
        gstPan: syncRes.validation.pan,
        gstChecksumValid: syncRes.validation.valid,
        gstLastSyncStatus: statusLabel,
        gstLastSyncError: syncError,
        gstRetryAfterSeconds: syncRes.rateHeaders.retryAfterSeconds ?? null,
        gstQuotaRemaining: syncRes.rateHeaders.remaining ?? null,
        gstQuotaLimit: syncRes.rateHeaders.limit ?? null,
        gstQuotaWindow: syncRes.rateHeaders.window ?? null,
        updatedAt: syncRes.syncedAt,
      };

      if (profOk || retOk || anyNotFound) {
        setDoc.gstLastSyncedAt = syncRes.syncedAt;
      }

      if (profOk && syncRes.profileResult?.data) {
        setDoc.gstProfile = syncRes.profileResult.data;
        setDoc.gstProfileMeta = syncRes.profileResult.data.meta || null;
      }
      if (retOk && syncRes.returnsResult?.data) {
        setDoc.gstReturns = syncRes.returnsResult.data.returns || [];
        setDoc.gstFilingFrequency = syncRes.returnsResult.data.filingFrequency || {};
        setDoc.gstReturnsMeta = syncRes.returnsResult.data.meta || null;
      }

      await db.models.Supplier.updateOne({ id: supplier.id }, { $set: setDoc });
      const updated = await db.models.Supplier.findOne({ id: supplier.id }, { _id: 0 }).lean();

      await logAudit(db, {
        actorId: req.user?.id || 'admin',
        actorEmail: req.user?.email || 'admin@sethandsons.com',
        action: 'supplier_gst_synced',
        entityType: 'supplier',
        entityId: supplier.id,
        details: {
          gstin: syncRes.validation.gstin,
          status: statusLabel,
          profileOk: Boolean(profOk),
          returnsOk: Boolean(retOk),
        },
        ipAddress: req.ip || '',
      });

      if (statusLabel === 'error') {
        const primaryErrCode =
          (!profOk && syncRes.profileResult?.errorCode) ||
          (!retOk && syncRes.returnsResult?.errorCode) ||
          'GST_SYNC_FAILED';
        const retryWait =
          syncRes.profileResult?.retryAfterSeconds ??
          syncRes.returnsResult?.retryAfterSeconds ??
          syncRes.rateHeaders.retryAfterSeconds ??
          null;
        if (primaryErrCode === 'RATE_LIMITED' || primaryErrCode === 'QUOTA_EXCEEDED') {
          res.status(429).json({
            error:
              syncError ||
              'RapidAPI GST rate limit reached. Please wait a few seconds before syncing again.',
            code: primaryErrCode,
            retryAfterSeconds: retryWait ?? 5,
            supplier: updated,
            profileResult: syncRes.profileResult,
            returnsResult: syncRes.returnsResult,
            rateHeaders: syncRes.rateHeaders,
          });
          return;
        }
      }

      res.json({
        supplier: updated,
        profileResult: syncRes.profileResult,
        returnsResult: syncRes.returnsResult,
        rateHeaders: syncRes.rateHeaders,
        pendingReason:
          syncRes.profileResult?.pendingReason ||
          syncRes.returnsResult?.pendingReason ||
          null,
        message:
          statusLabel === 'synced'
            ? 'GST profile and return filings synced cleanly.'
            : syncError || 'GST sync completed with notices.',
      });
    } catch (err) {
      if (err instanceof GstServiceError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          retryAfterSeconds: err.retryAfterSeconds ?? null,
        });
        return;
      }
      res.status(502).json({ error: 'Unable to sync GST details right now.' });
    }
  });

  router.delete('/suppliers/:id', requirePermission('suppliers'), async (req, res) => {
    const linked = await db.models.Purchase.countDocuments({ supplierId: req.params.id });
    if (linked > 0) {
      res.status(400).json({ error: 'Cannot delete supplier with existing purchase orders.' });
      return;
    }
    await db.models.Supplier.deleteOne({ id: req.params.id });
    res.json({ message: 'Supplier removed.' });
  });

  router.get('/suppliers/:id/history', requirePermission('suppliers'), async (req, res) => {
    const purchases = await db.models.Purchase.find({ supplierId: req.params.id }, { _id: 0 })
      .sort({ purchaseDate: -1 })
      .lean();
    res.json({ purchases });
  });

  const purchaseInvoiceFileSchema = z.object({
    url: z.string().trim().min(1),
    label: z.string().trim().optional().default(''),
    purchaseNumber: z.string().trim().optional().nullable(),
    supplierName: z.string().trim().optional().nullable(),
    uploadedAt: z.string().trim().optional().nullable(),
  });

  type NormalizedPurchaseInvoice = {
    url: string;
    label: string;
    purchaseNumber?: string | null;
    supplierName?: string | null;
    uploadedAt?: string | null;
  };

  const purchaseShippingBreakdownItemSchema = z.object({
    purchaseNumber: z.string().trim().min(1),
    supplierName: z.string().trim().optional().nullable(),
    amount: z.number().min(0),
    sourceType: z.enum(['purchase', 'procurement']).optional().default('purchase'),
  });

  type NormalizedShippingEntry = {
    purchaseNumber: string;
    supplierName: string | null;
    amount: number;
    sourceType: 'purchase' | 'procurement';
  };

  function normalizeShippingBreakdown(
    po: any,
    fallbackSupplierName?: string
  ): NormalizedShippingEntry[] {
    const round2 = (n: number) => Number(n.toFixed(2));
    const supFallback = fallbackSupplierName || (po?.supplierName ? String(po.supplierName) : null);
    if (Array.isArray(po?.shippingBreakdown) && po.shippingBreakdown.length > 0) {
      const seen = new Set<string>();
      const out: NormalizedShippingEntry[] = [];
      for (const entry of po.shippingBreakdown) {
        const ref = String(entry?.purchaseNumber || '').trim();
        if (!ref) continue;
        const key = `${entry?.sourceType || 'purchase'}:${ref}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          purchaseNumber: ref,
          supplierName: entry?.supplierName ? String(entry.supplierName).trim() : supFallback,
          amount: round2(Math.max(0, Number(entry?.amount || 0))),
          sourceType: entry?.sourceType === 'procurement' ? 'procurement' : 'purchase',
        });
      }
      if (out.length > 0) return out;
    }
    const poNum = po?.purchaseNumber ? String(po.purchaseNumber) : '';
    if (!poNum) return [];
    return [
      {
        purchaseNumber: poNum,
        supplierName: supFallback,
        amount: round2(Math.max(0, Number(po?.additionalExpenses || 0))),
        sourceType: 'purchase',
      },
    ];
  }

  function normalizePurchaseInvoices(
    po: any,
    fallbackSupplierName?: string
  ): NormalizedPurchaseInvoice[] {
    const out: NormalizedPurchaseInvoice[] = [];
    const seen = new Set<string>();
    const poNum = po?.purchaseNumber ? String(po.purchaseNumber) : null;
    const supName = fallbackSupplierName || (po?.supplierName ? String(po.supplierName) : null);

    const pushOne = (raw: any) => {
      const url = typeof raw === 'string' ? raw.trim() : String(raw?.url || '').trim();
      if (!url || seen.has(url)) return;
      seen.add(url);
      const itemPoNum = (typeof raw === 'object' && raw?.purchaseNumber) || poNum || null;
      const itemSupName = (typeof raw === 'object' && raw?.supplierName) || supName || null;
      const rawLabel = typeof raw === 'object' && raw?.label ? String(raw.label).trim() : '';
      const defaultLabel = itemPoNum
        ? itemSupName
          ? `${itemPoNum} (${itemSupName})`
          : itemPoNum
        : 'Purchase Invoice';
      out.push({
        url,
        label: rawLabel || defaultLabel,
        purchaseNumber: itemPoNum,
        supplierName: itemSupName,
        uploadedAt:
          (typeof raw === 'object' && raw?.uploadedAt) || po?.updatedAt || po?.createdAt || null,
      });
    };

    if (Array.isArray(po?.invoiceFiles)) {
      for (const entry of po.invoiceFiles) pushOne(entry);
    }
    if (po?.invoiceFile) {
      pushOne(po.invoiceFile);
    }
    return out;
  }

  router.get('/purchases', requirePermission('purchases'), async (_req, res) => {
    const [purchases, allProcurements, suppliers, items, products] = await Promise.all([
      db.models.Purchase.find({}, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.ProcurementRecord.find({ status: { $ne: 'CANCELLED' } }, { _id: 0 })
        .sort({ createdAt: -1 })
        .lean(),
      db.models.Supplier.find({}, { id: 1, supplierName: 1, businessName: 1, _id: 0 }).lean(),
      db.models.PurchaseItem.find({}, { _id: 0 }).lean(),
      db.models.Product.find({}, { id: 1, name: 1, unit: 1, weightLabel: 1, sku: 1, _id: 0 }).lean(),
    ]);
    const supMap = new Map(suppliers.map(s => [s.id, s]));
    const prodMap = new Map(products.map(p => [p.id, p]));
    const round2 = (n: number) => Number(n.toFixed(2));

    // Separate standalone (active table rows) vs merged procurements (already folded into a Purchase header)
    const activeProcurements = allProcurements.filter((pr: any) => !pr.mergedIntoPurchaseId);
    const mergedProcurements = allProcurements.filter((pr: any) => Boolean(pr.mergedIntoPurchaseId));
    const mergedProcByNumber = new Map<string, any>();
    const mergedProcsByPoId = new Map<string, any[]>();
    for (const pr of mergedProcurements as any[]) {
      if (pr.procurementNumber) mergedProcByNumber.set(String(pr.procurementNumber), pr);
      const targetId = String(pr.mergedIntoPurchaseId);
      const list = mergedProcsByPoId.get(targetId) || [];
      list.push(pr);
      mergedProcsByPoId.set(targetId, list);
    }

    let suratPoCount = 0;
    let suratSpend = 0;
    let nonSuratPoCount = 0;
    let nonSuratPoSpend = 0;
    let mergedNonSuratCount = 0;
    let mergedNonSuratSpend = 0;

    const enrichedPurchases = purchases.map((p: any) => {
      const s = supMap.get(p.supplierId);
      const invType = normalizeInventoryType((p as any).inventoryType, 'SURAT');
      const poItems = items
        .filter(it => it.purchaseId === p.id)
        .map((it: any) => {
          const pr = prodMap.get(it.productId);
          return {
            ...it,
            productName: it.productName || pr?.name || it.productId,
            unit: pr?.unit || 'kg',
            weightLabel: pr?.weightLabel || null,
            sku: pr?.sku || '',
            inventoryType: normalizeInventoryType(it.inventoryType, invType),
          };
        });
      const itemPools = Array.from(new Set(poItems.map(it => it.inventoryType)));
      const hasMixedPools = itemPools.length > 1;
      const poTotal = round2(Math.max(0, Number(p.totalAmount || 0)));

      let poSuratAmount = 0;
      let poNonSuratAmount = 0;
      let poMergedNonSuratEntries = 0;

      if (invType === 'SURAT') {
        suratPoCount += 1;
        const consumedProcNums = new Set<string>();
        const nonSuratSourceRefs = new Set<string>();
        let nonSuratSum = 0;

        for (const it of poItems) {
          if (it.inventoryType !== 'NON_SURAT') continue;
          const ref = it.sourceRef ? String(it.sourceRef) : '';
          if (ref && mergedProcByNumber.has(ref)) {
            if (!consumedProcNums.has(ref)) {
              nonSuratSum += Number(mergedProcByNumber.get(ref).totalCost || 0);
              consumedProcNums.add(ref);
              nonSuratSourceRefs.add(ref);
            }
          } else {
            nonSuratSum += Number(it.totalCost || 0);
            nonSuratSourceRefs.add(ref || String(it.id || it.productId));
          }
        }

        // Also include any ProcurementRecords explicitly stamped as merged into this Surat PO
        const linkedMergedProcs = mergedProcsByPoId.get(String(p.id)) || [];
        for (const mpr of linkedMergedProcs) {
          const ref = String(mpr.procurementNumber || mpr.id);
          if (!consumedProcNums.has(ref)) {
            nonSuratSum += Number(mpr.totalCost || 0);
            consumedProcNums.add(ref);
            nonSuratSourceRefs.add(ref);
          }
        }

        poNonSuratAmount = round2(Math.min(poTotal, Math.max(0, nonSuratSum)));
        poSuratAmount = round2(Math.max(0, poTotal - poNonSuratAmount));
        poMergedNonSuratEntries = nonSuratSourceRefs.size;

        suratSpend += poSuratAmount;
        if (poNonSuratAmount > 0) {
          mergedNonSuratSpend += poNonSuratAmount;
          mergedNonSuratCount += Math.max(1, poMergedNonSuratEntries);
        }
      } else {
        nonSuratPoCount += 1;
        if (hasMixedPools) {
          const suratSum = poItems
            .filter(it => it.inventoryType === 'SURAT')
            .reduce((acc, it) => acc + Number(it.totalCost || 0), 0);
          poSuratAmount = round2(Math.min(poTotal, Math.max(0, suratSum)));
          poNonSuratAmount = round2(Math.max(0, poTotal - poSuratAmount));
          suratSpend += poSuratAmount;
          nonSuratPoSpend += poNonSuratAmount;
        } else {
          poNonSuratAmount = poTotal;
          nonSuratPoSpend += poTotal;
        }
      }

      const supplierName = s?.supplierName || 'Supplier';
      const normalizedInvoices = normalizePurchaseInvoices(p, supplierName);
      const normalizedShipping = normalizeShippingBreakdown(p, supplierName);
      return {
        ...p,
        inventoryType: invType,
        hasMixedPools,
        itemPools,
        suratAmount: poSuratAmount,
        nonSuratAmount: poNonSuratAmount,
        mergedNonSuratCount: poMergedNonSuratEntries,
        supplierName,
        businessName: s?.businessName || '',
        invoiceFile: normalizedInvoices[0]?.url || p.invoiceFile || null,
        invoiceFiles: normalizedInvoices,
        shippingBreakdown: normalizedShipping,
        items: poItems,
      };
    });

    const enrichedProcurements = activeProcurements.map((pr: any) => {
      const s = pr.supplierId ? supMap.get(pr.supplierId) : null;
      const pd = prodMap.get(pr.productId);
      return {
        ...pr,
        inventoryType: 'NON_SURAT' as const,
        supplierName: pr.supplierName || s?.supplierName || 'Supplier',
        unit: pd?.unit || 'kg',
      };
    });

    const nonSuratProcSpend = enrichedProcurements.reduce((s, pr) => s + Number(pr.totalCost || 0), 0);
    const totalNonSuratSpend = round2(nonSuratPoSpend + nonSuratProcSpend + mergedNonSuratSpend);
    const totalCombinedSpend = round2(suratSpend + totalNonSuratSpend);
    const standaloneNonSuratCount = nonSuratPoCount + enrichedProcurements.length;

    const warehouseSummary = {
      suratCount: suratPoCount,
      suratSpend: round2(suratSpend),
      nonSuratPoCount,
      nonSuratPoSpend: round2(nonSuratPoSpend),
      nonSuratProcurementCount: enrichedProcurements.length,
      nonSuratProcurementSpend: round2(nonSuratProcSpend),
      mergedNonSuratCount,
      mergedNonSuratSpend: round2(mergedNonSuratSpend),
      nonSuratStandaloneCount: standaloneNonSuratCount,
      nonSuratCount: standaloneNonSuratCount + mergedNonSuratCount,
      nonSuratSpend: totalNonSuratSpend,
      totalCombinedCount: enrichedPurchases.length + enrichedProcurements.length,
      totalCombinedSpend,
    };

    res.json({
      purchases: enrichedPurchases,
      nonSuratProcurements: enrichedProcurements,
      warehouseSummary,
    });
  });

  router.get('/purchases/uploaded-invoices', requirePermission('purchases'), async (_req, res) => {
    try {
      if (!mediaStorage.listFolderAssets) {
        res.json({ invoices: [] });
        return;
      }
      const [assets, purchases] = await Promise.all([
        mediaStorage.listFolderAssets({ folder: 'invoices', maxResults: 100 }),
        db.models.Purchase.find({}, { purchaseNumber: 1, invoiceFile: 1, invoiceFiles: 1, _id: 0 }).lean(),
      ]);

      const urlToPoNumbers = new Map<string, string[]>();
      const register = (url: string, poNum: string) => {
        if (!url) return;
        const list = urlToPoNumbers.get(url) || [];
        if (!list.includes(poNum)) list.push(poNum);
        urlToPoNumbers.set(url, list);
      };

      for (const po of purchases as any[]) {
        const poNum = String(po.purchaseNumber || '');
        if (po.invoiceFile) register(String(po.invoiceFile).trim(), poNum);
        if (Array.isArray(po.invoiceFiles)) {
          for (const entry of po.invoiceFiles) {
            const u = typeof entry === 'string' ? entry : entry?.url;
            if (u) register(String(u).trim(), poNum);
          }
        }
      }

      const invoices = assets
        .map(a => {
          const linkedPurchaseNumbers = urlToPoNumbers.get(a.url) || [];
          const fileName = a.publicId.split('/').pop() || a.publicId || 'invoice';
          return {
            url: a.url,
            publicId: a.publicId,
            fileName,
            format: a.format,
            bytes: a.bytes,
            createdAt: a.createdAt,
            linkedPurchaseNumbers,
            isUnlinked: linkedPurchaseNumbers.length === 0,
          };
        })
        .sort((a, b) => {
          if (a.isUnlinked !== b.isUnlinked) return a.isUnlinked ? -1 : 1;
          return b.createdAt.localeCompare(a.createdAt);
        });

      res.json({ invoices });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to list uploaded invoices from Cloudinary.',
      });
    }
  });

  router.post(
    '/purchases/upload-invoice',
    requirePermission('purchases'),
    invoiceDocUpload.single('invoice'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Upload a valid invoice image or PDF.' });
        return;
      }
      try {
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: req.file.buffer,
          filename: req.file.originalname,
          folder: 'invoices',
          mimeType: req.file.mimetype,
          resourceType: req.file.mimetype === 'application/pdf' ? 'raw' : 'auto',
        });
        res.json({ invoiceFile: uploaded.url, publicId: uploaded.publicId });
      } catch (err) {
        const sc = (err as { statusCode?: number }).statusCode || 500;
        res.status(sc).json({ error: err instanceof Error ? err.message : 'Cloudinary invoice upload failed.' });
      }
    }
  );

  router.post('/purchases', requirePermission('purchases'), async (req, res) => {
    const schema = z.object({
      supplierId: z.string().min(1),
      inventoryType: z.enum(['SURAT', 'NON_SURAT']).optional().default('SURAT'),
      relatedRequestId: z.string().optional().nullable(),
      relatedOrderNumber: z.string().optional().nullable(),
      purchaseDate: z.string().min(4),
      additionalExpenses: z.number().min(0).default(0),
      shippingBreakdown: z.array(purchaseShippingBreakdownItemSchema).optional(),
      paidAmount: z.number().min(0).default(0),
      paymentStatus: z.enum(['pending', 'partial', 'paid']).default('pending'),
      receiveImmediately: z.boolean().default(true),
      invoiceFile: z.string().optional().nullable(),
      invoiceFiles: z.array(purchaseInvoiceFileSchema).optional(),
      notes: z.string().optional().default(''),
      tracking: optionalPurchaseTrackingSchema.optional().nullable(),
      items: z
        .array(
          z.object({
            productId: z.string().min(1),
            quantity: z.number().positive(),
            purchasePrice: z.number().positive(),
            gstRate: z.number().min(0).max(28).default(5),
            batchNumber: z.string().optional(),
            expiryDate: z.string().optional(),
            inventoryType: z.enum(['SURAT', 'NON_SURAT']).optional().nullable(),
            sourceRef: z.string().optional().nullable(),
            sourceSupplierName: z.string().optional().nullable(),
          })
        )
        .min(1, 'At least one purchase item is required'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid purchase order' });
      return;
    }

    const d = parsed.data;
    const supp = await db.models.Supplier.findOne({ id: d.supplierId }).lean();
    if (!supp) {
      res.status(404).json({ error: 'Selected supplier not found.' });
      return;
    }

    const prodIds = d.items.map(i => i.productId);
    const prods = await db.models.Product.find({ id: { $in: prodIds } }, { id: 1, name: 1, _id: 0 }).lean();
    const prodNameMap = new Map(prods.map(p => [p.id, p.name]));

    let subtotal = 0;
    let gstAmount = 0;
    const computedItems = d.items.map(it => {
      const lineSub = Math.round(it.quantity * it.purchasePrice);
      const lineGst = Math.round(lineSub * (it.gstRate / 100));
      subtotal += lineSub;
      gstAmount += lineGst;
      return { ...it, lineTotal: lineSub + lineGst, lineGst };
    });

    const totalAmount = subtotal + gstAmount + d.additionalExpenses;
    const paidAmount = d.paymentStatus === 'paid' ? totalAmount : d.paidAmount;
    const id = `po_${crypto.randomUUID()}`;
    const purchaseNumber = `AS-PO-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;
    const now = new Date().toISOString();
    const status = d.receiveImmediately ? 'received' : 'ordered';
    const initialTracking =
      d.tracking && d.tracking.courierPartner && d.tracking.trackingNumber
        ? buildNextPurchaseTrackingState(
            null,
            {
              courierPartner: d.tracking.courierPartner,
              trackingNumber: d.tracking.trackingNumber,
              trackingUrl: d.tracking.trackingUrl || '',
              currentStatus: d.tracking.currentStatus || (d.receiveImmediately ? 'delivered' : 'dispatched'),
              currentLocation: d.tracking.currentLocation || '',
              estimatedDeliveryDate: d.tracking.estimatedDeliveryDate || '',
              remarks: d.tracking.remarks || '',
            },
            req.user!.name || req.user!.email,
            now
          )
        : null;

    const createInvoices = normalizePurchaseInvoices(
      {
        purchaseNumber,
        invoiceFile: d.invoiceFile || null,
        invoiceFiles: d.invoiceFiles || [],
        createdAt: now,
      },
      supp.supplierName
    );

    const createShippingBreakdown: NormalizedShippingEntry[] = [
      {
        purchaseNumber,
        supplierName: supp.supplierName || null,
        amount: Number(Math.max(0, Number(d.additionalExpenses || 0)).toFixed(2)),
        sourceType: 'purchase',
      },
    ];

    await db.models.Purchase.create({
      id,
      purchaseNumber,
      supplierId: d.supplierId,
      inventoryType: d.inventoryType || 'SURAT',
      relatedRequestId: d.relatedRequestId || null,
      relatedOrderNumber: d.relatedOrderNumber || null,
      subtotal,
      gstAmount,
      additionalExpenses: d.additionalExpenses,
      shippingBreakdown: createShippingBreakdown,
      totalAmount,
      paidAmount,
      paymentStatus: d.paymentStatus,
      status,
      invoiceFile: createInvoices[0]?.url || null,
      invoiceFiles: createInvoices,
      notes: d.notes,
      tracking: initialTracking,
      purchaseDate: d.purchaseDate,
      receivedAt: d.receiveImmediately ? now : null,
      createdBy: req.user!.email,
      createdAt: now,
      updatedAt: now,
    });

    await db.models.PurchaseItem.insertMany(
      computedItems.map(ci => ({
        id: `poi_${crypto.randomUUID()}`,
        purchaseId: id,
        productId: ci.productId,
        productName: prodNameMap.get(ci.productId) || ci.productId,
        quantity: ci.quantity,
        purchasePrice: ci.purchasePrice,
        gstRate: ci.gstRate,
        totalCost: ci.lineTotal,
        batchNumber: ci.batchNumber || null,
        expiryDate: ci.expiryDate || null,
      }))
    );

    if (paidAmount > 0) {
      await db.models.Payment.create({
        id: `pay_${crypto.randomUUID()}`,
        paymentType: 'supplier_payment',
        referenceId: purchaseNumber,
        purchaseId: id,
        supplierId: d.supplierId,
        amount: paidAmount,
        method: 'Bank Transfer',
        status: 'completed',
        notes: `Initial payment for PO #${purchaseNumber}`,
        recordedBy: req.user!.email,
        createdAt: now,
      });
    }

    if (d.receiveImmediately) {
      await applyPurchaseToInventory(id, req.user!.id, req.user!.name);
    }

    if (d.relatedOrderNumber) {
      await db.models.Order.updateOne(
        { orderNumber: d.relatedOrderNumber },
        {
          $addToSet: { linkedPurchaseIds: id },
          $set: {
            updatedAt: now,
          },
        }
      );
      await db.models.Order.updateOne(
        { orderNumber: d.relatedOrderNumber, procurementAllocationStatus: 'AWAITING_PO' },
        {
          $set: {
            procurementAllocationStatus: 'PO_CREATED',
            updatedAt: now,
          },
        }
      );
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'purchase_created',
      entityType: 'purchase',
      entityId: purchaseNumber,
      details: { totalAmount, status, itemCount: d.items.length },
      ipAddress: req.ip || '',
    });

    res.status(201).json({
      message: `Purchase order ${purchaseNumber} saved (${status}).`,
      id,
      purchaseNumber,
      tracking: initialTracking,
    });
  });

  router.post('/purchases/merge', requirePermission('purchases'), async (req, res) => {
    const schema = z.object({
      purchaseIds: z.array(z.string().trim().min(1)).optional().default([]),
      procurementIds: z.array(z.string().trim().min(1)).optional().default([]),
      primaryPurchaseId: z.string().trim().min(1).optional(),
      primaryProcurementId: z.string().trim().min(1).optional(),
      purchaseDate: z.string().trim().min(4).optional(),
      notes: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid merge request.' });
      return;
    }

    const uniquePoIds = Array.from(new Set(parsed.data.purchaseIds));
    const uniqueProcIds = Array.from(new Set(parsed.data.procurementIds));
    const totalSelectedCount = uniquePoIds.length + uniqueProcIds.length;
    if (totalSelectedCount < 2) {
      res.status(400).json({ error: 'Select at least 2 purchases or procurement records to merge.' });
      return;
    }

    const [selectedPos, selectedProcs] = await Promise.all([
      uniquePoIds.length > 0
        ? db.models.Purchase.find({ id: { $in: uniquePoIds } }).lean()
        : Promise.resolve([] as any[]),
      uniqueProcIds.length > 0
        ? db.models.ProcurementRecord.find({ id: { $in: uniqueProcIds } }).lean()
        : Promise.resolve([] as any[]),
    ]);

    if (selectedPos.length !== uniquePoIds.length) {
      res.status(404).json({ error: 'One or more selected purchase orders could not be found.' });
      return;
    }
    if (selectedProcs.length !== uniqueProcIds.length) {
      res.status(404).json({ error: 'One or more selected Non-Surat procurement records could not be found.' });
      return;
    }

    const alreadyMergedProc = selectedProcs.find((pr: any) => Boolean(pr.mergedIntoPurchaseId));
    if (alreadyMergedProc) {
      res.status(400).json({
        error: `Procurement #${alreadyMergedProc.procurementNumber} has already been merged into #${alreadyMergedProc.mergedIntoPurchaseNumber || alreadyMergedProc.mergedIntoPurchaseId}.`,
      });
      return;
    }

    // Validate status compatibility across Purchase orders and Non-Surat Procurements
    const normalizedStatuses = new Set<string>();
    for (const p of selectedPos as any[]) {
      const st = String(p.status || 'ordered');
      if (st === 'cancelled') {
        res.status(400).json({ error: 'Cancelled purchase orders cannot be merged.' });
        return;
      }
      normalizedStatuses.add(st === 'received' ? 'received' : 'ordered');
    }
    for (const pr of selectedProcs as any[]) {
      const st = String(pr.status || 'PENDING').toUpperCase();
      if (st === 'CANCELLED') {
        res.status(400).json({ error: 'Cancelled procurement records cannot be merged.' });
        return;
      }
      if (st === 'PARTIALLY_RECEIVED') {
        res.status(400).json({
          error: `Partially received procurement #${pr.procurementNumber} cannot be merged until fully received or completed.`,
        });
        return;
      }
      normalizedStatuses.add(st === 'RECEIVED' ? 'received' : 'ordered');
    }
    if (normalizedStatuses.size > 1) {
      res.status(400).json({
        error: 'Cannot merge Received and Ordered/Pending records together. Please select records with the same receipt status so inventory reversal remains accurate.',
      });
      return;
    }
    const mergedStatus: 'received' | 'ordered' = normalizedStatuses.has('received') ? 'received' : 'ordered';

    // Track inventory pools (cross-pool merge is ALLOWED — each PurchaseItem retains its own inventoryType!)
    const pools = new Set<string>();
    for (const p of selectedPos as any[]) pools.add(normalizeInventoryType(p.inventoryType, 'SURAT'));
    if (selectedProcs.length > 0) pools.add('NON_SURAT');
    const crossPoolMerge = pools.size > 1;

    // Gather all supplier IDs across POs and Procurements
    const suppliersSet = new Set<string>();
    for (const p of selectedPos as any[]) {
      if (p.supplierId) suppliersSet.add(String(p.supplierId));
    }
    for (const pr of selectedProcs as any[]) {
      if (pr.supplierId) suppliersSet.add(String(pr.supplierId));
    }
    const supplierNameMap = new Map<string, string>();
    const supplierDocs =
      suppliersSet.size > 0
        ? await db.models.Supplier.find(
            { id: { $in: Array.from(suppliersSet) } },
            { id: 1, supplierName: 1, outstandingBalance: 1, _id: 0 }
          ).lean()
        : [];
    for (const s of supplierDocs as any[]) {
      supplierNameMap.set(String(s.id), String(s.supplierName || s.id));
    }
    for (const pr of selectedProcs as any[]) {
      if (pr.supplierId && pr.supplierName && !supplierNameMap.has(String(pr.supplierId))) {
        supplierNameMap.set(String(pr.supplierId), String(pr.supplierName));
      }
    }
    const crossSupplierMerge = suppliersSet.size > 1;

    const round2 = (n: number) => Number(n.toFixed(2));
    const now = new Date().toISOString();
    const mergeDateLabel = now.slice(0, 10);

    // Helper: split a ProcurementRecord totalCost cleanly into itemSubtotal + shippingCharges so sum === totalCost
    const splitProcCost = (pr: any) => {
      const total = round2(Math.max(0, Number(pr.totalCost || 0)));
      const ship = round2(Math.max(0, Number(pr.shippingCharges || 0)));
      const storedSub = Number(pr.itemSubtotal ?? NaN);
      const sub =
        Number.isFinite(storedSub) && storedSub > 0 && Math.abs(storedSub + ship - total) <= 0.05
          ? round2(storedSub)
          : round2(Math.max(0, total - ship));
      return { sub, ship, total };
    };

    const poSubtotal = selectedPos.reduce((s: number, p: any) => s + Number(p.subtotal || 0), 0);
    const poGst = selectedPos.reduce((s: number, p: any) => s + Number(p.gstAmount || 0), 0);
    const poFreight = selectedPos.reduce((s: number, p: any) => s + Number(p.additionalExpenses || 0), 0);
    const poTotal = selectedPos.reduce((s: number, p: any) => s + Number(p.totalAmount || 0), 0);
    const poPaid = selectedPos.reduce((s: number, p: any) => s + Number(p.paidAmount || 0), 0);

    const procCosts = selectedProcs.map((pr: any) => ({ pr, ...splitProcCost(pr) }));
    const procSubtotal = procCosts.reduce((s, x) => s + x.sub, 0);
    const procFreight = procCosts.reduce((s, x) => s + x.ship, 0);
    const procTotal = procCosts.reduce((s, x) => s + x.total, 0);

    // Strictly additive totals — ZERO changes to inventory stock or valuation
    // ProcurementRecords are already settled (never touch Supplier.outstandingBalance), so their total counts as paid
    const subtotal = round2(poSubtotal + procSubtotal);
    const gstAmount = round2(poGst);
    const additionalExpenses = round2(poFreight + procFreight);
    const totalAmount = round2(poTotal + procTotal);
    const paidAmount = round2(Math.min(totalAmount, poPaid + procTotal));
    const paymentStatus: 'pending' | 'partial' | 'paid' =
      paidAmount >= totalAmount && totalAmount > 0
        ? 'paid'
        : paidAmount > 0
          ? 'partial'
          : 'pending';

    let primaryPo: any = null;
    let secondaryPos: any[] = [];
    let createdFromProcOnly = false;
    let primaryProc: any = null;

    if (selectedPos.length > 0) {
      primaryPo =
        (parsed.data.primaryPurchaseId && selectedPos.find((p: any) => p.id === parsed.data.primaryPurchaseId)) ||
        [...selectedPos].sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
      secondaryPos = selectedPos.filter((p: any) => p.id !== primaryPo.id);
    } else {
      // Only Non-Surat Procurement records selected — create 1 unified Purchase header keeping primary's number
      createdFromProcOnly = true;
      primaryProc =
        (parsed.data.primaryProcurementId &&
          selectedProcs.find((pr: any) => pr.id === parsed.data.primaryProcurementId)) ||
        [...selectedProcs].sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
      const fallbackSupplierId =
        primaryProc.supplierId || selectedProcs.find((pr: any) => Boolean(pr.supplierId))?.supplierId || null;
      if (!fallbackSupplierId) {
        res.status(400).json({
          error: 'At least one selected Non-Surat procurement must have a supplier assigned before merging.',
        });
        return;
      }
      const existingPoWithSameNum = await db.models.Purchase.findOne(
        { purchaseNumber: primaryProc.procurementNumber },
        { id: 1 }
      ).lean();
      const newPoId = `po_${crypto.randomUUID()}`;
      const newPoNumber = existingPoWithSameNum
        ? `AS-PO-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`
        : String(primaryProc.procurementNumber);
      const baseDate = parsed.data.purchaseDate || String(primaryProc.createdAt || now).slice(0, 10);
      const resolvedReceivedAtProc =
        mergedStatus === 'received'
          ? primaryProc.actualArrivalDate
            ? new Date(primaryProc.actualArrivalDate).toISOString()
            : primaryProc.updatedAt || now
          : null;

      primaryPo = {
        id: newPoId,
        purchaseNumber: newPoNumber,
        supplierId: String(fallbackSupplierId),
        inventoryType: 'NON_SURAT',
        relatedRequestId: primaryProc.relatedRequestId || selectedProcs.find((pr: any) => Boolean(pr.relatedRequestId))?.relatedRequestId || null,
        relatedOrderNumber: null,
        purchaseDate: baseDate,
        invoiceFile: null,
        tracking:
          primaryProc.tracking || selectedProcs.find((pr: any) => Boolean(pr.tracking))?.tracking || null,
        status: mergedStatus,
        receivedAt: resolvedReceivedAtProc,
        notes: '',
      };
    }

    const secondaryIds = secondaryPos.map(p => String(p.id));
    const secondaryNumbers = secondaryPos.map(p => String(p.purchaseNumber));
    const mergedProcIds = selectedProcs.map((pr: any) => String(pr.id));
    const mergedProcNumbers = selectedProcs.map((pr: any) => String(pr.procurementNumber));

    const absorbedLabels: string[] = [];
    for (const p of secondaryPos) {
      const supName = supplierNameMap.get(String(p.supplierId));
      const poolLabel = normalizeInventoryType(p.inventoryType, 'SURAT') === 'NON_SURAT' ? 'Non-Surat PO' : 'Surat PO';
      const tags = [crossSupplierMerge && supName ? supName : '', crossPoolMerge ? poolLabel : '']
        .filter(Boolean)
        .join(', ');
      absorbedLabels.push(tags ? `${String(p.purchaseNumber)} (${tags})` : String(p.purchaseNumber));
    }
    for (const pr of selectedProcs as any[]) {
      if (createdFromProcOnly && pr.id === primaryProc?.id) continue;
      const supName = pr.supplierName || (pr.supplierId ? supplierNameMap.get(String(pr.supplierId)) : '');
      const tags = [crossSupplierMerge && supName ? supName : '', 'Non-Surat Proc.']
        .filter(Boolean)
        .join(', ');
      absorbedLabels.push(tags ? `${String(pr.procurementNumber)} (${tags})` : String(pr.procurementNumber));
    }

    // Preserve ALL invoices across the primary PO and every merged secondary PO (deduped by URL)
    const mergedInvoiceFiles: NormalizedPurchaseInvoice[] = [];
    const seenInvoiceUrls = new Set<string>();
    const appendPoInvoices = (poDoc: any) => {
      const supName = supplierNameMap.get(String(poDoc.supplierId || '')) || undefined;
      for (const inv of normalizePurchaseInvoices(poDoc, supName)) {
        if (seenInvoiceUrls.has(inv.url)) continue;
        seenInvoiceUrls.add(inv.url);
        mergedInvoiceFiles.push(inv);
      }
    };
    if (!createdFromProcOnly) {
      appendPoInvoices(primaryPo);
      for (const sec of secondaryPos) appendPoInvoices(sec);
    }
    // Preserve exact per-purchase shipping charges across every merged PO & Non-Surat Procurement (including ₹0)
    const mergedShippingBreakdown: NormalizedShippingEntry[] = [];
    const seenShippingKeys = new Set<string>();
    const appendShippingEntry = (entry: NormalizedShippingEntry) => {
      const key = `${entry.sourceType}:${entry.purchaseNumber}`;
      if (seenShippingKeys.has(key)) return;
      seenShippingKeys.add(key);
      mergedShippingBreakdown.push({
        purchaseNumber: entry.purchaseNumber,
        supplierName: entry.supplierName || null,
        amount: round2(Math.max(0, Number(entry.amount || 0))),
        sourceType: entry.sourceType,
      });
    };
    if (!createdFromProcOnly) {
      const primarySupName = supplierNameMap.get(String(primaryPo.supplierId || '')) || undefined;
      for (const entry of normalizeShippingBreakdown(primaryPo, primarySupName)) {
        appendShippingEntry(entry);
      }
      for (const sec of secondaryPos) {
        const secSupName = supplierNameMap.get(String(sec.supplierId || '')) || undefined;
        for (const entry of normalizeShippingBreakdown(sec, secSupName)) {
          appendShippingEntry(entry);
        }
      }
    }
    for (const { pr, ship } of procCosts) {
      const prSupName =
        pr.supplierName || (pr.supplierId ? supplierNameMap.get(String(pr.supplierId)) || '' : '') || null;
      appendShippingEntry({
        purchaseNumber: String(pr.procurementNumber),
        supplierName: prSupName,
        amount: round2(Math.max(0, Number(ship || 0))),
        sourceType: 'procurement',
      });
    }

    const resolvedInvoiceFile = mergedInvoiceFiles[0]?.url || null;
    const resolvedTracking =
      primaryPo.tracking ||
      secondaryPos.find(p => Boolean(p.tracking))?.tracking ||
      selectedProcs.find((pr: any) => Boolean(pr.tracking))?.tracking ||
      null;
    const resolvedRelatedRequestId =
      primaryPo.relatedRequestId ||
      secondaryPos.find(p => Boolean(p.relatedRequestId))?.relatedRequestId ||
      selectedProcs.find((pr: any) => Boolean(pr.relatedRequestId))?.relatedRequestId ||
      null;
    const resolvedRelatedOrderNumber =
      primaryPo.relatedOrderNumber || secondaryPos.find(p => Boolean(p.relatedOrderNumber))?.relatedOrderNumber || null;

    const receivedDates = [
      ...selectedPos.map((p: any) => (p.receivedAt ? String(p.receivedAt) : null)),
      ...selectedProcs.map((pr: any) => (pr.actualArrivalDate ? String(pr.actualArrivalDate) : null)),
    ].filter(Boolean) as string[];
    const resolvedReceivedAt =
      mergedStatus === 'received' ? primaryPo.receivedAt || receivedDates.sort()[0] || now : null;

    const mergeAuditNote =
      absorbedLabels.length > 0
        ? `Merged with: ${absorbedLabels.join(', ')} on ${mergeDateLabel}`
        : `Merged ${totalSelectedCount} records on ${mergeDateLabel}`;
    const baseNotes =
      typeof parsed.data.notes === 'string'
        ? parsed.data.notes.trim()
        : [
            ...selectedPos.map((p: any) => String(p.notes || '').trim()),
            ...selectedProcs.map((pr: any) => String(pr.notes || '').trim()),
          ]
            .filter(Boolean)
            .join('\n');
    const resolvedNotes = baseNotes ? `${baseNotes}\n${mergeAuditNote}` : mergeAuditNote;

    // 1. Preserve per-item inventoryType & sourceRef before re-pointing PurchaseItems
    if (!createdFromProcOnly) {
      const primaryPool = normalizeInventoryType(primaryPo.inventoryType, 'SURAT');
      const primarySupName = supplierNameMap.get(String(primaryPo.supplierId)) || '';
      await db.models.PurchaseItem.updateMany(
        { purchaseId: primaryPo.id, inventoryType: null },
        {
          $set: {
            inventoryType: primaryPool,
            sourceRef: primaryPo.purchaseNumber,
            sourceSupplierName: primarySupName || null,
          },
        }
      );

      for (const sec of secondaryPos) {
        const secPool = normalizeInventoryType(sec.inventoryType, 'SURAT');
        const secSupName = supplierNameMap.get(String(sec.supplierId)) || '';
        await db.models.PurchaseItem.updateMany(
          { purchaseId: sec.id, inventoryType: null },
          {
            $set: {
              inventoryType: secPool,
              sourceRef: sec.purchaseNumber,
              sourceSupplierName: secSupName || null,
            },
          }
        );
      }

      if (secondaryIds.length > 0) {
        await Promise.all([
          db.models.PurchaseItem.updateMany(
            { purchaseId: { $in: secondaryIds } },
            { $set: { purchaseId: primaryPo.id } }
          ),
          db.models.InventoryBatch.updateMany(
            { purchaseId: { $in: secondaryIds } },
            { $set: { purchaseId: primaryPo.id } }
          ),
          db.models.Payment.updateMany(
            { purchaseId: { $in: secondaryIds } },
            { $set: { purchaseId: primaryPo.id, referenceId: primaryPo.purchaseNumber } }
          ),
          db.models.ProcurementRecord.updateMany(
            { relatedPurchaseId: { $in: secondaryIds } },
            { $set: { relatedPurchaseId: primaryPo.id } }
          ),
        ]);
      }
    }

    // 2. Materialize each absorbed Non-Surat ProcurementRecord as a PurchaseItem tagged NON_SURAT
    if (procCosts.length > 0) {
      await db.models.PurchaseItem.insertMany(
        procCosts.map(({ pr, sub }) => {
          const qty = Number(pr.purchaseQuantity || 0);
          const unitPrice =
            qty > 0 && Number(pr.purchaseCost || 0) > 0
              ? Number(pr.purchaseCost)
              : qty > 0
                ? round2(sub / qty)
                : 0;
          return {
            id: `poi_${crypto.randomUUID()}`,
            purchaseId: primaryPo.id,
            productId: pr.productId,
            productName: pr.productName || pr.productId,
            quantity: qty,
            purchasePrice: unitPrice,
            gstRate: 0,
            totalCost: sub,
            batchNumber: `NSP-${pr.procurementNumber}`,
            expiryDate: null,
            inventoryType: 'NON_SURAT',
            sourceRef: pr.procurementNumber,
            sourceSupplierName:
              pr.supplierName || (pr.supplierId ? supplierNameMap.get(String(pr.supplierId)) || '' : '') || null,
          };
        })
      );
    }

    // 3. Cross-supplier unpaid payable balance shift applies ONLY to received secondary Purchase POs with unpaid > 0
    // ProcurementRecords never touch Supplier.outstandingBalance, and paid POs never touch Supplier documents.
    const balanceTransfers: Array<{ fromSupplierId: string; toSupplierId: string; amount: number }> = [];
    if (crossSupplierMerge && !createdFromProcOnly && mergedStatus === 'received' && secondaryPos.length > 0) {
      const supBalanceMap = new Map(
        supplierDocs.map((s: any) => [String(s.id), Math.max(0, Number(s.outstandingBalance || 0))])
      );
      for (const sec of secondaryPos) {
        if (String(sec.supplierId) === String(primaryPo.supplierId)) continue;
        const unpaid = round2(Math.max(0, Number(sec.totalAmount || 0) - Number(sec.paidAmount || 0)));
        if (unpaid <= 0) continue;
        const fromId = String(sec.supplierId);
        const toId = String(primaryPo.supplierId);
        const currentFromBal = supBalanceMap.get(fromId) ?? 0;
        const nextFromBal = round2(Math.max(0, currentFromBal - unpaid));
        supBalanceMap.set(fromId, nextFromBal);
        await db.models.Supplier.updateOne(
          { id: fromId },
          { $set: { outstandingBalance: nextFromBal, updatedAt: now } }
        );
        await db.models.Supplier.updateOne(
          { id: toId },
          { $inc: { outstandingBalance: unpaid }, $set: { updatedAt: now } }
        );
        balanceTransfers.push({ fromSupplierId: fromId, toSupplierId: toId, amount: unpaid });
      }
    }

    // 4. Update Order.linkedPurchaseIds in two passes (Mongo forbids $addToSet + $pull on same field together)
    if (secondaryIds.length > 0) {
      await db.models.Order.updateMany(
        { linkedPurchaseIds: { $in: secondaryIds } },
        { $addToSet: { linkedPurchaseIds: primaryPo.id }, $set: { updatedAt: now } }
      );
      await db.models.Order.updateMany(
        { linkedPurchaseIds: { $in: secondaryIds } },
        { $pull: { linkedPurchaseIds: { $in: secondaryIds } } }
      );
    }

    // 5. Save/update surviving primary Purchase record (DO NOT call applyPurchaseToInventory or touch stock!)
    if (createdFromProcOnly) {
      await db.models.Purchase.create({
        id: primaryPo.id,
        purchaseNumber: primaryPo.purchaseNumber,
        supplierId: primaryPo.supplierId,
        inventoryType: 'NON_SURAT',
        relatedRequestId: resolvedRelatedRequestId,
        relatedOrderNumber: resolvedRelatedOrderNumber,
        purchaseDate: parsed.data.purchaseDate || primaryPo.purchaseDate,
        subtotal,
        gstAmount,
        additionalExpenses,
        shippingBreakdown: mergedShippingBreakdown,
        totalAmount,
        paidAmount,
        paymentStatus,
        invoiceFile: resolvedInvoiceFile,
        invoiceFiles: mergedInvoiceFiles,
        notes: resolvedNotes,
        tracking: resolvedTracking,
        status: mergedStatus,
        receivedAt: resolvedReceivedAt,
        createdBy: req.user!.email,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await db.models.Purchase.updateOne(
        { id: primaryPo.id },
        {
          $set: {
            purchaseDate: parsed.data.purchaseDate || primaryPo.purchaseDate,
            subtotal,
            gstAmount,
            additionalExpenses,
            shippingBreakdown: mergedShippingBreakdown,
            totalAmount,
            paidAmount,
            paymentStatus,
            invoiceFile: resolvedInvoiceFile,
            invoiceFiles: mergedInvoiceFiles,
            tracking: resolvedTracking,
            relatedRequestId: resolvedRelatedRequestId,
            relatedOrderNumber: resolvedRelatedOrderNumber,
            receivedAt: resolvedReceivedAt,
            notes: resolvedNotes,
            updatedAt: now,
          },
        }
      );
    }

    // 6. Remove absorbed Purchase headers & mark absorbed ProcurementRecords merged (preventing double-counting while retaining full history)
    if (secondaryIds.length > 0) {
      await db.models.Purchase.deleteMany({ id: { $in: secondaryIds } });
    }
    if (mergedProcIds.length > 0) {
      await db.models.ProcurementRecord.updateMany(
        { id: { $in: mergedProcIds } },
        {
          $set: {
            relatedPurchaseId: primaryPo.id,
            mergedIntoPurchaseId: primaryPo.id,
            mergedIntoPurchaseNumber: primaryPo.purchaseNumber,
            mergedAt: now,
            updatedAt: now,
          },
        }
      );
    }

    const mergedItemsCount = await db.models.PurchaseItem.countDocuments({ purchaseId: primaryPo.id });

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'purchases_merged',
      entityType: 'purchase',
      entityId: primaryPo.purchaseNumber,
      details: {
        primaryPurchaseId: primaryPo.id,
        primaryPurchaseNumber: primaryPo.purchaseNumber,
        createdFromProcOnly,
        mergedPurchaseIds: secondaryIds,
        mergedPurchaseNumbers: secondaryNumbers,
        mergedProcurementIds: mergedProcIds,
        mergedProcurementNumbers: mergedProcNumbers,
        crossSupplierMerge,
        crossPoolMerge,
        pools: Array.from(pools),
        mergedSupplierIds: Array.from(suppliersSet),
        mergedSupplierNames: Array.from(suppliersSet).map(id => supplierNameMap.get(id) || id),
        balanceTransfers,
        totalMergedCount: totalSelectedCount,
        mergedItemsCount,
        mergedInvoiceCount: mergedInvoiceFiles.length,
        mergedInvoiceFiles,
        shippingBreakdown: mergedShippingBreakdown,
        totalAmount,
        paidAmount,
        paymentStatus,
        inventoryModified: false,
      },
      ipAddress: req.ip || '',
    });

    res.json({
      message: `Merged ${totalSelectedCount} records${crossSupplierMerge ? ` across ${suppliersSet.size} suppliers` : ''}${crossPoolMerge ? ' (Surat + Non-Surat)' : ''} into #${primaryPo.purchaseNumber} (${mergedItemsCount} line item${mergedItemsCount === 1 ? '' : 's'}). Inventory data was not modified.`,
      primaryPurchaseId: primaryPo.id,
      primaryPurchaseNumber: primaryPo.purchaseNumber,
      mergedPurchaseNumbers: secondaryNumbers,
      mergedProcurementNumbers: mergedProcNumbers,
      crossSupplierMerge,
      crossPoolMerge,
      totalAmount,
      paidAmount,
      paymentStatus,
      inventoryModified: false,
    });
  });

  const makePurchaseTrackingAdapter = (): TrackingEntityAdapter => ({
    entityType: 'purchase',
    auditAction: 'purchase_tracking_updated',
    findById: async (idOrNum: string) => {
      const po = await db.models.Purchase.findOne({
        $or: [{ id: idOrNum }, { purchaseNumber: idOrNum }],
      }).lean();
      return po ? { id: po.id, refNumber: po.purchaseNumber, tracking: (po as any).tracking ?? null } : null;
    },
    saveTracking: async (id: string, tracking, nowIso: string) => {
      await db.models.Purchase.updateOne(
        { id },
        { $set: { tracking, updatedAt: nowIso } }
      );
    },
  });

  router.put('/purchases/:id/tracking', requirePermission('purchases'), async (req, res) => {
    await handleUpsertEntityTracking(db, req, res, makePurchaseTrackingAdapter());
  });

  router.post('/purchases/:id/tracking/updates', requirePermission('purchases'), async (req, res) => {
    await handleAppendEntityTrackingUpdate(db, req, res, makePurchaseTrackingAdapter());
  });

  router.post('/purchases/:id/receive', requirePermission('purchases'), async (req, res) => {
    const po = await db.models.Purchase.findOne({ id: req.params.id }).lean();
    if (!po) {
      res.status(404).json({ error: 'Purchase order not found.' });
      return;
    }
    if (po.status === 'received') {
      res.status(400).json({ error: 'Purchase has already been received into inventory.' });
      return;
    }
    const now = new Date().toISOString();
    const existingTracking = (po as any).tracking;
    const syncedTracking =
      existingTracking?.trackingNumber && existingTracking.currentStatus !== 'delivered'
        ? appendPurchaseTrackingMilestone(
            existingTracking,
            {
              status: 'delivered',
              location: po.inventoryType === 'NON_SURAT' ? 'Non-Surat Warehouse' : 'Surat Warehouse',
              remarks: `Goods received into inventory on PO #${po.purchaseNumber}.`,
            },
            req.user!.name || req.user!.email,
            now
          )
        : existingTracking ?? null;

    await db.models.Purchase.updateOne(
      { id: po.id },
      { $set: { status: 'received', receivedAt: now, tracking: syncedTracking, updatedAt: now } }
    );
    await applyPurchaseToInventory(po.id, req.user!.id, req.user!.name);
    res.json({ message: `Purchase #${po.purchaseNumber} received and stock updated.` });
  });

  router.post('/purchases/:id/payment', requirePermission('purchases'), async (req, res) => {
    const amount = Number(req.body?.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valid positive payment amount is required.' });
      return;
    }
    const po = await db.models.Purchase.findOne({ id: req.params.id }).lean();
    if (!po) {
      res.status(404).json({ error: 'Purchase not found.' });
      return;
    }
    const newPaid = Math.min(po.totalAmount, Number(po.paidAmount) + amount);
    const paymentStatus = newPaid >= po.totalAmount ? 'paid' : 'partial';
    const now = new Date().toISOString();

    await db.models.Purchase.updateOne(
      { id: po.id },
      { $set: { paidAmount: newPaid, paymentStatus, updatedAt: now } }
    );

    const supp = await db.models.Supplier.findOne({ id: po.supplierId }).lean();
    const nextBalance = Math.max(0, Number(supp?.outstandingBalance || 0) - amount);
    await db.models.Supplier.updateOne(
      { id: po.supplierId },
      { $set: { outstandingBalance: nextBalance, updatedAt: now } }
    );

    await db.models.Payment.create({
      id: `pay_${crypto.randomUUID()}`,
      paymentType: 'supplier_payment',
      referenceId: po.purchaseNumber,
      purchaseId: po.id,
      supplierId: po.supplierId,
      amount,
      method: 'Bank Transfer',
      status: 'completed',
      notes: `Payable settlement on PO #${po.purchaseNumber}`,
      recordedBy: req.user!.email,
      createdAt: now,
    });

    res.json({ message: 'Supplier payment recorded.', paymentStatus, paidAmount: newPaid });
  });

  router.put('/purchases/:id', requirePermission('purchases'), async (req, res) => {
    const existing = await db.models.Purchase.findOne({ id: req.params.id }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Purchase order not found.' });
      return;
    }

    const schema = z.object({
      supplierId: z.string().min(1),
      purchaseDate: z.string().min(4),
      additionalExpenses: z.number().min(0).default(0),
      shippingBreakdown: z.array(purchaseShippingBreakdownItemSchema).optional(),
      paidAmount: z.number().min(0).default(0),
      paymentStatus: z.enum(['pending', 'partial', 'paid']).default('pending'),
      receiveImmediately: z.boolean().optional(),
      syncInventory: z.boolean().optional().default(false),
      invoiceFile: z.string().optional().nullable(),
      invoiceFiles: z.array(purchaseInvoiceFileSchema).optional(),
      notes: z.string().optional().default(''),
      tracking: optionalPurchaseTrackingSchema.optional().nullable(),
      items: z
        .array(
          z.object({
            productId: z.string().min(1),
            quantity: z.number().positive(),
            purchasePrice: z.number().positive(),
            gstRate: z.number().min(0).max(28).default(5),
            batchNumber: z.string().optional(),
            expiryDate: z.string().optional(),
            inventoryType: z.enum(['SURAT', 'NON_SURAT']).optional().nullable(),
            sourceRef: z.string().optional().nullable(),
            sourceSupplierName: z.string().optional().nullable(),
          })
        )
        .min(1, 'At least one purchase item is required'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid purchase order update' });
      return;
    }

    const d = parsed.data;
    const supp = await db.models.Supplier.findOne({ id: d.supplierId }).lean();
    if (!supp) {
      res.status(404).json({ error: 'Selected supplier not found.' });
      return;
    }

    const existingItems = await db.models.PurchaseItem.find({ purchaseId: existing.id }).lean();
    const normalizeItemSig = (list: any[]) =>
      list
        .map(it =>
          [
            String(it.productId || ''),
            Number(it.quantity || 0).toFixed(3),
            Number(it.purchasePrice || 0).toFixed(2),
            Number(it.gstRate || 0).toFixed(2),
            String(it.batchNumber || ''),
            it.expiryDate ? String(it.expiryDate).slice(0, 10) : '',
            String(it.inventoryType || ''),
          ].join('|')
        )
        .sort()
        .join('||');

    const itemsChanged = normalizeItemSig(existingItems) !== normalizeItemSig(d.items);

    const prodIds = d.items.map(i => i.productId);
    const prods = await db.models.Product.find({ id: { $in: prodIds } }, { id: 1, name: 1, _id: 0 }).lean();
    const prodNameMap = new Map(prods.map(p => [p.id, p.name]));

    let subtotal = 0;
    let gstAmount = 0;
    const computedItems = d.items.map(it => {
      const lineSub = Math.round(it.quantity * it.purchasePrice);
      const lineGst = Math.round(lineSub * (it.gstRate / 100));
      subtotal += lineSub;
      gstAmount += lineGst;
      return { ...it, lineTotal: lineSub + lineGst };
    });

    // When line items are unchanged, keep existing subtotal/gstAmount exact (prevents rounding drift on merged POs)
    const resolvedSubtotal = itemsChanged ? subtotal : Number(existing.subtotal ?? subtotal);
    const resolvedGstAmount = itemsChanged ? gstAmount : Number(existing.gstAmount ?? gstAmount);
    const totalAmount = Number((resolvedSubtotal + resolvedGstAmount + d.additionalExpenses).toFixed(2));
    const paidAmount = d.paymentStatus === 'paid' ? totalAmount : Math.min(totalAmount, d.paidAmount);

    const wasReceived = existing.status === 'received';
    // Strict inventory protection: NEVER reverse/update inventory on PO edit unless explicitly opted in
    const shouldSyncInventory = Boolean(d.syncInventory);
    const statusChangeRequested =
      d.receiveImmediately !== undefined &&
      (d.receiveImmediately ? 'received' : 'ordered') !== existing.status;
    const nextStatus =
      shouldSyncInventory && d.receiveImmediately !== undefined
        ? d.receiveImmediately
          ? 'received'
          : 'ordered'
        : existing.status;
    const inventoryWillModify = shouldSyncInventory && (itemsChanged || statusChangeRequested);

    if (inventoryWillModify && wasReceived) {
      await reversePurchaseFromInventory(existing.id, req.user!.id, req.user!.name, 'Purchase edited reversal');
    }

    const now = new Date().toISOString();
    const nextTracking =
      d.tracking && d.tracking.courierPartner && d.tracking.trackingNumber
        ? buildNextPurchaseTrackingState(
            (existing as any).tracking ?? null,
            {
              courierPartner: d.tracking.courierPartner,
              trackingNumber: d.tracking.trackingNumber,
              trackingUrl: d.tracking.trackingUrl || '',
              currentStatus: d.tracking.currentStatus || (nextStatus === 'received' ? 'delivered' : 'dispatched'),
              currentLocation: d.tracking.currentLocation || '',
              estimatedDeliveryDate: d.tracking.estimatedDeliveryDate || '',
              remarks: d.tracking.remarks || '',
            },
            req.user!.name || req.user!.email,
            now
          )
        : (existing as any).tracking ?? null;

    const updatedInvoices =
      d.invoiceFiles !== undefined
        ? normalizePurchaseInvoices(
            {
              purchaseNumber: existing.purchaseNumber,
              invoiceFile: null,
              invoiceFiles: d.invoiceFiles,
              updatedAt: now,
            },
            supp.supplierName
          )
        : d.invoiceFile !== undefined
          ? normalizePurchaseInvoices(
              {
                purchaseNumber: existing.purchaseNumber,
                invoiceFile: d.invoiceFile,
                invoiceFiles: [],
                updatedAt: now,
              },
              supp.supplierName
            )
          : normalizePurchaseInvoices(existing, supp.supplierName);

    const updatedShippingBreakdown: NormalizedShippingEntry[] =
      d.shippingBreakdown !== undefined && d.shippingBreakdown.length > 0
        ? d.shippingBreakdown.map(entry => ({
            purchaseNumber: entry.purchaseNumber.trim(),
            supplierName: entry.supplierName ? entry.supplierName.trim() : supp.supplierName || null,
            amount: Number(Math.max(0, Number(entry.amount || 0)).toFixed(2)),
            sourceType: entry.sourceType === 'procurement' ? 'procurement' : 'purchase',
          }))
        : Array.isArray((existing as any).shippingBreakdown) &&
            (existing as any).shippingBreakdown.length > 1
          ? normalizeShippingBreakdown(existing, supp.supplierName)
          : [
              {
                purchaseNumber: existing.purchaseNumber,
                supplierName: supp.supplierName || null,
                amount: Number(Math.max(0, Number(d.additionalExpenses || 0)).toFixed(2)),
                sourceType: 'purchase',
              },
            ];

    await db.models.Purchase.updateOne(
      { id: existing.id },
      {
        $set: {
          supplierId: d.supplierId,
          subtotal: resolvedSubtotal,
          gstAmount: resolvedGstAmount,
          additionalExpenses: d.additionalExpenses,
          shippingBreakdown: updatedShippingBreakdown,
          totalAmount,
          paidAmount,
          paymentStatus: d.paymentStatus,
          status: nextStatus,
          invoiceFile: updatedInvoices[0]?.url || null,
          invoiceFiles: updatedInvoices,
          notes: d.notes,
          tracking: nextTracking,
          purchaseDate: d.purchaseDate,
          receivedAt: nextStatus === 'received' ? existing.receivedAt || now : null,
          updatedAt: now,
        },
      }
    );

    if (itemsChanged) {
      await db.models.PurchaseItem.deleteMany({ purchaseId: existing.id });
      await db.models.PurchaseItem.insertMany(
        computedItems.map(ci => ({
          id: `poi_${crypto.randomUUID()}`,
          purchaseId: existing.id,
          productId: ci.productId,
          productName: prodNameMap.get(ci.productId) || ci.productId,
          quantity: ci.quantity,
          purchasePrice: ci.purchasePrice,
          gstRate: ci.gstRate,
          totalCost: ci.lineTotal,
          batchNumber: ci.batchNumber || null,
          expiryDate: ci.expiryDate || null,
          inventoryType: ci.inventoryType || null,
          sourceRef: ci.sourceRef || null,
          sourceSupplierName: ci.sourceSupplierName || null,
        }))
      );
    }

    if (inventoryWillModify && nextStatus === 'received') {
      await applyPurchaseToInventory(existing.id, req.user!.id, req.user!.name);
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'purchase_updated',
      entityType: 'purchase',
      entityId: existing.purchaseNumber,
      details: {
        totalAmount,
        status: nextStatus,
        itemCount: d.items.length,
        itemsChanged,
        invoiceCount: updatedInvoices.length,
        inventoryModified: inventoryWillModify,
      },
      ipAddress: req.ip || '',
    });

    res.json({
      message: inventoryWillModify
        ? `Purchase order #${existing.purchaseNumber} updated and inventory adjusted.`
        : `Purchase order #${existing.purchaseNumber} updated. Inventory was not disturbed.`,
      id: existing.id,
      inventoryModified: inventoryWillModify,
    });
  });

  router.delete('/purchases/:id', requirePermission('purchases'), async (req, res) => {
    const existing = await db.models.Purchase.findOne({ id: req.params.id }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Purchase order not found.' });
      return;
    }

    if (existing.status === 'received') {
      await reversePurchaseFromInventory(existing.id, req.user!.id, req.user!.name, 'Purchase deleted');
    }

    await Promise.all([
      db.models.PurchaseItem.deleteMany({ purchaseId: existing.id }),
      db.models.Payment.deleteMany({ purchaseId: existing.id }),
      db.models.Purchase.deleteOne({ id: existing.id }),
    ]);

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'purchase_deleted',
      entityType: 'purchase',
      entityId: existing.purchaseNumber,
      details: { totalAmount: existing.totalAmount, status: existing.status },
      ipAddress: req.ip || '',
    });

    res.json({
      message: `Purchase order #${existing.purchaseNumber} deleted${existing.status === 'received' ? ' and stock reversed' : ''
        }.`,
    });
  });

  // =============================================
  // 7. FINANCIAL OVERVIEW & EXPENSE MANAGEMENT
  // =============================================
  router.get('/finance/summary', requirePermission('sales'), async (req, res) => {
    const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;
    res.json({ summary: await computeFinanceMetrics(from, to) });
  });

  const salesFilterQuerySchema = z.object({
    scope: z.enum(['all_time', 'period']).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    fulfillmentSource: z.string().optional(),
    paymentStatus: z.string().optional(),
    orderStatus: z.string().optional(),
    productId: z.string().optional(),
    category: z.string().optional(),
    customerQuery: z.string().max(120).optional(),
    city: z.string().max(100).optional(),
    state: z.string().max(100).optional(),
    region: z.string().max(100).optional(),
    search: z.string().max(120).optional(),
  });

  const cleanOptionalQuery = (q: Record<string, unknown>) => {
    const out: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(q)) {
      if (typeof v === 'string' && v.trim() !== '') out[k] = v.trim();
    }
    return out;
  };

  router.get('/sales/daily-pnl', requirePermission('sales'), async (req, res) => {
    const parsed = salesFilterQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sales filter parameters.' });
      return;
    }
    res.json(await getDailyPnlReport(db, parsed.data));
  });

  router.get('/sales/historical-pnl', requirePermission('sales'), async (req, res) => {
    const parsed = salesFilterQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid historical P&L filter parameters.' });
      return;
    }
    res.json(await getHistoricalPnlReport(db, parsed.data));
  });

  router.get('/sales/compare-days', requirePermission('sales'), async (req, res) => {
    const dateA = typeof req.query.dateA === 'string' ? req.query.dateA.trim() : '';
    const dateB = typeof req.query.dateB === 'string' ? req.query.dateB.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateA) || !/^\d{4}-\d{2}-\d{2}$/.test(dateB)) {
      res.status(400).json({ error: 'Both dateA and dateB (YYYY-MM-DD) are required.' });
      return;
    }
    const parsed = salesFilterQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    res.json(await compareTwoDatesPnl(db, dateA, dateB, parsed.success ? parsed.data : {}));
  });

  router.get('/sales/export', requirePermission('sales'), async (req, res) => {
    const typeRaw = String(req.query.exportType || 'daily_pnl');
    const format = String(req.query.format || 'csv').toLowerCase();
    const allowedTypes = ['daily_pnl', 'historical_pnl', 'daily_products', 'daily_customers', 'daily_regions'] as const;
    const exportType = (allowedTypes as readonly string[]).includes(typeRaw)
      ? (typeRaw as (typeof allowedTypes)[number])
      : 'daily_pnl';

    const parsed = salesFilterQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    const payload = await buildSalesExportPayload(db, exportType, parsed.success ? parsed.data : {});

    if (format === 'pdf') {
      const buf = await generatePdfBuffer(payload.report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filenameBase}.pdf"`);
      res.send(buf);
      return;
    }

    if (format === 'xlsx' || format === 'excel') {
      const buf = await generateExcelBuffer(payload.report);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filenameBase}.xlsx"`);
      res.send(buf);
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${payload.filenameBase}.csv"`);
    res.send(payload.csvString);
  });

  const productPerfQuerySchema = z.object({
    period: z.enum(['weekly', 'monthly', 'yearly', 'custom']).optional(),
    periodPreset: z.enum(['current', 'previous', 'custom']).optional(),
    weekDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    year: z.string().regex(/^\d{4}$/).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    productId: z.string().optional(),
    category: z.string().optional(),
    variant: z.string().optional(),
    city: z.string().max(100).optional(),
    state: z.string().max(100).optional(),
    region: z.string().max(100).optional(),
    fulfillmentSource: z.string().optional(),
    q: z.string().max(120).optional(),
    sortBy: z.enum(['revenue', 'units', 'grossProfit', 'weight']).optional(),
    page: z.coerce.number().int().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(0).max(500).optional(),
  });

  router.get('/product-performance', requirePermission('sales'), async (req, res) => {
    const parsed = productPerfQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid product performance query parameters.' });
      return;
    }
    res.json(await getProductPerformanceReport(db, parsed.data));
  });

  router.get('/product-performance/detail/:productId', requirePermission('sales'), async (req, res) => {
    const parsed = productPerfQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    const detail = await getIndividualProductPerformance(
      db,
      String(req.params.productId || ''),
      parsed.success ? parsed.data : {}
    );
    if (!detail) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    res.json(detail);
  });

  router.get('/product-performance/compare', requirePermission('sales'), async (req, res) => {
    const rawIds = typeof req.query.productIds === 'string' ? req.query.productIds : '';
    const productIds = rawIds.split(',').map(s => s.trim()).filter(Boolean).slice(0, 4);
    if (productIds.length < 2) {
      res.status(400).json({ error: 'Select at least 2 products to compare.' });
      return;
    }
    const parsed = productPerfQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    res.json(await compareProductsPerformance(db, productIds, parsed.success ? parsed.data : {}));
  });

  router.get('/product-performance/export', requirePermission('sales'), async (req, res) => {
    const scopeRaw = String(req.query.scope || 'monthly');
    const format = String(req.query.format || 'csv').toLowerCase();
    const allowedScopes = ['weekly', 'monthly', 'yearly', 'variants', 'regions', 'product_detail'] as const;
    const scope = (allowedScopes as readonly string[]).includes(scopeRaw)
      ? (scopeRaw as (typeof allowedScopes)[number])
      : 'monthly';

    const parsed = productPerfQuerySchema.safeParse(cleanOptionalQuery(req.query as Record<string, unknown>));
    const payload = await buildProductPerformanceExport(db, scope, parsed.success ? parsed.data : {});

    if (format === 'pdf') {
      const buf = await generatePdfBuffer(payload.report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filenameBase}.pdf"`);
      res.send(buf);
      return;
    }

    if (format === 'xlsx' || format === 'excel') {
      const buf = await generateExcelBuffer(payload.report);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filenameBase}.xlsx"`);
      res.send(buf);
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${payload.filenameBase}.csv"`);
    res.send(payload.csvString);
  });

  // Operational Product Expences — Complete analytics for Manual Order Losses (pnlLossAmount > 0)
  router.get('/operational-product-expenses', (req, res, next) => {
    if (
      req.user?.adminRole === 'super_admin' ||
      req.user?.permissions?.includes('expenses') ||
      req.user?.permissions?.includes('sales')
    ) {
      next();
    } else {
      res.status(403).json({ error: 'Access denied. Missing expenses or sales permission.' });
    }
  }, async (req, res) => {
    const from = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from.trim())
      ? req.query.from.trim()
      : '';
    const to = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to.trim())
      ? req.query.to.trim()
      : '';
    const fulfillment = typeof req.query.fulfillment === 'string' ? req.query.fulfillment.trim().toUpperCase() : 'ALL';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const groupBy = req.query.groupBy === 'month' ? 'month' : 'day';

    const orderQuery: Record<string, any> = {};
    if (from || to) {
      const range: Record<string, string> = {};
      if (from) range.$gte = new Date(`${from}T00:00:00.000+05:30`).toISOString();
      if (to) range.$lte = new Date(`${to}T23:59:59.999+05:30`).toISOString();
      orderQuery.createdAt = range;
    }

    const [allOrdersInRange, orderItemsAll] = await Promise.all([
      db.models.Order.find(orderQuery, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.OrderItem.find({}, { _id: 0 }).lean(),
    ]);

    const itemsByOrder = new Map<string, any[]>();
    for (const it of orderItemsAll) {
      const oid = String(it.orderId || '');
      if (!oid) continue;
      const list = itemsByOrder.get(oid) || [];
      list.push(it);
      itemsByOrder.set(oid, list);
    }

    const parseJsonObj = (raw: unknown): Record<string, any> => {
      if (raw && typeof raw === 'object') return raw as Record<string, any>;
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw) || {};
        } catch {
          return {};
        }
      }
      return {};
    };

    const formatSourceLabel = (o: any): string => {
      const snap = parseJsonObj(o.customerSnapshot);
      const rawSrc = String(o.orderSource || o.source || o.channel || '').trim().toLowerCase();
      if (snap.isNonLoggedIn) return 'Guest Checkout';
      if (rawSrc === 'whatsapp') return 'WhatsApp';
      if (rawSrc === 'phone') return 'Phone';
      if (rawSrc === 'instagram') return 'Instagram';
      if (rawSrc === 'manual') return 'Manual';
      if (rawSrc === 'web' || rawSrc === 'online') return 'Website';
      return o.orderType === 'custom' ? 'Custom Order' : 'Website';
    };

    const isCancelledOrReturned = (status: unknown) =>
      ['cancelled', 'returned'].includes(String(status || '').trim().toLowerCase());

    let totalActiveRevenue = 0;
    let excludedCancelledLoss = 0;
    let excludedCancelledCount = 0;

    const rawEntries: Array<{
      orderId: string;
      orderNumber: string;
      createdAt: string;
      dateIst: string;
      monthIst: string;
      customerName: string;
      customerPhone: string;
      city: string;
      state: string;
      fulfillmentSource: 'SURAT' | 'NON_SURAT';
      source: string;
      status: string;
      paymentStatus: string;
      orderAmount: number;
      lossAmount: number;
      netAfterLoss: number;
      lossPct: number;
      notes: string;
      itemsSummary: string;
      itemsCount: number;
      items: any[];
    }> = [];

    for (const o of allOrdersInRange) {
      const lossAmt = Math.max(0, Number(o.pnlLossAmount || 0));
      const cancelled = isCancelledOrReturned(o.status);
      const grossAmt = Math.max(0, Number(o.totalAmount || 0));

      const oFulfillment: 'SURAT' | 'NON_SURAT' =
        String(o.fulfillmentSource || '').toUpperCase() === 'NON_SURAT' ? 'NON_SURAT' : 'SURAT';

      if (fulfillment === 'SURAT' && oFulfillment !== 'SURAT') continue;
      if (fulfillment === 'NON_SURAT' && oFulfillment !== 'NON_SURAT') continue;

      if (cancelled) {
        if (lossAmt > 0) {
          excludedCancelledLoss += lossAmt;
          excludedCancelledCount += 1;
        }
        continue;
      }

      totalActiveRevenue += Math.max(0, grossAmt - lossAmt);
      if (lossAmt <= 0) continue;

      const snap = parseJsonObj(o.customerSnapshot);
      const addr = parseJsonObj(o.deliveryAddress);
      const dt = new Date(String(o.createdAt || ''));
      const dateIst = Number.isNaN(dt.getTime()) ? String(o.createdAt || '').slice(0, 10) : formatIstYmd(dt);
      const monthIst = dateIst.slice(0, 7);
      const items = itemsByOrder.get(String(o.id)) || [];
      const itemsSummary = items
        .map(it => `${String(it.productName || 'Item')}${it.weightLabel ? ` (${it.weightLabel})` : ''} × ${Number(it.quantity || 1)}`)
        .join(', ');
      const notes = String(o.pnlLossNotes || '').trim() || 'Unspecified Loss';
      const customerName = String(snap.name || addr.fullName || 'Patron').trim() || 'Patron';
      const customerPhone = String(snap.phone || addr.mobileNumber || '').trim();
      const city = String(addr.city || o.shippingCity || '').trim() || '—';
      const state = String(addr.state || '').trim() || '';
      const lossPct = grossAmt > 0 ? Math.round((lossAmt / grossAmt) * 1000) / 10 : 0;

      if (search) {
        const hay = `${o.orderNumber} ${customerName} ${customerPhone} ${city} ${notes} ${itemsSummary}`.toLowerCase();
        if (!hay.includes(search)) continue;
      }

      rawEntries.push({
        orderId: String(o.id),
        orderNumber: String(o.orderNumber || o.id),
        createdAt: String(o.createdAt || ''),
        dateIst,
        monthIst,
        customerName,
        customerPhone,
        city,
        state,
        fulfillmentSource: oFulfillment,
        source: formatSourceLabel(o),
        status: String(o.status || 'placed'),
        paymentStatus: String(o.paymentStatus || 'pending'),
        orderAmount: Math.round(grossAmt * 100) / 100,
        lossAmount: Math.round(lossAmt * 100) / 100,
        netAfterLoss: Math.round(Math.max(0, grossAmt - lossAmt) * 100) / 100,
        lossPct,
        notes,
        itemsSummary,
        itemsCount: items.length,
        items,
      });
    }

    const totalLossAmount = rawEntries.reduce((s, e) => s + e.lossAmount, 0);
    const affectedOrdersCount = rawEntries.length;
    const avgLossPerOrder = affectedOrdersCount > 0 ? Math.round((totalLossAmount / affectedOrdersCount) * 100) / 100 : 0;
    let highestLossEntry: (typeof rawEntries)[0] | null = null;
    for (const e of rawEntries) {
      if (!highestLossEntry || e.lossAmount > highestLossEntry.lossAmount) {
        highestLossEntry = e;
      }
    }

    // Trend series (day or month)
    const trendMap = new Map<string, { key: string; label: string; amount: number; ordersCount: number; grossOrderValue: number }>();
    for (const e of rawEntries) {
      const k = groupBy === 'month' ? e.monthIst : e.dateIst;
      const cur = trendMap.get(k) || {
        key: k,
        label: groupBy === 'month'
          ? new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
          : new Date(`${k}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
        amount: 0,
        ordersCount: 0,
        grossOrderValue: 0,
      };
      cur.amount = Math.round((cur.amount + e.lossAmount) * 100) / 100;
      cur.ordersCount += 1;
      cur.grossOrderValue = Math.round((cur.grossOrderValue + e.orderAmount) * 100) / 100;
      trendMap.set(k, cur);
    }
    const trendSeries = Array.from(trendMap.values()).sort((a, b) => a.key.localeCompare(b.key));

    // Reason / Note Breakdown
    const reasonMap = new Map<string, { reason: string; amount: number; ordersCount: number }>();
    for (const e of rawEntries) {
      const normKey = e.notes.toLowerCase();
      const cur = reasonMap.get(normKey) || { reason: e.notes, amount: 0, ordersCount: 0 };
      cur.amount = Math.round((cur.amount + e.lossAmount) * 100) / 100;
      cur.ordersCount += 1;
      reasonMap.set(normKey, cur);
    }
    const reasonBreakdown = Array.from(reasonMap.values())
      .map(r => ({
        ...r,
        pctOfTotal: totalLossAmount > 0 ? Math.round((r.amount / totalLossAmount) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    // Fulfillment split (Surat vs Non-Surat)
    let suratLossAmount = 0;
    let suratLossCount = 0;
    let nonSuratLossAmount = 0;
    let nonSuratLossCount = 0;
    for (const e of rawEntries) {
      if (e.fulfillmentSource === 'NON_SURAT') {
        nonSuratLossAmount += e.lossAmount;
        nonSuratLossCount += 1;
      } else {
        suratLossAmount += e.lossAmount;
        suratLossCount += 1;
      }
    }
    const fulfillmentSplit = [
      { name: 'Surat', amount: Math.round(suratLossAmount * 100) / 100, ordersCount: suratLossCount },
      { name: 'Non-Surat', amount: Math.round(nonSuratLossAmount * 100) / 100, ordersCount: nonSuratLossCount },
    ];

    // Channel / Source breakdown
    const sourceMap = new Map<string, { source: string; amount: number; ordersCount: number }>();
    for (const e of rawEntries) {
      const cur = sourceMap.get(e.source) || { source: e.source, amount: 0, ordersCount: 0 };
      cur.amount = Math.round((cur.amount + e.lossAmount) * 100) / 100;
      cur.ordersCount += 1;
      sourceMap.set(e.source, cur);
    }
    const sourceBreakdown = Array.from(sourceMap.values()).sort((a, b) => b.amount - a.amount);

    // Top Affected Products (loss allocated proportionally by item subtotal share within each order)
    const prodMap = new Map<string, { productId: string; productName: string; category: string; ordersCount: number; attributedLoss: number; _orderIds: Set<string> }>();
    for (const e of rawEntries) {
      if (e.items.length === 0) continue;
      const orderSubSum = e.items.reduce((s, it) => s + Math.max(0, Number(it.subtotal || 0)), 0);
      for (const it of e.items) {
        const pid = String(it.productId || it.productName || 'unknown');
        const share = orderSubSum > 0 ? Math.max(0, Number(it.subtotal || 0)) / orderSubSum : 1 / e.items.length;
        const allocated = e.lossAmount * share;
        const cur = prodMap.get(pid) || {
          productId: pid,
          productName: String(it.productName || 'Product'),
          category: String(it.category || 'Uncategorized'),
          ordersCount: 0,
          attributedLoss: 0,
          _orderIds: new Set<string>(),
        };
        cur.attributedLoss += allocated;
        cur._orderIds.add(e.orderId);
        cur.ordersCount = cur._orderIds.size;
        prodMap.set(pid, cur);
      }
    }
    const topAffectedProducts = Array.from(prodMap.values())
      .map(({ _orderIds, ...rest }) => ({
        ...rest,
        attributedLoss: Math.round(rest.attributedLoss * 100) / 100,
      }))
      .sort((a, b) => b.attributedLoss - a.attributedLoss)
      .slice(0, 10);

    const grossRevenueWithLosses = totalActiveRevenue + totalLossAmount;
    const lossToRevenuePct =
      grossRevenueWithLosses > 0 ? Math.round((totalLossAmount / grossRevenueWithLosses) * 10000) / 100 : 0;

    res.json({
      summary: {
        totalLossAmount: Math.round(totalLossAmount * 100) / 100,
        affectedOrdersCount,
        avgLossPerOrder,
        highestLossAmount: highestLossEntry ? highestLossEntry.lossAmount : 0,
        highestLossOrderNumber: highestLossEntry ? highestLossEntry.orderNumber : null,
        totalActiveRevenue: Math.round(totalActiveRevenue * 100) / 100,
        lossToRevenuePct,
        uniqueReasonsCount: reasonBreakdown.length,
        excludedCancelledLoss: Math.round(excludedCancelledLoss * 100) / 100,
        excludedCancelledCount,
        suratLossAmount: Math.round(suratLossAmount * 100) / 100,
        suratLossCount,
        nonSuratLossAmount: Math.round(nonSuratLossAmount * 100) / 100,
        nonSuratLossCount,
      },
      trendSeries,
      reasonBreakdown,
      fulfillmentSplit,
      sourceBreakdown,
      topAffectedProducts,
      entries: rawEntries.map(({ items, monthIst, ...entry }) => entry),
    });
  });

  router.get('/expenses', requirePermission('expenses'), async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const filter = category && category !== 'all' ? { category } : {};
    const rows = await db.models.Expense.find(filter, { _id: 0 }).sort({ expenseDate: -1 }).lean();
    res.json({ expenses: rows });
  });

  router.post(
    '/expenses/upload-receipt',
    requirePermission('expenses'),
    receiptUpload.single('receipt'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Upload a valid image or PDF receipt.' });
        return;
      }
      try {
        const uploaded = await mediaStorage.uploadBuffer({
          buffer: req.file.buffer,
          filename: req.file.originalname,
          folder: 'receipts',
          mimeType: req.file.mimetype,
          resourceType: req.file.mimetype === 'application/pdf' ? 'raw' : 'auto',
        });
        res.json({ receiptUrl: uploaded.url, publicId: uploaded.publicId });
      } catch (err) {
        const sc = (err as { statusCode?: number }).statusCode || 500;
        res.status(sc).json({ error: err instanceof Error ? err.message : 'Cloudinary receipt upload failed.' });
      }
    }
  );

  router.post('/expenses', requirePermission('expenses'), async (req, res) => {
    const schema = z.object({
      category: z.enum([
        'Packaging',
        'Transportation',
        'Shipping',
        'Electricity',
        'Rent',
        'Employee Salary',
        'Staff Salary',
        'Utilities',
        'Maintenance',
        'Marketing',
        'Miscellaneous',
        'Sampling',
        'Product Sampling',
      ]),
      title: z.string().trim().min(2),
      amount: z.number().positive(),
      expenseDate: z.string().min(4),
      vendor: z.string().optional().default(''),
      paymentMode: z.string().optional().default('Bank Transfer'),
      receiptUrl: z.string().optional().nullable(),
      notes: z.string().optional().default(''),
      productId: z.string().optional().nullable(),
      productName: z.string().optional().nullable(),
      categoryId: z.string().optional().nullable(),
      categoryName: z.string().optional().nullable(),
      sampleWeight: z.number().optional().nullable(),
      sampleUnit: z.string().optional().nullable(),
      sampleGrams: z.number().optional().nullable(),
      costPerKg: z.number().optional().nullable(),
      recipientName: z.string().optional().nullable(),
      companyName: z.string().optional().nullable(),
      miscExpenseAmount: z.number().optional().nullable().default(0),
      miscExpenseNote: z.string().optional().default(''),
      miscExpenses: z
        .array(
          z.object({
            amount: z.number().optional().default(0),
            note: z.string().optional().default(''),
          })
        )
        .optional()
        .default([]),
      samplingItems: z
        .array(
          z.object({
            productId: z.string().optional().nullable(),
            productName: z.string().optional().nullable(),
            categoryId: z.string().optional().nullable(),
            categoryName: z.string().optional().nullable(),
            sampleWeight: z.number().optional().nullable(),
            sampleUnit: z.string().optional().nullable(),
            sampleGrams: z.number().optional().nullable(),
            costPerKg: z.number().optional().nullable(),
            itemCost: z.number().optional().nullable(),
          })
        )
        .optional()
        .default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense data' });
      return;
    }
    const d = parsed.data;

    if (d.category === 'Sampling' || d.category === 'Product Sampling') {
      const rec = (d.recipientName || '').trim();
      const comp = (d.companyName || '').trim();
      if (!rec && !comp && !d.vendor.trim()) {
        res.status(400).json({ error: 'Please provide either the Recipient Name or Company Name for the product sample.' });
        return;
      }
    }

    const id = `exp_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const vendorFormatted = (d.category === 'Sampling' || d.category === 'Product Sampling')
      ? [d.recipientName?.trim(), d.companyName?.trim() ? `(${d.companyName.trim()})` : ''].filter(Boolean).join(' ') || d.vendor || 'Owner Sample'
      : d.vendor;

    const firstSamplingItem = d.samplingItems?.[0];
    const derivedProductName =
      d.productName ||
      (d.samplingItems && d.samplingItems.length > 0
        ? d.samplingItems
            .map(i => i.productName)
            .filter(Boolean)
            .join(', ')
        : null);
    const derivedSampleGrams =
      typeof d.sampleGrams === 'number'
        ? d.sampleGrams
        : d.samplingItems && d.samplingItems.length > 0
          ? d.samplingItems.reduce((acc, i) => acc + (Number(i.sampleGrams) || 0), 0)
          : null;

    await db.models.Expense.create({
      id,
      category: d.category,
      title: d.title,
      amount: d.amount,
      expenseDate: d.expenseDate,
      vendor: vendorFormatted,
      paymentMode: d.paymentMode,
      receiptUrl: d.receiptUrl || null,
      notes: d.notes,
      createdBy: req.user!.email,
      productId: d.productId || firstSamplingItem?.productId || null,
      productName: derivedProductName,
      categoryId: d.categoryId || firstSamplingItem?.categoryId || null,
      categoryName: d.categoryName || firstSamplingItem?.categoryName || null,
      sampleWeight: typeof d.sampleWeight === 'number' ? d.sampleWeight : (firstSamplingItem?.sampleWeight ?? null),
      sampleUnit: d.sampleUnit || firstSamplingItem?.sampleUnit || null,
      sampleGrams: derivedSampleGrams,
      costPerKg: typeof d.costPerKg === 'number' ? d.costPerKg : (firstSamplingItem?.costPerKg ?? null),
      recipientName: d.recipientName || null,
      companyName: d.companyName || null,
      miscExpenseAmount: typeof d.miscExpenseAmount === 'number' ? d.miscExpenseAmount : 0,
      miscExpenseNote: d.miscExpenseNote || '',
      miscExpenses: d.miscExpenses || [],
      samplingItems: d.samplingItems || [],
      createdAt: now,
      updatedAt: now,
    });

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'expense_created',
      entityType: 'expense',
      entityId: id,
      details: { category: d.category, amount: d.amount },
      ipAddress: req.ip || '',
    });
    res.status(201).json({ message: 'Expense recorded.', id });
  });

  router.put('/expenses/:id', requirePermission('expenses'), async (req, res) => {
    const b = req.body || {};
    const vendorFormatted = (b.category === 'Sampling' || b.category === 'Product Sampling')
      ? [b.recipientName?.trim(), b.companyName?.trim() ? `(${b.companyName.trim()})` : ''].filter(Boolean).join(' ') || b.vendor || 'Owner Sample'
      : (b.vendor || '');

    const firstSamplingItem = Array.isArray(b.samplingItems) ? b.samplingItems[0] : null;
    const derivedProductName =
      b.productName ||
      (Array.isArray(b.samplingItems) && b.samplingItems.length > 0
        ? b.samplingItems
            .map((i: any) => i.productName)
            .filter(Boolean)
            .join(', ')
        : null);
    const derivedSampleGrams =
      typeof b.sampleGrams === 'number'
        ? Number(b.sampleGrams)
        : Array.isArray(b.samplingItems) && b.samplingItems.length > 0
          ? b.samplingItems.reduce((acc: number, i: any) => acc + (Number(i.sampleGrams) || 0), 0)
          : null;

    await db.models.Expense.updateOne(
      { id: req.params.id },
      {
        $set: {
          category: b.category,
          title: b.title,
          amount: Number(b.amount),
          expenseDate: b.expenseDate,
          vendor: vendorFormatted,
          paymentMode: b.paymentMode || 'Bank Transfer',
          receiptUrl: b.receiptUrl || null,
          notes: b.notes || '',
          productId: b.productId || firstSamplingItem?.productId || null,
          productName: derivedProductName,
          categoryId: b.categoryId || firstSamplingItem?.categoryId || null,
          categoryName: b.categoryName || firstSamplingItem?.categoryName || null,
          sampleWeight: typeof b.sampleWeight === 'number' ? Number(b.sampleWeight) : (firstSamplingItem?.sampleWeight ?? null),
          sampleUnit: b.sampleUnit || firstSamplingItem?.sampleUnit || null,
          sampleGrams: derivedSampleGrams,
          costPerKg: typeof b.costPerKg === 'number' ? Number(b.costPerKg) : (firstSamplingItem?.costPerKg ?? null),
          recipientName: b.recipientName || null,
          companyName: b.companyName || null,
          miscExpenseAmount: typeof b.miscExpenseAmount === 'number' ? Number(b.miscExpenseAmount) : 0,
          miscExpenseNote: b.miscExpenseNote || '',
          ...(Array.isArray(b.miscExpenses) ? { miscExpenses: b.miscExpenses } : {}),
          ...(Array.isArray(b.samplingItems) ? { samplingItems: b.samplingItems } : {}),
          updatedAt: new Date().toISOString(),
        },
      }
    );
    res.json({ message: 'Expense updated.' });
  });

  router.delete('/expenses/:id', requirePermission('expenses'), async (req, res) => {
    await db.models.Expense.deleteOne({ id: req.params.id });
    res.json({ message: 'Expense deleted.' });
  });

  // =============================================
  // 8. COUPONS MANAGEMENT
  // =============================================
  router.get('/coupons', requirePermission('coupons'), async (_req, res) => {
    const rows = await db.models.Coupon.find({}, { _id: 0 }).sort({ createdAt: -1 }).lean();
    res.json({ coupons: rows.map(c => ({ ...c, active: Boolean(c.active) })) });
  });

  router.post('/coupons', requirePermission('coupons'), async (req, res) => {
    const b = req.body || {};
    const code = typeof b.code === 'string' ? b.code.trim().toUpperCase() : '';
    const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim() : code;
    const discountType = b.discountType === 'flat' ? 'flat' : 'percentage';
    const discountValue = Number(b.discountValue || 0);
    if (!code || discountValue <= 0) {
      res.status(400).json({ error: 'Coupon code and positive discount value are required.' });
      return;
    }
    const id = `cpn_${crypto.randomUUID()}`;
    try {
      await db.models.Coupon.create({
        id,
        code,
        title,
        description: b.description || '',
        discountType,
        discountValue,
        minOrderValue: Number(b.minOrderValue || 0),
        maxDiscount: b.maxDiscount ? Number(b.maxDiscount) : null,
        startDate: b.startDate || null,
        endDate: b.endDate || null,
        applicableProducts: Array.isArray(b.applicableProducts) ? b.applicableProducts.map(String) : [],
        active: b.active !== false,
        createdAt: new Date().toISOString(),
      });
      res.status(201).json({ message: `Coupon ${code} created.`, id });
    } catch (err: any) {
      if (err?.code === 11000) {
        res.status(409).json({ error: `Coupon code "${code}" already exists.` });
        return;
      }
      throw err;
    }
  });

  router.put('/coupons/:id', requirePermission('coupons'), async (req, res) => {
    const b = req.body || {};
    const existing = await db.models.Coupon.findOne({ id: req.params.id }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Coupon not found.' });
      return;
    }
    await db.models.Coupon.updateOne(
      { id: req.params.id },
      {
        $set: {
          code: b.code ? String(b.code).trim().toUpperCase() : existing.code,
          title: b.title !== undefined ? String(b.title) : existing.title,
          description: b.description !== undefined ? String(b.description) : existing.description,
          discountType: b.discountType ? (b.discountType === 'flat' ? 'flat' : 'percentage') : existing.discountType,
          discountValue: b.discountValue !== undefined ? Number(b.discountValue) : existing.discountValue,
          minOrderValue: b.minOrderValue !== undefined ? Number(b.minOrderValue) : existing.minOrderValue,
          maxDiscount: b.maxDiscount !== undefined ? (b.maxDiscount ? Number(b.maxDiscount) : null) : existing.maxDiscount,
          startDate: b.startDate !== undefined ? b.startDate || null : existing.startDate,
          endDate: b.endDate !== undefined ? b.endDate || null : existing.endDate,
          applicableProducts: Array.isArray(b.applicableProducts)
            ? b.applicableProducts.map(String)
            : existing.applicableProducts,
          active: b.active !== undefined ? Boolean(b.active) : existing.active,
        },
      }
    );
    res.json({ message: 'Coupon updated.' });
  });

  router.delete('/coupons/:id', requirePermission('coupons'), async (req, res) => {
    await db.models.Coupon.deleteOne({ id: req.params.id });
    res.json({ message: 'Coupon deleted.' });
  });

  // =============================================
  // 9. REPORTS (10 REPORTS × PDF / EXCEL / CSV)
  // =============================================
  async function buildReport(
    type: string,
    from?: string,
    to?: string,
    categoryId?: string,
    productId?: string,
    fulfillmentSource?: string
  ): Promise<ReportTableData> {
    const cleanSource = fulfillmentSource === 'SURAT' || fulfillmentSource === 'NON_SURAT' ? fulfillmentSource : undefined;
    const rangeLabel = `Range: ${from || 'All-time'} to ${to || 'Present'}${cleanSource ? ` • Source: ${cleanSource}` : ''}`;
    const isoRange = () => {
      if (!from && !to) return undefined;
      const r: Record<string, string> = {};
      if (from) r.$gte = from;
      if (to) r.$lte = `${to}T23:59:59.999Z`;
      return r;
    };

    if (type === 'surat_sales' || type === 'non_surat_sales') {
      const targetSource = type === 'surat_sales' ? 'SURAT' : 'NON_SURAT';
      const f: Record<string, unknown> = { status: { $nin: ['cancelled', 'returned'] }, fulfillmentSource: targetSource };
      const r = isoRange();
      if (r) f.createdAt = r;
      const orders = await db.models.Order.find(f, { _id: 0 }).sort({ createdAt: -1 }).lean();
      const rows = orders.map(o => ({
        orderNumber: o.orderNumber,
        orderDate: String(o.createdAt).slice(0, 10),
        city: (o as any).shippingCity || (o.deliveryAddress as any)?.city || '',
        fulfillmentSource: (o as any).fulfillmentSource || targetSource,
        subtotal: Number(o.subtotal || 0),
        discountAmount: Number(o.discountAmount || 0),
        shippingCharge: Number(o.shippingCharge || 0),
        taxAmount: Number(o.taxAmount || 0),
        totalAmount: Number(o.totalAmount || 0),
        status: o.status,
      }));
      const totalConfirmedSales = rows.reduce((s, r2) => s + r2.totalAmount, 0);
      return {
        title: type === 'surat_sales' ? 'Surat Confirmed Sales Report' : 'Non-Surat Confirmed Sales Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Order #', key: 'orderNumber', width: 20 },
          { header: 'Date', key: 'orderDate', width: 14 },
          { header: 'City', key: 'city', width: 16 },
          { header: 'Source', key: 'fulfillmentSource', width: 12 },
          { header: 'Subtotal (INR)', key: 'subtotal', width: 15 },
          { header: 'Shipping (INR)', key: 'shippingCharge', width: 15 },
          { header: 'Actual Sales (INR)', key: 'totalAmount', width: 16 },
          { header: 'Status', key: 'status', width: 14 },
        ],
        rows,
        summary: [
          { label: `${targetSource} Confirmed Orders`, value: rows.length },
          { label: 'Actual Confirmed Sales', value: `INR ${Math.round(totalConfirmedSales)}` },
        ],
      };
    }

    if (type === 'non_surat_requests') {
      const f: Record<string, unknown> = {};
      const r = isoRange();
      if (r) f.createdAt = r;
      if (productId) f.productId = productId;
      const reqs = await db.models.NonSuratOrderRequest.find(f, { _id: 0 }).sort({ createdAt: -1 }).lean();
      const rows = reqs.map((reqDoc: any) => ({
        requestNumber: reqDoc.requestNumber,
        requestDate: String(reqDoc.createdAt).slice(0, 10),
        customerName: reqDoc.customerName,
        city: reqDoc.city,
        productName: reqDoc.productName,
        requestedQuantity: reqDoc.requestedQuantity,
        estimatedOrderTotal: Number(reqDoc.estimatedOrderTotal || 0),
        confirmedValue: reqDoc.convertedOrderNumber ? Number(reqDoc.estimatedOrderTotal || 0) : 0,
        status: reqDoc.status,
      }));
      const requestedValue = rows.reduce((s, x) => s + x.estimatedOrderTotal, 0);
      const confirmedValue = rows.reduce((s, x) => s + x.confirmedValue, 0);
      return {
        title: 'Non-Surat Order Requests Report',
        subtitle: `${rangeLabel} (Requested vs Confirmed — Unapproved excluded from Sales)`,
        columns: [
          { header: 'Request #', key: 'requestNumber', width: 20 },
          { header: 'Date', key: 'requestDate', width: 14 },
          { header: 'Customer', key: 'customerName', width: 22 },
          { header: 'City', key: 'city', width: 16 },
          { header: 'Product', key: 'productName', width: 26 },
          { header: 'Qty', key: 'requestedQuantity', width: 10 },
          { header: 'Requested Value (INR)', key: 'estimatedOrderTotal', width: 18 },
          { header: 'Status', key: 'status', width: 24 },
        ],
        rows,
        summary: [
          { label: 'Requested Order Value', value: `INR ${Math.round(requestedValue)}` },
          { label: 'Converted Confirmed Value', value: `INR ${Math.round(confirmedValue)}` },
        ],
      };
    }

    if (type === 'pending_procurement' || type === 'procurement_performance') {
      const f: Record<string, unknown> =
        type === 'pending_procurement'
          ? { status: { $in: ['DRAFT', 'PENDING', 'ORDERED', 'PARTIALLY_RECEIVED'] } }
          : {};
      const r = isoRange();
      if (r) f.createdAt = r;
      if (productId) f.productId = productId;
      const recs = await db.models.ProcurementRecord.find(f, { _id: 0 }).sort({ createdAt: -1 }).lean();
      const rows = recs.map((p: any) => ({
        procurementNumber: p.procurementNumber,
        relatedRequestNumber: p.relatedRequestNumber || '—',
        productName: p.productName,
        supplierName: p.supplierName || 'Unassigned',
        purchaseQuantity: Number(p.purchaseQuantity || 0),
        receivedQuantity: Number(p.receivedQuantity || 0),
        totalCost: Number(p.totalCost || 0),
        status: p.status,
        expectedArrivalDate: p.expectedArrivalDate || '—',
      }));
      const totalProcurementCost = rows.reduce((s, x) => s + x.totalCost, 0);
      return {
        title: type === 'pending_procurement' ? 'Pending Non-Surat Procurement Report' : 'Procurement Performance Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Procurement #', key: 'procurementNumber', width: 20 },
          { header: 'Request #', key: 'relatedRequestNumber', width: 18 },
          { header: 'Product', key: 'productName', width: 26 },
          { header: 'Supplier', key: 'supplierName', width: 22 },
          { header: 'Ordered', key: 'purchaseQuantity', width: 12 },
          { header: 'Received', key: 'receivedQuantity', width: 12 },
          { header: 'Procurement Cost (INR)', key: 'totalCost', width: 18 },
          { header: 'Status', key: 'status', width: 18 },
        ],
        rows,
        summary: [
          { label: 'Total Procurement Records', value: rows.length },
          { label: 'Total Procurement Cost', value: `INR ${Math.round(totalProcurementCost)}` },
        ],
      };
    }

    if (type === 'non_surat_inventory') {
      const [prods, invDocs] = await Promise.all([
        db.models.Product.find(
          { ...(categoryId ? { categoryId } : {}), ...(productId ? { id: productId } : {}) },
          { id: 1, name: 1, sku: 1, unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }
        ).lean(),
        db.models.Inventory.find({ inventoryType: 'NON_SURAT' }, { _id: 0 }).lean(),
      ]);
      const invMap = new Map(invDocs.map(i => [i.productId, i]));
      const rows = prods.map(p => {
        const inv: any = invMap.get(p.id) || null;
        const avail = Number(inv?.availableQuantity ?? 0);
        const reserved = Number(inv?.reservedQuantity ?? 0);
        const valuation = resolveInventoryPoolValuation(p, avail + reserved, inv);
        return {
          sku: p.sku || '',
          name: p.name,
          isEnabled: inv?.isEnabled !== false ? 'Yes' : 'No',
          availabilityMode: inv?.availabilityMode || 'ON_DEMAND',
          availableQuantity: avail,
          reservedQuantity: reserved,
          minimumStockAlert: Number(inv?.minimumStockAlert ?? 5),
          valuation,
        };
      });
      const totalVal = rows.reduce((s, x) => s + x.valuation, 0);
      return {
        title: 'Non-Surat Inventory Valuation Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'SKU', key: 'sku', width: 16 },
          { header: 'Product', key: 'name', width: 26 },
          { header: 'Enabled', key: 'isEnabled', width: 10 },
          { header: 'Mode', key: 'availabilityMode', width: 14 },
          { header: 'Available', key: 'availableQuantity', width: 12 },
          { header: 'Reserved', key: 'reservedQuantity', width: 12 },
          { header: 'Valuation (INR)', key: 'valuation', width: 16 },
        ],
        rows,
        summary: [{ label: 'Non-Surat Total Valuation', value: `INR ${Math.round(totalVal)}` }],
      };
    }

    if (type === 'inventory_movement') {
      const f: Record<string, unknown> = {};
      if (cleanSource) f.inventoryType = cleanSource;
      if (productId) f.productId = productId;
      if (from || to) {
        const tr: Record<string, string> = {};
        if (from) tr.$gte = from;
        if (to) tr.$lte = `${to}T23:59:59.999Z`;
        f.timestamp = tr;
      }
      const [txs, prods] = await Promise.all([
        db.models.InventoryTransaction.find(f, { _id: 0 }).sort({ timestamp: -1 }).limit(300).lean(),
        db.models.Product.find({}, { id: 1, name: 1, _id: 0 }).lean(),
      ]);
      const pNames = new Map(prods.map(p => [p.id, p.name]));
      const rows = txs.map((t: any) => ({
        timestamp: String(t.timestamp).slice(0, 19).replace('T', ' '),
        inventoryType: t.inventoryType || 'SURAT',
        productName: pNames.get(t.productId) || t.productId,
        transactionType: t.transactionType || t.movementType,
        quantityChanged: Number(t.quantityChanged ?? t.quantity ?? 0),
        previousAvailable: Number(t.previousAvailableQuantity ?? t.previousStock ?? 0),
        newAvailable: Number(t.newAvailableQuantity ?? t.updatedStock ?? 0),
        performedBy: t.performedBy || t.adminName || 'System',
        reason: t.reason || '',
      }));
      return {
        title: 'Dual Inventory Movement Audit Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Timestamp', key: 'timestamp', width: 20 },
          { header: 'Pool', key: 'inventoryType', width: 12 },
          { header: 'Product', key: 'productName', width: 24 },
          { header: 'Transaction Type', key: 'transactionType', width: 18 },
          { header: 'Delta', key: 'quantityChanged', width: 10 },
          { header: 'Before', key: 'previousAvailable', width: 10 },
          { header: 'After', key: 'newAvailable', width: 10 },
          { header: 'By', key: 'performedBy', width: 18 },
        ],
        rows,
      };
    }

    if (type === 'non_surat_demand') {
      const f: Record<string, unknown> = {};
      const r = isoRange();
      if (r) f.createdAt = r;
      const reqs = await db.models.NonSuratOrderRequest.find(f, { _id: 0 }).lean();
      const map = new Map<string, { productName: string; requestCount: number; requestedQty: number; requestedValue: number; confirmedValue: number }>();
      for (const reqDoc of reqs as any[]) {
        const cur = map.get(reqDoc.productId) || {
          productName: reqDoc.productName,
          requestCount: 0,
          requestedQty: 0,
          requestedValue: 0,
          confirmedValue: 0,
        };
        cur.requestCount += 1;
        cur.requestedQty += Number(reqDoc.requestedQuantity || 0);
        cur.requestedValue += Number(reqDoc.estimatedOrderTotal || 0);
        if (reqDoc.convertedOrderId) {
          cur.confirmedValue += Number(reqDoc.estimatedOrderTotal || 0);
        }
        map.set(reqDoc.productId, cur);
      }
      const rows = Array.from(map.values()).sort((a, b) => b.requestCount - a.requestCount);
      return {
        title: 'Product Demand Outside Surat Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Product', key: 'productName', width: 28 },
          { header: 'Requests', key: 'requestCount', width: 12 },
          { header: 'Total Qty Requested', key: 'requestedQty', width: 16 },
          { header: 'Requested Value (INR)', key: 'requestedValue', width: 18 },
          { header: 'Confirmed Value (INR)', key: 'confirmedValue', width: 18 },
        ],
        rows,
      };
    }

    if (type === 'non_surat_city_orders' || type === 'fulfillment_time') {
      const f: Record<string, unknown> = { status: { $nin: ['cancelled', 'returned'] }, fulfillmentSource: 'NON_SURAT' };
      const r = isoRange();
      if (r) f.createdAt = r;
      const [orders, reqs] = await Promise.all([
        db.models.Order.find(f, { _id: 0 }).lean(),
        db.models.NonSuratOrderRequest.find({}, { _id: 0 }).lean(),
      ]);
      if (type === 'fulfillment_time') {
        const completed = (reqs as any[]).filter(rq => rq.confirmedAt || rq.completedAt);
        const rows = completed.map(rq => {
          const start = Date.parse(rq.createdAt);
          const end = Date.parse(rq.completedAt || rq.dispatchedAt || rq.confirmedAt || rq.updatedAt);
          const hours = !Number.isNaN(start) && !Number.isNaN(end) ? Math.max(0, Math.round(((end - start) / 3600_000) * 10) / 10) : 0;
          return {
            requestNumber: rq.requestNumber,
            city: rq.city,
            productName: rq.productName,
            status: rq.status,
            hoursToConfirmOrFulfill: hours,
          };
        });
        return {
          title: 'Non-Surat Fulfillment Time Report',
          subtitle: rangeLabel,
          columns: [
            { header: 'Request #', key: 'requestNumber', width: 20 },
            { header: 'City', key: 'city', width: 16 },
            { header: 'Product', key: 'productName', width: 26 },
            { header: 'Status', key: 'status', width: 22 },
            { header: 'Turnaround (Hours)', key: 'hoursToConfirmOrFulfill', width: 18 },
          ],
          rows,
        };
      }
      const cityMap = new Map<string, { city: string; state: string; orders: number; revenue: number }>();
      for (const o of orders as any[]) {
        const c = normalizeCityName(o.shippingCity || o.deliveryAddress?.city || 'Other');
        const st = normalizeStateName(o.deliveryAddress?.state, c);
        const key = `${c}::${st}`;
        const cur = cityMap.get(key) || { city: c, state: st, orders: 0, revenue: 0 };
        cur.orders += 1;
        cur.revenue += Number(o.totalAmount || 0);
        cityMap.set(key, cur);
      }
      const rows = Array.from(cityMap.values()).sort((a, b) => b.orders - a.orders);
      return {
        title: 'City-Wise Non-Surat Orders Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'City', key: 'city', width: 22 },
          { header: 'State', key: 'state', width: 22 },
          { header: 'Confirmed Orders', key: 'orders', width: 16 },
          { header: 'Confirmed Revenue (INR)', key: 'revenue', width: 20 },
        ],
        rows,
      };
    }

    if (type === 'daily_sales' || type === 'monthly_sales' || type === 'yearly_sales') {
      const fmtLen = type === 'daily_sales' ? 10 : type === 'monthly_sales' ? 7 : 4;
      const f: Record<string, unknown> = { status: { $nin: ['cancelled', 'returned'] } };
      if (cleanSource) f.fulfillmentSource = cleanSource;
      const r = isoRange();
      if (r) f.createdAt = r;

      const orders = await db.models.Order.find(f).lean();
      const map = new Map<string, { period: string; orders: number; grossSales: number; discounts: number; gst: number; totalCollected: number }>();
      for (const o of orders) {
        const period = String(o.createdAt).slice(0, fmtLen);
        const cur = map.get(period) || { period, orders: 0, grossSales: 0, discounts: 0, gst: 0, totalCollected: 0 };
        cur.orders += 1;
        cur.grossSales += Number(o.subtotal || 0);
        cur.discounts += Number(o.discountAmount || 0);
        cur.gst += Number(o.taxAmount || 0);
        cur.totalCollected += Number(o.totalAmount || 0);
        map.set(period, cur);
      }
      const rows = Array.from(map.values()).sort((a, b) => b.period.localeCompare(a.period));
      return {
        title: type === 'daily_sales' ? 'Daily Sales Report' : type === 'monthly_sales' ? 'Monthly Sales Report' : 'Yearly Sales Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Period', key: 'period', width: 16 },
          { header: 'Orders', key: 'orders', width: 12 },
          { header: 'Gross Sales (INR)', key: 'grossSales', width: 18 },
          { header: 'Discounts (INR)', key: 'discounts', width: 16 },
          { header: 'GST (INR)', key: 'gst', width: 14 },
          { header: 'Net Total (INR)', key: 'totalCollected', width: 18 },
        ],
        rows,
      };
    }

    if (type === 'product_performance') {
      const f: Record<string, unknown> = { status: { $nin: ['cancelled', 'returned'] } };
      const r = isoRange();
      if (r) f.createdAt = r;
      const [orders, items, products, categories] = await Promise.all([
        db.models.Order.find(f, { id: 1, _id: 0 }).lean(),
        db.models.OrderItem.find({}, { _id: 0 }).lean(),
        db.models.Product.find({}, { id: 1, categoryId: 1, _id: 0 }).lean(),
        db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean(),
      ]);
      const orderIds = new Set(orders.map(o => o.id));
      const prodCat = new Map(products.map(p => [p.id, p.categoryId]));
      const catNames = new Map(categories.map(c => [c.id, c.name]));

      const map = new Map<string, { productName: string; category: string; unitsSold: number; revenue: number; cogs: number }>();
      for (const oi of items) {
        if (!orderIds.has(oi.orderId)) continue;
        if (productId && oi.productId !== productId) continue;
        const pCatId = prodCat.get(oi.productId) || '';
        if (categoryId && pCatId !== categoryId) continue;

        const categoryLabel = (pCatId && catNames.get(pCatId)) || oi.category;
        const cur = map.get(oi.productId) || { productName: oi.productName, category: categoryLabel, unitsSold: 0, revenue: 0, cogs: 0 };
        cur.unitsSold += Number(oi.quantity || 0);
        cur.revenue += Number(oi.subtotal || 0);
        cur.cogs += Number(oi.quantity || 0) * Number(oi.purchasePrice || 0);
        map.set(oi.productId, cur);
      }
      const rows = Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
      return {
        title: 'Product Performance Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Product', key: 'productName', width: 28 },
          { header: 'Category', key: 'category', width: 22 },
          { header: 'Units Sold', key: 'unitsSold', width: 14 },
          { header: 'Revenue (INR)', key: 'revenue', width: 16 },
          { header: 'COGS (INR)', key: 'cogs', width: 16 },
        ],
        rows,
      };
    }

    if (type === 'inventory') {
      const f: Record<string, unknown> = {};
      if (categoryId) f.categoryId = categoryId;
      if (productId) f.id = productId;
      const [products, cats, suratInvs] = await Promise.all([
        db.models.Product.find(f, { _id: 0 }).sort({ stock: 1 }).lean(),
        db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean(),
        db.models.Inventory.find(
          { inventoryType: 'SURAT' },
          { productId: 1, valuation: 1, purchaseCost: 1, stockQuantity: 1, availableQuantity: 1, _id: 0 }
        ).lean(),
      ]);
      const catNames = new Map(cats.map(c => [c.id, c.name]));
      const suratInvRptMap = new Map(suratInvs.map(i => [i.productId, i]));
      const rows = products.map(p => {
        const sInv = suratInvRptMap.get(p.id);
        const effectiveCost =
          sInv && typeof sInv.purchaseCost === 'number' && Number.isFinite(sInv.purchaseCost) && sInv.purchaseCost > 0
            ? Math.round(Number(sInv.purchaseCost) * 100) / 100
            : Number(p.purchasePrice || 0);
        return {
          sku: p.sku || '',
          name: p.name,
          category: (p.categoryId && catNames.get(p.categoryId)) || p.category,
          stock: Number(p.stock || 0),
          unit: p.unit,
          purchasePrice: effectiveCost,
          price: Number(p.price || 0),
          valuation: resolveInventoryPoolValuation(p, Number(p.stock || 0), sInv),
        };
      });
      return {
        title: 'Inventory Valuation Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'SKU', key: 'sku', width: 16 },
          { header: 'Product', key: 'name', width: 26 },
          { header: 'Category', key: 'category', width: 20 },
          { header: 'Stock', key: 'stock', width: 10 },
          { header: 'Unit', key: 'unit', width: 10 },
          { header: 'Cost (INR)', key: 'purchasePrice', width: 14 },
          { header: 'Valuation (INR)', key: 'valuation', width: 16 },
        ],
        rows,
      };
    }

    if (type === 'customer') {
      const [customers, orders] = await Promise.all([
        db.models.Customer.find({ role: 'customer' }, { _id: 0 }).lean(),
        db.models.Order.find({}, { customerId: 1, status: 1, totalAmount: 1, _id: 0 }).lean(),
      ]);
      const agg = new Map<string, { ordersCount: number; lifetimeSpend: number }>();
      for (const o of orders) {
        const cur = agg.get(o.customerId) || { ordersCount: 0, lifetimeSpend: 0 };
        if (o.status !== 'cancelled') cur.ordersCount += 1;
        if (o.status !== 'cancelled' && o.status !== 'returned') cur.lifetimeSpend += Number(o.totalAmount || 0);
        agg.set(o.customerId, cur);
      }
      const rows = customers
        .map(c => {
          const st = agg.get(c.id) || { ordersCount: 0, lifetimeSpend: 0 };
          return {
            name: c.name,
            email: c.email,
            phone: c.phone || '',
            tier: c.tier,
            ordersCount: st.ordersCount,
            lifetimeSpend: st.lifetimeSpend,
          };
        })
        .sort((a, b) => b.lifetimeSpend - a.lifetimeSpend);

      return {
        title: 'Customer Directory Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Name', key: 'name', width: 24 },
          { header: 'Email', key: 'email', width: 28 },
          { header: 'Phone', key: 'phone', width: 16 },
          { header: 'Tier', key: 'tier', width: 20 },
          { header: 'Orders', key: 'ordersCount', width: 10 },
          { header: 'Lifetime Spend (INR)', key: 'lifetimeSpend', width: 18 },
        ],
        rows,
      };
    }

    if (type === 'supplier_purchase') {
      const [purchases, suppliers] = await Promise.all([
        db.models.Purchase.find({}, { _id: 0 }).sort({ purchaseDate: -1 }).lean(),
        db.models.Supplier.find({}, { id: 1, supplierName: 1, _id: 0 }).lean(),
      ]);
      const supNames = new Map(suppliers.map(s => [s.id, s.supplierName]));
      const rows = purchases.map(p => ({
        purchaseNumber: p.purchaseNumber,
        supplierName: supNames.get(p.supplierId) || 'Supplier',
        purchaseDate: p.purchaseDate,
        subtotal: p.subtotal,
        gstAmount: p.gstAmount,
        totalAmount: p.totalAmount,
        paymentStatus: p.paymentStatus,
        status: p.status,
      }));
      return {
        title: 'Supplier Purchase Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'PO Number', key: 'purchaseNumber', width: 18 },
          { header: 'Supplier', key: 'supplierName', width: 24 },
          { header: 'Date', key: 'purchaseDate', width: 14 },
          { header: 'Total (INR)', key: 'totalAmount', width: 15 },
          { header: 'Payment', key: 'paymentStatus', width: 12 },
          { header: 'Status', key: 'status', width: 12 },
        ],
        rows,
      };
    }

    if (type === 'expense') {
      const f: Record<string, unknown> = {};
      if (from || to) {
        const range: Record<string, string> = {};
        if (from) range.$gte = from.slice(0, 10);
        if (to) range.$lte = to.slice(0, 10);
        f.expenseDate = range;
      }
      const rows = await db.models.Expense.find(f, { expenseDate: 1, category: 1, title: 1, vendor: 1, paymentMode: 1, amount: 1, _id: 0 })
        .sort({ expenseDate: -1 })
        .lean();
      return {
        title: 'Operating Expense Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Date', key: 'expenseDate', width: 14 },
          { header: 'Category', key: 'category', width: 18 },
          { header: 'Title', key: 'title', width: 28 },
          { header: 'Vendor', key: 'vendor', width: 20 },
          { header: 'Amount (INR)', key: 'amount', width: 14 },
        ],
        rows: rows as Array<Record<string, string | number>>,
      };
    }

    if (type === 'gst_summary') {
      const f: Record<string, unknown> = { status: { $nin: ['cancelled', 'returned'] } };
      const r = isoRange();
      if (r) f.createdAt = r;
      const orders = await db.models.Order.find(f, { _id: 0 }).sort({ createdAt: -1 }).lean();
      const rows = orders.map(o => ({
        orderNumber: o.orderNumber,
        orderDate: String(o.createdAt).slice(0, 10),
        subtotal: o.subtotal,
        discountAmount: o.discountAmount,
        gstCollected: o.taxAmount,
        totalAmount: o.totalAmount,
      }));
      return {
        title: 'GST Summary Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'Order ID', key: 'orderNumber', width: 20 },
          { header: 'Date', key: 'orderDate', width: 14 },
          { header: 'Taxable Base (INR)', key: 'subtotal', width: 18 },
          { header: 'Discounts (INR)', key: 'discountAmount', width: 16 },
          { header: 'GST Collected (INR)', key: 'gstCollected', width: 18 },
          { header: 'Invoice Total (INR)', key: 'totalAmount', width: 18 },
        ],
        rows,
      };
    }

    if (type === 'order_locations') {
      const f: Record<string, unknown> = { status: { $nin: ['cancelled', 'returned'] } };
      const r = isoRange();
      if (r) f.createdAt = r;
      const orders = await db.models.Order.find(f, { _id: 0 }).lean();
      const cityMap = new Map<
        string,
        {
          city: string;
          state: string;
          orderCount: number;
          totalRevenue: number;
          custIds: Set<string>;
        }
      >();
      let totalOrders = 0;
      for (const o of orders) {
        let addr: any = {};
        if (typeof o.deliveryAddress === 'string') {
          try {
            addr = JSON.parse(o.deliveryAddress);
          } catch { }
        } else if (o.deliveryAddress && typeof o.deliveryAddress === 'object') {
          addr = o.deliveryAddress;
        }
        const rawCity = addr.city || o.shippingCity || '';
        const rawState = addr.state || '';
        const city = normalizeCityName(rawCity);
        const state = normalizeStateName(rawState, rawCity);
        const key = `${city}::${state}`;
        const cur = cityMap.get(key) || {
          city,
          state,
          orderCount: 0,
          totalRevenue: 0,
          custIds: new Set<string>(),
        };
        cur.orderCount += 1;
        cur.totalRevenue += Number(o.totalAmount || 0);
        cur.custIds.add(String(o.customerId || o.id));
        cityMap.set(key, cur);
        totalOrders += 1;
      }
      const rows = Array.from(cityMap.values())
        .sort((a, b) => b.orderCount - a.orderCount || b.totalRevenue - a.totalRevenue)
        .map(c => ({
          city: c.city,
          state: c.state,
          orderCount: c.orderCount,
          totalRevenue: c.totalRevenue,
          uniqueCustomers: c.custIds.size,
          aov: c.orderCount > 0 ? Math.round(c.totalRevenue / c.orderCount) : 0,
          share: totalOrders > 0 ? `${Math.round((c.orderCount / totalOrders) * 1000) / 10}%` : '0%',
        }));
      return {
        title: 'Most Customer Ordered State & City Report',
        subtitle: rangeLabel,
        columns: [
          { header: 'City', key: 'city', width: 22 },
          { header: 'State', key: 'state', width: 22 },
          { header: 'Orders Count', key: 'orderCount', width: 14 },
          { header: 'Total Revenue (INR)', key: 'totalRevenue', width: 18 },
          { header: 'Unique Customers', key: 'uniqueCustomers', width: 16 },
          { header: 'Avg Order Value (INR)', key: 'aov', width: 18 },
          { header: 'Order Share (%)', key: 'share', width: 14 },
        ],
        rows,
      };
    }

    const fin = await computeFinanceMetrics(from, to);
    return {
      title: 'Profit & Loss Statement',
      subtitle: rangeLabel,
      columns: [
        { header: 'Accounting Line Item', key: 'item', width: 38 },
        { header: 'Amount (INR)', key: 'amount', width: 20 },
      ],
      rows: [
        { item: 'Gross Sales (Products + Shipping)', amount: fin.grossSales },
        { item: 'Less: Customer Discounts', amount: -fin.totalDiscounts },
        { item: 'Less: Refunds & Returns', amount: -fin.totalRefunds },
        { item: 'Net Sales (Revenue Excl. Tax)', amount: fin.netSales },
        { item: 'GST Collected (Tax Liability)', amount: fin.gstCollected },
        { item: 'Less: Cost of Goods Sold (COGS)', amount: -fin.cogs },
        { item: 'Estimated Gross Profit', amount: fin.estimatedGrossProfit },
        { item: 'Less: Operating Expenses', amount: -fin.operatingExpenses },
        { item: 'Estimated Net Profit', amount: fin.estimatedNetProfit },
      ],
      summary: [
        { label: 'Net Sales', value: `INR ${fin.netSales}` },
        { label: 'Estimated Gross Profit', value: `INR ${fin.estimatedGrossProfit}` },
        { label: 'Estimated Net Profit', value: `INR ${fin.estimatedNetProfit}` },
      ],
    };
  }

  router.get('/reports/preview', requirePermission('reports'), async (req, res) => {
    const type = String(req.query.type || 'profit_loss');
    const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;
    const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    const fulfillmentSource =
      typeof req.query.fulfillmentSource === 'string' && req.query.fulfillmentSource ? req.query.fulfillmentSource : undefined;
    res.json({ report: await buildReport(type, from, to, categoryId, productId, fulfillmentSource) });
  });

  router.get('/reports/export', requirePermission('reports'), async (req, res) => {
    const type = String(req.query.type || 'profit_loss');
    const format = String(req.query.format || 'csv').toLowerCase();
    const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;
    const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    const fulfillmentSource =
      typeof req.query.fulfillmentSource === 'string' && req.query.fulfillmentSource ? req.query.fulfillmentSource : undefined;
    const report = await buildReport(type, from, to, categoryId, productId, fulfillmentSource);

    if (format === 'xlsx' || format === 'excel') {
      const buf = await generateExcelBuffer(report);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${type}-report.xlsx"`);
      res.send(buf);
      return;
    }

    if (format === 'pdf') {
      const buf = await generatePdfBuffer(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${type}-report.pdf"`);
      res.send(buf);
      return;
    }

    const csv = generateCsvString(report);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${type}-report.csv"`);
    res.send(csv);
  });

  // =============================================
  // 10. STAFF MANAGEMENT (SUPER ADMIN) & SETTINGS
  // =============================================
  router.get('/staff', requireSuperAdmin, async (_req, res) => {
    const rows = await db.models.Customer.find(
      { role: 'admin' },
      { id: 1, name: 1, email: 1, phone: 1, adminRole: 1, permissions: 1, isActive: 1, createdAt: 1, _id: 0 }
    )
      .sort({ createdAt: 1 })
      .lean();

    res.json({
      allPermissions: ALL_ADMIN_PERMISSIONS,
      staff: rows.map(r => ({
        ...r,
        isActive: r.isActive === undefined ? true : Boolean(r.isActive),
        permissions: Array.isArray(r.permissions) ? r.permissions : [],
      })),
    });
  });

  router.post('/staff', requireSuperAdmin, async (req, res) => {
    const b = req.body || {};
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const email = typeof b.email === 'string' ? normalizeEmail(b.email) : '';
    const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
    const password = typeof b.password === 'string' ? b.password : '';
    const adminRole = b.adminRole === 'super_admin' ? 'super_admin' : 'staff';
    const permissions = Array.isArray(b.permissions) ? b.permissions.map(String) : ['dashboard', 'orders'];

    if (!name || !isValidEmail(email) || (password.trim() && !validatePasswordStrength(password).valid)) {
      res.status(400).json({ error: 'Valid name and email are required (if supplying a password, use 8+ chars with upper, lower, number, special).' });
      return;
    }
    const exists = await db.models.Customer.findOne({ email }).lean();
    if (exists) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const id = `staff_${crypto.randomUUID()}`;
    const rawCredential = password.trim() || crypto.randomBytes(24).toString('hex');
    const hash = await hashPassword(rawCredential);
    const now = new Date().toISOString();

    const effectivePermissions = adminRole === 'super_admin' ? [...ALL_ADMIN_PERMISSIONS] : permissions;

    await db.models.Customer.create({
      id,
      name,
      email,
      emailVerified: true,
      emailVerifiedAt: now,
      phone,
      passwordHash: hash,
      role: 'admin',
      adminRole,
      permissions: effectivePermissions,
      isActive: true,
      tier: adminRole === 'super_admin' ? 'Super Admin' : 'Store Staff',
      loyaltyPoints: 0,
      marketingConsent: false,
      emailPreferences: DEFAULT_EMAIL_PREFERENCES,
      createdAt: now,
      updatedAt: now,
    });

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'staff_created',
      entityType: 'staff',
      entityId: email,
      details: { adminRole, permissions: effectivePermissions },
      ipAddress: req.ip || '',
    });

    let emailDeliveryWarning: string | null = null;
    try {
      const forwardedHost = (req.headers?.['x-forwarded-host'] || req.headers?.host || '').toString();
      const reqAdminBase =
        forwardedHost && !forwardedHost.includes('localhost') && !forwardedHost.includes('127.0.0.1')
          ? `${(req.headers?.['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).toString()}://${forwardedHost}`
          : undefined;
      const welcomeRes = await emailService?.sendAdminWelcomeEmail(
        {
          id,
          name,
          email,
          adminRole,
          permissions: effectivePermissions,
        },
        reqAdminBase
      );
      if (
        welcomeRes &&
        !welcomeRes.skipped &&
        welcomeRes.logStatus !== 'sent' &&
        welcomeRes.logStatus !== 'delivered'
      ) {
        emailDeliveryWarning =
          welcomeRes.errorMessage || `Welcome email status is "${welcomeRes.logStatus}".`;
      }
    } catch (err) {
      emailDeliveryWarning = err instanceof Error ? err.message : 'Unable to deliver welcome email.';
    }

    res.status(201).json({
      message: emailDeliveryWarning
        ? `Staff account created for ${email}, but the welcome email could not be delivered (${emailDeliveryWarning}).`
        : `Staff account created for ${email}.`,
      id,
      ...(emailDeliveryWarning ? { emailDeliveryWarning } : {}),
    });
  });

  router.put('/staff/:id', requireSuperAdmin, async (req, res) => {
    const b = req.body || {};
    const adminRole = b.adminRole === 'super_admin' ? 'super_admin' : 'staff';
    const permissions = Array.isArray(b.permissions) ? b.permissions.map(String) : [];
    const isActive = b.isActive !== false;

    if (req.params.id === req.user!.id && !isActive) {
      res.status(400).json({ error: 'You cannot deactivate your own Super Admin account.' });
      return;
    }

    const updateSet: Record<string, unknown> = {
      adminRole,
      permissions: adminRole === 'super_admin' ? [...ALL_ADMIN_PERMISSIONS] : permissions,
      isActive,
      updatedAt: new Date().toISOString(),
    };
    if (typeof b.name === 'string' && b.name.trim()) updateSet.name = b.name.trim();
    if (typeof b.phone === 'string') updateSet.phone = b.phone.trim();
    if (typeof b.password === 'string' && b.password.trim()) {
      if (!validatePasswordStrength(b.password).valid) {
        res.status(400).json({ error: 'New password must satisfy strong password rules.' });
        return;
      }
      updateSet.passwordHash = await hashPassword(b.password);
    }

    await db.models.Customer.updateOne(
      { id: req.params.id, role: 'admin' },
      { $set: updateSet }
    );

    if (!isActive) {
      await db.models.Session.updateMany(
        { customerId: req.params.id },
        { $set: { revokedAt: new Date().toISOString() } }
      );
    }

    res.json({ message: 'Staff permissions updated.' });
  });

  router.delete('/staff/:id', requireSuperAdmin, async (req, res) => {
    if (req.params.id === req.user!.id) {
      res.status(400).json({ error: 'You cannot delete your own account.' });
      return;
    }
    await db.models.Session.deleteMany({ customerId: req.params.id });
    await db.models.Customer.deleteOne({ id: req.params.id, role: 'admin' });
    res.json({ message: 'Staff account removed.' });
  });

  const safeAssetOrWebUrl = (val: string) =>
    !val ||
    val.startsWith('/') ||
    val.startsWith('https://') ||
    val.startsWith('http://');

  const websiteSettingsSchema = z.object({
    logoUrl: z.string().trim().max(500).refine(safeAssetOrWebUrl, 'Invalid logo URL').optional(),
    faviconUrl: z.string().trim().max(500).refine(safeAssetOrWebUrl, 'Invalid favicon URL').optional(),
    brandName: z.string().trim().min(2, 'Brand name must be at least 2 characters').max(120).optional(),
    tagline: z.string().trim().max(200).optional(),
    heroBanners: z
      .array(z.string().trim().min(1).max(500).refine(safeAssetOrWebUrl, 'Invalid banner URL'))
      .max(20)
      .optional(),
    featuredProductIds: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    welcomeEnabled: z.boolean().optional(),
    welcomeEyebrow: z.string().trim().max(120).optional(),
    welcomeTitle: z.string().trim().max(160).optional(),
    welcomeSubtitle: z.string().trim().max(400).optional(),
    welcomeCtaLabel: z.string().trim().max(60).optional(),
    newlyLaunchedProductIds: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    newlyAddedSectionEnabled: z.boolean().optional(),
    newlyAddedSectionTitle: z.string().trim().max(80).optional(),
    newlyAddedProductIds: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    seasonalTheme: z.enum(['normal', 'christmas', 'new_year_2027']).optional(),
    navbarItems: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(60),
          label: z.string().trim().min(1, 'Navbar link label cannot be empty').max(60),
          path: z
            .string()
            .trim()
            .min(1, 'Navbar link path cannot be empty')
            .max(300)
            .refine(isSafeNavPath, 'Navbar path must start with /, #, http://, or https://'),
          visible: z.boolean().optional().default(true),
          openInNewTab: z.boolean().optional().default(false),
          icon: z.enum(['home', 'catalog', 'gift', 'shield', 'clock', 'headphones', 'link']).optional().default('link'),
        })
      )
      .max(20)
      .optional(),
    promotionalSections: z
      .array(
        z.object({
          title: z.string().trim().max(160),
          subtitle: z.string().trim().max(400).optional().default(''),
          active: z.boolean().optional().default(true),
        })
      )
      .max(20)
      .optional(),
    footerAbout: z.string().trim().max(800).optional(),
    contactPhone: z.string().trim().max(40).optional(),
    contactEmail: z
      .string()
      .trim()
      .refine(v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid support email address.')
      .optional(),
    dispatchLocation: z.string().trim().max(240).optional(),
    socialLinks: z
      .object({
        instagram: z.string().trim().max(300).refine(safeAssetOrWebUrl, 'Invalid Instagram URL').optional(),
        facebook: z.string().trim().max(300).refine(safeAssetOrWebUrl, 'Invalid Facebook URL').optional(),
        whatsapp: z.string().trim().max(40).optional(),
      })
      .optional(),
    shippingInfo: z.string().trim().max(1500).optional(),
    returnPolicy: z.string().trim().max(1500).optional(),
    privacyPolicy: z.string().trim().max(3000).optional(),
    termsAndConditions: z.string().trim().max(3000).optional(),
  });

  const businessSettingsSchema = z.object({
    businessName: z.string().trim().min(2, 'Registered business name is required').max(150).optional(),
    businessAddress: z.string().trim().max(400).optional(),
    gstin: z.string().trim().max(30).optional(),
    contactNumber: z.string().trim().max(40).optional(),
    businessEmail: z
      .string()
      .trim()
      .refine(v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid billing email address.')
      .optional(),
    currency: z.string().trim().min(1).max(20).optional(),
    defaultGstRate: z.coerce.number().min(0, 'GST rate cannot be negative').max(28, 'GST rate cannot exceed 28%').optional(),
    invoicePrefix: z.string().trim().min(1).max(20).optional(),
    nextInvoiceNumber: z.coerce.number().int().min(1, 'Next invoice sequence must be at least 1').optional(),
    defaultShippingCharge: z.coerce.number().min(0, 'Shipping fee cannot be negative').optional(),
    freeShippingThreshold: z.coerce.number().min(0, 'Free shipping threshold cannot be negative').optional(),
    notificationPreferences: z
      .object({
        lowStockAlerts: z.boolean().optional(),
        newOrderAlerts: z.boolean().optional(),
        expiryAlerts: z.boolean().optional(),
        supplierPaymentAlerts: z.boolean().optional(),
      })
      .optional(),
  });

  // Website & Business Settings
  router.get('/settings/website', requirePermission('settings'), async (_req, res) => {
    res.json({ settings: await getWebsiteSettingsDoc(db) });
  });

  router.put('/settings/website', requirePermission('settings'), async (req, res) => {
    const parsed = websiteSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid website settings payload.' });
      return;
    }

    const current = await getWebsiteSettingsDoc(db);
    const input = parsed.data;
    const merged = {
      ...DEFAULT_WEBSITE_SETTINGS,
      ...current,
      ...input,
      heroBanners: input.heroBanners ?? current.heroBanners,
      featuredProductIds: input.featuredProductIds ?? current.featuredProductIds,
      welcomeEnabled: input.welcomeEnabled ?? current.welcomeEnabled,
      welcomeEyebrow: input.welcomeEyebrow ?? current.welcomeEyebrow,
      welcomeTitle:
        typeof input.welcomeTitle === 'string' && input.welcomeTitle.trim()
          ? input.welcomeTitle.trim()
          : current.welcomeTitle,
      welcomeSubtitle: input.welcomeSubtitle ?? current.welcomeSubtitle,
      welcomeCtaLabel:
        typeof input.welcomeCtaLabel === 'string' && input.welcomeCtaLabel.trim()
          ? input.welcomeCtaLabel.trim()
          : current.welcomeCtaLabel,
      newlyLaunchedProductIds: input.newlyLaunchedProductIds ?? current.newlyLaunchedProductIds,
      newlyAddedSectionEnabled: input.newlyAddedSectionEnabled ?? current.newlyAddedSectionEnabled,
      newlyAddedSectionTitle:
        typeof input.newlyAddedSectionTitle === 'string' && input.newlyAddedSectionTitle.trim()
          ? input.newlyAddedSectionTitle.trim()
          : current.newlyAddedSectionTitle,
      newlyAddedProductIds: input.newlyAddedProductIds ?? current.newlyAddedProductIds,
      seasonalTheme:
        input.seasonalTheme !== undefined
          ? input.seasonalTheme
          : current.seasonalTheme === 'christmas'
            ? 'christmas'
            : current.seasonalTheme === 'new_year_2027'
              ? 'new_year_2027'
              : 'normal',
      navbarItems:
        input.navbarItems !== undefined
          ? normalizeNavbarItems(input.navbarItems)
          : current.navbarItems,
      promotionalSections: input.promotionalSections
        ? input.promotionalSections.filter(s => s.title.length > 0 || s.subtitle.length > 0)
        : current.promotionalSections,
      socialLinks: {
        ...DEFAULT_WEBSITE_SETTINGS.socialLinks,
        ...current.socialLinks,
        ...(input.socialLinks || {}),
      },
    };
    const now = new Date().toISOString();

    await db.models.WebsiteSetting.updateOne(
      { id: 'singleton' },
      { $set: { data: merged, updatedAt: now } },
      { upsert: true }
    );
    await db.models.SiteSetting.updateOne(
      { key: 'website_settings' },
      { $set: { value: merged, updatedAt: now } },
      { upsert: true }
    );
    if (merged.logoUrl && merged.logoUrl !== BRAND_CONFIG.logoPath) {
      await db.models.SiteSetting.updateOne(
        { key: 'brand_logo_url' },
        { $set: { value: merged.logoUrl, updatedAt: now } },
        { upsert: true }
      );
    }

    invalidatePublicCache();
    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'website_settings_updated',
      entityType: 'site_setting',
      entityId: 'website_settings',
      ipAddress: req.ip || '',
    });
    res.json({ message: 'Website settings saved.', settings: merged });
  });

  router.get('/settings/business', requirePermission('settings'), async (_req, res) => {
    res.json({ settings: await getBusinessSettingsDoc(db) });
  });

  router.put('/settings/business', requirePermission('settings'), async (req, res) => {
    const parsed = businessSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid business settings payload.' });
      return;
    }

    const current = await getBusinessSettingsDoc(db);
    const input = parsed.data;
    const merged = {
      ...DEFAULT_BUSINESS_SETTINGS,
      ...current,
      ...input,
      gstin: input.gstin !== undefined ? input.gstin.toUpperCase() : current.gstin,
      notificationPreferences: {
        ...DEFAULT_BUSINESS_SETTINGS.notificationPreferences,
        ...current.notificationPreferences,
        ...(input.notificationPreferences || {}),
      },
    };
    const now = new Date().toISOString();

    await db.models.BusinessSetting.updateOne(
      { id: 'singleton' },
      { $set: { data: merged, updatedAt: now } },
      { upsert: true }
    );
    await db.models.SiteSetting.updateOne(
      { key: 'business_settings' },
      { $set: { value: merged, updatedAt: now } },
      { upsert: true }
    );

    invalidatePublicCache();
    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'business_settings_updated',
      entityType: 'site_setting',
      entityId: 'business_settings',
      ipAddress: req.ip || '',
    });
    res.json({ message: 'Business settings saved.', settings: merged });
  });

  // Authenticated Admin proxy for Cloudinary-hosted PDFs/receipts/bills when public PDF delivery is ACL-restricted
  router.get('/media/proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const forceDownload = req.query.download === '1';
    if (!rawUrl) {
      res.status(400).json({ error: 'Media URL is required.' });
      return;
    }

    const allowed = mediaStorage.isAllowedMediaUrl
      ? mediaStorage.isAllowedMediaUrl(rawUrl)
      : rawUrl.startsWith('https://res.cloudinary.com/');

    if (!allowed) {
      res.status(403).json({ error: 'Invalid or unauthorized media URL.' });
      return;
    }

    try {
      const downloaded = mediaStorage.downloadAsset
        ? await mediaStorage.downloadAsset({ url: rawUrl })
        : await (async () => {
          const r = await fetch(rawUrl);
          if (!r.ok) throw new Error(`Unable to fetch media (HTTP ${r.status}).`);
          return {
            buffer: Buffer.from(await r.arrayBuffer()),
            contentType: r.headers.get('content-type') || 'application/octet-stream',
          };
        })();

      const pathname = new URL(rawUrl).pathname;
      const filename = decodeURIComponent(pathname.split('/').pop() || 'document.pdf').replace(/["\r\n]/g, '_');
      const isPdf = filename.toLowerCase().endsWith('.pdf') || downloaded.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
      res.setHeader('Content-Type', isPdf ? 'application/pdf' : downloaded.contentType);
      res.setHeader('Content-Disposition', `${forceDownload ? 'attachment' : 'inline'}; filename="${filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(downloaded.buffer);
    } catch (err) {
      const sc = (err as { statusCode?: number }).statusCode || 502;
      res.status(sc).json({ error: err instanceof Error ? err.message : 'Unable to retrieve stored media.' });
    }
  });

  return router;
}
