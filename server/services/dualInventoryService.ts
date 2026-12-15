import crypto from 'node:crypto';
import { isSuratCity, parseWeightGrams } from '../../shared/catalogSeed.ts';
import {
  type AvailabilityMode,
  type InventoryTxType,
  type InventoryType,
} from '../../shared/dualInventory.ts';
import { getInventoryBaseUnitsPerPack, MongoDatabase, resolveInventoryPoolValuation } from '../db/mongo.ts';
import { createAdminNotification, createCustomerNotification } from '../middleware/security.ts';

export function resolveServerFulfillmentSource(city?: string | null): InventoryType {
  return isSuratCity(city) ? 'SURAT' : 'NON_SURAT';
}

export function computePoolValuation(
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
  return resolveInventoryPoolValuation(prod, qty, inv);
}

function computeNextNonSuratPoolValuation(
  prod: { unit?: string | null; weightLabel?: string | null; purchasePrice?: number | null },
  currentInv: {
    purchaseCost?: number | null;
    valuation?: number | null;
    availableQuantity?: number | null;
    stockQuantity?: number | null;
    reservedQuantity?: number | null;
  } | null,
  nextTotalQty: number,
  options?: { incomingQuantity?: number; incomingUnitCost?: number }
): { purchaseCost: number; valuation: number } {
  const safeNext = Math.max(0, Number(nextTotalQty) || 0);
  const baseUnits = Math.max(1, getInventoryBaseUnitsPerPack(prod));
  const catalogCost = Math.max(0, Number(prod.purchasePrice || 0));
  const prevTotal = currentInv
    ? Math.max(0, Number(currentInv.availableQuantity ?? currentInv.stockQuantity ?? 0) + Number(currentInv.reservedQuantity ?? 0))
    : 0;
  const hasPrevCost =
    currentInv && typeof currentInv.purchaseCost === 'number' && Number.isFinite(currentInv.purchaseCost) && currentInv.purchaseCost > 0;
  const prevCost = hasPrevCost ? Number(currentInv!.purchaseCost) : catalogCost;
  const prevVal =
    currentInv &&
    typeof currentInv.valuation === 'number' &&
    Number.isFinite(currentInv.valuation) &&
    (currentInv.valuation > 0 || prevTotal === 0)
      ? Math.max(0, Number(currentInv.valuation))
      : Math.max(0, Math.round((prevTotal / baseUnits) * prevCost));

  if (typeof options?.incomingQuantity === 'number' && options.incomingQuantity > 0) {
    const incCost =
      typeof options.incomingUnitCost === 'number' && Number.isFinite(options.incomingUnitCost)
        ? Math.max(0, options.incomingUnitCost)
        : catalogCost;
    if (prevTotal <= 0) {
      return {
        purchaseCost: incCost,
        valuation: safeNext > 0 ? Math.max(0, Math.round((safeNext / baseUnits) * incCost)) : 0,
      };
    }
    const addedVal = (options.incomingQuantity / baseUnits) * incCost;
    const valuation = safeNext > 0 ? Math.max(0, Math.round(prevVal + addedVal)) : 0;
    const purchaseCost = safeNext > 0 ? Number(((valuation * baseUnits) / safeNext).toFixed(4)) : prevCost;
    return { purchaseCost, valuation };
  }

  if (safeNext <= 0) {
    return { purchaseCost: prevCost, valuation: 0 };
  }

  if (prevTotal > 0 && prevVal > 0 && safeNext <= prevTotal) {
    return {
      purchaseCost: prevCost,
      valuation: Math.max(0, Math.round((safeNext / prevTotal) * prevVal)),
    };
  }

  if (safeNext > prevTotal) {
    const delta = safeNext - prevTotal;
    return {
      purchaseCost: prevCost,
      valuation: Math.max(0, Math.round(prevVal + (delta / baseUnits) * prevCost)),
    };
  }

  return {
    purchaseCost: prevCost,
    valuation: Math.max(0, Math.round((safeNext / baseUnits) * prevCost)),
  };
}

