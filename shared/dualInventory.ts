export const INVENTORY_TYPES = ['SURAT', 'NON_SURAT'] as const;
export type InventoryType = (typeof INVENTORY_TYPES)[number];

export const AVAILABILITY_MODES = ['READY_STOCK', 'ON_DEMAND', 'UNAVAILABLE'] as const;
export type AvailabilityMode = (typeof AVAILABILITY_MODES)[number];

export const NON_SURAT_REQUEST_STATUSES = [
  'PENDING_ADMIN_REVIEW',
  'UNDER_REVIEW',
  'PROCUREMENT_REQUIRED',
  'STOCK_ALLOCATED',
  'AWAITING_CUSTOMER_CONFIRMATION',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type NonSuratRequestStatus = (typeof NON_SURAT_REQUEST_STATUSES)[number];

export const PROCUREMENT_STATUSES = [
  'DRAFT',
  'PENDING',
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
] as const;
export type ProcurementStatus = (typeof PROCUREMENT_STATUSES)[number];

export const INVENTORY_TX_TYPES = [
  'INITIAL_STOCK',
  'PURCHASE_RECEIVED',
  'STOCK_ADJUSTMENT',
  'STOCK_RESERVED',
  'STOCK_RELEASED',
  'ORDER_DEDUCTION',
  'ORDER_CANCELLATION',
  'RETURN_RECEIVED',
  'MANUAL_CORRECTION',
] as const;
export type InventoryTxType = (typeof INVENTORY_TX_TYPES)[number];

export const ALLOWED_REQUEST_TRANSITIONS: Record<NonSuratRequestStatus, readonly NonSuratRequestStatus[]> = {
  PENDING_ADMIN_REVIEW: ['UNDER_REVIEW', 'PROCUREMENT_REQUIRED', 'STOCK_ALLOCATED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  UNDER_REVIEW: ['PROCUREMENT_REQUIRED', 'STOCK_ALLOCATED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  PROCUREMENT_REQUIRED: ['STOCK_ALLOCATED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  STOCK_ALLOCATED: ['AWAITING_CUSTOMER_CONFIRMATION', 'CONFIRMED', 'CANCELLED', 'REJECTED', 'EXPIRED'],
  AWAITING_CUSTOMER_CONFIRMATION: ['CONFIRMED', 'CANCELLED', 'REJECTED', 'EXPIRED'],
  CONFIRMED: ['PROCESSING', 'DISPATCHED', 'CANCELLED'],
  PROCESSING: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export function canTransitionNonSuratRequest(
  from: NonSuratRequestStatus,
  to: NonSuratRequestStatus
): boolean {
  const allowed = ALLOWED_REQUEST_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function isTerminalRequestStatus(status: string): boolean {
  return ['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(status);
}

export function normalizeAvailabilityMode(raw: unknown, fallback: AvailabilityMode = 'ON_DEMAND'): AvailabilityMode {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (s === 'READY_STOCK' || s === 'ON_DEMAND' || s === 'UNAVAILABLE') {
    return s;
  }
  return fallback;
}

export function normalizeInventoryType(raw: unknown, fallback: InventoryType = 'SURAT'): InventoryType {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (s === 'NON_SURAT' || s === 'NON-SURAT') return 'NON_SURAT';
  if (s === 'SURAT') return 'SURAT';
  return fallback;
}

export function formatRequestStatusLabel(status: string): string {
  return String(status || '')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
