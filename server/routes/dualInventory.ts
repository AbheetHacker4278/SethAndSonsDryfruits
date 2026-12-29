import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  calculateDynamicSellingPrice,
  calculateOrderShippingCharge,
  getProductBaseCost,
  getVariantBaseCost,
  getVariantStockUnits,
  OTHER_CITY_MARGIN_PERCENT,
  parseWeightGrams,
  resolveTierSellingPrice,
} from '../../shared/catalogSeed.ts';
import {
  AVAILABILITY_MODES,
  canTransitionNonSuratRequest,
  type NonSuratRequestStatus,
  PROCUREMENT_STATUSES,
} from '../../shared/dualInventory.ts';
import { getBusinessSettingsDoc, MongoDatabase } from '../db/mongo.ts';
import {
  createAdminNotification,
  escapeRegex,
  logAudit,
  requireAdmin,
  requireAuth,
  requirePermission,
  requireVerifiedEmail,
} from '../middleware/security.ts';
import {
  adjustNonSuratStockAtomic,
  commitNonSuratReservationToOrderAtomic,
  computePoolValuation,
  emitNonSuratRequestNotification,
  ensureNonSuratInventoryRecord,
  releaseNonSuratReservationAtomic,
  reserveNonSuratStockAtomic,
  resolveServerFulfillmentSource,
  updateNonSuratAvailabilitySettings,
} from '../services/dualInventoryService.ts';
import { EmailService, OrderEmailRecord } from '../services/emailService.ts';
import { generateOrderNumber } from '../utils/crypto.ts';
import { creditLoyaltyPoints } from '../services/loyaltyService.ts';
import { hydrateOrder } from './orders.ts';
import { invalidatePublicCache } from './public.ts';
import {
  appendPurchaseTrackingMilestone,
  buildNextPurchaseTrackingState,
  handleAppendEntityTrackingUpdate,
  handleUpsertEntityTracking,
  optionalPurchaseTrackingSchema,
  type TrackingEntityAdapter,
} from '../utils/purchaseTracking.ts';

function getRequestItemsList(reqDoc: any): Array<{
  productId: string;
  productName: string;
  productSku: string;
  productImage: string;
  category: string;
  variantId: string | null;
  weightLabel: string | null;
  unit: string;
  sellingPrice: number;
  packQuantity: number;
  requestedQuantity: number;
  subtotal: number;
  gstRate: number;
}> {
  if (Array.isArray(reqDoc.items) && reqDoc.items.length > 0) {
    return reqDoc.items.map((it: any) => ({
      productId: String(it.productId),
      productName: String(it.productName || reqDoc.productName),
      productSku: String(it.productSku || reqDoc.productSku || ''),
      productImage: String(it.productImage || reqDoc.productImage || ''),
      category: String(it.category || 'nuts'),
      variantId: it.variantId ? String(it.variantId) : null,
      weightLabel: it.weightLabel ? String(it.weightLabel) : null,
      unit: String(it.unit || reqDoc.unit || 'kg'),
      sellingPrice: Number(it.sellingPrice ?? reqDoc.sellingPrice ?? 0),
      packQuantity: Number(it.packQuantity ?? 1),
      requestedQuantity: Number(it.requestedQuantity ?? reqDoc.requestedQuantity ?? 1),
      subtotal: Number(it.subtotal ?? 0),
      gstRate: Number(it.gstRate ?? 0),
    }));
  }
  return [
    {
      productId: String(reqDoc.productId),
      productName: String(reqDoc.productName),
      productSku: String(reqDoc.productSku || ''),
      productImage: String(reqDoc.productImage || ''),
      category: 'nuts',
      variantId: reqDoc.variantId ? String(reqDoc.variantId) : null,
      weightLabel: reqDoc.weightLabel ? String(reqDoc.weightLabel) : null,
      unit: String(reqDoc.unit || 'kg'),
      sellingPrice: Number(reqDoc.sellingPrice || 0),
      packQuantity: Number(reqDoc.packQuantity || 1),
      requestedQuantity: Number(reqDoc.requestedQuantity || 1),
      subtotal: Number(reqDoc.subtotal || 0),
      gstRate: Number(reqDoc.taxRate || 0),
    },
  ];
}

async function allocateRequestStockAtomically(
  db: MongoDatabase,
  reqDoc: any,
  actorId: string,
  actorName: string,
  now: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const items = getRequestItemsList(reqDoc);
  const reservedSoFar: Array<{ productId: string; quantity: number }> = [];

  for (const it of items) {
    const resv = await reserveNonSuratStockAtomic(db, {
      productId: it.productId,
      quantity: it.requestedQuantity,
      relatedRequestId: String(reqDoc.requestNumber),
      reason: `Reserved for Non-Surat Request #${reqDoc.requestNumber}`,
      performedBy: actorName,
      actorId,
      now,
    });
    if (!resv.ok) {
      for (const prior of reservedSoFar) {
        await releaseNonSuratReservationAtomic(db, {
          productId: prior.productId,
          quantity: prior.quantity,
          relatedRequestId: String(reqDoc.requestNumber),
          reason: `Rollback partial allocation for Non-Surat Request #${reqDoc.requestNumber}`,
          performedBy: actorName,
          actorId,
          now,
        });
      }
      return { ok: false, reason: resv.reason };
    }
    reservedSoFar.push({ productId: it.productId, quantity: it.requestedQuantity });
  }

  return { ok: true };
}

async function releaseRequestReservationSafely(
  db: MongoDatabase,
  reqDoc: any,
  actorId: string,
  actorName: string,
  reason: string,
  now: string
) {
  if (!reqDoc.stockReserved) return;
  const items = getRequestItemsList(reqDoc);
  for (const it of items) {
    await releaseNonSuratReservationAtomic(db, {
      productId: it.productId,
      quantity: it.requestedQuantity,
      relatedRequestId: String(reqDoc.requestNumber),
      reason,
      performedBy: actorName,
      actorId,
      now,
    });
  }
}

async function convertRequestToConfirmedOrder(
  db: MongoDatabase,
  emailService: EmailService,
  reqDoc: any,
  actorId: string,
  actorName: string,
  notes: string
) {
  const now = new Date().toISOString();
  const orderId = `ord_${crypto.randomUUID()}`;
  const orderNumber = generateOrderNumber();
  const items = getRequestItemsList(reqDoc);
  const paymentMethod = String(reqDoc.paymentMethod || 'Concierge Invoice / COD');
  const paymentStatus = paymentMethod.toLowerCase().includes('cod') ? 'cod' : 'pending';

  // Fetch cost basis cleanly on server (never expose to customer)
  let totalCostOfGoods = 0;
  const prodIds = Array.from(new Set(items.map(i => i.productId)));
  const prodDocs = await db.models.Product.find({ id: { $in: prodIds } }).lean();
  const prodMap = new Map(prodDocs.map(p => [p.id, p]));

  for (const it of items) {
    const p = prodMap.get(it.productId);
    const pCost = Number(p?.purchasePrice || 0);
    totalCostOfGoods += Math.round(pCost * it.requestedQuantity);
    if (reqDoc.stockReserved) {
      await commitNonSuratReservationToOrderAtomic(db, {
        productId: it.productId,
        quantity: it.requestedQuantity,
        relatedRequestId: String(reqDoc.requestNumber),
        relatedOrderId: orderNumber,
        reason: `Converted Non-Surat Request #${reqDoc.requestNumber} -> Order #${orderNumber}`,
        performedBy: actorName,
        actorId,
        now,
      });
    }
  }

  const createdOrder = await db.models.Order.create({
    id: orderId,
    orderNumber,
    customerId: reqDoc.customerId,
    orderType: 'standard',
    fulfillmentSource: 'NON_SURAT',
    relatedRequestId: reqDoc.id,
    status: 'confirmed',
    paymentMethod,
    paymentStatus,
    subtotal: Number(reqDoc.subtotal || 0),
    discountAmount: Number(reqDoc.discountAmount || 0),
    couponCode: reqDoc.couponCode || null,
    shippingCharge: Number(reqDoc.shippingCharges || 0),
    appliedProfitMargin: OTHER_CITY_MARGIN_PERCENT,
    shippingCity: String(reqDoc.city || ''),
    taxAmount: Number(reqDoc.taxAmount || 0),
    totalAmount: Number(reqDoc.estimatedOrderTotal || 0),
    costOfGoods: totalCostOfGoods,
    deliveryAddress: reqDoc.deliveryAddress,
    customerSnapshot: {
      id: reqDoc.customerId,
      name: reqDoc.customerName,
      email: reqDoc.customerEmail,
      phone: reqDoc.customerPhone,
    },
    instructions: reqDoc.instructions || '',
    internalNotes: `Converted from Non-Surat Order Request #${reqDoc.requestNumber}`,
    estimatedDeliveryEstimate: '3-5 Business Days',
    confirmedAt: now,
    createdAt: now,
    updatedAt: now,
  });

  for (const it of items) {
    const p = prodMap.get(it.productId);
    await db.models.OrderItem.create({
      id: `oi_${crypto.randomUUID()}`,
      orderId,
      productId: it.productId,
      variantId: it.variantId,
      weightLabel: it.weightLabel,
      productName: it.productName,
      productImage: it.productImage || p?.image || '',
      category: it.category || p?.category || 'nuts',
      unit: it.unit || p?.unit || 'kg',
      purchasePrice: Number(p?.purchasePrice || 0),
      baseCostPrice: Number(p?.purchasePrice || 0),
      appliedProfitMargin: OTHER_CITY_MARGIN_PERCENT,
      unitPrice: it.sellingPrice,
      quantity: it.packQuantity,
      stockQuantity: it.requestedQuantity,
      subtotal: it.subtotal,
    });
  }

  await db.models.OrderStatusHistory.create({
    id: `osh_${crypto.randomUUID()}`,
    orderId,
    previousStatus: null,
    newStatus: 'confirmed',
    updatedBy: actorName,
    notes: notes || `Confirmed Non-Surat Request #${reqDoc.requestNumber}`,
    timestamp: now,
  });

  await creditLoyaltyPoints(db, {
    customerId: String(reqDoc.customerId),
    orderId,
    orderNumber,
    amount: Number(reqDoc.estimatedOrderTotal || 0),
    reason: `Earned from Non-Surat Order #${orderNumber}`,
    idempotencyKey: `earn_${orderId}`,
  });

  const savedOrderObj = createdOrder.toObject() as unknown as OrderEmailRecord;
  try {
    await emailService.sendOrderConfirmedEmail(savedOrderObj);
  } catch {
    // Non-fatal queued email
  }

  return hydrateOrder(db, savedOrderObj);
}