export async function ensureNonSuratInventoryRecord(db: MongoDatabase, productId: string) {
  const existing = await db.models.Inventory.findOne({ productId, inventoryType: 'NON_SURAT' }).lean();
  if (existing) return existing;

  const prod = await db.models.Product.findOne(
    { id: productId },
    { id: 1, sku: 1, minStockAlert: 1, purchasePrice: 1, _id: 0 }
  ).lean();

  const now = new Date().toISOString();
  const minAlert = Number(prod?.minStockAlert ?? 5);
  await db.models.Inventory.updateOne(
    { productId, inventoryType: 'NON_SURAT' },
    {
      $setOnInsert: {
        id: `inv_nonsurat_${productId}`,
        productId,
        inventoryType: 'NON_SURAT',
        sku: prod?.sku || '',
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
        purchaseCost: Number(prod?.purchasePrice || 0),
        valuation: 0,
        updatedAt: now,
      },
    },
    { upsert: true }
  );

  return db.models.Inventory.findOne({ productId, inventoryType: 'NON_SURAT' }).lean();
}

export async function recordDualInventoryTx(
  db: MongoDatabase,
  params: {
    productId: string;
    inventoryType: InventoryType;
    variantId?: string | null;
    movementType: string;
    transactionType: InventoryTxType;
    quantity: number;
    quantityChanged: number;
    previousAvailableQuantity: number;
    newAvailableQuantity: number;
    previousReservedQuantity?: number;
    newReservedQuantity?: number;
    unitCost?: number;
    batchNumber?: string | null;
    relatedOrderId?: string | null;
    relatedRequestId?: string | null;
    relatedProcurementId?: string | null;
    reason: string;
    adminId?: string | null;
    performedBy: string;
    timestamp?: string;
  }
) {
  const now = params.timestamp || new Date().toISOString();
  return db.models.InventoryTransaction.create({
    id: `invtx_${crypto.randomUUID()}`,
    productId: params.productId,
    inventoryType: params.inventoryType,
    variantId: params.variantId || null,
    movementType: params.movementType,
    transactionType: params.transactionType,
    quantity: Number(Math.abs(params.quantity).toFixed(3)),
    quantityChanged: Number(params.quantityChanged.toFixed(3)),
    previousStock: Number(params.previousAvailableQuantity.toFixed(3)),
    updatedStock: Number(params.newAvailableQuantity.toFixed(3)),
    previousAvailableQuantity: Number(params.previousAvailableQuantity.toFixed(3)),
    newAvailableQuantity: Number(params.newAvailableQuantity.toFixed(3)),
    previousReservedQuantity: Number((params.previousReservedQuantity ?? 0).toFixed(3)),
    newReservedQuantity: Number((params.newReservedQuantity ?? 0).toFixed(3)),
    unitCost: Number(params.unitCost || 0),
    batchNumber: params.batchNumber || null,
    relatedOrderId: params.relatedOrderId || null,
    relatedRequestId: params.relatedRequestId || null,
    relatedProcurementId: params.relatedProcurementId || null,
    reason: params.reason,
    performedBy: params.performedBy,
    adminId: params.adminId || null,
    adminName: params.performedBy,
    timestamp: now,
  });
}

/**
 * Atomically deducts available stock ONLY from the NON_SURAT inventory pool.
 * Never checks or modifies SURAT Product.stock.
 */
export async function deductNonSuratStockAtomic(
  db: MongoDatabase,
  params: {
    productId: string;
    quantity: number;
    reason: string;
    performedBy: string;
    actorId?: string | null;
    relatedOrderId?: string | null;
    variantId?: string | null;
    unitCost?: number;
    now?: string;
  }
): Promise<
  | { ok: true; previousAvailable: number; newAvailable: number; reservedQuantity: number; invDoc: any }
  | { ok: false; reason: string; invDoc: any | null }
