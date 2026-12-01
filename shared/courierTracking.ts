export interface CourierPartnerMeta {
  code: string;
  name: string;
  trackingUrlTemplate: string;
  placeholder: string;
}

export const PURCHASE_COURIER_PARTNERS: readonly CourierPartnerMeta[] = [
  {
    code: 'delhivery',
    name: 'Delhivery',
    trackingUrlTemplate: 'https://www.delhivery.com/track-v2/package/{trackingNumber}',
    placeholder: 'e.g. 1490823419283',
  },
  {
    code: 'bluedart',
    name: 'Blue Dart',
    trackingUrlTemplate: 'https://www.bluedart.com/tracking?trackFor=0&trackNo={trackingNumber}',
    placeholder: 'e.g. 76891234011',
  },
  {
    code: 'dtdc',
    name: 'DTDC',
    trackingUrlTemplate: 'https://www.dtdc.in/tracking.asp?strCnno={trackingNumber}',
    placeholder: 'e.g. D78945612',
  },
  {
    code: 'indiapost',
    name: 'India Post',
    trackingUrlTemplate: 'https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx',
    placeholder: 'e.g. EE123456789IN',
  },
  {
    code: 'xpressbees',
    name: 'XpressBees',
    trackingUrlTemplate: 'https://www.xpressbees.com/shipment/tracking?awb={trackingNumber}',
    placeholder: 'e.g. XB1234567890',
  },
  {
    code: 'ekart',
    name: 'Ekart',
    trackingUrlTemplate: 'https://ekartlogistics.com/ekartlogistics-web/shipmenttrack/{trackingNumber}',
    placeholder: 'e.g. FMPP1234567890',
  },
  {
    code: 'ecom_express',
    name: 'Ecom Express',
    trackingUrlTemplate: 'https://ecomexpress.in/tracking/?awb_field={trackingNumber}',
    placeholder: 'e.g. 123456789012',
  },
  {
    code: 'shadowfax',
    name: 'Shadowfax',
    trackingUrlTemplate: 'https://tracker.shadowfax.in/#/track/{trackingNumber}',
    placeholder: 'e.g. SF1234567890',
  },
  {
    code: 'trackon',
    name: 'Trackon',
    trackingUrlTemplate: 'https://www.trackon.in/courier-tracking',
    placeholder: 'e.g. 500123456789',
  },
  {
    code: 'professional',
    name: 'The Professional Couriers',
    trackingUrlTemplate: 'https://www.tpcindia.com/',
    placeholder: 'e.g. TPC12345678',
  },
  {
    code: 'safexpress',
    name: 'Safexpress',
    trackingUrlTemplate: 'https://www.safexpress.com/',
    placeholder: 'e.g. 400123456789',
  },
  {
    code: 'tci_express',
    name: 'TCI Express',
    trackingUrlTemplate: 'https://www.tciexpress.in/',
    placeholder: 'e.g. 9876543210',
  },
  {
    code: 'vrl',
    name: 'VRL Logistics',
    trackingUrlTemplate: 'https://www.vrllogistics.com/',
    placeholder: 'e.g. LR-1234567',
  },
  {
    code: 'local_transport',
    name: 'Local Mandi / Direct Transport',
    trackingUrlTemplate: '',
    placeholder: 'e.g. GJ-05-LR-4410',
  },
  {
    code: 'other',
    name: 'Other',
    trackingUrlTemplate: '',
    placeholder: 'Enter courier AWB / LR number',
  },
] as const;

export const PURCHASE_TRACKING_STATUSES = [
  'awaiting_dispatch',
  'dispatched',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'delayed',
  'returned',
] as const;

export type PurchaseTrackingStatus = (typeof PURCHASE_TRACKING_STATUSES)[number];

export const PURCHASE_TRACKING_STATUS_LABELS: Record<PurchaseTrackingStatus, string> = {
  awaiting_dispatch: 'Awaiting Dispatch',
  dispatched: 'Dispatched',
  in_transit: 'In Transit',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  delayed: 'Delayed',
  returned: 'Returned',
};

export interface PurchaseTrackingUpdate {
  id: string;
  status: PurchaseTrackingStatus;
  location: string;
  remarks: string;
  timestamp: string;
  updatedBy: string;
}

export interface PurchaseTrackingInfo {
  courierCode: string;
  courierPartner: string;
  trackingNumber: string;
  trackingUrl: string;
  currentStatus: PurchaseTrackingStatus;
  currentLocation: string;
  estimatedDeliveryDate: string;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  lastUpdatedBy: string;
  lastUpdatedAt: string;
  updates: PurchaseTrackingUpdate[];
}

export function resolveCourierMeta(courierInput: string): CourierPartnerMeta | null {
  const normalized = String(courierInput || '').trim().toLowerCase();
  if (!normalized) return null;
  return (
    PURCHASE_COURIER_PARTNERS.find(
      c => c.code.toLowerCase() === normalized || c.name.toLowerCase() === normalized
    ) || null
  );
}

export function sanitizeHttpUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function buildCourierTrackingUrl(
  courierPartner: string,
  trackingNumber: string,
  customUrl?: string | null
): string {
  const safeCustom = sanitizeHttpUrl(customUrl);
  if (safeCustom) return safeCustom;

  const meta = resolveCourierMeta(courierPartner);
  const cleanId = String(trackingNumber || '').trim();
  if (!meta || !meta.trackingUrlTemplate || !cleanId) {
    return '';
  }
  return meta.trackingUrlTemplate.replace('{trackingNumber}', encodeURIComponent(cleanId));
}

export function formatPurchaseTrackingStatusLabel(status?: string | null): string {
  const key = String(status || '').trim() as PurchaseTrackingStatus;
  return PURCHASE_TRACKING_STATUS_LABELS[key] || String(status || 'Pending').replace(/_/g, ' ');
}
