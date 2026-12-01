import { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  MapPin,
  PackageCheck,
  Truck,
} from 'lucide-react';
import {
  buildCourierTrackingUrl,
  formatPurchaseTrackingStatusLabel,
  PURCHASE_COURIER_PARTNERS,
  PURCHASE_TRACKING_STATUSES,
  type PurchaseTrackingInfo,
  type PurchaseTrackingStatus,
  resolveCourierMeta,
} from '../../../shared/courierTracking';
import { apiRequest, ApiError } from '../../services/api';
import { AdminModal } from './AdminUI';

export interface TrackingModalTarget {
  id: string;
  refNumber: string;
  subtitle?: string;
  endpointBase: 'purchases' | 'procurement';
  defaultStatus?: PurchaseTrackingStatus;
  tracking?: PurchaseTrackingInfo | null;
}

function getTrackingToneClasses(status?: string): string {
  switch (status) {
    case 'delivered':
      return 'bg-[#E7F3EE] text-[#183D32] border-[#B7DEC9]';
    case 'dispatched':
    case 'in_transit':
    case 'out_for_delivery':
      return 'bg-[#EEF4FF] text-[#285094] border-[#C5D8FA]';
    case 'delayed':
    case 'returned':
      return 'bg-[#FCECEB] text-[#B34338] border-[#F2C3BE]';
    default:
      return 'bg-[#FAF3E3] text-[#8F6C2B] border-[#E7D8B6]';
  }
}