export function createDualInventoryRouter(db: MongoDatabase, emailService: EmailService) {
  const router = Router();

  // ===========================================================================
  // 1. CUSTOMER NON-SURAT ORDER REQUEST ENDPOINTS (/api/non-surat-requests)
  // ===========================================================================
  router.post('/non-surat-requests', requireAuth, requireVerifiedEmail, async (req, res) => {
    const schema = z.object({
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
        .min(1),
      paymentMethod: z.string().trim().min(2).max(80).optional().default('Concierge Invoice / COD'),
      instructions: z.string().trim().max(1000).optional().default(''),
      deliveryAddress: z
        .object({
          fullName: z.string().trim().optional(),
          mobileNumber: z.string().trim().optional(),
          houseFlat: z.string().trim().optional(),
          streetArea: z.string().trim().optional(),
          deliveryAddress: z.string().trim().optional(),
          city: z.string().trim().optional(),
          state: z.string().trim().optional(),
          pincode: z.string().trim().optional(),
          country: z.string().trim().optional().default('India'),
        })
        .optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request payload.' });
      return;
    }

    const customer = req.user!;
    const headerKey = req.get('idempotency-key') || req.get('x-idempotency-key');
    const idempotencyKey = (headerKey || parsed.data.idempotencyKey || '').trim() || null;

    if (idempotencyKey) {
      const existingReq = await db.models.NonSuratOrderRequest.findOne({
        customerId: customer.id,
        idempotencyKey,
      }).lean();
      if (existingReq) {
        res.status(200).json({
          isOrderRequest: true,
          idempotentReplay: true,
          message:
            'Your order request has been received successfully. Our team will verify product availability and confirm your order shortly. You will receive an update once your request has been reviewed.',
          request: existingReq,
        });
        return;
      }
    }

    const savedAddress =
      (await db.models.CustomerAddress.findOne({ customerId: customer.id, isDefault: true }).lean()) ||
      (await db.models.CustomerAddress.findOne({ customerId: customer.id }).sort({ createdAt: -1 }).lean());
    const addr: Record<string, any> = parsed.data.deliveryAddress || savedAddress || {};
    const targetCity = String(addr.city || savedAddress?.city || '').trim();
    const targetState = String(addr.state || savedAddress?.state || '').trim();
    const targetPincode = String(addr.pincode || savedAddress?.pincode || '').trim();
    const targetHouseFlat = String(addr.houseFlat || savedAddress?.houseFlat || '').trim();
    const targetStreetArea = String(addr.streetArea || savedAddress?.streetArea || '').trim();
    const targetAddressLine = String(
      addr.deliveryAddress ||
      addr.addressLine ||
      savedAddress?.addressLine ||
      [targetHouseFlat, targetStreetArea].filter(Boolean).join(', ')
    ).trim();

    if (!targetCity || !targetState || !/^\d{6}$/.test(targetPincode) || !targetAddressLine) {
      res.status(400).json({
        error: 'Complete shipping address (Address, City, State, 6-digit PIN) is required.',
        code: 'SHIPPING_ADDRESS_REQUIRED',
      });
      return;
    }

    // Strict server-side region verification (ignores any client flag)
    const serverSource = resolveServerFulfillmentSource(targetCity);
    if (serverSource !== 'NON_SURAT') {
      res.status(400).json({
        error: 'Surat delivery addresses use standard instant storefront checkout instead of Non-Surat Order Requests.',
        code: 'SURAT_USE_STANDARD_CHECKOUT',
      });
      return;
    }

    const now = new Date().toISOString();
    let subtotal = 0;
    const resolvedItems: Array<any> = [];
    let anyNeedsProcurement = false;

    for (const item of parsed.data.items) {
      const prod = await db.models.Product.findOne({ id: item.productId }).lean();
      if (!prod || prod.status !== 'published') {
        res.status(400).json({ error: `Product "${item.productId}" is unavailable.` });
        return;
      }

      const nsInv = await ensureNonSuratInventoryRecord(db, prod.id);
      if (!nsInv || nsInv.isEnabled === false || nsInv.availabilityMode === 'UNAVAILABLE') {
        res.status(400).json({
          error: `"${prod.name}" is currently unavailable for delivery outside Surat.`,
          code: 'PRODUCT_UNAVAILABLE_NON_SURAT',
        });
        return;
      }

      const prodBaseUnit = (prod.unit === 'gram' || prod.unit === 'ml' || prod.unit === 'piece' ? prod.unit : 'kg') as
        | 'kg'
        | 'gram'
        | 'ml'
        | 'piece';
      const prodBaseCost = getProductBaseCost(prod);
      const prodWeight =
        parseWeightGrams(prod.weightLabel || (prod.unit === 'gram' ? '1g' : '1kg')) || (prod.unit === 'gram' ? 1 : 1000);

      let matchedVariant: any = null;
      if (item.variantId) {
        matchedVariant = await db.models.ProductVariant.findOne({ id: item.variantId, productId: prod.id }).lean();
      } else if (item.weightLabel) {
        matchedVariant = await db.models.ProductVariant.findOne({ productId: prod.id, weightLabel: item.weightLabel }).lean();
      }

      const resolvedWeightLabel = matchedVariant?.weightLabel || item.weightLabel || prod.weightLabel || '1kg';
      const stockUnitsPerPack = resolvedWeightLabel ? getVariantStockUnits(String(resolvedWeightLabel), prodBaseUnit) : 1;
      const requestedStockUnits = Number((stockUnitsPerPack * item.quantity).toFixed(3));

      if (nsInv.maximumOrderQuantity != null && Number(nsInv.maximumOrderQuantity) > 0 && requestedStockUnits > Number(nsInv.maximumOrderQuantity)) {
        res.status(400).json({
          error: `Maximum order quantity for "${prod.name}" outside Surat is ${nsInv.maximumOrderQuantity} ${prod.unit}.`,
          code: 'MAX_ORDER_QUANTITY_EXCEEDED',
        });
        return;
      }

      const itemWeightGrams = parseWeightGrams(String(resolvedWeightLabel)) || prodWeight;
      const itemBaseCost = matchedVariant
        ? getVariantBaseCost(matchedVariant) || Number(((prodBaseCost / prodWeight) * itemWeightGrams).toFixed(2))
        : Number(((prodBaseCost / prodWeight) * itemWeightGrams).toFixed(2));
      const unitPrice = resolveTierSellingPrice({
        storedSellingPrice: matchedVariant ? matchedVariant.sellingPrice : prod.price,
        baseCost: itemBaseCost,
        marginPercent: OTHER_CITY_MARGIN_PERCENT,
        weightInGrams: itemWeightGrams,
      });
      const lineSub = Number((unitPrice * item.quantity).toFixed(2));
      subtotal += lineSub;

      if (Number(nsInv.availableQuantity ?? 0) < requestedStockUnits) {
        anyNeedsProcurement = true;
      }

      resolvedItems.push({
        productId: prod.id,
        productName: prod.name,
        productSku: String(matchedVariant?.sku || prod.sku || ''),
        productImage: prod.image,
        category: prod.category,
        variantId: matchedVariant?.id || null,
        weightLabel: resolvedWeightLabel,
        unit: prod.unit,
        sellingPrice: unitPrice,
        packQuantity: item.quantity,
        requestedQuantity: requestedStockUnits,
        subtotal: lineSub,
        gstRate: Number(prod.gstRate ?? 0),
      });
    }

    const biz = await getBusinessSettingsDoc(db);
    const defaultGst = typeof biz.defaultGstRate === 'number' ? biz.defaultGstRate : 0;
    const shippingCharges = calculateOrderShippingCharge(resolvedItems, subtotal, { shippingCity: targetCity });
    const taxAmount = Math.round(subtotal * (defaultGst / 100));
    const estimatedOrderTotal = subtotal + shippingCharges + taxAmount;

    const requestId = `nsreq_${crypto.randomUUID()}`;
    const requestNumber = `NSR-${new Date().getFullYear()}-${crypto.randomInt(100000, 999999)}`;
    const primary = resolvedItems[0];
    const addressPayload = {
      fullName: addr.fullName || savedAddress?.fullName || customer.name,
      mobileNumber: addr.mobileNumber || savedAddress?.phone || customer.phone,
      email: customer.email,
      houseFlat: targetHouseFlat,
      streetArea: targetStreetArea,
      deliveryAddress: targetAddressLine,
      city: targetCity,
      state: targetState,
      pincode: targetPincode,
      country: addr.country || 'India',
    };

    try {
      const created = await db.models.NonSuratOrderRequest.create({
        id: requestId,
        requestNumber,
        idempotencyKey,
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
        productId: primary.productId,
        productName: primary.productName,
        productSku: primary.productSku,
        productImage: primary.productImage,
        variantId: primary.variantId,
        weightLabel: primary.weightLabel,
        unit: primary.unit,
        requestedQuantity: resolvedItems.reduce((s, it) => s + it.requestedQuantity, 0),
        packQuantity: resolvedItems.reduce((s, it) => s + it.packQuantity, 0),
        sellingPrice: primary.sellingPrice,
        items: resolvedItems,
        subtotal,
        discountAmount: 0,
        couponCode: null,
        shippingCharges,
        taxAmount,
        taxRate: defaultGst,
        estimatedOrderTotal,
        paymentMethod: parsed.data.paymentMethod,
        paymentStatus: 'not_captured',
        instructions: parsed.data.instructions,
        status: 'PENDING_ADMIN_REVIEW',
        procurementRequired: anyNeedsProcurement,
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
            reason: 'Non-Surat Order Request submitted',
            timestamp: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });

      await createAdminNotification(db, {
        type: 'non_surat_order_request',
        title: `New Non-Surat Order Request #${requestNumber}`,
        message: `${customer.name} (${targetCity}) requested ${primary.productName} for ₹${estimatedOrderTotal.toLocaleString('en-IN')}.`,
        severity: 'info',
        entityType: 'non_surat_request',
        entityId: requestNumber,
      });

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

      res.status(201).json({
        isOrderRequest: true,
        fulfillmentSource: 'NON_SURAT',
        message:
          'Your order request has been received successfully. Our team will verify product availability and confirm your order shortly. You will receive an update once your request has been reviewed.',
        request: created.toObject(),
      });
    } catch (err: any) {
      if ((err?.code === 11000 || err?.name === 'MongoServerError') && idempotencyKey) {
        const existingReq = await db.models.NonSuratOrderRequest.findOne({
          customerId: customer.id,
          idempotencyKey,
        }).lean();
        if (existingReq) {
          res.status(200).json({
            isOrderRequest: true,
            idempotentReplay: true,
            message:
              'Your order request has been received successfully. Our team will verify product availability and confirm your order shortly. You will receive an update once your request has been reviewed.',
            request: existingReq,
          });
          return;
        }
      }
      throw err;
    }
  });

  router.get('/non-surat-requests', requireAuth, async (req, res) => {
    const rows = await db.models.NonSuratOrderRequest.find(
      { customerId: req.user!.id },
      { _id: 0, adminNotes: 0 }
    )
      .sort({ createdAt: -1 })
      .lean();
    res.json({ requests: rows });
  });

  router.get('/non-surat-requests/:requestNumber', requireAuth, async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne(
      {
        $or: [{ requestNumber: req.params.requestNumber }, { id: req.params.requestNumber }],
      },
      { _id: 0, adminNotes: 0 }
    ).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (String(row.customerId) !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'You do not have permission to view this request.' });
      return;
    }
    res.json({ request: row });
  });

  router.post('/non-surat-requests/:requestNumber/confirm', requireAuth, requireVerifiedEmail, async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ requestNumber: req.params.requestNumber }, { id: req.params.requestNumber }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (String(row.customerId) !== req.user!.id) {
      res.status(403).json({ error: 'You are not authorized to confirm this request.' });
      return;
    }
    if (row.convertedOrderId && row.status === 'CONFIRMED') {
      const existingOrd = await db.models.Order.findOne({ id: row.convertedOrderId }).lean();
      res.json({
        message: 'Order already confirmed.',
        request: row,
        order: existingOrd ? await hydrateOrder(db, existingOrd) : null,
        idempotentReplay: true,
      });
      return;
    }
    if (!['STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(String(row.status))) {
      res.status(400).json({
        error: `Cannot confirm request in "${row.status}" status.`,
        code: 'INVALID_REQUEST_STATE',
      });
      return;
    }
    if (!row.stockReserved) {
      res.status(400).json({
        error: 'Non-Surat stock must be allocated before confirming this order request.',
        code: 'STOCK_NOT_ALLOCATED',
      });
      return;
    }

    const now = new Date().toISOString();
    const locked = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      {
        id: row.id,
        status: { $in: ['STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'] },
      },
      {
        $set: {
          status: 'CONFIRMED',
          customerConfirmedAt: now,
          confirmedAt: now,
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'customer_confirmed',
            fromStatus: row.status,
            toStatus: 'CONFIRMED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: 'Confirmed by customer after Non-Surat stock allocation',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!locked) {
      res.status(409).json({ error: 'This request status changed concurrently. Please refresh and try again.' });
      return;
    }

    const order = (await convertRequestToConfirmedOrder(
      db,
      emailService,
      locked,
      req.user!.id,
      req.user!.name,
      'Customer confirmed Non-Surat allocated order request'
    )) as any;

    const updatedReq = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id },
      {
        $set: {
          convertedOrderId: order.id,
          convertedOrderNumber: order.orderNumber,
          stockReserved: false,
          updatedAt: now,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_order_confirmed',
      title: `Order #${order.orderNumber} Confirmed`,
      message: `Your Non-Surat request #${row.requestNumber} is now confirmed as Order #${order.orderNumber}.`,
      dedupeKey: `confirmed_${row.id}`,
    });

    res.json({
      message: `Order #${order.orderNumber} confirmed!`,
      request: updatedReq,
      order,
    });
  });

  router.post('/non-surat-requests/:requestNumber/cancel', requireAuth, async (req, res) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Cancelled by customer';

    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ requestNumber: req.params.requestNumber }, { id: req.params.requestNumber }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (String(row.customerId) !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Not authorized to cancel this request.' });
      return;
    }
    if (row.status === 'CANCELLED') {
      res.json({ message: 'Request already cancelled.', request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'CANCELLED')) {
      res.status(400).json({ error: `Request in "${row.status}" stage cannot be cancelled.` });
      return;
    }

    const now = new Date().toISOString();
    const locked = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      {
        id: row.id,
        status: { $nin: ['CANCELLED', 'REJECTED', 'COMPLETED', 'DISPATCHED', 'EXPIRED'] },
      },
      {
        $set: {
          status: 'CANCELLED',
          cancellationReason: reason,
          cancelledBy: req.user!.name,
          cancelledAt: now,
          stockReserved: false,
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'customer_cancelled',
            fromStatus: row.status,
            toStatus: 'CANCELLED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!locked) {
      res.status(409).json({ error: 'Request has already been cancelled or completed.' });
      return;
    }

    await releaseRequestReservationSafely(
      db,
      row,
      req.user!.id,
      req.user!.name,
      `Released Non-Surat reservation on customer cancellation of #${row.requestNumber}: ${reason}`,
      now
    );

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_request_cancelled',
      title: `Order Request #${row.requestNumber} Cancelled`,
      message: `Your Non-Surat order request #${row.requestNumber} was cancelled (${reason}).`,
      dedupeKey: `cancelled_${row.id}`,
    });

    res.json({ message: 'Order request cancelled.', request: locked });
  });

  // ===========================================================================
  // 2. ADMIN DUAL INVENTORY & NON-SURAT INVENTORY ENDPOINTS
  // ===========================================================================
  router.get('/admin/inventory/dual-overview', requireAdmin, requirePermission('inventory'), async (_req, res) => {
    const [rawProducts, suratInvDocs, nsInvDocs, pendingReqsCount, procReqCount] = await Promise.all([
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
          stock: 1,
          minStockAlert: 1,
          purchasePrice: 1,
          price: 1,
          status: 1,
          updatedAt: 1,
          _id: 0,
        }
      )
        .sort({ name: 1 })
        .lean(),
      db.models.Inventory.find({ inventoryType: 'SURAT' }, { _id: 0 }).lean(),
      db.models.Inventory.find({ inventoryType: 'NON_SURAT' }, { _id: 0 }).lean(),
      db.models.NonSuratOrderRequest.countDocuments({
        status: { $in: ['PENDING_ADMIN_REVIEW', 'UNDER_REVIEW', 'PROCUREMENT_REQUIRED', 'STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'] },
      }),
      db.models.NonSuratOrderRequest.countDocuments({ status: 'PROCUREMENT_REQUIRED' }),
    ]);

    const suratMap = new Map(suratInvDocs.map(i => [i.productId, i]));
    const nsMap = new Map(nsInvDocs.map(i => [i.productId, i]));

    let suratTotalQty = 0;
    let suratValuation = 0;
    let suratLowStock = 0;
    let nsEnabledCount = 0;
    let nsAvailableTotal = 0;
    let nsReservedTotal = 0;
    let nsLowStock = 0;
    let nsValuation = 0;

    const matrix = rawProducts.map(p => {
      const sInv: any = suratMap.get(p.id);
      const nsInv: any = nsMap.get(p.id);
      const suratStock = Number(p.stock ?? sInv?.availableQuantity ?? 0);
      const suratMin = Number(sInv?.minimumStockAlert ?? p.minStockAlert ?? 5);
      const suratVal = computePoolValuation(p, suratStock, sInv);

      const nsEnabled = nsInv ? nsInv.isEnabled !== false : true;
      const nsMode = (nsInv?.availabilityMode as string) || 'ON_DEMAND';
      const nsAvail = Number(nsInv?.availableQuantity ?? 0);
      const nsReserved = Number(nsInv?.reservedQuantity ?? 0);
      const nsMin = Number(nsInv?.minimumStockAlert ?? p.minStockAlert ?? 5);
      const nsVal = computePoolValuation(p, nsAvail + nsReserved, nsInv);

      suratTotalQty += suratStock;
      suratValuation += suratVal;
      if (suratStock <= suratMin) suratLowStock += 1;

      if (nsEnabled && nsMode !== 'UNAVAILABLE') nsEnabledCount += 1;
      nsAvailableTotal += nsAvail;
      nsReservedTotal += nsReserved;
      nsValuation += nsVal;
      if (nsEnabled && nsAvail <= nsMin) nsLowStock += 1;

      return {
        productId: p.id,
        name: p.name,
        sku: p.sku || '',
        image: p.image,
        unit: p.unit,
        categoryId: p.categoryId || null,
        suratStock,
        suratMinAlert: suratMin,
        suratValuation: suratVal,
        nonSuratIsEnabled: nsEnabled,
        nonSuratAvailabilityMode: nsMode,
        nonSuratAvailable: nsAvail,
        nonSuratReserved: nsReserved,
        nonSuratMinAlert: nsMin,
        nonSuratMaxOrderQty: nsInv?.maximumOrderQuantity ?? null,
        estimatedProcurementDays: Number(nsInv?.estimatedProcurementDays ?? 3),
        estimatedDeliveryDays: Number(nsInv?.estimatedDeliveryDays ?? 5),
        adminNotes: nsInv?.adminNotes || '',
        nonSuratValuation: nsVal,
        updatedAt: nsInv?.updatedAt || p.updatedAt,
      };
    });

    res.json({
      suratSummary: {
        totalProducts: rawProducts.length,
        totalQuantity: Number(suratTotalQty.toFixed(2)),
        lowStockCount: suratLowStock,
        valuation: Math.round(suratValuation),
      },
      nonSuratSummary: {
        enabledProducts: nsEnabledCount,
        availableStock: Number(nsAvailableTotal.toFixed(2)),
        reservedStock: Number(nsReservedTotal.toFixed(2)),
        pendingRequests: pendingReqsCount,
        procurementRequired: procReqCount,
        lowStockProducts: nsLowStock,
        valuation: Math.round(nsValuation),
      },
      matrix,
    });
  });

  router.get('/admin/inventory/non-surat', requireAdmin, requirePermission('inventory'), async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const modeFilter = typeof req.query.mode === 'string' ? req.query.mode.trim().toUpperCase() : 'ALL';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : 'all';
    const lowStockOnly = req.query.lowStock === 'true';

    const [products, nsInvDocs, categories, pendingReqsCount, procReqCount, pendingProcsCount] = await Promise.all([
      db.models.Product.find(
        {},
        {
          id: 1,
          name: 1,
          sku: 1,
          image: 1,
          fallbackImage: 1,
          unit: 1,
          weightLabel: 1,
          categoryId: 1,
          category: 1,
          stock: 1,
          minStockAlert: 1,
          purchasePrice: 1,
          price: 1,
          status: 1,
          updatedAt: 1,
          _id: 0,
        }
      ).lean(),
      db.models.Inventory.find({ inventoryType: 'NON_SURAT' }, { _id: 0 }).lean(),
      db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean(),
      db.models.NonSuratOrderRequest.countDocuments({
        status: { $in: ['PENDING_ADMIN_REVIEW', 'UNDER_REVIEW', 'PROCUREMENT_REQUIRED', 'STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'] },
      }),
      db.models.NonSuratOrderRequest.countDocuments({ status: 'PROCUREMENT_REQUIRED' }),
      db.models.ProcurementRecord.countDocuments({
        status: { $in: ['DRAFT', 'PENDING', 'ORDERED', 'PARTIALLY_RECEIVED'] },
      }),
    ]);

    const catMap = new Map(categories.map(c => [c.id, c.name]));
    const nsMap = new Map(nsInvDocs.map(i => [i.productId, i]));

    let enabledProducts = 0;
    let availableStock = 0;
    let reservedStock = 0;
    let lowStockProducts = 0;
    let valuation = 0;

    const allItems = products.map(p => {
      const ns: any = nsMap.get(p.id);
      const isEnabled = ns ? ns.isEnabled !== false : true;
      const availabilityMode = (ns?.availabilityMode as string) || 'ON_DEMAND';
      const availableQuantity = Number(ns?.availableQuantity ?? 0);
      const reservedQuantity = Number(ns?.reservedQuantity ?? 0);
      const minimumStockAlert = Number(ns?.minimumStockAlert ?? p.minStockAlert ?? 5);
      const suratStock = Number(p.stock ?? 0);

      if (isEnabled && availabilityMode !== 'UNAVAILABLE') enabledProducts += 1;
      availableStock += availableQuantity;
      reservedStock += reservedQuantity;
      if (isEnabled && availableQuantity <= minimumStockAlert) lowStockProducts += 1;
      const itemValuation = computePoolValuation(p, availableQuantity + reservedQuantity, ns);
      valuation += itemValuation;

      return {
        productId: p.id,
        productName: p.name,
        sku: p.sku || '',
        image: p.image,
        fallbackImage: p.fallbackImage || null,
        unit: p.unit,
        categoryId: p.categoryId || p.category,
        categoryName: (p.categoryId && catMap.get(p.categoryId)) || p.category,
        suratStock, // Read-only reference for authorized admins only
        isEnabled,
        availabilityMode,
        availableQuantity,
        reservedQuantity,
        minimumStockAlert,
        maximumOrderQuantity: ns?.maximumOrderQuantity ?? null,
        estimatedProcurementDays: Number(ns?.estimatedProcurementDays ?? 3),
        estimatedDeliveryDays: Number(ns?.estimatedDeliveryDays ?? 5),
        adminNotes: ns?.adminNotes || '',
        purchasePrice:
          ns && typeof ns.purchaseCost === 'number' && Number.isFinite(ns.purchaseCost) && ns.purchaseCost > 0
            ? Number(ns.purchaseCost)
            : Number(p.purchasePrice || 0),
        sellingPrice: Number(p.price || 0),
        valuation: itemValuation,
        isLowStock: availableQuantity <= minimumStockAlert,
        updatedAt: ns?.updatedAt || p.updatedAt,
      };
    });

    const filtered = allItems.filter(it => {
      if (q && !it.productName.toLowerCase().includes(q) && !it.sku.toLowerCase().includes(q)) return false;
      if (categoryId !== 'all' && it.categoryId !== categoryId) return false;
      if (modeFilter !== 'ALL' && modeFilter !== 'DISABLED') {
        if (it.availabilityMode !== modeFilter) return false;
      }
      if (modeFilter === 'DISABLED' && it.isEnabled) return false;
      if (lowStockOnly && !it.isLowStock) return false;
      return true;
    });

    res.json({
      stats: {
        enabledProducts,
        availableStock: Number(availableStock.toFixed(2)),
        reservedStock: Number(reservedStock.toFixed(2)),
        pendingRequests: pendingReqsCount,
        procurementRequired: procReqCount,
        lowStockProducts,
        pendingProcurements: pendingProcsCount,
        valuation: Math.round(valuation),
      },
      categories,
      items: filtered,
    });
  });

  router.put('/admin/inventory/non-surat/:productId/availability', requireAdmin, requirePermission('inventory'), async (req, res) => {
    const schema = z.object({
      isEnabled: z.boolean().optional(),
      availabilityMode: z.enum(AVAILABILITY_MODES).optional(),
      minimumStockAlert: z.number().min(0).optional(),
      maximumOrderQuantity: z.number().positive().nullable().optional(),
      estimatedProcurementDays: z.number().min(0).max(180).optional(),
      estimatedDeliveryDays: z.number().min(1).max(180).optional(),
      adminNotes: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid availability settings' });
      return;
    }

    const prod = await db.models.Product.findOne({ id: req.params.productId }).lean();
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const updated = await updateNonSuratAvailabilitySettings(db, {
      productId: prod.id,
      ...parsed.data,
    });

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'non_surat_availability_updated',
      entityType: 'non_surat_inventory',
      entityId: prod.id,
      details: parsed.data,
      ipAddress: req.ip || '',
    });

    invalidatePublicCache();

    res.json({
      message: `Updated Non-Surat availability for ${prod.name}.`,
      inventory: updated,
    });
  });

  router.post('/admin/inventory/non-surat/adjust', requireAdmin, requirePermission('inventory'), async (req, res) => {
    const schema = z.object({
      productId: z.string().trim().min(1),
      movementType: z.enum(['stock_in', 'stock_out', 'adjustment']),
      quantity: z.number().min(0),
      reason: z.string().trim().min(2, 'Reason is required for Non-Surat stock adjustments'),
      unitCost: z.number().min(0).optional(),
      batchNumber: z.string().trim().optional(),
      expiryDate: z.string().trim().optional(),
      confirmed: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Non-Surat adjustment' });
      return;
    }

    const d = parsed.data;
    const prod = await db.models.Product.findOne({ id: d.productId }).lean();
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const result = await adjustNonSuratStockAtomic(db, {
      productId: d.productId,
      movementType: d.movementType,
      quantity: d.quantity,
      reason: d.reason,
      unitCost: d.unitCost,
      batchNumber: d.batchNumber,
      expiryDate: d.expiryDate,
      performedBy: req.user!.name,
      adminId: req.user!.id,
      transactionType: d.movementType === 'adjustment' ? 'MANUAL_CORRECTION' : 'STOCK_ADJUSTMENT',
    });

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: `non_surat_inventory_${d.movementType}`,
      entityType: 'non_surat_inventory',
      entityId: d.productId,
      details: {
        previousStock: result.previousStock,
        updatedStock: result.updatedStock,
        quantity: d.quantity,
        reason: d.reason,
      },
      ipAddress: req.ip || '',
    });

    invalidatePublicCache();

    res.json({
      message: `Non-Surat stock updated for ${prod.name}. Surat stock untouched.`,
      ...result,
    });
  });

  router.get('/admin/inventory/transactions', requireAdmin, requirePermission('inventory'), async (req, res) => {
    const inventoryType = typeof req.query.inventoryType === 'string' ? req.query.inventoryType.trim().toUpperCase() : 'ALL';
    const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : '';
    const txType = typeof req.query.transactionType === 'string' ? req.query.transactionType.trim().toUpperCase() : '';
    const limit = Math.min(500, Math.max(20, Number(req.query.limit || 200)));

    const filter: Record<string, unknown> = {};
    if (inventoryType === 'SURAT' || inventoryType === 'NON_SURAT') {
      filter.inventoryType = inventoryType;
    }
    if (productId) filter.productId = productId;
    if (txType && txType !== 'ALL') filter.transactionType = txType;

    const [txs, products] = await Promise.all([
      db.models.InventoryTransaction.find(filter, { _id: 0 }).sort({ timestamp: -1 }).limit(limit).lean(),
      db.models.Product.find({}, { id: 1, name: 1, unit: 1, sku: 1, _id: 0 }).lean(),
    ]);
    const prodMap = new Map(products.map(p => [p.id, p]));

    res.json({
      transactions: txs.map((t: any) => {
        const p = prodMap.get(t.productId);
        return {
          ...t,
          inventoryType: t.inventoryType || 'SURAT',
          transactionType: t.transactionType || t.movementType,
          productName: p?.name || t.productId,
          sku: p?.sku || '',
          unit: p?.unit || 'kg',
        };
      }),
    });
  });

  // ===========================================================================
  // 3. ADMIN NON-SURAT ORDER REQUEST MANAGEMENT
  // ===========================================================================
  router.get('/admin/non-surat-requests', requireAdmin, requirePermission('orders'), async (req, res) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ALL';
    const cityFilter = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    const productFilter = typeof req.query.productId === 'string' ? req.query.productId.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';

    const filter: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== 'ALL') filter.status = statusFilter;
    if (cityFilter) filter.city = new RegExp(escapeRegex(cityFilter), 'i');
    if (productFilter) filter.productId = productFilter;
    if (dateFrom || dateTo) {
      const range: Record<string, string> = {};
      if (dateFrom) range.$gte = dateFrom;
      if (dateTo) range.$lte = `${dateTo}T23:59:59.999Z`;
      filter.createdAt = range;
    }
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [
        { requestNumber: rx },
        { customerName: rx },
        { customerEmail: rx },
        { customerPhone: rx },
        { city: rx },
        { productName: rx },
        { productSku: rx },
      ];
    }

    const [requests, allForCounts, nsInvDocs] = await Promise.all([
      db.models.NonSuratOrderRequest.find(filter, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.NonSuratOrderRequest.find({}, { status: 1, _id: 0 }).lean(),
      db.models.Inventory.find({ inventoryType: 'NON_SURAT' }, { productId: 1, availableQuantity: 1, reservedQuantity: 1, _id: 0 }).lean(),
    ]);

    const nsStockMap = new Map(
      nsInvDocs.map(i => [
        i.productId,
        {
          availableQuantity: Number(i.availableQuantity ?? 0),
          reservedQuantity: Number(i.reservedQuantity ?? 0),
        },
      ])
    );

    const statusCounts: Record<string, number> = {};
    for (const r of allForCounts) {
      statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
    }

    res.json({
      requests: requests.map((r: any) => ({
        ...r,
        nonSuratStockSnapshot: nsStockMap.get(r.productId) || { availableQuantity: 0, reservedQuantity: 0 },
      })),
      counts: statusCounts,
      total: allForCounts.length,
    });
  });

  router.get('/admin/non-surat-requests/:id', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne(
      { $or: [{ id: req.params.id }, { requestNumber: req.params.id }] },
      { _id: 0 }
    ).lean();
    if (!row) {
      res.status(404).json({ error: 'Non-Surat Order Request not found.' });
      return;
    }
    const [nsInv, procurements] = await Promise.all([
      db.models.Inventory.findOne({ productId: row.productId, inventoryType: 'NON_SURAT' }, { _id: 0 }).lean(),
      db.models.ProcurementRecord.find({ relatedRequestId: row.id }, { _id: 0 }).sort({ createdAt: -1 }).lean(),
    ]);
    res.json({ request: row, nonSuratInventory: nsInv || null, procurements });
  });

  router.post('/admin/non-surat-requests/:id/review', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.status === 'UNDER_REVIEW') {
      res.json({ message: 'Request is already under review.', request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'UNDER_REVIEW')) {
      res.status(400).json({ error: `Cannot move request from "${row.status}" to UNDER_REVIEW.` });
      return;
    }

    const now = new Date().toISOString();
    const adminNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : row.adminNotes;
    const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id, status: row.status },
      {
        $set: {
          status: 'UNDER_REVIEW',
          reviewedBy: req.user!.name,
          reviewedAt: now,
          ...(adminNotes !== undefined ? { adminNotes } : {}),
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'review_started',
            fromStatus: row.status,
            toStatus: 'UNDER_REVIEW',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: adminNotes || 'Admin started request review',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_under_review',
      title: `Order Request #${row.requestNumber} Under Review`,
      message: `Our concierge team is currently reviewing Non-Surat availability for your request #${row.requestNumber}.`,
      dedupeKey: `review_${row.id}`,
    });

    res.json({ message: 'Request moved to Under Review.', request: updated });
  });

  /**
   * Approve Request: checks NON_SURAT available stock first.
   * - If sufficient -> atomically reserves NON_SURAT stock and moves to STOCK_ALLOCATED (or AWAITING_CUSTOMER_CONFIRMATION if requested).
   * - If insufficient -> marks PROCUREMENT_REQUIRED without partial unrequested allocation.
   */
  router.post('/admin/non-surat-requests/:id/approve', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }

    if (row.status === 'STOCK_ALLOCATED' && row.stockReserved) {
      res.json({ message: 'Stock already allocated for this request.', request: row, idempotentReplay: true });
      return;
    }

    if (!['PENDING_ADMIN_REVIEW', 'UNDER_REVIEW', 'PROCUREMENT_REQUIRED'].includes(String(row.status))) {
      res.status(400).json({ error: `Cannot approve request in "${row.status}" state.` });
      return;
    }

    const now = new Date().toISOString();
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const awaitCust = Boolean(req.body?.awaitCustomerConfirmation);

    // Pre-check all items against NON_SURAT inventory ONLY
    const items = getRequestItemsList(row);
    let insufficientReason = '';
    for (const it of items) {
      const nsInv = await ensureNonSuratInventoryRecord(db, it.productId);
      const avail = Number(nsInv?.availableQuantity ?? 0);
      if (avail < it.requestedQuantity) {
        insufficientReason = `Non-Surat stock insufficient for ${it.productName} (available: ${avail}, needed: ${it.requestedQuantity}).`;
        break;
      }
    }

    if (insufficientReason) {
      const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
        { id: row.id },
        {
          $set: {
            status: 'PROCUREMENT_REQUIRED',
            procurementRequired: true,
            approvedBy: req.user!.name,
            approvedAt: now,
            ...(notes ? { adminNotes: notes } : {}),
            updatedAt: now,
          },
          $push: {
            auditTrail: {
              action: 'marked_procurement_required',
              fromStatus: row.status,
              toStatus: 'PROCUREMENT_REQUIRED',
              performedById: req.user!.id,
              performedByName: req.user!.name,
              reason: notes || insufficientReason,
              timestamp: now,
            },
          },
        },
        { returnDocument: 'after' }
      ).lean();

      await emitNonSuratRequestNotification(db, {
        requestId: row.id,
        requestNumber: row.requestNumber,
        customerId: String(row.customerId),
        customerEmail: String(row.customerEmail),
        customerName: String(row.customerName),
        type: 'non_surat_procurement_required',
        title: `Request #${row.requestNumber}: Fresh Batch Sourcing Scheduled`,
        message: `Your request #${row.requestNumber} has been approved for sourcing. Our team is preparing your fresh Jammu & Kashmir harvest batch.`,
        dedupeKey: `procurement_${row.id}`,
      });

      res.json({
        message: `${insufficientReason} Marked as Procurement Required.`,
        procurementRequired: true,
        request: updated,
      });
      return;
    }

    // Sufficient NON_SURAT stock -> atomically reserve
    const allocRes = await allocateRequestStockAtomically(db, row, req.user!.id, req.user!.name, now);
    if (!allocRes.ok) {
      const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
        { id: row.id },
        {
          $set: {
            status: 'PROCUREMENT_REQUIRED',
            procurementRequired: true,
            updatedAt: now,
          },
          $push: {
            auditTrail: {
              action: 'allocation_raced_to_procurement',
              fromStatus: row.status,
              toStatus: 'PROCUREMENT_REQUIRED',
              performedById: req.user!.id,
              performedByName: req.user!.name,
              reason: allocRes.reason,
              timestamp: now,
            },
          },
        },
        { returnDocument: 'after' }
      ).lean();
      res.status(409).json({
        error: allocRes.reason,
        procurementRequired: true,
        request: updated,
      });
      return;
    }

    const nextStatus: NonSuratRequestStatus = awaitCust ? 'AWAITING_CUSTOMER_CONFIRMATION' : 'STOCK_ALLOCATED';
    const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id },
      {
        $set: {
          status: nextStatus,
          procurementRequired: false,
          stockReserved: true,
          allocatedQuantity: items.reduce((s, it) => s + it.requestedQuantity, 0),
          approvedBy: req.user!.name,
          approvedAt: now,
          allocatedBy: req.user!.name,
          allocatedAt: now,
          ...(notes ? { adminNotes: notes } : {}),
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'stock_allocated',
            fromStatus: row.status,
            toStatus: nextStatus,
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: notes || 'Non-Surat stock atomically reserved for request',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: awaitCust ? 'non_surat_confirmation_required' : 'non_surat_stock_allocated',
      title: awaitCust
        ? `Action Required: Confirm Order Request #${row.requestNumber}`
        : `Stock Reserved for Request #${row.requestNumber}`,
      message: awaitCust
        ? `Great news! Product availability is confirmed and reserved for #${row.requestNumber}. Please confirm your order from Orders & Tracking.`
        : `Stock has been allocated and reserved in Non-Surat inventory for your request #${row.requestNumber}.`,
      dedupeKey: awaitCust ? `confirm_req_${row.id}` : `allocated_${row.id}`,
    });

    res.json({
      message: awaitCust
        ? 'Non-Surat stock reserved and customer confirmation requested.'
        : 'Non-Surat stock allocated cleanly.',
      request: updated,
    });
  });

  router.post('/admin/non-surat-requests/:id/mark-procurement', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'PROCUREMENT_REQUIRED')) {
      res.status(400).json({ error: `Cannot mark procurement required from "${row.status}".` });
      return;
    }
    const now = new Date().toISOString();
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : 'Marked for Non-Surat procurement';
    const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id, status: row.status },
      {
        $set: {
          status: 'PROCUREMENT_REQUIRED',
          procurementRequired: true,
          adminNotes: notes,
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'mark_procurement',
            fromStatus: row.status,
            toStatus: 'PROCUREMENT_REQUIRED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: notes,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_procurement_required',
      title: `Procurement Scheduled for #${row.requestNumber}`,
      message: `Your requested harvest for #${row.requestNumber} is scheduled for fresh Non-Surat procurement.`,
      dedupeKey: `procurement_${row.id}`,
    });

    res.json({ message: 'Request marked as Procurement Required.', request: updated });
  });

  router.post('/admin/non-surat-requests/:id/allocate-stock', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.stockReserved && ['STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(String(row.status))) {
      res.json({ message: 'Stock already reserved for this request.', request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'STOCK_ALLOCATED')) {
      res.status(400).json({ error: `Cannot allocate stock in "${row.status}" state.` });
      return;
    }

    const now = new Date().toISOString();
    const allocRes = await allocateRequestStockAtomically(db, row, req.user!.id, req.user!.name, now);
    if (!allocRes.ok) {
      res.status(409).json({ error: allocRes.reason, code: 'NON_SURAT_INSUFFICIENT_STOCK' });
      return;
    }

    const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id },
      {
        $set: {
          status: 'STOCK_ALLOCATED',
          procurementRequired: false,
          stockReserved: true,
          allocatedQuantity: getRequestItemsList(row).reduce((s, it) => s + it.requestedQuantity, 0),
          allocatedBy: req.user!.name,
          allocatedAt: now,
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'allocate_stock',
            fromStatus: row.status,
            toStatus: 'STOCK_ALLOCATED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: 'Stock allocated from Non-Surat inventory',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_stock_allocated',
      title: `Stock Allocated for #${row.requestNumber}`,
      message: `Good news! Fresh Non-Surat stock has been reserved for your order request #${row.requestNumber}.`,
      dedupeKey: `allocated_${row.id}`,
    });

    res.json({ message: 'Non-Surat stock reserved for request.', request: updated });
  });

  router.post('/admin/non-surat-requests/:id/request-confirmation', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.status === 'AWAITING_CUSTOMER_CONFIRMATION') {
      res.json({ message: 'Already awaiting customer confirmation.', request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'AWAITING_CUSTOMER_CONFIRMATION')) {
      res.status(400).json({ error: 'Stock must be allocated before requesting customer confirmation.' });
      return;
    }

    const now = new Date().toISOString();
    const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id, status: 'STOCK_ALLOCATED' },
      {
        $set: { status: 'AWAITING_CUSTOMER_CONFIRMATION', updatedAt: now },
        $push: {
          auditTrail: {
            action: 'await_customer_confirmation',
            fromStatus: row.status,
            toStatus: 'AWAITING_CUSTOMER_CONFIRMATION',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: 'Sent customer availability confirmation notice',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_confirmation_required',
      title: `Availability Confirmed — Confirm Request #${row.requestNumber}`,
      message: `Your items for #${row.requestNumber} are allocated and ready. Please confirm your order to initiate dispatch.`,
      dedupeKey: `confirm_req_${row.id}`,
    });

    res.json({ message: 'Customer confirmation notice sent.', request: updated });
  });

  router.post('/admin/non-surat-requests/:id/confirm', requireAdmin, requirePermission('orders'), async (req, res) => {
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.convertedOrderId && row.status === 'CONFIRMED') {
      const existingOrd = await db.models.Order.findOne({ id: row.convertedOrderId }).lean();
      res.json({
        message: 'Order already confirmed.',
        request: row,
        order: existingOrd ? await hydrateOrder(db, existingOrd) : null,
        idempotentReplay: true,
      });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'CONFIRMED') || !row.stockReserved) {
      res.status(400).json({
        error: 'Request must have allocated Non-Surat stock before confirming as an order.',
        code: 'INVALID_REQUEST_STATE',
      });
      return;
    }

    const now = new Date().toISOString();
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const locked = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      {
        id: row.id,
        status: { $in: ['STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'] },
      },
      {
        $set: { status: 'CONFIRMED', confirmedAt: now, updatedAt: now },
        $push: {
          auditTrail: {
            action: 'admin_confirmed_order',
            fromStatus: row.status,
            toStatus: 'CONFIRMED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: notes || 'Admin converted allocated Non-Surat request to confirmed order',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!locked) {
      res.status(409).json({ error: 'Concurrent state change on request.' });
      return;
    }

    const order = (await convertRequestToConfirmedOrder(
      db,
      emailService,
      locked,
      req.user!.id,
      req.user!.name,
      notes || `Confirmed by ${req.user!.name}`
    )) as any;

    const updatedReq = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id },
      {
        $set: {
          convertedOrderId: order.id,
          convertedOrderNumber: order.orderNumber,
          stockReserved: false,
          updatedAt: now,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_order_confirmed',
      title: `Order #${order.orderNumber} Confirmed`,
      message: `Your Non-Surat request #${row.requestNumber} has been confirmed as Order #${order.orderNumber}.`,
      dedupeKey: `confirmed_${row.id}`,
    });

    res.json({
      message: `Non-Surat Request #${row.requestNumber} confirmed as Order #${order.orderNumber}.`,
      request: updatedReq,
      order,
    });
  });

  router.post('/admin/non-surat-requests/:id/reject', requireAdmin, requirePermission('orders'), async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3) {
      res.status(400).json({ error: 'A rejection reason (min 3 characters) is mandatory.' });
      return;
    }
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.status === 'REJECTED') {
      res.json({ message: 'Request already rejected.', request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'REJECTED')) {
      res.status(400).json({ error: `Cannot reject request in "${row.status}" stage.` });
      return;
    }

    const now = new Date().toISOString();
    const locked = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id, status: row.status },
      {
        $set: {
          status: 'REJECTED',
          rejectionReason: reason,
          rejectedBy: req.user!.name,
          rejectedAt: now,
          stockReserved: false,
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'rejected',
            fromStatus: row.status,
            toStatus: 'REJECTED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!locked) {
      res.status(409).json({ error: 'Concurrent state modification prevented rejection.' });
      return;
    }

    await releaseRequestReservationSafely(
      db,
      row,
      req.user!.id,
      req.user!.name,
      `Released Non-Surat reservation upon rejection of #${row.requestNumber}: ${reason}`,
      now
    );

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_request_rejected',
      title: `Order Request #${row.requestNumber} Declined`,
      message: `We regret that your Non-Surat request #${row.requestNumber} could not be fulfilled: ${reason}.`,
      dedupeKey: `rejected_${row.id}`,
    });

    res.json({ message: 'Order request rejected and any reservation released.', request: locked });
  });

  router.post('/admin/non-surat-requests/:id/cancel', requireAdmin, requirePermission('orders'), async (req, res) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : 'Cancelled by administrator';
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.status === 'CANCELLED') {
      res.json({ message: 'Request already cancelled.', request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, 'CANCELLED')) {
      res.status(400).json({ error: `Cannot cancel request in "${row.status}" stage.` });
      return;
    }

    const now = new Date().toISOString();
    const locked = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id, status: row.status },
      {
        $set: {
          status: 'CANCELLED',
          cancellationReason: reason,
          cancelledBy: req.user!.name,
          cancelledAt: now,
          stockReserved: false,
          updatedAt: now,
        },
        $push: {
          auditTrail: {
            action: 'admin_cancelled',
            fromStatus: row.status,
            toStatus: 'CANCELLED',
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!locked) {
      res.status(409).json({ error: 'Concurrent state modification on request.' });
      return;
    }

    await releaseRequestReservationSafely(
      db,
      row,
      req.user!.id,
      req.user!.name,
      `Released Non-Surat reservation upon cancellation of #${row.requestNumber}: ${reason}`,
      now
    );

    await emitNonSuratRequestNotification(db, {
      requestId: row.id,
      requestNumber: row.requestNumber,
      customerId: String(row.customerId),
      customerEmail: String(row.customerEmail),
      customerName: String(row.customerName),
      type: 'non_surat_request_cancelled',
      title: `Order Request #${row.requestNumber} Cancelled`,
      message: `Your Non-Surat order request #${row.requestNumber} has been cancelled (${reason}).`,
      dedupeKey: `cancelled_${row.id}`,
    });

    res.json({ message: 'Order request cancelled.', request: locked });
  });

  router.post('/admin/non-surat-requests/:id/status', requireAdmin, requirePermission('orders'), async (req, res) => {
    const targetStatus = String(req.body?.status || '').trim().toUpperCase() as NonSuratRequestStatus;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const row = await db.models.NonSuratOrderRequest.findOne({
      $or: [{ id: req.params.id }, { requestNumber: req.params.id }],
    }).lean();
    if (!row) {
      res.status(404).json({ error: 'Order request not found.' });
      return;
    }
    if (row.status === targetStatus) {
      res.json({ message: `Status is already ${targetStatus}.`, request: row, idempotentReplay: true });
      return;
    }
    if (!canTransitionNonSuratRequest(row.status as NonSuratRequestStatus, targetStatus)) {
      res.status(400).json({
        error: `Invalid transition from "${row.status}" to "${targetStatus}". Follow stock allocation and confirmation rules.`,
        code: 'INVALID_STATUS_TRANSITION',
      });
      return;
    }

    const now = new Date().toISOString();
    const updateSet: Record<string, unknown> = { status: targetStatus, updatedAt: now };
    if (targetStatus === 'DISPATCHED') updateSet.dispatchedAt = now;
    if (targetStatus === 'COMPLETED') updateSet.completedAt = now;
    if (targetStatus === 'EXPIRED') updateSet.stockReserved = false;

    const updated = await db.models.NonSuratOrderRequest.findOneAndUpdate(
      { id: row.id, status: row.status },
      {
        $set: updateSet,
        $push: {
          auditTrail: {
            action: `status_${targetStatus.toLowerCase()}`,
            fromStatus: row.status,
            toStatus: targetStatus,
            performedById: req.user!.id,
            performedByName: req.user!.name,
            reason: notes || `Transitioned to ${targetStatus}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!updated) {
      res.status(409).json({ error: 'Concurrent state change on request.' });
      return;
    }

    if (targetStatus === 'EXPIRED' && row.stockReserved) {
      await releaseRequestReservationSafely(
        db,
        row,
        req.user!.id,
        req.user!.name,
        `Released Non-Surat reservation on expiry of #${row.requestNumber}`,
        now
      );
    }

    if (row.convertedOrderId && ['PROCESSING', 'DISPATCHED', 'COMPLETED'].includes(targetStatus)) {
      const mappedOrderStatus =
        targetStatus === 'PROCESSING' ? 'processing' : targetStatus === 'DISPATCHED' ? 'dispatched' : 'delivered';
      await db.models.Order.updateOne(
        { id: row.convertedOrderId },
        {
          $set: {
            status: mappedOrderStatus,
            ...(mappedOrderStatus === 'delivered' ? { deliveredAt: now } : {}),
            updatedAt: now,
          },
        }
      );
    }

    if (['DISPATCHED', 'COMPLETED', 'EXPIRED'].includes(targetStatus)) {
      await emitNonSuratRequestNotification(db, {
        requestId: row.id,
        requestNumber: row.requestNumber,
        customerId: String(row.customerId),
        customerEmail: String(row.customerEmail),
        customerName: String(row.customerName),
        type: `non_surat_${targetStatus.toLowerCase()}`,
        title: `Request #${row.requestNumber} ${targetStatus === 'DISPATCHED' ? 'Dispatched' : targetStatus === 'COMPLETED' ? 'Completed' : 'Expired'}`,
        message: `Your Non-Surat request #${row.requestNumber} is now ${targetStatus.replace(/_/g, ' ').toLowerCase()}.`,
        dedupeKey: `${targetStatus.toLowerCase()}_${row.id}`,
      });
    }

    res.json({ message: `Request updated to ${targetStatus}.`, request: updated });
  });

  // ===========================================================================
  // 4. ADMIN NON-SURAT PROCUREMENT MANAGEMENT
  // ===========================================================================
  router.get('/admin/procurement', requireAdmin, requirePermission('purchases'), async (req, res) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ALL';
    const filter: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== 'ALL') filter.status = statusFilter;

    const [records, allProcHistory, purchaseHistory, suppliers, products, pendingRequests] = await Promise.all([
      db.models.ProcurementRecord.find(filter, { _id: 0 }).sort({ createdAt: -1 }).lean(),
      db.models.ProcurementRecord.find(
        { supplierId: { $ne: null }, purchaseCost: { $gt: 0 } },
        { supplierId: 1, productId: 1, purchaseCost: 1, procurementNumber: 1, createdAt: 1, _id: 0 }
      )
        .sort({ createdAt: -1 })
        .limit(500)
        .lean(),
      db.models.Purchase.find(
        {},
        { supplierId: 1, items: 1, purchaseDate: 1, purchaseNumber: 1, createdAt: 1, _id: 0 }
      )
        .sort({ createdAt: -1 })
        .limit(300)
        .lean(),
      db.models.Supplier.find(
        {},
        { id: 1, supplierName: 1, businessName: 1, phone: 1, vendorProductRates: 1, _id: 0 }
      ).lean(),
      db.models.Product.find({}, { id: 1, name: 1, sku: 1, unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }).lean(),
      db.models.NonSuratOrderRequest.find(
        { status: { $in: ['PENDING_ADMIN_REVIEW', 'UNDER_REVIEW', 'PROCUREMENT_REQUIRED'] } },
        { id: 1, requestNumber: 1, productId: 1, productName: 1, productSku: 1, requestedQuantity: 1, city: 1, status: 1, _id: 0 }
      ).lean(),
    ]);

    const prodUnitMap = new Map(products.map((p: any) => [String(p.id), String(p.unit || 'kg')]));
    const vendorProductPrices: Record<
      string,
      Record<
        string,
        {
          purchasePrice: number;
          canonicalUnit: string;
          source: 'vendor_rate' | 'vendor_history';
          lastPurchasedAt?: string;
          lastRef?: string;
        }
      >
    > = {};

    const recordVendorRate = (
      sid: string,
      pid: string,
      price: number,
      source: 'vendor_rate' | 'vendor_history',
      lastPurchasedAt?: string,
      lastRef?: string
    ) => {
      if (!sid || !pid || !(price > 0)) return;
      if (!vendorProductPrices[sid]) vendorProductPrices[sid] = {};
      if (!vendorProductPrices[sid][pid]) {
        vendorProductPrices[sid][pid] = {
          purchasePrice: price,
          canonicalUnit: prodUnitMap.get(pid) || 'kg',
          source,
          lastPurchasedAt,
          lastRef,
        };
      }
    };

    // 1. Saved vendor catalog rates on Supplier document take highest priority
    for (const sup of suppliers as any[]) {
      if (Array.isArray(sup.vendorProductRates)) {
        for (const entry of sup.vendorProductRates) {
          recordVendorRate(
            String(sup.id),
            String(entry.productId || ''),
            Number(entry.purchasePrice || 0),
            'vendor_rate',
            entry.updatedAt,
            entry.sourceRef
          );
        }
      }
    }

    // 2. Most recent Non-Surat Procurement history per (supplierId, productId)
    for (const pr of allProcHistory as any[]) {
      recordVendorRate(
        String(pr.supplierId || ''),
        String(pr.productId || ''),
        Number(pr.purchaseCost || 0),
        'vendor_history',
        pr.createdAt,
        pr.procurementNumber
      );
    }

    // 3. Most recent legacy Purchase Order item cost per (supplierId, productId)
    for (const po of purchaseHistory as any[]) {
      const sid = String(po.supplierId || '');
      if (!sid || !Array.isArray(po.items)) continue;
      for (const it of po.items) {
        recordVendorRate(
          sid,
          String(it.productId || ''),
          Number(it.purchasePrice || 0),
          'vendor_history',
          po.purchaseDate || po.createdAt,
          po.purchaseNumber
        );
      }
    }

    res.json({
      procurements: records,
      suppliers,
      products,
      pendingRequests,
      vendorProductPrices,
    });
  });

  router.post('/admin/procurement', requireAdmin, requirePermission('purchases'), async (req, res) => {
    const schema = z.object({
      relatedRequestId: z.string().trim().optional().nullable(),
      productId: z.string().trim().min(1),
      supplierId: z.string().trim().optional().nullable(),
      purchaseQuantity: z.number().positive().optional(),
      weightValue: z.number().positive().optional().nullable(),
      weightUnit: z.enum(['kg', 'gms', 'ml', 'piece']).optional().nullable(),
      purchaseCost: z.number().min(0),
      shippingCharges: z.number().min(0).optional(),
      additionalExpenses: z.number().min(0).optional(),
      isCustomAmount: z.boolean().optional().default(false),
      customTotalAmount: z.number().min(0).optional().nullable(),
      expectedArrivalDate: z.string().trim().optional().nullable(),
      supplierInvoiceNumber: z.string().trim().optional().default(''),
      notes: z.string().trim().optional().default(''),
      tracking: optionalPurchaseTrackingSchema.optional().nullable(),
      status: z.enum(['DRAFT', 'PENDING', 'ORDERED']).optional().default('ORDERED'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid procurement record.' });
      return;
    }

    const d = parsed.data;
    const prod = await db.models.Product.findOne({ id: d.productId }).lean();
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    // Convert custom weight (kg / gms / ml / piece) cleanly into product's canonical stock unit
    const prodUnit = String(prod.unit || 'kg');
    let canonicalQty = Number(d.purchaseQuantity || 0);
    if (d.weightValue && d.weightValue > 0 && d.weightUnit) {
      if (d.weightUnit === 'kg') {
        canonicalQty = prodUnit === 'gram' ? d.weightValue * 1000 : d.weightValue;
      } else if (d.weightUnit === 'gms') {
        canonicalQty = prodUnit === 'kg' ? d.weightValue / 1000 : d.weightValue;
      } else {
        canonicalQty = d.weightValue;
      }
    }
    canonicalQty = Number(Math.max(0.0001, canonicalQty).toFixed(4));
    if (!(canonicalQty > 0)) {
      res.status(400).json({ error: 'Purchase weight / quantity must be greater than zero.' });
      return;
    }

    let suppName = '';
    let suppDoc: any = null;
    if (d.supplierId) {
      suppDoc = await db.models.Supplier.findOne({ id: d.supplierId }).lean();
      if (!suppDoc) {
        res.status(404).json({ error: 'Supplier not found.' });
        return;
      }
      suppName = suppDoc.supplierName;
    }

    let reqDoc: any = null;
    if (d.relatedRequestId) {
      reqDoc = await db.models.NonSuratOrderRequest.findOne({
        $or: [{ id: d.relatedRequestId }, { requestNumber: d.relatedRequestId }],
      }).lean();
    }

    const now = new Date().toISOString();
    const id = `nsproc_${crypto.randomUUID()}`;
    const procurementNumber = `AS-NSP-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;

    const useCustomAmount = Boolean(d.isCustomAmount && d.customTotalAmount !== null && d.customTotalAmount !== undefined);
    const itemSubtotal = useCustomAmount
      ? Number(Number(d.customTotalAmount).toFixed(2))
      : Number((canonicalQty * d.purchaseCost).toFixed(2));
    const shippingCharges = Number(Math.max(0, Number(d.shippingCharges ?? d.additionalExpenses ?? 0)).toFixed(2));
    const totalCost = Number((itemSubtotal + shippingCharges).toFixed(2));
    const effectivePurchaseCost = useCustomAmount
      ? Number((itemSubtotal / Math.max(0.0001, canonicalQty)).toFixed(2))
      : Number(d.purchaseCost.toFixed(2));
    const initialTracking =
      d.tracking && d.tracking.courierPartner && d.tracking.trackingNumber
        ? buildNextPurchaseTrackingState(
            null,
            {
              courierPartner: d.tracking.courierPartner,
              trackingNumber: d.tracking.trackingNumber,
              trackingUrl: d.tracking.trackingUrl || '',
              currentStatus: d.tracking.currentStatus || 'dispatched',
              currentLocation: d.tracking.currentLocation || '',
              estimatedDeliveryDate: d.tracking.estimatedDeliveryDate || '',
              remarks: d.tracking.remarks || '',
            },
            req.user!.name || req.user!.email,
            now
          )
        : null;

    const created = await db.models.ProcurementRecord.create({
      id,
      procurementNumber,
      relatedRequestId: reqDoc?.id || d.relatedRequestId || null,
      relatedRequestNumber: reqDoc?.requestNumber || null,
      inventoryType: 'NON_SURAT',
      productId: prod.id,
      productName: prod.name,
      sku: prod.sku || '',
      requiredQuantity: Number(reqDoc?.requestedQuantity ?? canonicalQty),
      supplierId: d.supplierId || null,
      supplierName: suppName,
      purchaseQuantity: canonicalQty,
      receivedQuantity: 0,
      customWeightValue: d.weightValue ?? null,
      customWeightUnit: d.weightUnit ?? null,
      purchaseCost: effectivePurchaseCost,
      itemSubtotal,
      shippingCharges,
      totalCost,
      isCustomAmount: useCustomAmount,
      customTotalAmount: useCustomAmount ? itemSubtotal : null,
      expectedArrivalDate: d.expectedArrivalDate || null,
      actualArrivalDate: null,
      status: d.status,
      supplierInvoiceNumber: d.supplierInvoiceNumber,
      notes: d.notes,
      tracking: initialTracking,
      receiptHistory: [],
      createdById: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedAt: now,
    });

    // Save/update vendor-specific product purchase rate so selecting this Vendor + Product auto-populates next time
    if (suppDoc && effectivePurchaseCost > 0) {
      const existingRates: any[] = Array.isArray(suppDoc.vendorProductRates) ? suppDoc.vendorProductRates : [];
      const nextRates = [
        {
          productId: prod.id,
          purchasePrice: effectivePurchaseCost,
          canonicalUnit: prodUnit,
          updatedAt: now,
          sourceRef: procurementNumber,
        },
        ...existingRates.filter((r: any) => String(r.productId) !== prod.id),
      ];
      await db.models.Supplier.updateOne(
        { id: suppDoc.id },
        { $set: { vendorProductRates: nextRates, updatedAt: now } }
      );
    }

    if (reqDoc) {
      await db.models.NonSuratOrderRequest.updateOne(
        { id: reqDoc.id },
        { $set: { relatedProcurementId: id, procurementRequired: true, updatedAt: now } }
      );
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'non_surat_procurement_created',
      entityType: 'procurement',
      entityId: procurementNumber,
      details: {
        productId: prod.id,
        purchaseQuantity: canonicalQty,
        customWeightValue: d.weightValue ?? null,
        customWeightUnit: d.weightUnit ?? null,
        isCustomAmount: useCustomAmount,
        totalCost,
        status: d.status,
      },
      ipAddress: req.ip || '',
    });

    res.status(201).json({
      message: `Procurement ${procurementNumber} created for Non-Surat inventory.`,
      procurement: created.toObject(),
    });
  });

  const makeProcurementTrackingAdapter = (): TrackingEntityAdapter => ({
    entityType: 'procurement',
    auditAction: 'procurement_tracking_updated',
    findById: async (idOrNum: string) => {
      const rec = await db.models.ProcurementRecord.findOne({
        $or: [{ id: idOrNum }, { procurementNumber: idOrNum }],
      }).lean();
      return rec
        ? { id: rec.id, refNumber: rec.procurementNumber, tracking: (rec as any).tracking ?? null }
        : null;
    },
    saveTracking: async (id: string, tracking, nowIso: string) => {
      await db.models.ProcurementRecord.updateOne(
        { id },
        { $set: { tracking, updatedAt: nowIso } }
      );
    },
  });

  router.put('/admin/procurement/:id/tracking', requireAdmin, requirePermission('purchases'), async (req, res) => {
    await handleUpsertEntityTracking(db, req, res, makeProcurementTrackingAdapter());
  });

  router.post('/admin/procurement/:id/tracking/updates', requireAdmin, requirePermission('purchases'), async (req, res) => {
    await handleAppendEntityTrackingUpdate(db, req, res, makeProcurementTrackingAdapter());
  });

  router.put('/admin/procurement/:id', requireAdmin, requirePermission('purchases'), async (req, res) => {
    const existing = await db.models.ProcurementRecord.findOne({
      $or: [{ id: req.params.id }, { procurementNumber: req.params.id }],
    }).lean();
    if (!existing) {
      res.status(404).json({ error: 'Procurement record not found.' });
      return;
    }
    if (existing.status === 'CANCELLED') {
      res.status(400).json({ error: 'Cancelled procurement records cannot be edited.' });
      return;
    }
    if ((existing as any).mergedIntoPurchaseId) {
      res.status(400).json({
        error: `This procurement was merged into Purchase Order #${(existing as any).mergedIntoPurchaseNumber || (existing as any).mergedIntoPurchaseId} and cannot be edited here.`,
      });
      return;
    }

    const schema = z.object({
      relatedRequestId: z.string().trim().optional().nullable(),
      productId: z.string().trim().min(1).optional(),
      supplierId: z.string().trim().optional().nullable(),
      purchaseQuantity: z.number().positive().optional(),
      weightValue: z.number().positive().optional().nullable(),
      weightUnit: z.enum(['kg', 'gms', 'ml', 'piece']).optional().nullable(),
      purchaseCost: z.number().min(0).optional(),
      shippingCharges: z.number().min(0).optional(),
      additionalExpenses: z.number().min(0).optional(),
      isCustomAmount: z.boolean().optional(),
      customTotalAmount: z.number().min(0).optional().nullable(),
      expectedArrivalDate: z.string().trim().optional().nullable(),
      actualArrivalDate: z.string().trim().optional().nullable(),
      supplierInvoiceNumber: z.string().trim().optional(),
      notes: z.string().trim().optional(),
      status: z.enum(PROCUREMENT_STATUSES).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid procurement update' });
      return;
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const alreadyReceivedQty = Number(existing.receivedQuantity || 0);
    const hasReceivedStock = alreadyReceivedQty > 0 || existing.status === 'RECEIVED' || existing.status === 'PARTIALLY_RECEIVED';

    if (d.productId && d.productId !== existing.productId && hasReceivedStock) {
      res.status(400).json({ error: 'Cannot change product after stock has already been received into inventory.' });
      return;
    }

    const targetProductId = d.productId || existing.productId;
    const prod = await db.models.Product.findOne({ id: targetProductId }).lean();
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const updateSet: Record<string, unknown> = { updatedAt: now };
    if (d.productId && d.productId !== existing.productId) {
      updateSet.productId = prod.id;
      updateSet.productName = prod.name;
      updateSet.sku = prod.sku || '';
    }

    let suppDoc: any = null;
    if (d.supplierId !== undefined) {
      if (d.supplierId) {
        suppDoc = await db.models.Supplier.findOne({ id: d.supplierId }).lean();
        if (!suppDoc) {
          res.status(404).json({ error: 'Supplier not found.' });
          return;
        }
        updateSet.supplierId = suppDoc.id;
        updateSet.supplierName = suppDoc.supplierName;
      } else {
        updateSet.supplierId = null;
        updateSet.supplierName = '';
      }
    } else if (existing.supplierId) {
      suppDoc = await db.models.Supplier.findOne({ id: existing.supplierId }).lean();
    }

    if (d.relatedRequestId !== undefined) {
      if (d.relatedRequestId) {
        const rq = await db.models.NonSuratOrderRequest.findOne({
          $or: [{ id: d.relatedRequestId }, { requestNumber: d.relatedRequestId }],
        }).lean();
        updateSet.relatedRequestId = rq?.id || d.relatedRequestId;
        updateSet.relatedRequestNumber = rq?.requestNumber || null;
      } else {
        updateSet.relatedRequestId = null;
        updateSet.relatedRequestNumber = null;
      }
    }

    // Resolve canonical quantity cleanly supporting custom weight units (kg / gms / ml / piece)
    const prodUnit = String(prod.unit || 'kg');
    let nextCanonicalQty = Number(d.purchaseQuantity ?? existing.purchaseQuantity);
    const effectiveWeightUnit = d.weightUnit !== undefined ? d.weightUnit : (existing as any).customWeightUnit;
    const effectiveWeightVal = d.weightValue !== undefined ? d.weightValue : (existing as any).customWeightValue;
    if (d.weightValue && d.weightValue > 0 && effectiveWeightUnit) {
      if (effectiveWeightUnit === 'kg') {
        nextCanonicalQty = prodUnit === 'gram' ? d.weightValue * 1000 : d.weightValue;
      } else if (effectiveWeightUnit === 'gms') {
        nextCanonicalQty = prodUnit === 'kg' ? d.weightValue / 1000 : d.weightValue;
      } else {
        nextCanonicalQty = d.weightValue;
      }
    }
    nextCanonicalQty = Number(Math.max(0.0001, nextCanonicalQty).toFixed(4));

    if (existing.status === 'PARTIALLY_RECEIVED' && nextCanonicalQty + 1e-6 < alreadyReceivedQty) {
      res.status(400).json({
        error: `Purchase quantity (${nextCanonicalQty}) cannot be lower than already received quantity (${alreadyReceivedQty}).`,
      });
      return;
    }

    const prevPurchaseQty = Number(existing.purchaseQuantity || 0);
    if (existing.status === 'RECEIVED' && Math.abs(nextCanonicalQty - prevPurchaseQty) > 1e-6) {
      const qtyDelta = Number((nextCanonicalQty - prevPurchaseQty).toFixed(4));
      if (qtyDelta < 0) {
        const nsInv = await db.models.Inventory.findOne({ productId: prod.id, inventoryType: 'NON_SURAT' }).lean();
        const availNow = Number(nsInv?.availableQuantity ?? 0);
        if (Math.abs(qtyDelta) > availNow + 1e-6) {
          res.status(400).json({
            error: `Cannot reduce received procurement quantity by ${Math.abs(qtyDelta)} ${prodUnit}; only ${availNow} ${prodUnit} currently available in Non-Surat inventory.`,
          });
          return;
        }
      }
      await adjustNonSuratStockAtomic(db, {
        productId: prod.id,
        movementType: qtyDelta > 0 ? 'stock_in' : 'stock_out',
        quantity: Math.abs(qtyDelta),
        unitCost: Number(d.purchaseCost ?? existing.purchaseCost ?? 0),
        batchNumber: `NSP-${existing.procurementNumber}`,
        reason: `Procurement #${existing.procurementNumber} edited quantity adjustment`,
        performedBy: req.user!.name,
        adminId: req.user!.id,
        transactionType: 'MANUAL_CORRECTION',
      });
      updateSet.receivedQuantity = nextCanonicalQty;
    }

    const useCustomAmount =
      d.isCustomAmount !== undefined ? Boolean(d.isCustomAmount) : Boolean((existing as any).isCustomAmount);
    const rawUnitCost = d.purchaseCost !== undefined ? Number(d.purchaseCost) : Number(existing.purchaseCost || 0);
    const itemSubtotal = useCustomAmount && d.customTotalAmount !== undefined && d.customTotalAmount !== null
      ? Number(Number(d.customTotalAmount).toFixed(2))
      : useCustomAmount && (existing as any).customTotalAmount != null && d.customTotalAmount === undefined && d.purchaseCost === undefined
      ? Number(Number((existing as any).customTotalAmount).toFixed(2))
      : Number((nextCanonicalQty * rawUnitCost).toFixed(2));
    const shippingCharges = Number(
      Math.max(
        0,
        Number(d.shippingCharges ?? d.additionalExpenses ?? (existing as any).shippingCharges ?? 0)
      ).toFixed(2)
    );
    const totalCost = Number((itemSubtotal + shippingCharges).toFixed(2));
    const effectivePurchaseCost = useCustomAmount
      ? Number((itemSubtotal / Math.max(0.0001, nextCanonicalQty)).toFixed(2))
      : Number(rawUnitCost.toFixed(2));

    updateSet.purchaseQuantity = nextCanonicalQty;
    updateSet.customWeightValue = d.weightValue !== undefined ? d.weightValue : effectiveWeightVal ?? null;
    updateSet.customWeightUnit = d.weightUnit !== undefined ? d.weightUnit : effectiveWeightUnit ?? null;
    updateSet.purchaseCost = effectivePurchaseCost;
    updateSet.itemSubtotal = itemSubtotal;
    updateSet.shippingCharges = shippingCharges;
    updateSet.totalCost = totalCost;
    updateSet.isCustomAmount = useCustomAmount;
    updateSet.customTotalAmount = useCustomAmount ? itemSubtotal : null;

    if (d.expectedArrivalDate !== undefined) updateSet.expectedArrivalDate = d.expectedArrivalDate || null;
    if (d.actualArrivalDate !== undefined) updateSet.actualArrivalDate = d.actualArrivalDate || null;
    if (d.supplierInvoiceNumber !== undefined) updateSet.supplierInvoiceNumber = d.supplierInvoiceNumber;
    if (d.notes !== undefined) updateSet.notes = d.notes;
    if (d.status && !['RECEIVED', 'PARTIALLY_RECEIVED'].includes(existing.status) && !['RECEIVED', 'PARTIALLY_RECEIVED'].includes(d.status)) {
      updateSet.status = d.status;
    }

    const updated = await db.models.ProcurementRecord.findOneAndUpdate(
      { id: existing.id },
      { $set: updateSet },
      { returnDocument: 'after' }
    ).lean();

    if (suppDoc && effectivePurchaseCost > 0) {
      const existingRates: any[] = Array.isArray(suppDoc.vendorProductRates) ? suppDoc.vendorProductRates : [];
      const nextRates = [
        {
          productId: prod.id,
          purchasePrice: effectivePurchaseCost,
          canonicalUnit: prodUnit,
          updatedAt: now,
          sourceRef: existing.procurementNumber,
        },
        ...existingRates.filter((r: any) => String(r.productId) !== prod.id),
      ];
      await db.models.Supplier.updateOne(
        { id: suppDoc.id },
        { $set: { vendorProductRates: nextRates, updatedAt: now } }
      );
    }

    await logAudit(db, {
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'non_surat_procurement_updated',
      entityType: 'procurement',
      entityId: existing.procurementNumber,
      details: {
        purchaseQuantity: nextCanonicalQty,
        totalCost,
        status: updated?.status,
      },
      ipAddress: req.ip || '',
    });

    invalidatePublicCache();

    res.json({
      message: `Procurement #${existing.procurementNumber} updated successfully.`,
      procurement: updated,
    });
  });

  router.post('/admin/procurement/:id/receive', requireAdmin, requirePermission('purchases'), async (req, res) => {
    const proc = await db.models.ProcurementRecord.findOne({
      $or: [{ id: req.params.id }, { procurementNumber: req.params.id }],
    }).lean();
    if (!proc) {
      res.status(404).json({ error: 'Procurement record not found.' });
      return;
    }
    if (proc.status === 'CANCELLED') {
      res.status(400).json({ error: 'Cancelled procurement cannot be received.' });
      return;
    }
    if ((proc as any).mergedIntoPurchaseId) {
      res.status(400).json({
        error: `This procurement was merged into Purchase Order #${(proc as any).mergedIntoPurchaseNumber || (proc as any).mergedIntoPurchaseId} and cannot be received again.`,
      });
      return;
    }

    const receiptIdempotencyKey = (
      req.get('idempotency-key') ||
      req.get('x-idempotency-key') ||
      (typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : '')
    ).trim() || null;

    if (receiptIdempotencyKey && Array.isArray(proc.receiptHistory)) {
      const dup = proc.receiptHistory.find((h: any) => h.idempotencyKey === receiptIdempotencyKey);
      if (dup) {
        res.json({
          message: 'Procurement receipt already processed (idempotent replay).',
          procurement: proc,
          idempotentReplay: true,
        });
        return;
      }
    }

    const remainingToReceive = Math.max(0, Number(proc.purchaseQuantity) - Number(proc.receivedQuantity || 0));
    if (proc.status === 'RECEIVED' || remainingToReceive <= 0) {
      res.status(400).json({ error: 'Procurement has already been completely received.' });
      return;
    }

    const requestedReceive =
      typeof req.body?.receivedQuantity === 'number' && req.body.receivedQuantity > 0
        ? Number(req.body.receivedQuantity)
        : remainingToReceive;

    if (requestedReceive > remainingToReceive + 1e-6) {
      res.status(400).json({
        error: `Cannot receive ${requestedReceive} units; only ${remainingToReceive} remaining on procurement #${proc.procurementNumber}.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const newTotalReceived = Number((Number(proc.receivedQuantity || 0) + requestedReceive).toFixed(3));
    const isComplete = newTotalReceived >= Number(proc.purchaseQuantity) - 1e-6;
    const nextStatus = isComplete ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
    const existingProcTracking = (proc as any).tracking;
    const syncedProcTracking =
      existingProcTracking?.trackingNumber && isComplete && existingProcTracking.currentStatus !== 'delivered'
        ? appendPurchaseTrackingMilestone(
            existingProcTracking,
            {
              status: 'delivered',
              location: 'Non-Surat Warehouse',
              remarks: `Procurement #${proc.procurementNumber} goods completely received into Non-Surat stock.`,
            },
            req.user!.name || req.user!.email,
            now
          )
        : existingProcTracking ?? null;

    // Atomically guard procurement receipt so concurrent identical submissions cannot double-receive
    const updatedProc = await db.models.ProcurementRecord.findOneAndUpdate(
      {
        id: proc.id,
        status: { $in: ['DRAFT', 'PENDING', 'ORDERED', 'PARTIALLY_RECEIVED'] },
        receivedQuantity: Number(proc.receivedQuantity || 0),
        ...(receiptIdempotencyKey ? { 'receiptHistory.idempotencyKey': { $ne: receiptIdempotencyKey } } : {}),
      },
      {
        $set: {
          receivedQuantity: newTotalReceived,
          status: nextStatus,
          actualArrivalDate: now.slice(0, 10),
          tracking: syncedProcTracking,
          ...(req.body?.supplierInvoiceNumber ? { supplierInvoiceNumber: String(req.body.supplierInvoiceNumber).trim() } : {}),
          updatedAt: now,
        },
        $push: {
          receiptHistory: {
            id: `rcpt_${crypto.randomUUID()}`,
            idempotencyKey: receiptIdempotencyKey,
            quantity: requestedReceive,
            receivedBy: req.user!.name,
            receivedAt: now,
            notes: typeof req.body?.notes === 'string' ? req.body.notes.trim() : '',
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!updatedProc) {
      res.status(409).json({ error: 'Concurrent or duplicate procurement receipt blocked safely.' });
      return;
    }

    // Increase ONLY NON_SURAT inventory! Never modifies SURAT Product.stock.
    const adjRes = await adjustNonSuratStockAtomic(db, {
      productId: proc.productId,
      movementType: 'stock_in',
      quantity: requestedReceive,
      unitCost: Number(proc.purchaseCost || 0),
      batchNumber: `NSP-${proc.procurementNumber}`,
      reason: `Procurement receipt #${proc.procurementNumber}${proc.relatedRequestNumber ? ` (for ${proc.relatedRequestNumber})` : ''}`,
      performedBy: req.user!.name,
      adminId: req.user!.id,
      transactionType: 'PURCHASE_RECEIVED',
    });

    // Stamp relatedProcurementId cleanly on the generated transaction
    if (adjRes.transaction?.id) {
      await db.models.InventoryTransaction.updateOne(
        { id: adjRes.transaction.id },
        { $set: { relatedProcurementId: proc.id } }
      );
    }

    // Recheck all waiting PROCUREMENT_REQUIRED requests for this product
    const nsInvNow = await db.models.Inventory.findOne({ productId: proc.productId, inventoryType: 'NON_SURAT' }).lean();
    const nsAvailNow = Number(nsInvNow?.availableQuantity ?? 0);
    const waitingRequests = await db.models.NonSuratOrderRequest.find({
      productId: proc.productId,
      status: 'PROCUREMENT_REQUIRED',
    })
      .sort({ createdAt: 1 })
      .lean();

    const readyToAllocateRequestNumbers: string[] = [];
    for (const wr of waitingRequests) {
      if (nsAvailNow >= Number(wr.requestedQuantity || 0)) {
        readyToAllocateRequestNumbers.push(wr.requestNumber);
      }
    }

    if (readyToAllocateRequestNumbers.length > 0) {
      await createAdminNotification(db, {
        type: 'non_surat_procurement_ready',
        title: `Procurement Received — ${readyToAllocateRequestNumbers.length} Request(s) Ready`,
        message: `${proc.productName} (+${requestedReceive}) added to Non-Surat inventory. Requests ready to allocate: ${readyToAllocateRequestNumbers.join(', ')}.`,
        severity: 'info',
        entityType: 'non_surat_request',
        entityId: readyToAllocateRequestNumbers[0],
      });
    }

    invalidatePublicCache();

    res.json({
      message: `Received ${requestedReceive} units into Non-Surat inventory (${nextStatus}).`,
      procurement: updatedProc,
      nonSuratAvailableQuantity: nsAvailNow,
      readyToAllocateRequestNumbers,
    });
  });

  router.post('/admin/procurement/:id/cancel', requireAdmin, requirePermission('purchases'), async (req, res) => {
    const proc = await db.models.ProcurementRecord.findOne({
      $or: [{ id: req.params.id }, { procurementNumber: req.params.id }],
    }).lean();
    if (!proc) {
      res.status(404).json({ error: 'Procurement record not found.' });
      return;
    }
    if (['RECEIVED', 'CANCELLED'].includes(String(proc.status))) {
      res.status(400).json({ error: `Procurement in "${proc.status}" state cannot be cancelled.` });
      return;
    }
    if ((proc as any).mergedIntoPurchaseId) {
      res.status(400).json({
        error: `This procurement was merged into Purchase Order #${(proc as any).mergedIntoPurchaseNumber || (proc as any).mergedIntoPurchaseId} and cannot be cancelled.`,
      });
      return;
    }
    const now = new Date().toISOString();
    const updated = await db.models.ProcurementRecord.findOneAndUpdate(
      { id: proc.id },
      { $set: { status: 'CANCELLED', updatedAt: now } },
      { returnDocument: 'after' }
    ).lean();
    res.json({ message: 'Procurement cancelled.', procurement: updated });
  });

  return router;
}
