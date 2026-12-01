import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  buildCourierTrackingUrl,
  formatPurchaseTrackingStatusLabel,
  PURCHASE_TRACKING_STATUSES,
  type PurchaseTrackingInfo,
  type PurchaseTrackingStatus,
  type PurchaseTrackingUpdate,
  resolveCourierMeta,
  sanitizeHttpUrl,
} from '../../shared/courierTracking.ts';
import type { MongoDatabase } from '../db/mongo.ts';
import { logAudit } from '../middleware/security.ts';

export const optionalPurchaseTrackingSchema = z
  .object({
    courierPartner: z.string().trim().max(100).optional().default(''),
    trackingNumber: z.string().trim().max(100).optional().default(''),
    trackingUrl: z.string().trim().max(500).optional().default(''),
    currentStatus: z.enum(PURCHASE_TRACKING_STATUSES).optional(),
    currentLocation: z.string().trim().max(160).optional().default(''),
    estimatedDeliveryDate: z.string().trim().max(40).optional().default(''),
    remarks: z.string().trim().max(500).optional().default(''),
  })
  .superRefine((val, ctx) => {
    const hasCourier = Boolean(val.courierPartner.trim());
    const hasTracking = Boolean(val.trackingNumber.trim());
    if (hasCourier && !hasTracking) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trackingNumber'],
        message: 'Tracking ID is required when a courier is selected.',
      });
    }
    if (hasTracking && !hasCourier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['courierPartner'],
        message: 'Please select the respected courier for the tracking ID.',
      });
    }
    if (hasTracking && val.trackingNumber.trim().length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['trackingNumber'],
        message: 'Tracking ID must be at least 3 characters.',
      });
    }
  });

export const upsertPurchaseTrackingSchema = z.object({
  courierPartner: z.string().trim().min(2, 'Please select the respected courier').max(100),
  trackingNumber: z.string().trim().min(3, 'Tracking / AWB ID must be at least 3 characters').max(100),
  trackingUrl: z.string().trim().max(500).optional().default(''),
  currentStatus: z.enum(PURCHASE_TRACKING_STATUSES).optional().default('dispatched'),
  currentLocation: z.string().trim().max(160).optional().default(''),
  estimatedDeliveryDate: z.string().trim().max(40).optional().default(''),
  remarks: z.string().trim().max(500).optional().default(''),
});

export const addPurchaseTrackingUpdateSchema = z.object({
  status: z.enum(PURCHASE_TRACKING_STATUSES),
  location: z.string().trim().max(160).optional().default(''),
  remarks: z.string().trim().max(500).optional().default(''),
  estimatedDeliveryDate: z.string().trim().max(40).optional(),
});

export type UpsertPurchaseTrackingInput = z.infer<typeof upsertPurchaseTrackingSchema>;
export type AddPurchaseTrackingUpdateInput = z.infer<typeof addPurchaseTrackingUpdateSchema>;

export function buildNextPurchaseTrackingState(
  existingRaw: unknown,
  input: UpsertPurchaseTrackingInput,
  actorLabel: string,
  nowIso = new Date().toISOString()
): PurchaseTrackingInfo {
  const prev = (existingRaw && typeof existingRaw === 'object' ? existingRaw : null) as Partial<PurchaseTrackingInfo> | null;
  const courierPartner = input.courierPartner.trim();
  const trackingNumber = input.trackingNumber.trim();
  const meta = resolveCourierMeta(courierPartner);
  const courierCode = meta?.code || 'custom';

  const customOrPrevUrl = input.trackingUrl?.trim() ? sanitizeHttpUrl(input.trackingUrl) : '';
  const trackingUrl = buildCourierTrackingUrl(courierPartner, trackingNumber, customOrPrevUrl);

  const nextStatus: PurchaseTrackingStatus = input.currentStatus || prev?.currentStatus || 'dispatched';
  const currentLocation = input.currentLocation?.trim() || prev?.currentLocation || '';
  const estimatedDeliveryDate =
    input.estimatedDeliveryDate !== undefined
      ? input.estimatedDeliveryDate.trim()
      : String(prev?.estimatedDeliveryDate || '');

  const existingUpdates: PurchaseTrackingUpdate[] = Array.isArray(prev?.updates) ? prev!.updates : [];
  const defaultRemark =
    existingUpdates.length === 0
      ? `Shipment tracking registered with ${courierPartner} (ID: ${trackingNumber}).`
      : prev?.trackingNumber !== trackingNumber || prev?.courierPartner !== courierPartner
        ? `Courier / Tracking ID updated to ${courierPartner} (${trackingNumber}).`
        : `Status updated to ${formatPurchaseTrackingStatusLabel(nextStatus)}.`;

  const nextEntry: PurchaseTrackingUpdate = {
    id: `trk_${crypto.randomUUID()}`,
    status: nextStatus,
    location: currentLocation,
    remarks: input.remarks?.trim() || defaultRemark,
    timestamp: nowIso,
    updatedBy: actorLabel || 'Admin',
  };

  return {
    courierCode,
    courierPartner,
    trackingNumber,
    trackingUrl,
    currentStatus: nextStatus,
    currentLocation,
    estimatedDeliveryDate,
    dispatchedAt: prev?.dispatchedAt || (nextStatus !== 'awaiting_dispatch' ? nowIso : null),
    deliveredAt:
      nextStatus === 'delivered'
        ? prev?.deliveredAt || nowIso
        : nextStatus === 'returned'
          ? prev?.deliveredAt || null
          : null,
    lastUpdatedBy: actorLabel || 'Admin',
    lastUpdatedAt: nowIso,
    updates: [nextEntry, ...existingUpdates].slice(0, 50),
  };
}

