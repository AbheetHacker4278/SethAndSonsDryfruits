import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  calculateOrderShippingCharge,
  getVariantStockUnits,
  parseWeightGrams,
  isSuratCity,
  SURAT_MARGIN_PERCENT,
  OTHER_CITY_MARGIN_PERCENT,
  SURAT_SHIPPING_FEE,
  OTHER_CITY_SHIPPING_FEE,
  NON_SURAT_FREE_SHIPPING_THRESHOLD,
  getProductBaseCost,
  getVariantBaseCost,
  calculateDynamicSellingPrice,
  resolveTierSellingPrice,
} from '../../shared/catalogSeed.ts';
import { evaluateMakhanaCombo } from '../../shared/makhanaCombo.ts';
import { getBusinessSettingsDoc, MongoDatabase, syncInventoryRecord } from '../db/mongo.ts';
import {
  createAdminNotification,
  createCustomerNotification,
  createRateLimiter,
  requireAuth,
  requireVerifiedEmail,
} from '../middleware/security.ts';
import {
  deductNonSuratStockAtomic,
  emitNonSuratRequestNotification,
  ensureNonSuratInventoryRecord,
  resolveServerFulfillmentSource,
  restoreNonSuratStockAtomic,
} from '../services/dualInventoryService.ts';
import { EmailService, OrderEmailRecord } from '../services/emailService.ts';
import { generateHydratedOrderInvoicePdf } from '../services/exportService.ts';
import { generateOrderNumber } from '../utils/crypto.ts';
import {
  calculateLoyaltyPoints,
  creditLoyaltyPoints,
  reverseLoyaltyPoints,
} from '../services/loyaltyService.ts';
import { markCartRecoveredForOrder } from '../services/cartRecoveryService.ts';

export function computeOrderFingerprint(
  customerId: string,
  payload: {
    orderType?: string;
    items: Array<{ productId: string; quantity: number; variantId?: string | null; weightLabel?: string | null }>;
    couponCode?: string | null;
    paymentMethod?: string;
    deliveryAddress?: Record<string, any>;
  }
): string {
  const normalizedItems = [...payload.items]
    .map(i => ({
      productId: String(i.productId).trim(),
      variantId: i.variantId ? String(i.variantId).trim() : null,
      weightLabel: i.weightLabel ? String(i.weightLabel).trim() : null,
      quantity: Number(i.quantity),
    }))
    .sort((a, b) => {
      const pCmp = a.productId.localeCompare(b.productId);
      if (pCmp !== 0) return pCmp;
      return (a.variantId || '').localeCompare(b.variantId || '');
    });

  const addr = payload.deliveryAddress || {};
  const normalizedAddress = {
    houseFlat: String(addr.houseFlat || '').trim().toLowerCase(),
    streetArea: String(addr.streetArea || '').trim().toLowerCase(),
    deliveryAddress: String(addr.deliveryAddress || '').trim().toLowerCase(),
    city: String(addr.city || '').trim().toLowerCase(),
    state: String(addr.state || '').trim().toLowerCase(),
    pincode: String(addr.pincode || '').trim(),
    country: String(addr.country || 'india').trim().toLowerCase(),
  };

  const normalized = {
    customerId: String(customerId).trim(),
    orderType: String(payload.orderType || 'standard').trim().toLowerCase(),
    couponCode: payload.couponCode ? String(payload.couponCode).trim().toUpperCase() : null,
    paymentMethod: String(payload.paymentMethod || 'Concierge Invoice / COD').trim().toLowerCase(),
    items: normalizedItems,
    deliveryAddress: normalizedAddress,
  };

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex');
}

const createOrderSchema = z.object({
  orderType: z.enum(['standard', 'custom']).optional().default('standard'),
  idempotencyKey: z.string().trim().max(128).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().positive(),
        variantId: z.string().trim().optional().nullable(),
        weightLabel: z.string().trim().optional().nullable(),
      })
    )
    .min(1, 'Please select at least one product'),
  couponCode: z.string().trim().optional().nullable(),
  paymentMethod: z.string().trim().min(2).max(80).optional().default('Concierge Invoice / COD'),
  deliveryAddress: z
    .object({
      fullName: z.string().trim().min(2).optional().or(z.literal('')),
      mobileNumber: z.string().trim().min(10).optional().or(z.literal('')),
      whatsappNumber: z.string().trim().optional().or(z.literal('')),
      email: z.string().trim().optional().or(z.literal('')),
      houseFlat: z.string().trim().optional(),
      streetArea: z.string().trim().optional(),
      deliveryAddress: z.string().trim().optional().default(''),
      city: z.string().trim().optional(),
      state: z.string().trim().optional(),
      pincode: z.string().trim().optional(),
      country: z.string().trim().optional().default('India'),
    })
    .optional(),
  instructions: z.string().trim().max(1000).optional().default(''),
});

export async function hydrateOrder(db: MongoDatabase, orderRow: Record<string, any>) {
  const orderId = String(orderRow.id);
  const [items, shipment, history] = await Promise.all([
    db.models.OrderItem.find({ orderId }, { _id: 0 }).lean(),
    db.models.OrderShipment.findOne({ orderId }, { _id: 0 }).lean(),
    db.models.OrderStatusHistory.find({ orderId }, { _id: 0 }).sort({ timestamp: 1 }).lean(),
  ]);

  let parsedAddress = {};
  let parsedCustomer = {};
  if (typeof orderRow.deliveryAddress === 'string') {
    try {
      parsedAddress = JSON.parse(orderRow.deliveryAddress);
    } catch { }
  } else if (orderRow.deliveryAddress && typeof orderRow.deliveryAddress === 'object') {
    parsedAddress = orderRow.deliveryAddress;
  }
  if (typeof orderRow.customerSnapshot === 'string') {
    try {
      parsedCustomer = JSON.parse(orderRow.customerSnapshot);
    } catch { }
  } else if (orderRow.customerSnapshot && typeof orderRow.customerSnapshot === 'object') {
    parsedCustomer = orderRow.customerSnapshot;
  }

  return {
    ...orderRow,
    deliveryAddressObj: parsedAddress,
    customerObj: parsedCustomer,
    items,
    shipment: shipment || null,
    statusHistory: history,
  };
}

function isPlaceholderGuestEmail(email?: string | null): boolean {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith('@nonlogined.local');
}

const guestOrderSchema = z.object({
  orderType: z.enum(['standard', 'custom']).optional().default('standard'),
  idempotencyKey: z.string().trim().max(128).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().positive(),
        variantId: z.string().trim().optional().nullable(),
        weightLabel: z.string().trim().optional().nullable(),
      })
    )
    .min(1, 'Please select at least one product'),
  couponCode: z.string().trim().optional().nullable(),
  paymentMethod: z.string().trim().min(2).max(80).optional().default('Concierge Invoice / COD'),
  deliveryAddress: z.object({
    fullName: z.string().trim().min(2, 'Full name is required (min 2 characters).').max(120),
    mobileNumber: z.string().trim().min(10, 'Please enter a valid 10-digit mobile number.').max(20),
    whatsappNumber: z.string().trim().optional().or(z.literal('')),
    email: z.string().trim().optional().or(z.literal('')),
    houseFlat: z.string().trim().optional(),
    streetArea: z.string().trim().optional(),
    deliveryAddress: z.string().trim().min(5, 'Complete delivery address is required.').max(500),
    city: z.string().trim().min(2, 'City is required.').max(100),
    state: z.string().trim().min(2, 'State is required.').max(100),
    pincode: z.string().trim().regex(/^\d{6}$/, 'Please enter a valid 6-digit pincode.'),
    country: z.string().trim().optional().default('India'),
  }),
  instructions: z.string().trim().max(1000).optional().default(''),
});