> {
  const now = params.now || new Date().toISOString();
  const qty = Number(params.quantity.toFixed(3));
  const ensured = await ensureNonSuratInventoryRecord(db, params.productId);
  if (!ensured || ensured.isEnabled === false || ensured.availabilityMode === 'UNAVAILABLE') {
    return { ok: false, reason: 'Product is disabled or unavailable for Non-Surat fulfillment.', invDoc: ensured };
  }

  const updated = await db.models.Inventory.findOneAndUpdate(
    {
      productId: params.productId,
      inventoryType: 'NON_SURAT',
      isEnabled: true,
      availableQuantity: { $gte: qty },
    },
    {
      $inc: { availableQuantity: -qty, stockQuantity: -qty },
      $set: { updatedAt: now },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const latest = await db.models.Inventory.findOne({ productId: params.productId, inventoryType: 'NON_SURAT' }).lean();
    return { ok: false, reason: 'Insufficient Non-Surat stock available.', invDoc: latest };
  }

  const newAvailable = Number(Number(updated.availableQuantity ?? updated.stockQuantity ?? 0).toFixed(3));
  const previousAvailable = Number((newAvailable + qty).toFixed(3));
  const reservedQty = Number(updated.reservedQuantity || 0);
  const prod = await db.models.Product.findOne({ id: params.productId }, { unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }).lean();
  const prevSnapshot = {
    ...updated,
    availableQuantity: previousAvailable,
    stockQuantity: previousAvailable,
  };
  const nextValState = computeNextNonSuratPoolValuation(prod || {}, prevSnapshot, newAvailable + reservedQty);
  await db.models.Inventory.updateOne(
    { id: updated.id },
    { $set: { purchaseCost: nextValState.purchaseCost, valuation: nextValState.valuation } }
  );

  await recordDualInventoryTx(db, {
    productId: params.productId,
    inventoryType: 'NON_SURAT',
    variantId: params.variantId || null,
    movementType: 'order_deduct',
    transactionType: 'ORDER_DEDUCTION',
    quantity: qty,
    quantityChanged: -qty,
    previousAvailableQuantity: previousAvailable,
    newAvailableQuantity: newAvailable,
    previousReservedQuantity: Number(updated.reservedQuantity || 0),
    newReservedQuantity: Number(updated.reservedQuantity || 0),
    unitCost: params.unitCost ?? Number(prod?.purchasePrice || 0),
    relatedOrderId: params.relatedOrderId || null,
    reason: params.reason,
    adminId: params.actorId || null,
    performedBy: params.performedBy,
    timestamp: now,
  });

  return {
    ok: true,
    previousAvailable,
    newAvailable,
    reservedQuantity: Number(updated.reservedQuantity || 0),
    invDoc: updated,
  };
}

/**
 * Atomically restores available stock ONLY to the NON_SURAT inventory pool
 * (e.g. compensation rollback, confirmed order cancellation, or return).
 */
export async function restoreNonSuratStockAtomic(
  db: MongoDatabase,
  params: {
    productId: string;
    quantity: number;
    transactionType: 'ORDER_CANCELLATION' | 'RETURN_RECEIVED' | 'STOCK_RELEASED';
    movementType?: string;
    reason: string;
    performedBy: string;
    actorId?: string | null;
    relatedOrderId?: string | null;
    relatedRequestId?: string | null;
    variantId?: string | null;
    unitCost?: number;
    now?: string;
  }
) {
  const now = params.now || new Date().toISOString();
  const qty = Number(Math.max(0, params.quantity).toFixed(3));
  if (qty <= 0) return null;

  await ensureNonSuratInventoryRecord(db, params.productId);
  const updated = await db.models.Inventory.findOneAndUpdate(
    { productId: params.productId, inventoryType: 'NON_SURAT' },
    {
      $inc: { availableQuantity: qty, stockQuantity: qty },
      $set: { updatedAt: now },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) return null;
  const newAvailable = Number(Number(updated.availableQuantity ?? updated.stockQuantity ?? 0).toFixed(3));
  const previousAvailable = Number(Math.max(0, newAvailable - qty).toFixed(3));
  const reservedQty = Number(updated.reservedQuantity || 0);
  const prod = await db.models.Product.findOne({ id: params.productId }, { unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }).lean();
  const prevSnapshot = {
    ...updated,
    availableQuantity: previousAvailable,
    stockQuantity: previousAvailable,
  };
  const nextValState = computeNextNonSuratPoolValuation(prod || {}, prevSnapshot, newAvailable + reservedQty);
  await db.models.Inventory.updateOne(
    { id: updated.id },
    { $set: { purchaseCost: nextValState.purchaseCost, valuation: nextValState.valuation } }
  );

  await recordDualInventoryTx(db, {
    productId: params.productId,
    inventoryType: 'NON_SURAT',
    variantId: params.variantId || null,
    movementType: params.movementType || 'order_return',
    transactionType: params.transactionType,
    quantity: qty,
    quantityChanged: qty,
    previousAvailableQuantity: previousAvailable,
    newAvailableQuantity: newAvailable,
    previousReservedQuantity: Number(updated.reservedQuantity || 0),
    newReservedQuantity: Number(updated.reservedQuantity || 0),
    unitCost: params.unitCost ?? Number(prod?.purchasePrice || 0),
    relatedOrderId: params.relatedOrderId || null,
    relatedRequestId: params.relatedRequestId || null,
    reason: params.reason,
    adminId: params.actorId || null,
    performedBy: params.performedBy,
    timestamp: now,
  });

  return updated;
}

/**
 * Atomically reserves stock inside NON_SURAT inventory when admin allocates stock to a request.
 * Moves quantity from availableQuantity -> reservedQuantity.
 */
export async function reserveNonSuratStockAtomic(
  db: MongoDatabase,
  params: {
    productId: string;
    quantity: number;
    relatedRequestId: string;
    reason: string;
    performedBy: string;
    actorId?: string | null;
    now?: string;
  }
): Promise<
  | {
      ok: true;
      previousAvailable: number;
      newAvailable: number;
      previousReserved: number;
      newReserved: number;
    }
  | { ok: false; reason: string; availableQuantity: number }
> {
  const now = params.now || new Date().toISOString();
  const qty = Number(params.quantity.toFixed(3));
  await ensureNonSuratInventoryRecord(db, params.productId);

  const updated = await db.models.Inventory.findOneAndUpdate(
    {
      productId: params.productId,
      inventoryType: 'NON_SURAT',
      availableQuantity: { $gte: qty },
    },
    {
      $inc: {
        availableQuantity: -qty,
        stockQuantity: -qty,
        reservedQuantity: qty,
      },
      $set: { updatedAt: now },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const current = await db.models.Inventory.findOne({ productId: params.productId, inventoryType: 'NON_SURAT' }).lean();
    return {
      ok: false,
      reason: `Insufficient Non-Surat available stock for allocation (available: ${Number(current?.availableQuantity || 0)}, requested: ${qty}).`,
      availableQuantity: Number(current?.availableQuantity || 0),
    };
  }

  const newAvailable = Number(Number(updated.availableQuantity || 0).toFixed(3));
  const previousAvailable = Number((newAvailable + qty).toFixed(3));
  const newReserved = Number(Number(updated.reservedQuantity || 0).toFixed(3));
  const previousReserved = Number(Math.max(0, newReserved - qty).toFixed(3));

  const prod = await db.models.Product.findOne({ id: params.productId }, { unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }).lean();
  const prevSnapshot = {
    ...updated,
    availableQuantity: previousAvailable,
    stockQuantity: previousAvailable,
    reservedQuantity: previousReserved,
  };
  const nextValState = computeNextNonSuratPoolValuation(prod || {}, prevSnapshot, newAvailable + newReserved);
  await db.models.Inventory.updateOne(
    { id: updated.id },
    { $set: { purchaseCost: nextValState.purchaseCost, valuation: nextValState.valuation } }
  );

  await recordDualInventoryTx(db, {
    productId: params.productId,
    inventoryType: 'NON_SURAT',
    movementType: 'stock_reserved',
    transactionType: 'STOCK_RESERVED',
    quantity: qty,
    quantityChanged: -qty,
    previousAvailableQuantity: previousAvailable,
    newAvailableQuantity: newAvailable,
    previousReservedQuantity: previousReserved,
    newReservedQuantity: newReserved,
    unitCost: Number(prod?.purchasePrice || 0),
    relatedRequestId: params.relatedRequestId,
    reason: params.reason,
    adminId: params.actorId || null,
    performedBy: params.performedBy,
    timestamp: now,
  });

  return {
    ok: true,
    previousAvailable,
    newAvailable,
    previousReserved,
    newReserved,
  };
}

/**
 * Releases reserved Non-Surat stock back to availableQuantity on rejection/cancellation/expiry.
 */
export async function releaseNonSuratReservationAtomic(
  db: MongoDatabase,
  params: {
    productId: string;
    quantity: number;
    relatedRequestId: string;
    reason: string;
    performedBy: string;
    actorId?: string | null;
    now?: string;
  }
) {
  const now = params.now || new Date().toISOString();
  const qty = Number(Math.max(0, params.quantity).toFixed(3));
  if (qty <= 0) return null;

  const updated = await db.models.Inventory.findOneAndUpdate(
    {
      productId: params.productId,
      inventoryType: 'NON_SURAT',
      reservedQuantity: { $gte: qty },
    },
    {
      $inc: {
        availableQuantity: qty,
        stockQuantity: qty,
        reservedQuantity: -qty,
      },
      $set: { updatedAt: now },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) return null;

  const newAvailable = Number(Number(updated.availableQuantity || 0).toFixed(3));
  const previousAvailable = Number(Math.max(0, newAvailable - qty).toFixed(3));
  const newReserved = Number(Number(updated.reservedQuantity || 0).toFixed(3));
  const previousReserved = Number((newReserved + qty).toFixed(3));

  const prod = await db.models.Product.findOne({ id: params.productId }, { unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }).lean();
  const prevReleaseSnapshot = {
    ...updated,
    availableQuantity: previousAvailable,
    stockQuantity: previousAvailable,
    reservedQuantity: previousReserved,
  };
  const nextRelValState = computeNextNonSuratPoolValuation(prod || {}, prevReleaseSnapshot, newAvailable + newReserved);
  await db.models.Inventory.updateOne(
    { id: updated.id },
    { $set: { purchaseCost: nextRelValState.purchaseCost, valuation: nextRelValState.valuation } }
  );

  await recordDualInventoryTx(db, {
    productId: params.productId,
    inventoryType: 'NON_SURAT',
    movementType: 'stock_released',
    transactionType: 'STOCK_RELEASED',
    quantity: qty,
    quantityChanged: qty,
    previousAvailableQuantity: previousAvailable,
    newAvailableQuantity: newAvailable,
    previousReservedQuantity: previousReserved,
    newReservedQuantity: newReserved,
    unitCost: Number(prod?.purchasePrice || 0),
    relatedRequestId: params.relatedRequestId,
    reason: params.reason,
    adminId: params.actorId || null,
    performedBy: params.performedBy,
    timestamp: now,
  });

  return updated;
}

/**
 * Converts a reserved NON_SURAT allocation into a final order deduction
 * when a Non-Surat request is confirmed into a real Order.
 */
export async function commitNonSuratReservationToOrderAtomic(
  db: MongoDatabase,
  params: {
    productId: string;
    quantity: number;
    relatedRequestId: string;
    relatedOrderId: string;
    reason: string;
    performedBy: string;
    actorId?: string | null;
    now?: string;
  }
) {
  const now = params.now || new Date().toISOString();
  const qty = Number(Math.max(0, params.quantity).toFixed(3));
  if (qty <= 0) return null;

  const updated = await db.models.Inventory.findOneAndUpdate(
    {
      productId: params.productId,
      inventoryType: 'NON_SURAT',
      reservedQuantity: { $gte: qty },
    },
    {
      $inc: { reservedQuantity: -qty },
      $set: { updatedAt: now },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) return null;

  const avail = Number(Number(updated.availableQuantity || 0).toFixed(3));
  const newReserved = Number(Number(updated.reservedQuantity || 0).toFixed(3));
  const previousReserved = Number((newReserved + qty).toFixed(3));
  const prod = await db.models.Product.findOne({ id: params.productId }, { unit: 1, weightLabel: 1, purchasePrice: 1, _id: 0 }).lean();
  const prevCommitSnapshot = {
    ...updated,
    reservedQuantity: previousReserved,
  };
  const nextCommitValState = computeNextNonSuratPoolValuation(prod || {}, prevCommitSnapshot, avail + newReserved);
  await db.models.Inventory.updateOne(
    { id: updated.id },
    { $set: { purchaseCost: nextCommitValState.purchaseCost, valuation: nextCommitValState.valuation } }
  );

  await recordDualInventoryTx(db, {
    productId: params.productId,
    inventoryType: 'NON_SURAT',
    movementType: 'order_deduct',
    transactionType: 'ORDER_DEDUCTION',
    quantity: qty,
    quantityChanged: -qty,
    previousAvailableQuantity: avail,
    newAvailableQuantity: avail,
    previousReservedQuantity: previousReserved,
    newReservedQuantity: newReserved,
    unitCost: Number(prod?.purchasePrice || 0),
    relatedOrderId: params.relatedOrderId,
    relatedRequestId: params.relatedRequestId,
    reason: params.reason,
    adminId: params.actorId || null,
    performedBy: params.performedBy,
    timestamp: now,
  });

  return updated;
}

/**
 * Admin adjustment specifically for the NON_SURAT pool. Never modifies SURAT stock.
 */
export async function adjustNonSuratStockAtomic(
  db: MongoDatabase,
  params: {
    productId: string;
    movementType: 'stock_in' | 'stock_out' | 'adjustment';
    quantity: number;
    reason: string;
    unitCost?: number;
    batchNumber?: string | null;
    expiryDate?: string | null;
    relatedOrderId?: string | null;
    performedBy: string;
    adminId: string;
    transactionType?: InventoryTxType;
  }
) {
  const now = new Date().toISOString();
  await ensureNonSuratInventoryRecord(db, params.productId);
  const current = await db.models.Inventory.findOne({ productId: params.productId, inventoryType: 'NON_SURAT' }).lean();
  const prod = await db.models.Product.findOne({ id: params.productId }).lean();
  if (!current || !prod) {
    throw new Error('Product or Non-Surat inventory record not found.');
  }

  const prevAvail = Number(current.availableQuantity ?? current.stockQuantity ?? 0);
  const prevReserved = Number(current.reservedQuantity ?? 0);
  const qty = Number(Math.max(0, params.quantity).toFixed(3));
  let nextAvail = prevAvail;
  let txType: InventoryTxType = params.transactionType || 'STOCK_ADJUSTMENT';
  let incomingQtyForVal: number | undefined;
  let incomingUnitCostForVal: number | undefined;

  if (params.movementType === 'stock_in') {
    const updated = await db.models.Inventory.findOneAndUpdate(
      { productId: params.productId, inventoryType: 'NON_SURAT' },
      {
        $inc: { availableQuantity: qty, stockQuantity: qty },
        $set: { updatedAt: now },
      },
      { returnDocument: 'after' }
    ).lean();
    nextAvail = Number(Number(updated?.availableQuantity ?? prevAvail + qty).toFixed(3));
    incomingQtyForVal = qty;
    incomingUnitCostForVal = params.unitCost ?? Number(prod.purchasePrice || 0);
    if (qty > 0) {
      await db.models.InventoryBatch.create({
        id: `batch_${crypto.randomUUID()}`,
        productId: params.productId,
        inventoryType: 'NON_SURAT',
        batchNumber: params.batchNumber || `NS-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`,
        quantity: qty,
        remainingQty: qty,
        purchaseCost: params.unitCost ?? Number(prod.purchasePrice || 0),
        expiryDate: params.expiryDate || null,
        notes: `[Non-Surat] ${params.reason}`,
        receivedAt: now,
      });
    }
  } else if (params.movementType === 'stock_out') {
    const deduct = Math.min(prevAvail, qty);
    const updated = await db.models.Inventory.findOneAndUpdate(
      { productId: params.productId, inventoryType: 'NON_SURAT', availableQuantity: { $gte: deduct } },
      { $inc: { availableQuantity: -deduct, stockQuantity: -deduct }, $set: { updatedAt: now } },
      { returnDocument: 'after' }
    ).lean();
    nextAvail = Number(Number(updated?.availableQuantity ?? Math.max(0, prevAvail - deduct)).toFixed(3));
    txType = params.transactionType || 'MANUAL_CORRECTION';
  } else {
    nextAvail = qty;
    txType = params.transactionType || 'MANUAL_CORRECTION';
    if (nextAvail > prevAvail && typeof params.unitCost === 'number') {
      incomingQtyForVal = nextAvail - prevAvail;
      incomingUnitCostForVal = params.unitCost;
    }
    await db.models.Inventory.updateOne(
      { productId: params.productId, inventoryType: 'NON_SURAT' },
      {
        $set: {
          availableQuantity: nextAvail,
          stockQuantity: nextAvail,
          updatedAt: now,
        },
      }
    );
  }

  const adjValState = computeNextNonSuratPoolValuation(prod, current, nextAvail + prevReserved, {
    incomingQuantity: incomingQtyForVal,
    incomingUnitCost: incomingUnitCostForVal,
  });
  await db.models.Inventory.updateOne(
    { productId: params.productId, inventoryType: 'NON_SURAT' },
    { $set: { purchaseCost: adjValState.purchaseCost, valuation: adjValState.valuation } }
  );

  const tx = await recordDualInventoryTx(db, {
    productId: params.productId,
    inventoryType: 'NON_SURAT',
    movementType: params.movementType,
    transactionType: txType,
    quantity: params.movementType === 'adjustment' ? Math.abs(nextAvail - prevAvail) : qty,
    quantityChanged: Number((nextAvail - prevAvail).toFixed(3)),
    previousAvailableQuantity: prevAvail,
    newAvailableQuantity: nextAvail,
    previousReservedQuantity: prevReserved,
    newReservedQuantity: prevReserved,
    unitCost: params.unitCost ?? Number(prod.purchasePrice || 0),
    batchNumber: params.batchNumber || null,
    relatedOrderId: params.relatedOrderId || null,
    reason: `[Non-Surat] ${params.reason}`,
    adminId: params.adminId,
    performedBy: params.performedBy,
    timestamp: now,
  });

  const minAlert = Number(current.minimumStockAlert ?? current.minStockAlert ?? 5);
  if (nextAvail <= minAlert) {
    await createAdminNotification(db, {
      type: nextAvail <= 0 ? 'non_surat_out_of_stock' : 'non_surat_low_stock',
      title: `Non-Surat ${nextAvail <= 0 ? 'Out of Stock' : 'Low Stock'}: ${prod.name}`,
      message: `Non-Surat available stock is ${nextAvail} ${prod.unit} (threshold: ${minAlert}).`,
      severity: nextAvail <= 0 ? 'critical' : 'warning',
      entityType: 'non_surat_inventory',
      entityId: params.productId,
    });
  }

  return {
    previousStock: prevAvail,
    updatedStock: nextAvail,
    reservedQuantity: prevReserved,
    transaction: tx,
  };
}

/**
 * Idempotently emits a single CustomerNotification (and email if emailService provided)
 * keyed on dedupeKey inside NonSuratOrderRequest.sentNotificationKeys so retries never duplicate.
 */
export async function emitNonSuratRequestNotification(
  db: MongoDatabase,
  params: {
    requestId: string;
    requestNumber: string;
    customerId: string;
    customerEmail: string;
    customerName: string;
    type: string;
    title: string;
    message: string;
    dedupeKey: string;
    sendEmail?: (record: any) => Promise<unknown>;
  }
) {
  const claimed = await db.models.NonSuratOrderRequest.findOneAndUpdate(
    {
      id: params.requestId,
      sentNotificationKeys: { $ne: params.dedupeKey },
    },
    {
      $addToSet: { sentNotificationKeys: params.dedupeKey },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!claimed) {
    return { skipped: true };
  }

  await createCustomerNotification(db, {
    customerId: params.customerId,
    type: params.type,
    title: params.title,
    message: params.message,
    relatedOrderId: params.requestNumber,
  });

  if (params.sendEmail) {
    try {
      await params.sendEmail(claimed);
    } catch {
      // Non-fatal notification transport
    }
  }

  return { skipped: false };
}

export async function updateNonSuratAvailabilitySettings(
  db: MongoDatabase,
  params: {
    productId: string;
    isEnabled?: boolean;
    availabilityMode?: AvailabilityMode;
    minimumStockAlert?: number;
    maximumOrderQuantity?: number | null;
    estimatedProcurementDays?: number;
    estimatedDeliveryDays?: number;
    adminNotes?: string;
  }
) {
  await ensureNonSuratInventoryRecord(db, params.productId);
  const now = new Date().toISOString();
  const updateSet: Record<string, unknown> = { updatedAt: now };
  if (typeof params.isEnabled === 'boolean') updateSet.isEnabled = params.isEnabled;
  if (params.availabilityMode) updateSet.availabilityMode = params.availabilityMode;
  if (typeof params.minimumStockAlert === 'number') {
    updateSet.minimumStockAlert = params.minimumStockAlert;
    updateSet.minStockAlert = params.minimumStockAlert;
  }
  if (params.maximumOrderQuantity !== undefined) {
    updateSet.maximumOrderQuantity = params.maximumOrderQuantity;
  }
  if (typeof params.estimatedProcurementDays === 'number') {
    updateSet.estimatedProcurementDays = Math.max(0, Math.round(params.estimatedProcurementDays));
  }
  if (typeof params.estimatedDeliveryDays === 'number') {
    updateSet.estimatedDeliveryDays = Math.max(1, Math.round(params.estimatedDeliveryDays));
  }
  if (typeof params.adminNotes === 'string') {
    updateSet.adminNotes = params.adminNotes.trim();
  }

  return db.models.Inventory.findOneAndUpdate(
    { productId: params.productId, inventoryType: 'NON_SURAT' },
    { $set: updateSet },
    { returnDocument: 'after' }
  ).lean();
}