export function appendPurchaseTrackingMilestone(
  existingRaw: unknown,
  input: AddPurchaseTrackingUpdateInput,
  actorLabel: string,
  nowIso = new Date().toISOString()
): PurchaseTrackingInfo | null {
  const prev = (existingRaw && typeof existingRaw === 'object' ? existingRaw : null) as PurchaseTrackingInfo | null;
  if (!prev || !prev.trackingNumber || !prev.courierPartner) {
    return null;
  }

  const nextLocation = input.location?.trim() || prev.currentLocation || '';
  const nextEta =
    input.estimatedDeliveryDate !== undefined ? input.estimatedDeliveryDate.trim() : prev.estimatedDeliveryDate || '';

  const entry: PurchaseTrackingUpdate = {
    id: `trk_${crypto.randomUUID()}`,
    status: input.status,
    location: nextLocation,
    remarks:
      input.remarks?.trim() ||
      `Tracking status updated to ${formatPurchaseTrackingStatusLabel(input.status)}${nextLocation ? ` (${nextLocation})` : ''}.`,
    timestamp: nowIso,
    updatedBy: actorLabel || 'Admin',
  };

  return {
    ...prev,
    currentStatus: input.status,
    currentLocation: nextLocation,
    estimatedDeliveryDate: nextEta,
    dispatchedAt: prev.dispatchedAt || (input.status !== 'awaiting_dispatch' ? nowIso : null),
    deliveredAt: input.status === 'delivered' ? prev.deliveredAt || nowIso : prev.deliveredAt || null,
    lastUpdatedBy: actorLabel || 'Admin',
    lastUpdatedAt: nowIso,
    updates: [entry, ...(Array.isArray(prev.updates) ? prev.updates : [])].slice(0, 50),
  };
}

export interface TrackingEntityAdapter {
  entityType: 'purchase' | 'procurement';
  auditAction: string;
  findById: (idOrNumber: string) => Promise<{ id: string; refNumber: string; tracking?: unknown } | null>;
  saveTracking: (id: string, tracking: PurchaseTrackingInfo, nowIso: string) => Promise<void>;
}

export async function handleUpsertEntityTracking(
  db: MongoDatabase,
  req: Request,
  res: Response,
  adapter: TrackingEntityAdapter
): Promise<void> {
  const existing = await adapter.findById(String(req.params.id));
  if (!existing) {
    res.status(404).json({ error: `${adapter.entityType === 'purchase' ? 'Purchase order' : 'Procurement record'} not found.` });
    return;
  }

  const parsed = upsertPurchaseTrackingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid tracking payload.' });
    return;
  }

  const now = new Date().toISOString();
  const actorLabel = req.user?.name || req.user?.email || 'Admin';
  const nextTracking = buildNextPurchaseTrackingState(existing.tracking, parsed.data, actorLabel, now);

  await adapter.saveTracking(existing.id, nextTracking, now);

  await logAudit(db, {
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: adapter.auditAction,
    entityType: adapter.entityType,
    entityId: existing.refNumber,
    details: {
      courierPartner: nextTracking.courierPartner,
      trackingNumber: nextTracking.trackingNumber,
      currentStatus: nextTracking.currentStatus,
      currentLocation: nextTracking.currentLocation,
    },
    ipAddress: req.ip || '',
  });

  res.json({
    message: `Tracking saved for #${existing.refNumber} (${nextTracking.courierPartner}: ${nextTracking.trackingNumber}).`,
    tracking: nextTracking,
    id: existing.id,
  });
}

export async function handleAppendEntityTrackingUpdate(
  db: MongoDatabase,
  req: Request,
  res: Response,
  adapter: TrackingEntityAdapter
): Promise<void> {
  const existing = await adapter.findById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: `${adapter.entityType === 'purchase' ? 'Purchase order' : 'Procurement record'} not found.` });
    return;
  }

  const parsed = addPurchaseTrackingUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid tracking update payload.' });
    return;
  }

  const now = new Date().toISOString();
  const actorLabel = req.user?.name || req.user?.email || 'Admin';
  const nextTracking = appendPurchaseTrackingMilestone(existing.tracking, parsed.data, actorLabel, now);
  if (!nextTracking) {
    res.status(400).json({
      error: 'Please select a courier and enter the Tracking ID before posting status updates.',
    });
    return;
  }

  await adapter.saveTracking(existing.id, nextTracking, now);

  await logAudit(db, {
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: `${adapter.auditAction}_milestone`,
    entityType: adapter.entityType,
    entityId: existing.refNumber,
    details: {
      courierPartner: nextTracking.courierPartner,
      trackingNumber: nextTracking.trackingNumber,
      status: nextTracking.currentStatus,
      location: nextTracking.currentLocation,
    },
    ipAddress: req.ip || '',
  });

  res.json({
    message: `Tracking update recorded for #${existing.refNumber} (${formatPurchaseTrackingStatusLabel(nextTracking.currentStatus)}).`,
    tracking: nextTracking,
    id: existing.id,
  });
}