export function createOrdersRouter(db: MongoDatabase, emailService: EmailService) {
  const router = Router();
  const orderRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: 'orders' });
  const guestOrderRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 15, keyPrefix: 'guest-orders' });

  async function resolveOrCreateGuestCustomer(addr: {
    fullName: string;
    cleanPhone: string;
    now: string;
  }) {
    let existing = await db.models.Customer.findOne({
      role: 'customer',
      isNonLoggedIn: true,
      phone: addr.cleanPhone,
    }).lean();
    if (existing) {
      return existing;
    }

    const baseEmail = `guest_${addr.cleanPhone}@nonlogined.local`;
    const emailConflict = await db.models.Customer.findOne({ email: baseEmail }, { id: 1 }).lean();
    const safeEmail = emailConflict
      ? `guest_${addr.cleanPhone}_${crypto.randomBytes(3).toString('hex')}@nonlogined.local`
      : baseEmail;

    try {
      const created = await db.models.Customer.create({
        id: `cust_guest_${crypto.randomUUID()}`,
        name: addr.fullName.trim(),
        email: safeEmail,
        phone: addr.cleanPhone,
        passwordHash: '',
        emailVerified: false,
        role: 'customer',
        isOneTime: false,
        isNonLoggedIn: true,
        source: 'guest_checkout',
        tier: 'Guest Checkout',
        loyaltyPoints: 0,
        createdAt: addr.now,
        updatedAt: addr.now,
      });
      return created.toObject ? created.toObject() : created;
    } catch (err: any) {
      if (err?.code === 11000) {
        existing = await db.models.Customer.findOne({
          role: 'customer',
          isNonLoggedIn: true,
          phone: addr.cleanPhone,
        }).lean();
        if (existing) return existing;
      }
      throw err;
    }
  }

  async function handleOrderPlacement(
    req: Parameters<Parameters<typeof router.post>[1]>[0],
    res: Parameters<Parameters<typeof router.post>[1]>[1],
    parsedData: z.infer<typeof createOrderSchema>,
    options: { isGuest: boolean; authCustomer?: NonNullable<typeof req.user>; guestPhone?: string }
  ) {
    const { isGuest, guestPhone } = options;
    const { orderType, items, couponCode, paymentMethod, deliveryAddress, instructions } = parsedData;
    let customer: {
      id: string;
      name: string;
      email: string;
      phone: string;
    } = isGuest
      ? {
          id: `guest_pending_${guestPhone || 'anon'}`,
          name: String(deliveryAddress?.fullName || '').trim(),
          email: `guest_${guestPhone || 'anon'}@nonlogined.local`,
          phone: String(guestPhone || '').trim(),
        }
      : {
          id: options.authCustomer!.id,
          name: options.authCustomer!.name,
          email: options.authCustomer!.email,
          phone: options.authCustomer!.phone || '',
        };

    // DISTRIBUTED DATABASE-ENFORCED ORDER IDEMPOTENCY (PHASE 1.3 TASK 1)
    const headerKey = req.get('idempotency-key') || req.get('x-idempotency-key');
    const idempotencyKey = (typeof headerKey === 'string' && headerKey.trim())
      ? headerKey.trim()
      : (typeof parsedData.idempotencyKey === 'string' && parsedData.idempotencyKey.trim())
        ? parsedData.idempotencyKey.trim()
        : null;
    const idempScopeId = customer.id;

    if (idempotencyKey) {
      const fingerprint = computeOrderFingerprint(idempScopeId, parsedData);
      const existingRecord = await db.models.IdempotencyRecord.findOne({
        customerId: idempScopeId,
        idempotencyKey,
      }).lean();

      if (existingRecord) {
        if (existingRecord.requestFingerprint !== fingerprint) {
          res.status(409).json({
            error: 'Idempotency key mismatch: this idempotency key was previously submitted with different order details.',
            code: 'IDEMPOTENCY_MISMATCH',
          });
          return;
        }

        if (existingRecord.status === 'completed') {
          if (existingRecord.orderId) {
            const existingOrder = await db.models.Order.findOne({ id: existingRecord.orderId }).lean();
            if (existingOrder) {
              res.status(200).json({
                message: 'Order retrieved (idempotent replay).',
                order: await hydrateOrder(db, existingOrder),
                idempotentReplay: true,
              });
              return;
            }
          }
          if (existingRecord.responseSnapshot) {
            res.status(200).json({
              ...existingRecord.responseSnapshot,
              idempotentReplay: true,
            });
            return;
          }
        }

        const nowIso = new Date().toISOString();
        if (existingRecord.status === 'processing' && existingRecord.lockedUntil > nowIso) {
          res.status(409).json({
            error: 'An order request with this idempotency key is currently processing. Please wait or retry shortly.',
            code: 'IDEMPOTENCY_IN_FLIGHT',
          });
          return;
        }

        // Lock expired or previous attempt failed: atomically acquire lock
        const lockDurationMs = 60000;
        const newLockUntil = new Date(Date.now() + lockDurationMs).toISOString();
        const acquired = await db.models.IdempotencyRecord.findOneAndUpdate(
          {
            customerId: idempScopeId,
            idempotencyKey,
            $or: [
              { lockedUntil: { $lte: nowIso } },
              { status: { $in: ['failed', 'recovering'] } },
            ],
          },
          {
            $set: {
              status: 'processing',
              lockedUntil: newLockUntil,
              updatedAt: nowIso,
            },
          },
          { returnDocument: 'after' }
        ).lean();

        if (!acquired) {
          res.status(409).json({
            error: 'An order request with this idempotency key is currently processing. Please wait or retry shortly.',
            code: 'IDEMPOTENCY_IN_FLIGHT',
          });
          return;
        }
      } else {
        // Check for legacy orders created before IdempotencyRecord was introduced
        if (!isGuest) {
          const legacyOrder = await db.models.Order.findOne({
            customerId: idempScopeId,
            idempotencyKey,
          }).lean();
          if (legacyOrder) {
            res.status(200).json({
              message: 'Order retrieved (idempotent replay).',
              order: await hydrateOrder(db, legacyOrder),
              idempotentReplay: true,
            });
            return;
          }
        }

        // Insert new IdempotencyRecord
        const nowIso = new Date().toISOString();
        try {
          await db.models.IdempotencyRecord.create({
            id: `idemp_${crypto.randomUUID()}`,
            customerId: idempScopeId,
            idempotencyKey,
            requestFingerprint: fingerprint,
            status: 'processing',
            lockedUntil: new Date(Date.now() + 60000).toISOString(),
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        } catch (err: any) {
          if (err?.code === 11000 || err?.name === 'MongoServerError') {
            // Concurrent race from another instance
            const raced = await db.models.IdempotencyRecord.findOne({
              customerId: idempScopeId,
              idempotencyKey,
            }).lean();
            if (raced && raced.requestFingerprint !== fingerprint) {
              res.status(409).json({
                error: 'Idempotency key mismatch: this idempotency key was previously submitted with different order details.',
                code: 'IDEMPOTENCY_MISMATCH',
              });
              return;
            }
            if (raced && raced.status === 'completed' && raced.orderId) {
              const racedOrder = await db.models.Order.findOne({ id: raced.orderId }).lean();
              if (racedOrder) {
                res.status(200).json({
                  message: 'Order retrieved (idempotent replay).',
                  order: await hydrateOrder(db, racedOrder),
                  idempotentReplay: true,
                });
                return;
              }
            }
            res.status(409).json({
              error: 'An order request with this idempotency key is currently processing. Please wait or retry shortly.',
              code: 'IDEMPOTENCY_IN_FLIGHT',
            });
            return;
          }
          throw err;
        }
      }
    }

    try {
      const now = new Date().toISOString();
      // Enforce user's verified saved default address from DB, or use explicit deliveryAddress
      const savedAddress = isGuest
        ? null
        : (await db.models.CustomerAddress.findOne({ customerId: customer.id, isDefault: true }).lean())
          || (await db.models.CustomerAddress.findOne({ customerId: customer.id }).sort({ createdAt: -1 }).lean());

      const hasExplicitAddress = deliveryAddress && typeof deliveryAddress === 'object';
      const addr: Record<string, any> = hasExplicitAddress ? deliveryAddress : (savedAddress || {});
      const targetCity = (addr.city || '').trim();
      const targetState = (addr.state || '').trim();
      const targetPincode = (addr.pincode || '').trim();
      const targetHouseFlat = (addr.houseFlat || '').trim();
      const targetStreetArea = (addr.streetArea || '').trim();
      const targetAddressLine = (
        addr.deliveryAddress ||
        addr.addressLine ||
        [targetHouseFlat, targetStreetArea].filter(Boolean).join(', ')
      ).trim();

      // Mandatory shipping address validation before ordering
      if (!targetCity || !targetState || !/^\d{6}$/.test(targetPincode) || (!targetAddressLine && (!targetHouseFlat || !targetStreetArea))) {
        console.warn('[ORDERS ROUTE] Shipping address incomplete:', { targetCity, targetState, targetPincode, targetAddressLine, targetHouseFlat, targetStreetArea });
        res.status(400).json({
          error: 'A complete shipping address (House/Flat, Street/Locality, City, State, 6-digit PIN) is mandatory before placing an order. Please update your shipping address in your profile.',
          code: 'SHIPPING_ADDRESS_REQUIRED',
        });
        return;
      }

      const isSurat = isSuratCity(targetCity);
      const fulfillmentSource = resolveServerFulfillmentSource(targetCity);
      const appliedProfitMargin = isSurat ? SURAT_MARGIN_PERCENT : OTHER_CITY_MARGIN_PERCENT;

      const resolvedItems: Array<{
        productId: string;
        sku: string;
        variantId: string | null;
        weightLabel: string | null;
        productName: string;
        productImage: string;
        category: string;
        categoryId?: string;
        unit: string;
        purchasePrice: number;
        baseCostPrice: number;
        appliedProfitMargin: number;
        unitPrice: number;
        quantity: number;
        stockQuantity: number;
        variantStockRemaining: number | null;
        subtotal: number;
        currentStock: number;
        minStockAlert: number;
        gstRate: number;
        nonSuratMode?: 'READY_STOCK' | 'ON_DEMAND' | 'UNAVAILABLE';
        nonSuratAvailable?: number;
        suratPendingProcurement?: boolean;
      }> = [];

      let subtotal = 0;
      let totalCostOfGoods = 0;
      let requiresOrderRequest = false;
      for (const item of items) {
        const prod = await db.models.Product.findOne({ id: item.productId }).lean();
        if (!prod || prod.status !== 'published') {
          res.status(400).json({ error: `Product "${item.productId}" is unavailable.` });
          return;
        }

        const prodBaseUnit: 'kg' | 'gram' | 'ml' | 'piece' =
          prod.unit === 'gram' ? 'gram' : prod.unit === 'ml' ? 'ml' : prod.unit === 'piece' ? 'piece' : 'kg';
        const basePackUnits =
          prodBaseUnit === 'ml'
            ? parseWeightGrams(String(prod.weightLabel || '100ml')) || 100
            : prodBaseUnit === 'gram'
              ? parseWeightGrams(String(prod.weightLabel || '1g')) || 1
              : 1;

        let matchedVariant: Record<string, any> | null = null;
        if (item.variantId && !item.variantId.startsWith('pack_')) {
          matchedVariant = await db.models.ProductVariant.findOne({
            id: item.variantId,
            productId: prod.id,
            active: true,
          }).lean();
        }
        if (!matchedVariant && item.weightLabel) {
          matchedVariant = await db.models.ProductVariant.findOne({
            productId: prod.id,
            weightLabel: item.weightLabel,
            active: true,
          }).lean();
        }

        const prodBaseCost = getProductBaseCost(prod);
        const prodWeight = parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000);
        let itemBaseCost = prodBaseCost;
        let itemWeightGrams = prodWeight;
        let effectivePrice = resolveTierSellingPrice({
          storedSellingPrice: prod.price,
          storedSuratPrice: (prod as any).suratPrice ?? null,
          baseCost: prodBaseCost,
          marginPercent: appliedProfitMargin,
          weightInGrams: prodWeight,
        });
        let effectiveCost = prodBaseCost;
        let resolvedVariantId: string | null = null;
        let resolvedWeightLabel: string | null = null;
        let stockUnitsPerPack = 1;
        let variantStockRemaining: number | null = null;

        if (matchedVariant) {
          resolvedVariantId = String(matchedVariant.id);
          resolvedWeightLabel = String(matchedVariant.weightLabel);
          itemWeightGrams = parseWeightGrams(resolvedWeightLabel) || 1000;
          let variantBaseCost = getVariantBaseCost(matchedVariant as any);
          if ((!variantBaseCost || variantBaseCost <= 0) && prodBaseCost > 0) {
            variantBaseCost = Number(((prodBaseCost / prodWeight) * itemWeightGrams).toFixed(2));
          }
          itemBaseCost = variantBaseCost;
          effectiveCost = variantBaseCost;
          effectivePrice = resolveTierSellingPrice({
            storedSellingPrice: matchedVariant.sellingPrice,
            storedSuratPrice: (matchedVariant as any).suratPrice ?? null,
            baseCost: variantBaseCost,
            marginPercent: appliedProfitMargin,
            weightInGrams: itemWeightGrams,
          });

          if (
            matchedVariant.discountPrice &&
            matchedVariant.discountPrice > 0 &&
            matchedVariant.discountPrice < matchedVariant.sellingPrice
          ) {
            if (appliedProfitMargin === OTHER_CITY_MARGIN_PERCENT) {
              effectivePrice = Number(matchedVariant.discountPrice);
            } else {
              const discountBaseCost = Math.round(Number(matchedVariant.discountPrice) / 1.40);
              effectivePrice = calculateDynamicSellingPrice(discountBaseCost, appliedProfitMargin, itemWeightGrams);
            }
          }

          stockUnitsPerPack = getVariantStockUnits(resolvedWeightLabel, prodBaseUnit);
          variantStockRemaining = Math.max(0, Number(matchedVariant.stock || 0) - item.quantity);
        } else if (item.weightLabel) {
          resolvedWeightLabel = item.weightLabel.trim();
          itemWeightGrams = parseWeightGrams(resolvedWeightLabel) || 1000;
          stockUnitsPerPack = getVariantStockUnits(resolvedWeightLabel, prodBaseUnit);
          const priceRatio = stockUnitsPerPack / basePackUnits;
          itemBaseCost = Number((prodBaseCost * priceRatio).toFixed(2));
          effectiveCost = itemBaseCost;
          const configuredTierBase =
            appliedProfitMargin === OTHER_CITY_MARGIN_PERCENT
              ? Number(prod.price || 0)
              : Number((prod as any).suratPrice || 0);
          effectivePrice =
            configuredTierBase > 0
              ? Number((configuredTierBase * priceRatio).toFixed(2))
              : calculateDynamicSellingPrice(itemBaseCost, appliedProfitMargin, itemWeightGrams);

          if (prod.discountPrice && prod.discountPrice > 0 && prod.discountPrice < prod.price) {
            if (appliedProfitMargin === OTHER_CITY_MARGIN_PERCENT) {
              effectivePrice = Number((Number(prod.discountPrice) * priceRatio).toFixed(2));
            } else {
              const discountBaseCost = Math.round(Number(prod.discountPrice) / 1.40);
              effectivePrice = calculateDynamicSellingPrice(Number((discountBaseCost * priceRatio).toFixed(2)), appliedProfitMargin, itemWeightGrams);
            }
          }
        } else {
          if (prod.discountPrice && prod.discountPrice > 0 && prod.discountPrice < prod.price) {
            if (appliedProfitMargin === OTHER_CITY_MARGIN_PERCENT) {
              effectivePrice = Number(prod.discountPrice);
            } else {
              const discountBaseCost = Math.round(Number(prod.discountPrice) / 1.40);
              effectivePrice = calculateDynamicSellingPrice(discountBaseCost, appliedProfitMargin, prodWeight);
            }
          }
        }

        const lineSubtotal = Number((effectivePrice * item.quantity).toFixed(2));
        const lineCost = Number((effectiveCost * item.quantity).toFixed(2));
        const stockDeduction = Number((stockUnitsPerPack * item.quantity).toFixed(3));

        let itemNonSuratMode: 'READY_STOCK' | 'ON_DEMAND' | 'UNAVAILABLE' | undefined;
        let itemNonSuratAvail: number | undefined;
        let itemSuratPendingProcurement = false;

        if (isSurat) {
          // PRE-FLIGHT INVENTORY VALIDATION FOR SURAT POOL (SEC-02)
          const currentProdStock = Number(prod.stock || 0);
          const sInv = await db.models.Inventory.findOne(
            { productId: prod.id, inventoryType: 'SURAT' },
            { isEnabled: 1, availabilityMode: 1, _id: 0 }
          ).lean();
          const suratOnDemand = Boolean(sInv && sInv.isEnabled !== false && sInv.availabilityMode === 'ON_DEMAND');
          const hasInsufficientVariant = Boolean(matchedVariant && Number(matchedVariant.stock || 0) < item.quantity);

          if (currentProdStock < stockDeduction || hasInsufficientVariant) {
            if (suratOnDemand) {
              // On-Demand Surat product: accept order without deducting stock; Admin creates PO and allocates later
              itemSuratPendingProcurement = true;
            } else {
              if (matchedVariant && currentProdStock < stockDeduction) {
                const maxPacks = Math.max(0, Math.floor(currentProdStock / stockUnitsPerPack));
                await db.models.ProductVariant.updateOne(
                  { id: matchedVariant.id },
                  { $set: { stock: maxPacks, active: maxPacks > 0, updatedAt: now } }
                );
              }
              if (currentProdStock < stockDeduction) {
                console.warn('[ORDERS ROUTE] Insufficient stock (Surat order):', prod.name, { currentProdStock, stockDeduction });
                res.status(400).json({
                  error: `Insufficient stock for "${prod.name}". Only ${currentProdStock} ${prod.unit} available (requested: ${stockDeduction} ${prod.unit}).`,
                });
                return;
              }
              if (hasInsufficientVariant && matchedVariant) {
                console.warn('[ORDERS ROUTE] Insufficient variant stock (Surat order):', prod.name, matchedVariant.weightLabel, { stock: matchedVariant.stock, requested: item.quantity });
                res.status(400).json({
                  error: `Pack "${matchedVariant.weightLabel}" for "${prod.name}" has only ${matchedVariant.stock} units remaining.`,
                });
                return;
              }
            }
          }
        } else {
          // NON-SURAT INVENTORY ISOLATION: evaluate ONLY NON_SURAT pool; never read SURAT stock as fallback
          const nsInv = await ensureNonSuratInventoryRecord(db, prod.id);
          const nsEnabled = nsInv ? nsInv.isEnabled !== false : true;
          const nsMode = (nsInv?.availabilityMode as 'READY_STOCK' | 'ON_DEMAND' | 'UNAVAILABLE') || 'ON_DEMAND';
          const nsAvail = Math.max(0, Number(nsInv?.availableQuantity ?? 0));
          const nsMaxQty = nsInv?.maximumOrderQuantity != null ? Number(nsInv.maximumOrderQuantity) : null;

          if (!nsEnabled || nsMode === 'UNAVAILABLE') {
            res.status(400).json({
              error: `"${prod.name}" is currently unavailable for delivery outside Surat.`,
              code: 'PRODUCT_UNAVAILABLE_NON_SURAT',
            });
            return;
          }
          if (nsMaxQty !== null && nsMaxQty > 0 && stockDeduction > nsMaxQty) {
            res.status(400).json({
              error: `Maximum order quantity for "${prod.name}" outside Surat is ${nsMaxQty} ${prod.unit}.`,
              code: 'MAX_ORDER_QUANTITY_EXCEEDED',
            });
            return;
          }
          if (nsMode === 'ON_DEMAND') {
            requiresOrderRequest = true;
          } else if (nsAvail < stockDeduction) {
            res.status(400).json({
              error: `Insufficient Non-Surat ready stock for "${prod.name}". Only ${nsAvail} ${prod.unit} available (requested: ${stockDeduction} ${prod.unit}).`,
              code: 'NON_SURAT_INSUFFICIENT_STOCK',
            });
            return;
          }
          itemNonSuratMode = nsMode;
          itemNonSuratAvail = nsAvail;
        }

        subtotal += lineSubtotal;
        totalCostOfGoods += lineCost;
        resolvedItems.push({
          productId: prod.id,
          sku: String((matchedVariant as any)?.sku || prod.sku || ''),
          variantId: resolvedVariantId,
          weightLabel: resolvedWeightLabel,
          productName: prod.name,
          productImage: prod.image,
          category: prod.category,
          categoryId: (prod as any).categoryId || prod.category,
          unit: prod.unit,
          purchasePrice: effectiveCost,
          baseCostPrice: itemBaseCost,
          appliedProfitMargin,
          unitPrice: effectivePrice,
          quantity: item.quantity,
          stockQuantity: stockDeduction,
          variantStockRemaining,
          subtotal: lineSubtotal,
          currentStock: isSurat ? Number(prod.stock || 0) : Number(itemNonSuratAvail || 0),
          minStockAlert: Number(prod.minStockAlert || 5),
          gstRate: Number(prod.gstRate ?? 5),
          nonSuratMode: itemNonSuratMode,
          nonSuratAvailable: itemNonSuratAvail,
          suratPendingProcurement: itemSuratPendingProcurement,
        });
      }

      // Authoritative backend Makhana Combo recalculation (flat ₹10/pack off when >= 3 eligible 100g packs)
      // Surat: ₹180 -> ₹170 / 100g | Non-Surat: ₹240 -> ₹230 / 100g (strictly derived from server-verified city)
      const comboEval = evaluateMakhanaCombo(
        resolvedItems.map((ri, idx) => ({
          key: String(idx),
          product: {
            id: ri.productId,
            name: ri.productName,
            category: ri.category,
            categoryId: ri.categoryId,
            weightLabel: ri.weightLabel,
          },
          weightLabel: ri.weightLabel,
          quantity: ri.quantity,
        })),
        isSurat
      );

      let comboDiscountAmount = 0;
      let comboDetails: Record<string, unknown> | null = null;
      if (comboEval.isComboActive) {
        comboDiscountAmount = comboEval.discountAmount;
        let recomputedSubtotal = 0;
        resolvedItems.forEach((ri, idx) => {
          if (comboEval.eligibleKeys.has(String(idx))) {
            ri.unitPrice = comboEval.originalUnitPrice;
            ri.subtotal = Number((comboEval.originalUnitPrice * ri.quantity).toFixed(2));
          }
          recomputedSubtotal += ri.subtotal;
        });
        subtotal = Number(recomputedSubtotal.toFixed(2));
        comboDetails = {
          type: 'makhana_combo',
          tier: isSurat ? 'SURAT' : 'NON_SURAT',
          packCount: comboEval.eligiblePackCount,
          originalUnitPrice: comboEval.originalUnitPrice,
          comboUnitPrice: comboEval.comboUnitPrice,
          discountPerPack: comboEval.discountPerPack,
          originalTotal: comboEval.originalTotal,
          discountAmount: comboEval.discountAmount,
          finalTotal: comboEval.finalTotal,
          flavours: comboEval.flavours.map(f => ({ flavour: f.flavour, quantity: f.quantity })),
        };
      }

      const subtotalAfterCombo = Math.max(0, subtotal - comboDiscountAmount);
      let couponDiscountAmount = 0;
      let discountAmount = comboDiscountAmount;
      let appliedCoupon: string | null = null;
      let claimedCouponId: string | null = null;
      const couponReservationId = couponCode ? `cres_${crypto.randomUUID()}` : null;

      const compensateCoupon = async (reason: string) => {
        if (!claimedCouponId || !couponReservationId) return;
        // Atomic state transition: claimed -> released (DURABLE COMPENSATION - TASK 2)
        const resv = await db.models.CouponReservation.findOneAndUpdate(
          { id: couponReservationId, status: 'claimed' },
          {
            $set: {
              status: 'released',
              releasedAt: new Date().toISOString(),
              releaseReason: reason,
              updatedAt: new Date().toISOString(),
            },
          },
          { returnDocument: 'after' }
        );
        if (resv) {
          try {
            // Bounded decrement: prevents underflow below 0 (TASK 2)
            await db.models.Coupon.updateOne(
              { id: claimedCouponId, usedCount: { $gt: 0 } },
              { $inc: { usedCount: -1 } }
            );
          } catch (err: any) {
            // Persist failure to reservation for recovery worker retry
            await db.models.CouponReservation.updateOne(
              { id: couponReservationId },
              {
                $inc: { retryCount: 1 },
                $set: { lastError: err?.message || String(err), updatedAt: new Date().toISOString() },
              }
            );
            throw err;
          }
          try {
            await db.models.AuditLog.create({
              id: `audit_${crypto.randomUUID()}`,
              action: 'coupon_reservation_released',
              entityType: 'coupon',
              entityId: claimedCouponId,
              details: { reservationId: couponReservationId, reason, customerId: customer.id },
              timestamp: new Date().toISOString(),
            });
          } catch { }
        }
      };

      if (couponCode) {
        const cleanCode = couponCode.trim().toUpperCase();
        const nowIso = new Date().toISOString();
        const coupon = await db.models.Coupon.findOne({
          code: cleanCode,
          active: true,
          $and: [
            { $or: [{ startDate: null }, { startDate: { $lte: nowIso } }] },
            { $or: [{ endDate: null }, { endDate: { $gte: nowIso } }] },
          ],
        }).lean();

        if (!coupon) {
          res.status(400).json({ error: `Coupon code "${cleanCode}" is invalid or expired.` });
          return;
        }
        if (coupon.usageLimit && (coupon.usedCount || 0) >= coupon.usageLimit) {
          res.status(400).json({ error: `Coupon code "${cleanCode}" has reached its maximum usage limit.` });
          return;
        }
        if (
          coupon.targetCustomerId &&
          (isGuest ||
            (coupon.targetCustomerId !== customer.id &&
              (!coupon.targetEmail || coupon.targetEmail.toLowerCase() !== customer.email.toLowerCase())))
        ) {
          res.status(403).json({ error: `Coupon "${cleanCode}" is exclusively reserved for an invited patron account.` });
          return;
        }
        if (subtotalAfterCombo < coupon.minOrderValue) {
          res.status(400).json({
            error: `Coupon "${cleanCode}" requires a minimum order of ₹${coupon.minOrderValue}.`,
          });
          return;
        }
        couponDiscountAmount =
          coupon.discountType === 'percentage'
            ? Math.round((subtotalAfterCombo * coupon.discountValue) / 100)
            : Math.round(coupon.discountValue);
        if (coupon.maxDiscount && couponDiscountAmount > coupon.maxDiscount) {
          couponDiscountAmount = Math.round(coupon.maxDiscount);
        }
        couponDiscountAmount = Math.min(couponDiscountAmount, subtotalAfterCombo);
        discountAmount = comboDiscountAmount + couponDiscountAmount;
        appliedCoupon = coupon.code;

        if (!requiresOrderRequest) {
          // ATOMIC CONDITIONAL USAGE-LIMIT & TEMPORAL VALIDATION (SEC-03, TASK 2 & TASK 3)
          const lockedCoupon = await db.models.Coupon.findOneAndUpdate(
            {
              id: coupon.id,
              active: true,
              $and: [
                { $or: [{ startDate: null }, { startDate: { $exists: false } }, { startDate: { $lte: nowIso } }] },
                { $or: [{ endDate: null }, { endDate: { $exists: false } }, { endDate: { $gte: nowIso } }] },
                {
                  $or: [
                    { usageLimit: null },
                    { usageLimit: { $exists: false } },
                    { $expr: { $lt: [{ $ifNull: ['$usedCount', 0] }, '$usageLimit'] } },
                  ],
                },
              ],
            },
            { $inc: { usedCount: 1 } },
            { returnDocument: 'after' }
          );

          if (!lockedCoupon) {
            res.status(409).json({ error: `Coupon code "${cleanCode}" has reached its maximum usage limit or has expired.` });
            return;
          }

          claimedCouponId = coupon.id;

          if (couponReservationId) {
            await db.models.CouponReservation.create({
              id: couponReservationId,
              couponId: coupon.id,
              couponCode: cleanCode,
              customerId: customer.id,
              orderId: null,
              idempotencyKey: idempotencyKey || null,
              status: 'claimed',
              discountAmount,
              claimedAt: nowIso,
              expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
              createdAt: nowIso,
              updatedAt: nowIso,
            });

            try {
              await db.models.AuditLog.create({
                id: `audit_${crypto.randomUUID()}`,
                action: 'coupon_reserved',
                entityType: 'coupon',
                entityId: coupon.id,
                details: { reservationId: couponReservationId, code: cleanCode, customerId: customer.id },
                timestamp: nowIso,
              });
            } catch { }
          }
        }
      }

    const biz = await getBusinessSettingsDoc(db);
    const defaultGst = typeof biz.defaultGstRate === 'number' ? biz.defaultGstRate : 0;

      const netAfterDiscount = Math.max(0, subtotal - discountAmount);
      // Shipping charge: ₹0 for Surat. Non-Surat: weight-based calculation ceil(weight/500)*30, strictly excluding Oil products (Free over ₹5,000)
      const shippingCharge = calculateOrderShippingCharge(
        resolvedItems,
        netAfterDiscount,
        {
          shippingCity: targetCity,
        }
      );
      const taxAmount = Math.round(netAfterDiscount * (defaultGst / 100));
      const totalAmount = netAfterDiscount + shippingCharge + taxAmount;

      const orderId = `ord_${crypto.randomUUID()}`;
      const orderNumber = generateOrderNumber();
      const paymentStatus = paymentMethod.toLowerCase().includes('cod') ? 'cod' : 'pending';

      // Materialize "Non Logined users" customer record ONLY after all validation passes
      if (isGuest) {
        const guestDoc = await resolveOrCreateGuestCustomer({
          fullName: String(addr.fullName || customer.name).trim(),
          cleanPhone: String(guestPhone || customer.phone).trim(),
          now,
        });
        customer = {
          id: String(guestDoc.id),
          name: String(guestDoc.name || addr.fullName || 'Guest Customer'),
          email: String(guestDoc.email),
          phone: String(guestDoc.phone || guestPhone || ''),
        };
      }

      const addressPayload = {
        fullName: addr.fullName || savedAddress?.fullName || customer.name,
        mobileNumber: addr.mobileNumber || savedAddress?.phone || customer.phone,
        whatsappNumber: addr.whatsappNumber || addr.mobileNumber || customer.phone,
        email: customer.email,
        houseFlat: targetHouseFlat,
        streetArea: targetStreetArea,
        deliveryAddress: targetAddressLine,
        city: targetCity,
        state: targetState,
        pincode: targetPincode,
        country: addr.country || savedAddress?.country || 'India',
      };

      const existingGuestAddress = isGuest
        ? await db.models.CustomerAddress.findOne({ customerId: customer.id, isDefault: true }).lean()
        : savedAddress;
      if (!existingGuestAddress) {
        await db.models.CustomerAddress.create({
          id: `addr_${crypto.randomUUID()}`,
          customerId: customer.id,
          label: isGuest ? 'Guest Delivery' : 'Home',
          fullName: addressPayload.fullName,
          phone: addressPayload.mobileNumber,
          houseFlat: targetHouseFlat,
          streetArea: targetStreetArea,
          addressLine: targetAddressLine,
          city: targetCity,
          state: targetState,
          pincode: targetPincode,
          country: addressPayload.country,
          isDefault: true,
          createdAt: now,
          updatedAt: now,
        });
      }

      // SCENARIO B (NON-SURAT ON_DEMAND): Create Pending Admin Review Request without deducting stock or capturing payment
      if (!isSurat && requiresOrderRequest) {
        const requestId = `nsreq_${crypto.randomUUID()}`;
        const requestNumber = `NSR-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
        const primaryItem = resolvedItems[0];
        const requestDoc = await db.models.NonSuratOrderRequest.create({
          id: requestId,
          requestNumber,
          idempotencyKey: idempotencyKey || null,
          customerId: customer.id,
          customerName: addressPayload.fullName,
          customerEmail: customer.email,
          customerPhone: addressPayload.mobileNumber,
          deliveryAddress: addressPayload,
          addressText: [targetAddressLine, targetCity, targetState, targetPincode].filter(Boolean).join(', '),
          city: targetCity,
          state: targetState,
          postalCode: targetPincode,
          country: addressPayload.country,
          fulfillmentSource: 'NON_SURAT',
          productId: primaryItem.productId,
          productName: primaryItem.productName,
          productSku: primaryItem.sku || '',
          productImage: primaryItem.productImage,
          variantId: primaryItem.variantId,
          weightLabel: primaryItem.weightLabel,
          unit: primaryItem.unit,
          requestedQuantity: resolvedItems.reduce((sum, ri) => sum + ri.stockQuantity, 0),
          packQuantity: resolvedItems.reduce((sum, ri) => sum + ri.quantity, 0),
          sellingPrice: primaryItem.unitPrice,
          items: resolvedItems.map(ri => ({
            productId: ri.productId,
            productName: ri.productName,
            productSku: ri.sku || '',
            productImage: ri.productImage,
            category: ri.category,
            variantId: ri.variantId,
            weightLabel: ri.weightLabel,
            unit: ri.unit,
            sellingPrice: ri.unitPrice,
            packQuantity: ri.quantity,
            requestedQuantity: ri.stockQuantity,
            subtotal: ri.subtotal,
            gstRate: ri.gstRate,
          })),
          subtotal,
          discountAmount,
          comboDiscountAmount,
          comboDetails,
          couponCode: appliedCoupon,
          shippingCharges: shippingCharge,
          taxAmount,
          taxRate: defaultGst,
          estimatedOrderTotal: totalAmount,
          paymentMethod,
          paymentStatus: 'not_captured',
          instructions,
          status: 'PENDING_ADMIN_REVIEW',
          procurementRequired: resolvedItems.some(ri => Number(ri.nonSuratAvailable || 0) < ri.stockQuantity),
          stockReserved: false,
          allocatedQuantity: 0,
          expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
          auditTrail: [
            {
              action: 'request_submitted',
              fromStatus: null,
              toStatus: 'PENDING_ADMIN_REVIEW',
              performedById: customer.id,
              performedByName: customer.name,
              reason: 'Submitted via storefront checkout for Non-Surat On-Demand fulfillment review',
              timestamp: now,
            },
          ],
          sentNotificationKeys: [],
          createdAt: now,
          updatedAt: now,
        });

        await createAdminNotification(db, {
          type: 'non_surat_order_request',
          title: `New Non-Surat Order Request #${requestNumber}`,
          message: `${customer.name} (${targetCity}) requested ${primaryItem.productName}${resolvedItems.length > 1 ? ` + ${resolvedItems.length - 1} more` : ''} for ₹${totalAmount.toLocaleString('en-IN')}.`,
          severity: 'info',
          entityType: 'non_surat_request',
          entityId: requestNumber,
        });

        if (!isGuest) {
          await emitNonSuratRequestNotification(db, {
            requestId,
            requestNumber,
            customerId: customer.id,
            customerEmail: customer.email,
            customerName: customer.name,
            type: 'non_surat_request_submitted',
            title: `Order Request #${requestNumber} Received`,
            message:
              'Your order request has been received successfully. Our team will verify product availability and confirm your order shortly. You will receive an update once your request has been reviewed.',
            dedupeKey: `submitted_${requestId}`,
          });
        }

        const savedRequestObj = requestDoc.toObject ? requestDoc.toObject() : requestDoc;
        const requestSnapshot = {
          isOrderRequest: true,
          fulfillmentSource: 'NON_SURAT',
          message:
            'Your order request has been received successfully. Our team will verify product availability and confirm your order shortly. You will receive an update once your request has been reviewed.',
          request: savedRequestObj,
        };

        if (idempotencyKey) {
          await db.models.IdempotencyRecord.updateOne(
            { customerId: idempScopeId, idempotencyKey },
            {
              $set: {
                status: 'completed',
                orderId: requestId,
                orderNumber: requestNumber,
                responseSnapshot: requestSnapshot,
                updatedAt: now,
              },
            }
          );
        }

        res.status(201).json(requestSnapshot);
        return;
      }

      // DURABLE INVENTORY OPERATION TRACKING (TASK 4)
      const inventoryOpId = `invop_${crypto.randomUUID()}`;
      const leaseExpiresAt = new Date(Date.now() + 30000).toISOString();
      await db.models.InventoryOperation.create({
        id: inventoryOpId,
        orderId: null,
        orderNumber: null,
        customerId: customer.id,
        inventoryType: fulfillmentSource,
        idempotencyKey: idempotencyKey || null,
        couponReservationId: couponReservationId || null,
        items: [],
        status: 'initiated',
        leaseExpiresAt,
        createdAt: now,
        updatedAt: now,
      });

      // ATOMIC CONDITIONAL STOCK RESERVATION (SEC-02 + STRICT DUAL INVENTORY ISOLATION)
      const successfullyDeducted: Array<{
        productId: string;
        inventoryType: 'SURAT' | 'NON_SURAT';
        stockQuantity: number;
        variantId: string | null;
        variantQuantity: number;
        previousStock: number;
        updatedStock: number;
        ri: (typeof resolvedItems)[0];
      }> = [];

      let stockAllocationFailed = false;
      let failedItemName = '';
      const pendingProcurementItems: Array<(typeof resolvedItems)[0]> = [];

      for (const ri of resolvedItems) {
        if (ri.suratPendingProcurement) {
          pendingProcurementItems.push(ri);
          continue;
        }
        if (!isSurat) {
          // NON-SURAT READY_STOCK ORDER: deduct ONLY from NON_SURAT pool; never read/touch SURAT Product.stock
          const nsDeducted = await deductNonSuratStockAtomic(db, {
            productId: ri.productId,
            quantity: ri.stockQuantity,
            variantId: ri.variantId,
            unitCost: ri.purchasePrice,
            relatedOrderId: orderNumber,
            reason: `Non-Surat Order #${orderNumber}${ri.weightLabel ? ` (${ri.quantity} × ${ri.weightLabel})` : ''}`,
            actorId: customer.id,
            performedBy: customer.name,
            now,
          });

          if (!nsDeducted.ok) {
            stockAllocationFailed = true;
            failedItemName = ri.productName;
            break;
          }

          successfullyDeducted.push({
            productId: ri.productId,
            inventoryType: 'NON_SURAT',
            stockQuantity: ri.stockQuantity,
            variantId: ri.variantId,
            variantQuantity: ri.quantity,
            previousStock: nsDeducted.previousAvailable,
            updatedStock: nsDeducted.newAvailable,
            ri,
          });

          await db.models.InventoryOperation.updateOne(
            { id: inventoryOpId },
            {
              $push: {
                items: {
                  productId: ri.productId,
                  variantId: ri.variantId,
                  packWeight: ri.quantity > 0 ? Number((ri.stockQuantity / ri.quantity).toFixed(3)) : ri.stockQuantity,
                  quantity: ri.quantity,
                  weightDeducted: ri.stockQuantity,
                  previousStock: nsDeducted.previousAvailable,
                  updatedStock: nsDeducted.newAvailable,
                },
              },
              $set: { status: 'reserved', updatedAt: now },
            }
          );
          continue;
        }

        let updatedProd = await db.models.Product.findOneAndUpdate(
          {
            id: ri.productId,
            stock: { $gte: ri.stockQuantity },
          },
          {
            $inc: { stock: -ri.stockQuantity },
            $set: { updatedAt: now },
          },
          { returnDocument: 'after' }
        );

        if (!updatedProd && ri.variantId) {
          // If product stock is insufficient, clamp stale variant stock to prevent phantom checkout attempts
          const currentProd = await db.models.Product.findOne({ id: ri.productId }).lean();
          const pStock = Number(currentProd?.stock || 0);
          const maxPacks = Math.max(0, Math.floor(pStock / Math.max(0.0001, ri.stockQuantity / ri.quantity)));
          await db.models.ProductVariant.updateOne(
            { id: ri.variantId },
            { $set: { stock: maxPacks, active: maxPacks > 0, updatedAt: now } }
          );
        }

        if (!updatedProd) {
          stockAllocationFailed = true;
          failedItemName = ri.productName;
          break;
        }

        if (ri.variantId) {
          const updatedVar = await db.models.ProductVariant.findOneAndUpdate(
            {
              id: ri.variantId,
              stock: { $gte: ri.quantity },
            },
            {
              $inc: { stock: -ri.quantity },
              $set: { updatedAt: now },
            },
            { returnDocument: 'after' }
          );

          if (!updatedVar) {
            // Compensate: restore product stock for this item
            await db.models.Product.updateOne(
              { id: ri.productId },
              { $inc: { stock: ri.stockQuantity }, $set: { updatedAt: now } }
            );
            stockAllocationFailed = true;
            failedItemName = `${ri.productName} (${ri.weightLabel || 'Pack'})`;
            break;
          }

          if (Number(updatedVar.stock || 0) <= 0) {
            await db.models.ProductVariant.updateOne(
              { id: ri.variantId },
              { $set: { active: false, updatedAt: now } }
            );
          }
        }

        const newStockVal = Number(updatedProd.stock || 0);
        if (newStockVal <= 0) {
          await db.models.Product.updateOne(
            { id: ri.productId, stock: { $lte: 0 } },
            { $set: { inStock: false, updatedAt: now } }
          );
        }

        successfullyDeducted.push({
          productId: ri.productId,
          inventoryType: 'SURAT',
          stockQuantity: ri.stockQuantity,
          variantId: ri.variantId,
          variantQuantity: ri.quantity,
          previousStock: Number((newStockVal + ri.stockQuantity).toFixed(2)),
          updatedStock: newStockVal,
          ri,
        });

        // Update durable inventory operation record
        await db.models.InventoryOperation.updateOne(
          { id: inventoryOpId },
          {
            $push: {
              items: {
                productId: ri.productId,
                variantId: ri.variantId,
                packWeight: ri.quantity > 0 ? Number((ri.stockQuantity / ri.quantity).toFixed(3)) : ri.stockQuantity,
                quantity: ri.quantity,
                weightDeducted: ri.stockQuantity,
                previousStock: Number((newStockVal + ri.stockQuantity).toFixed(2)),
                updatedStock: newStockVal,
              },
            },
            $set: { status: 'reserved', updatedAt: now },
          }
        );
      }

      if (stockAllocationFailed) {
        await db.models.InventoryOperation.updateOne(
          { id: inventoryOpId },
          { $set: { status: 'compensation_pending', updatedAt: now } }
        );

        // Roll back prior deducted items ONLY in their respective inventory pool
        for (const prior of successfullyDeducted) {
          if (prior.inventoryType === 'NON_SURAT') {
            await restoreNonSuratStockAtomic(db, {
              productId: prior.productId,
              quantity: prior.stockQuantity,
              transactionType: 'STOCK_RELEASED',
              movementType: 'stock_released',
              variantId: prior.variantId,
              relatedOrderId: orderNumber,
              reason: `Rollback Non-Surat allocation failure on Order #${orderNumber}`,
              actorId: customer.id,
              performedBy: customer.name,
              now,
            });
            continue;
          }
          await db.models.Product.updateOne(
            { id: prior.productId },
            { $inc: { stock: prior.stockQuantity }, $set: { inStock: true, updatedAt: now } }
          );
          if (prior.variantId) {
            await db.models.ProductVariant.updateOne(
              { id: prior.variantId },
              { $inc: { stock: prior.variantQuantity }, $set: { active: true, updatedAt: now } }
            );
          }
          await syncInventoryRecord(db, prior.productId);
        }

        await compensateCoupon('stock_allocation_failure');

        await db.models.InventoryOperation.updateOne(
          { id: inventoryOpId },
          { $set: { status: 'compensated', updatedAt: now } }
        );

        if (idempotencyKey) {
          await db.models.IdempotencyRecord.updateOne(
            { customerId: idempScopeId, idempotencyKey },
            { $set: { status: 'failed', updatedAt: now } }
          );
        }

        res.status(409).json({
          error: `Stock allocation failed: "${failedItemName}" was just purchased by another patron or has insufficient inventory.`,
          code: 'INVENTORY_CONFLICT',
        });
        return;
      }

      let createdOrder: any = null;
      try {
        createdOrder = await db.models.Order.create({
          id: orderId,
          orderNumber,
          customerId: customer.id,
          orderType,
          fulfillmentSource,
          status: 'placed',
          paymentMethod,
          paymentStatus,
          subtotal,
          discountAmount,
          comboDiscountAmount,
          comboDetails,
          couponCode: appliedCoupon,
          idempotencyKey: idempotencyKey || null,
          shippingCharge,
          appliedProfitMargin,
          shippingCity: targetCity,
          taxAmount,
          totalAmount,
          costOfGoods: totalCostOfGoods,
          deliveryAddress: addressPayload,
          customerSnapshot: {
            id: customer.id,
            name: addressPayload.fullName || customer.name,
            email: customer.email,
            phone: addressPayload.mobileNumber || customer.phone,
            isNonLoggedIn: isGuest,
          },
          instructions,
          internalNotes: couponReservationId ? `Coupon Reservation: ${couponReservationId}` : '',
          estimatedDeliveryEstimate: '3-5 Business Days',
          needsProcurement: pendingProcurementItems.length > 0,
          procurementAllocationStatus: pendingProcurementItems.length > 0 ? 'AWAITING_PO' : 'NONE',
          linkedPurchaseIds: [],
          createdAt: now,
          updatedAt: now,
        });

        await db.models.InventoryOperation.updateOne(
          { id: inventoryOpId },
          { $set: { status: 'order_created', orderId, orderNumber, updatedAt: now } }
        );

        for (const it of successfullyDeducted) {
          await db.models.OrderItem.create({
            id: `oi_${crypto.randomUUID()}`,
            orderId,
            productId: it.ri.productId,
            variantId: it.ri.variantId,
            weightLabel: it.ri.weightLabel,
            productName: it.ri.productName,
            productImage: it.ri.productImage,
            category: it.ri.category,
            unit: it.ri.unit,
            purchasePrice: it.ri.purchasePrice,
            baseCostPrice: it.ri.baseCostPrice,
            appliedProfitMargin: it.ri.appliedProfitMargin,
            unitPrice: it.ri.unitPrice,
            quantity: it.ri.quantity,
            stockQuantity: it.ri.stockQuantity,
            subtotal: it.ri.subtotal,
            allocationStatus: 'ALLOCATED',
            allocatedQuantity: it.ri.quantity,
          });

          if (it.inventoryType === 'SURAT') {
            await syncInventoryRecord(db, it.productId);

            await db.models.InventoryTransaction.create({
              id: `invtx_${crypto.randomUUID()}`,
              productId: it.productId,
              inventoryType: 'SURAT',
              variantId: it.variantId,
              movementType: 'order_deduct',
              transactionType: 'ORDER_DEDUCTION',
              quantity: it.stockQuantity,
              quantityChanged: -it.stockQuantity,
              previousStock: it.previousStock,
              updatedStock: it.updatedStock,
              previousAvailableQuantity: it.previousStock,
              newAvailableQuantity: it.updatedStock,
              unitCost: it.ri.purchasePrice,
              relatedOrderId: orderNumber,
              reason: `Order #${orderNumber}${it.ri.weightLabel ? ` (${it.ri.quantity} × ${it.ri.weightLabel})` : ''}`,
              performedBy: customer.name,
              adminId: customer.id,
              adminName: customer.name,
              timestamp: now,
            });
          }

          if (it.updatedStock === 0) {
            await createAdminNotification(db, {
              type: 'out_of_stock',
              title: `Out of Stock (${it.inventoryType}): ${it.ri.productName}`,
              message: `${it.inventoryType} stock reached 0 after order #${orderNumber}.`,
              severity: 'critical',
              entityType: 'product',
              entityId: it.productId,
            });
          } else if (it.updatedStock <= it.ri.minStockAlert) {
            await createAdminNotification(db, {
              type: 'low_stock',
              title: `Low Stock Alert (${it.inventoryType}): ${it.ri.productName}`,
              message: `Remaining ${it.inventoryType} stock is ${it.updatedStock} ${it.ri.unit} (alert threshold: ${it.ri.minStockAlert}).`,
              severity: 'warning',
              entityType: 'product',
              entityId: it.productId,
            });
          }
        }

        for (const pi of pendingProcurementItems) {
          await db.models.OrderItem.create({
            id: `oi_${crypto.randomUUID()}`,
            orderId,
            productId: pi.productId,
            variantId: pi.variantId,
            weightLabel: pi.weightLabel,
            productName: pi.productName,
            productImage: pi.productImage,
            category: pi.category,
            unit: pi.unit,
            purchasePrice: pi.purchasePrice,
            baseCostPrice: pi.baseCostPrice,
            appliedProfitMargin: pi.appliedProfitMargin,
            unitPrice: pi.unitPrice,
            quantity: pi.quantity,
            stockQuantity: pi.stockQuantity,
            subtotal: pi.subtotal,
            allocationStatus: 'PENDING_PROCUREMENT',
            allocatedQuantity: 0,
          });
        }

        if (pendingProcurementItems.length > 0) {
          await createAdminNotification(db, {
            type: 'surat_order_procurement_required',
            title: `Purchase Request Needed: Order #${orderNumber}`,
            message: `Surat On-Demand order #${orderNumber} has ${pendingProcurementItems.length} item(s) awaiting Purchase Order creation & stock allocation.`,
            severity: 'warning',
            entityType: 'order',
            entityId: orderNumber,
          });
        }
      } catch (orderErr) {
        await db.models.InventoryOperation.updateOne(
          { id: inventoryOpId },
          { $set: { status: 'compensation_pending', updatedAt: now } }
        );
        // Roll back all deductions ONLY in their respective pool upon order creation failure
        for (const prior of successfullyDeducted) {
          if (prior.inventoryType === 'NON_SURAT') {
            await restoreNonSuratStockAtomic(db, {
              productId: prior.productId,
              quantity: prior.stockQuantity,
              transactionType: 'STOCK_RELEASED',
              movementType: 'stock_released',
              variantId: prior.variantId,
              relatedOrderId: orderNumber,
              reason: `Rollback Non-Surat order creation failure on #${orderNumber}`,
              actorId: customer.id,
              performedBy: customer.name,
              now,
            });
            continue;
          }
          await db.models.Product.updateOne(
            { id: prior.productId },
            { $inc: { stock: prior.stockQuantity }, $set: { inStock: true, updatedAt: now } }
          );
          if (prior.variantId) {
            await db.models.ProductVariant.updateOne(
              { id: prior.variantId },
              { $inc: { stock: prior.variantQuantity }, $set: { active: true, updatedAt: now } }
            );
          }
          await syncInventoryRecord(db, prior.productId);
        }
        await compensateCoupon('order_creation_exception');
        await db.models.InventoryOperation.updateOne(
          { id: inventoryOpId },
          { $set: { status: 'compensated', updatedAt: now } }
        );
        if (idempotencyKey) {
          await db.models.IdempotencyRecord.updateOne(
            { customerId: idempScopeId, idempotencyKey },
            { $set: { status: 'failed', updatedAt: now } }
          );
        }
        throw orderErr;
      }

      await db.models.InventoryOperation.updateOne(
        { id: inventoryOpId },
        { $set: { status: 'committed', updatedAt: now } }
      );

      if (couponReservationId) {
        await db.models.CouponReservation.updateOne(
          { id: couponReservationId, status: 'claimed' },
          {
            $set: {
              status: 'consumed',
              orderId,
              consumedAt: now,
              updatedAt: now,
            },
          }
        );
      }

      await createAdminNotification(db, {
        type: 'new_order',
        title: isGuest ? `New Guest Order #${orderNumber}` : `New Order #${orderNumber}`,
        message: `${addressPayload.fullName || customer.name}${isGuest ? ' (Non Logined user)' : ''} placed a ${orderType} order for ₹${totalAmount.toLocaleString('en-IN')}.`,
        severity: 'info',
        entityType: 'order',
        entityId: orderNumber,
      });

      await db.models.OrderStatusHistory.create({
        id: `osh_${crypto.randomUUID()}`,
        orderId,
        previousStatus: null,
        newStatus: 'placed',
        updatedBy: addressPayload.fullName || customer.name,
        notes: isGuest
          ? 'Guest checkout order placed without account (Non Logined user)'
          : orderType === 'custom'
            ? 'Bespoke custom demand order submitted'
            : 'Order placed via Jammu Heritage Storefront',
        timestamp: now,
      });

      if (!isGuest) {
        await creditLoyaltyPoints(db, {
          customerId: customer.id,
          orderId,
          orderNumber,
          amount: totalAmount,
          reason: `Earned from Order #${orderNumber}`,
          idempotencyKey: `earn_${orderId}`,
        });

        await createCustomerNotification(db, {
          customerId: customer.id,
          type: 'order_placed',
          title: `Order #${orderNumber} Received`,
          message: `Thank you! Your order for ₹${totalAmount.toLocaleString('en-IN')} has been received and is awaiting confirmation.`,
          relatedOrderId: orderNumber,
        });
      }

      const savedOrderObj = createdOrder.toObject() as unknown as OrderEmailRecord;

      let emailStatus: Record<string, unknown> = { queued: false, skipped: isGuest };
      if (!isGuest && !isPlaceholderGuestEmail(customer.email)) {
        try {
          emailStatus = await emailService.sendOrderPlacedEmail(savedOrderObj);
        } catch (err) {
          emailStatus = {
            queued: false,
            warning: err instanceof Error ? err.message : 'Email queued for retry',
          };
        }
      }

      try {
        await emailService.sendAdminOrderAlertEmail(savedOrderObj);
      } catch {
        // non-fatal admin alert notification
      }

      // Idempotently mark any open active/abandoned cart recovered by this successful order
      if (!isGuest) {
        try {
          await markCartRecoveredForOrder(db, {
            id: orderId,
            orderNumber,
            customerId: customer.id,
            totalAmount,
            status: 'placed',
          });
        } catch {
          // Non-fatal recovery tracking hook
        }
      }

      const responseSnapshot = {
        message: 'Order placed successfully!',
        order: await hydrateOrder(db, savedOrderObj),
        emailStatus,
      };

      if (idempotencyKey) {
        await db.models.IdempotencyRecord.updateOne(
          { customerId: idempScopeId, idempotencyKey },
          {
            $set: {
              status: 'completed',
              orderId,
              orderNumber,
              responseSnapshot,
              updatedAt: now,
            },
          }
        );
      }

      res.status(201).json(responseSnapshot);
    } finally {
      // Idempotency state and operations are tracked durably in database
    }
  }

  // PUBLIC GUEST CHECKOUT (Non Logined users — mounted BEFORE requireAuth)
  router.post('/guest', guestOrderRateLimit, async (req, res) => {
    const parsed = guestOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete all required delivery details.' });
      return;
    }
    const rawDigits = parsed.data.deliveryAddress.mobileNumber.replace(/\D/g, '');
    const cleanPhone = rawDigits.length > 10 ? rawDigits.slice(-10) : rawDigits;
    if (cleanPhone.length !== 10) {
      res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    await handleOrderPlacement(
      req,
      res,
      {
        ...parsed.data,
        deliveryAddress: {
          ...parsed.data.deliveryAddress,
          mobileNumber: cleanPhone,
        },
      },
      { isGuest: true, guestPhone: cleanPhone }
    );
  });

  router.use(requireAuth);

  // Place verified order
  router.post('/', orderRateLimit, requireVerifiedEmail, async (req, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      console.warn('[ORDERS ROUTE] Order schema validation failed:', parsed.error.issues.map(i => i.message).join('; '));
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order details' });
      return;
    }
    await handleOrderPlacement(req, res, parsed.data, { isGuest: false, authCustomer: req.user! });
  });

  // List authenticated customer's own orders
  router.get('/', async (req, res) => {
    const rows = await db.models.Order.find({ customerId: req.user!.id }, { _id: 0 })
      .sort({ createdAt: -1 })
      .lean();
    const hydrated = await Promise.all(rows.map(row => hydrateOrder(db, row)));
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.json({ orders: hydrated });
  });

  // Track specific order
  router.get('/:orderNumber', async (req, res) => {
    const row = await db.models.Order.findOne(
      { $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }] },
      { _id: 0 }
    ).lean();

    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    if (String(row.customerId) !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'You do not have permission to view this order.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.json({ order: await hydrateOrder(db, row) });
  });

  // Download official PDF Invoice / Receipt for customer's own order
  router.get('/:orderNumber/invoice.pdf', async (req, res) => {
    const row = await db.models.Order.findOne(
      { $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }] },
      { _id: 0 }
    ).lean();

    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    if (String(row.customerId) !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'You do not have permission to download this invoice.' });
      return;
    }

    const hydrated = (await hydrateOrder(db, row)) as Record<string, any>;
    const biz = await getBusinessSettingsDoc(db);
    const pdfBuf = await generateHydratedOrderInvoicePdf(hydrated, biz);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice-${hydrated.orderNumber}.pdf"`);
    res.send(pdfBuf);
  });

  // Authorized customer cancellation
  router.post('/:orderNumber/cancel', async (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Cancelled by customer';

    const row = await db.models.Order.findOne({
      $or: [{ orderNumber: req.params.orderNumber }, { id: req.params.orderNumber }],
    }).lean();

    if (!row) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    if (row.customerId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'You are not authorized to cancel this order.' });
      return;
    }

    if (!['placed', 'confirmed'].includes(row.status)) {
      res.status(400).json({
        error: `Orders in "${row.status}" stage cannot be self-cancelled. Please contact Jammu concierge.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const refundStatus = row.paymentStatus === 'paid' ? 'refund_pending' : 'none';
    const refundAmount = row.paymentStatus === 'paid' ? row.totalAmount : null;

    const updated = await db.models.Order.findOneAndUpdate(
      { id: row.id, status: { $in: ['placed', 'confirmed'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancellationReason: reason,
          refundStatus,
          refundAmount,
          updatedAt: now,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!updated) {
      res.status(400).json({ error: 'This order has already been cancelled or cannot be self-cancelled.' });
      return;
    }

    await db.models.OrderStatusHistory.create({
      id: `osh_${crypto.randomUUID()}`,
      orderId: row.id,
      previousStatus: row.status,
      newStatus: 'cancelled',
      updatedBy: req.user!.name,
      notes: reason,
      timestamp: now,
    });

    await createCustomerNotification(db, {
      customerId: row.customerId,
      type: 'order_cancelled',
      title: `Order #${row.orderNumber} Cancelled`,
      message: `Your order has been cancelled (${reason}).`,
      relatedOrderId: row.orderNumber,
    });

    await createAdminNotification(db, {
      type: 'order_cancelled',
      title: `Order #${row.orderNumber} Cancelled`,
      message: `Cancelled by ${req.user!.name} (${reason}).`,
      severity: 'warning',
      entityType: 'order',
      entityId: row.orderNumber,
    });

    const orderFulfillmentSource = (
      (row as any).fulfillmentSource || resolveServerFulfillmentSource((row as any).shippingCity)
    ) as 'SURAT' | 'NON_SURAT';

    const cancelledItems = await db.models.OrderItem.find({ orderId: row.id }).lean();
    for (const ci of cancelledItems) {
      if ((ci as any).allocationStatus === 'PENDING_PROCUREMENT') {
        continue;
      }
      const restockWeight = Number(ci.stockQuantity ?? ci.quantity ?? 1);
      if (orderFulfillmentSource === 'NON_SURAT') {
        await restoreNonSuratStockAtomic(db, {
          productId: ci.productId,
          quantity: restockWeight,
          transactionType: 'ORDER_CANCELLATION',
          movementType: 'order_return',
          variantId: ci.variantId || null,
          unitCost: ci.purchasePrice || 0,
          relatedOrderId: row.orderNumber,
          reason: `Restored from cancelled Non-Surat order #${row.orderNumber}`,
          actorId: req.user!.id,
          performedBy: req.user!.name,
          now,
        });
        continue;
      }

      // ATOMIC CONDITIONAL RESTORATION FOR SURAT (TASK 1: Eliminates read-calculate-$set overwrite risk)
      const updatedProduct = await db.models.Product.findOneAndUpdate(
        { id: ci.productId },
        {
          $inc: { stock: restockWeight },
          $set: { inStock: true, updatedAt: now },
        },
        { returnDocument: 'after' }
      );

      if (ci.variantId) {
        await db.models.ProductVariant.updateOne(
          { id: ci.variantId },
          { $inc: { stock: ci.quantity }, $set: { active: true, updatedAt: now } }
        );
      }
      await syncInventoryRecord(db, ci.productId);

      if (updatedProduct) {
        const next = Number(updatedProduct.stock || 0);
        const prev = Number((next - restockWeight).toFixed(2));
        await db.models.InventoryTransaction.create({
          id: `invtx_${crypto.randomUUID()}`,
          productId: ci.productId,
          inventoryType: 'SURAT',
          variantId: ci.variantId,
          movementType: 'order_return',
          transactionType: 'ORDER_CANCELLATION',
          quantity: restockWeight,
          quantityChanged: restockWeight,
          previousStock: prev,
          updatedStock: next,
          previousAvailableQuantity: prev,
          newAvailableQuantity: next,
          unitCost: ci.purchasePrice || 0,
          relatedOrderId: row.orderNumber,
          reason: `Restored from cancelled order #${row.orderNumber}`,
          performedBy: req.user!.name,
          adminId: req.user!.id,
          adminName: req.user!.name,
          timestamp: now,
        });
      }
    }

    const pointsToReverse = calculateLoyaltyPoints(row.totalAmount);
    if (pointsToReverse > 0 && row.customerId) {
      await reverseLoyaltyPoints(db, {
        customerId: row.customerId,
        orderId: row.id,
        orderNumber: row.orderNumber,
        pointsToReverse,
        reason: `Cancellation reversal for Order #${row.orderNumber}`,
        idempotencyKey: `reverse_cancel_${row.id}`,
      });
    }

    const updatedObj = updated as unknown as OrderEmailRecord;
    try {
      await emailService.sendOrderCancelledEmail(updatedObj);
    } catch {
      // queued
    }

    res.json({
      message: 'Order cancelled.',
      order: await hydrateOrder(db, updatedObj),
    });
  });

  return router;
}