export function CopyTrackingButton({ trackingNumber }: { trackingNumber: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(trackingNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted browser contexts
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="Copy Tracking ID"
      aria-label={`Copy tracking ID ${trackingNumber}`}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F8F6F0] hover:bg-[#E9E4D9] border border-[#E2DDD2] text-[10px] text-[#4A4E47] cursor-pointer"
    >
      {copied ? (
        <Check className="w-2.5 h-2.5 text-[#183D32]" aria-hidden="true" />
      ) : (
        <Copy className="w-2.5 h-2.5" aria-hidden="true" />
      )}
    </button>
  );
}

export function PurchaseTrackingTableCell({
  tracking,
  refNumber,
  onOpenTrackingModal,
}: {
  tracking?: PurchaseTrackingInfo | null;
  refNumber: string;
  onOpenTrackingModal: () => void;
}) {
  if (!tracking?.trackingNumber) {
    return (
      <div className="space-y-1">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FAF3E3] text-[#8F6C2B] border border-[#E7D8B6]">
          <Clock className="w-2.5 h-2.5" aria-hidden="true" />
          <span>Tracking Pending</span>
        </span>
        <div>
          <button
            type="button"
            onClick={onOpenTrackingModal}
            aria-label={`Add tracking ID for ${refNumber}`}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[10px] font-semibold cursor-pointer"
          >
            <Truck className="w-3 h-3 text-[#C8A96B]" aria-hidden="true" />
            <span>+ Add Tracking ID</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1 min-w-[165px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold text-[#183D32] text-[11px]">{tracking.courierPartner}</span>
        <span
          className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${getTrackingToneClasses(
            tracking.currentStatus
          )}`}
        >
          {formatPurchaseTrackingStatusLabel(tracking.currentStatus)}
        </span>
      </div>
      <div className="flex items-center gap-1">
        <span className="font-mono text-[11px] text-[#252923] font-medium">
          {tracking.trackingNumber}
        </span>
        <CopyTrackingButton trackingNumber={tracking.trackingNumber} />
      </div>
      {tracking.currentLocation && (
        <div className="flex items-center gap-1 text-[10px] text-[#5C6058] truncate max-w-[190px]" title={tracking.currentLocation}>
          <MapPin className="w-2.5 h-2.5 shrink-0 text-[#8F6C2B]" aria-hidden="true" />
          <span className="truncate">{tracking.currentLocation}</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={onOpenTrackingModal}
          aria-label={`Update tracking for ${refNumber}`}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E7F3EE] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#B7DEC9] text-[10px] font-semibold cursor-pointer transition-colors"
        >
          <Truck className="w-2.5 h-2.5" aria-hidden="true" />
          <span>Update</span>
        </button>
        {tracking.trackingUrl && (
          <a
            href={tracking.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#F8F6F0] hover:bg-[#E9E4D9] text-[#245746] border border-[#D8D1C3] text-[10px] font-semibold"
          >
            <span>Track Live</span>
            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}

export function PurchaseTrackingTimelineCard({
  tracking,
  onOpenTrackingModal,
}: {
  tracking?: PurchaseTrackingInfo | null;
  onOpenTrackingModal: () => void;
}) {
  return (
    <div className="p-3.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Truck className="w-4 h-4 text-[#183D32]" aria-hidden="true" />
          <span className="font-semibold text-sm text-[#183D32]">Courier &amp; Shipment Tracking</span>
        </div>
        <div className="flex items-center gap-2">
          {tracking?.trackingUrl && (
            <a
              href={tracking.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFECE4] border border-[#D8D1C3] text-[#183D32] font-semibold text-[11px]"
            >
              <span>Track on {tracking.courierPartner}</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            onClick={onOpenTrackingModal}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold text-[11px] cursor-pointer"
          >
            <Truck className="w-3 h-3 text-[#C8A96B]" aria-hidden="true" />
            <span>{tracking?.trackingNumber ? 'Update Tracking' : 'Add Tracking ID'}</span>
          </button>
        </div>
      </div>

      {!tracking?.trackingNumber ? (
        <div className="text-xs text-[#8F6C2B] bg-[#FAF3E3] border border-[#E7D8B6] rounded-lg px-3 py-2">
          No courier or tracking ID entered yet. Click <strong>Add Tracking ID</strong> to select the respected courier and enter the AWB / LR tracking ID.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs bg-white p-2.5 rounded-lg border border-[#E2DDD2]">
            <div>
              <div className="text-[10px] uppercase text-[#5C6058]">Courier</div>
              <div className="font-semibold text-[#183D32] mt-0.5">{tracking.courierPartner}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#5C6058]">Tracking ID</div>
              <div className="flex items-center gap-1 mt-0.5">
                <span className="font-mono font-semibold text-[#252923]">{tracking.trackingNumber}</span>
                <CopyTrackingButton trackingNumber={tracking.trackingNumber} />
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#5C6058]">Current Status</div>
              <div className="mt-0.5">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getTrackingToneClasses(
                    tracking.currentStatus
                  )}`}
                >
                  {formatPurchaseTrackingStatusLabel(tracking.currentStatus)}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#5C6058]">Location / ETA</div>
              <div className="font-medium text-[#252923] mt-0.5 truncate" title={tracking.currentLocation || tracking.estimatedDeliveryDate || '—'}>
                {tracking.currentLocation || (tracking.estimatedDeliveryDate ? `ETA ${tracking.estimatedDeliveryDate}` : '—')}
              </div>
            </div>
          </div>

          {Array.isArray(tracking.updates) && tracking.updates.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#5C6058] uppercase tracking-wide">
                Tracking Updates ({tracking.updates.length})
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {tracking.updates.map((upd, idx) => (
                  <div
                    key={upd.id || `${upd.timestamp}-${idx}`}
                    className="flex items-start justify-between gap-3 bg-white border border-[#E9E4D9] rounded-lg px-2.5 py-2 text-[11px]"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${getTrackingToneClasses(
                            upd.status
                          )}`}
                        >
                          {formatPurchaseTrackingStatusLabel(upd.status)}
                        </span>
                        {upd.location && (
                          <span className="font-semibold text-[#183D32]">{upd.location}</span>
                        )}
                      </div>
                      {upd.remarks && <div className="text-[#4A4E47]">{upd.remarks}</div>}
                      <div className="text-[10px] text-[#888B83]">Updated by {upd.updatedBy}</div>
                    </div>
                    <div className="text-[10px] text-[#5C6058] whitespace-nowrap shrink-0">
                      {new Date(upd.timestamp).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function PurchaseTrackingModal({
  target,
  onClose,
  onSaved,
  onError,
}: {
  target: TrackingModalTarget | null;
  onClose: () => void;
  onSaved: (message: string, updatedTracking: PurchaseTrackingInfo) => void;
  onError?: (message: string) => void;
}) {
  const [selectedCourier, setSelectedCourier] = useState('Delhivery');
  const [customCourier, setCustomCourier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [currentStatus, setCurrentStatus] = useState<PurchaseTrackingStatus>('dispatched');
  const [currentLocation, setCurrentLocation] = useState('');
  const [estimatedDeliveryDate, setEstimatedDeliveryDate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!target) return;
    setFormError('');
    const tr = target.tracking;
    if (tr?.courierPartner) {
      const matched = resolveCourierMeta(tr.courierPartner);
      if (matched && matched.code !== 'other') {
        setSelectedCourier(matched.name);
        setCustomCourier('');
      } else {
        setSelectedCourier('Other');
        setCustomCourier(tr.courierPartner);
      }
      setTrackingNumber(tr.trackingNumber || '');
      const autoUrl = buildCourierTrackingUrl(tr.courierPartner, tr.trackingNumber);
      setCustomUrl(tr.trackingUrl && tr.trackingUrl !== autoUrl ? tr.trackingUrl : '');
      setCurrentStatus(tr.currentStatus || target.defaultStatus || 'dispatched');
      setCurrentLocation(tr.currentLocation || '');
      setEstimatedDeliveryDate(tr.estimatedDeliveryDate ? tr.estimatedDeliveryDate.slice(0, 10) : '');
    } else {
      setSelectedCourier('Delhivery');
      setCustomCourier('');
      setTrackingNumber('');
      setCustomUrl('');
      setCurrentStatus(target.defaultStatus || 'dispatched');
      setCurrentLocation('');
      setEstimatedDeliveryDate('');
    }
    setRemarks('');
  }, [target]);

  const effectiveCourier =
    selectedCourier === 'Other' ? customCourier.trim() : selectedCourier;
  const previewCourierMeta = resolveCourierMeta(effectiveCourier);
  const previewUrl = buildCourierTrackingUrl(
    effectiveCourier,
    trackingNumber.trim(),
    customUrl.trim()
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setFormError('');

    if (!effectiveCourier || effectiveCourier.length < 2) {
      setFormError('Please select the respected courier or enter a valid courier name.');
      return;
    }
    if (!trackingNumber.trim() || trackingNumber.trim().length < 3) {
      setFormError('Please enter a valid Tracking / AWB ID (minimum 3 characters).');
      return;
    }

    setSaving(true);
    try {
      const endpoint = `/api/admin/${target.endpointBase}/${encodeURIComponent(target.id)}/tracking`;
      const res = await apiRequest<{ message: string; tracking: PurchaseTrackingInfo }>(
        endpoint,
        {
          method: 'PUT',
          body: {
            courierPartner: effectiveCourier,
            trackingNumber: trackingNumber.trim(),
            trackingUrl: customUrl.trim(),
            currentStatus,
            currentLocation: currentLocation.trim(),
            estimatedDeliveryDate: estimatedDeliveryDate.trim(),
            remarks: remarks.trim(),
          },
        }
      );
      onSaved(res.message, res.tracking);
      onClose();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : 'Unable to save purchase tracking details.';
      setFormError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      open={Boolean(target)}
      onClose={onClose}
      title={target ? `Courier & Tracking — #${target.refNumber}` : 'Courier & Tracking'}
      subtitle={
        target?.subtitle ||
        'Select the respected courier, enter the tracking ID, and record live shipment tracking updates.'
      }
      maxWidth="max-w-2xl"
    >
      {target && (
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {formError && (
            <div className="p-3 rounded-xl bg-[#FCECEB] border border-[#F2C3BE] text-[#B34338] font-medium">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pt-courier" className="block font-semibold text-[#183D32] mb-1">
                Respected Courier *
              </label>
              <select
                id="pt-courier"
                required
                value={selectedCourier}
                onChange={e => setSelectedCourier(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              >
                {PURCHASE_COURIER_PARTNERS.map(c => (
                  <option key={c.code} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {selectedCourier === 'Other' ? (
              <div>
                <label htmlFor="pt-custom-courier" className="block font-semibold text-[#183D32] mb-1">
                  Courier / Transporter Name *
                </label>
                <input
                  id="pt-custom-courier"
                  type="text"
                  required
                  value={customCourier}
                  onChange={e => setCustomCourier(e.target.value)}
                  placeholder="Enter courier or logistics name"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="pt-status" className="block font-semibold text-[#183D32] mb-1">
                  Tracking Status *
                </label>
                <select
                  id="pt-status"
                  value={currentStatus}
                  onChange={e => setCurrentStatus(e.target.value as PurchaseTrackingStatus)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                >
                  {PURCHASE_TRACKING_STATUSES.map(st => (
                    <option key={st} value={st}>
                      {formatPurchaseTrackingStatusLabel(st)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pt-tracking-id" className="block font-semibold text-[#183D32] mb-1">
                Tracking / AWB / LR ID *
              </label>
              <input
                id="pt-tracking-id"
                type="text"
                required
                value={trackingNumber}
                onChange={e => setTrackingNumber(e.target.value)}
                placeholder={previewCourierMeta?.placeholder || 'Enter tracking ID'}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923] font-mono font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32]"
              />
            </div>

            {selectedCourier === 'Other' ? (
              <div>
                <label htmlFor="pt-status-alt" className="block font-semibold text-[#183D32] mb-1">
                  Tracking Status *
                </label>
                <select
                  id="pt-status-alt"
                  value={currentStatus}
                  onChange={e => setCurrentStatus(e.target.value as PurchaseTrackingStatus)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                >
                  {PURCHASE_TRACKING_STATUSES.map(st => (
                    <option key={st} value={st}>
                      {formatPurchaseTrackingStatusLabel(st)}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="pt-eta" className="block font-semibold text-[#183D32] mb-1">
                  Estimated Delivery Date
                </label>
                <input
                  id="pt-eta"
                  type="date"
                  value={estimatedDeliveryDate}
                  onChange={e => setEstimatedDeliveryDate(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pt-location" className="block font-semibold text-[#183D32] mb-1">
                Current Hub / Location
              </label>
              <input
                id="pt-location"
                type="text"
                value={currentLocation}
                onChange={e => setCurrentLocation(e.target.value)}
                placeholder="e.g. Jammu Dispatch Hub, Surat Transit..."
                className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
              />
            </div>
            <div>
              <label htmlFor="pt-url" className="block font-semibold text-[#183D32] mb-1">
                Custom Courier Tracking Link (Optional)
              </label>
              <input
                id="pt-url"
                type="url"
                value={customUrl}
                onChange={e => setCustomUrl(e.target.value)}
                placeholder={previewUrl || 'https://... (auto-generated for supported couriers)'}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="pt-remarks" className="block font-semibold text-[#183D32] mb-1">
              Tracking Update Note (Optional)
            </label>
            <input
              id="pt-remarks"
              type="text"
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              placeholder="e.g. Dispatched from vendor via air cargo, expected arrival tomorrow..."
              className="w-full px-3 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#D8D1C3] text-[#252923]"
            />
          </div>

          {previewUrl && (
            <div className="p-2.5 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#183D32]">
              <span className="truncate max-w-[420px]">
                <strong>Courier Portal URL:</strong> {previewUrl}
              </span>
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline shrink-0"
              >
                <span>Open Courier Link</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          )}

          {Array.isArray(target.tracking?.updates) && target.tracking.updates.length > 0 && (
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#183D32]">
                <PackageCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Previous Tracking Updates ({target.tracking.updates.length})</span>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {target.tracking.updates.map((u, idx) => (
                  <div
                    key={u.id || `${u.timestamp}-${idx}`}
                    className="bg-white rounded-lg border border-[#E2DDD2] px-2.5 py-1.5 flex items-start justify-between gap-2 text-[11px]"
                  >
                    <div>
                      <span className="font-semibold text-[#183D32]">
                        {formatPurchaseTrackingStatusLabel(u.status)}
                      </span>
                      {u.location && <span className="text-[#5C6058]"> • {u.location}</span>}
                      {u.remarks && <div className="text-[#4A4E47]">{u.remarks}</div>}
                    </div>
                    <span className="text-[10px] text-[#888B83] whitespace-nowrap shrink-0">
                      {new Date(u.timestamp).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E9E4D9]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-[#D8D1C3] bg-white text-[#252923] font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] disabled:opacity-60 text-white font-semibold cursor-pointer"
            >
              <Truck className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
              <span>{saving ? 'Saving Tracking...' : 'Save Tracking Update'}</span>
            </button>
          </div>
        </form>
      )}
    </AdminModal>
  );
}
