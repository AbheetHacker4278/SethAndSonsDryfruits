import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  IndianRupee,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShoppingBag,
  Truck,
  UploadCloud,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { buildCourierTrackingUrl } from '../../../shared/courierTracking';
import type { PersistedOrder } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';
import { StatusBadge } from './AdminUI';

const FALLBACK_PRODUCT_IMAGE = '/assets/aistudio/d4c33b6c127da3b7594b2dc2bf6ad056_21202fa1.jpg';

interface AdminOrderDetailsPanelProps {
  order: (PersistedOrder & { [key: string]: any }) | null;
  internalNotesDraft: string;
  onInternalNotesChange: (val: string) => void;
  onSaveNotes: () => void;
  onClose: () => void;
  onConfirmOrder: (orderNumber: string) => void;
  onStatusUpdate: (orderNumber: string, status: string, notes?: string) => void;
  onPaymentStatusUpdate: (orderNumber: string, paymentStatus: string) => void;
  onOpenDispatchModal: (order: PersistedOrder, editMode: boolean) => void;
  onOpenEditManualModal: (order: PersistedOrder) => void;
  onOpenReturnModal: (order: PersistedOrder) => void;
  onOpenRefundModal: (order: PersistedOrder) => void;
  onOpenPdfPreview: (title: string, subtitle: string, url: string) => void;
  onUploadProof: (e: React.ChangeEvent<HTMLInputElement>) => void;
  uploadingProof: boolean;
  onSendReminder: (orderNumber: string) => void;
  sendingReminders: boolean;
  onPreviewReminder: (orderNumber: string) => void;
  reminderPreviewLoading: boolean;
  onRefreshTracking: (orderNumber: string) => Promise<void>;
  refreshingTracking: boolean;
  onOpenCreatePoModal: (order: PersistedOrder) => void;
  onAllocateOrderStock: (orderNumber: string) => Promise<void>;
  allocatingOrderNumber: string | null;
}

export default function AdminOrderDetailsPanel({
  order,
  internalNotesDraft,
  onInternalNotesChange,
  onSaveNotes,
  onClose,
  onConfirmOrder,
  onStatusUpdate,
  onPaymentStatusUpdate,
  onOpenDispatchModal,
  onOpenEditManualModal,
  onOpenReturnModal,
  onOpenRefundModal,
  onOpenPdfPreview,
  onUploadProof,
  uploadingProof,
  onSendReminder,
  sendingReminders,
  onPreviewReminder,
  reminderPreviewLoading,
  onRefreshTracking,
  refreshingTracking,
  onOpenCreatePoModal,
  onAllocateOrderStock,
  allocatingOrderNumber,
}: AdminOrderDetailsPanelProps) {
  const [copiedAwb, setCopiedAwb] = useState(false);

  if (!order) {
    return (
      <div className="rounded-2xl bg-white border border-[#E9E4D9] p-10 text-center text-xs text-[#7B7E76] shadow-xs">
        <Package className="w-9 h-9 mx-auto text-[#C8A96B] mb-2.5" aria-hidden="true" />
        <div className="font-semibold text-sm text-[#183D32]">Order Details Inspector</div>
        <p className="mt-1">
          Select an order row to view customer details, product breakdown, courier tracking events, invoices, and status controls.
        </p>
      </div>
    );
  }

  const isSelectedManual = Boolean(
    order.orderSource &&
      ['whatsapp', 'phone', 'direct', 'instagram', 'manual'].includes(
        String(order.orderSource).toLowerCase()
      )
  );
  const addr = order.deliveryAddressObj || {};
  const cust = order.customerObj || {};
  const displayStatus = order.status === 'placed' ? 'pending' : order.status;
  const canEditOrderBill = !['delivered', 'completed', 'cancelled', 'returned'].includes(
    String(order.status || '').toLowerCase()
  );
  const resolvedTrackingUrl =
    order.shipment?.trackingUrl ||
    (order.shipment
      ? buildCourierTrackingUrl(order.shipment.courierPartner, order.shipment.trackingNumber)
      : '');

  const handleCopyAwb = async (awb: string) => {
    try {
      await navigator.clipboard.writeText(awb);
      setCopiedAwb(true);
      window.setTimeout(() => setCopiedAwb(false), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="rounded-2xl bg-white border border-[#DED5C3] shadow-sm overflow-hidden sticky top-20">
      {/* Dark Emerald Header matching Reference UI */}
      <div className="bg-[#183D32] text-white px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Package className="w-4 h-4 text-[#C8A96B] shrink-0" aria-hidden="true" />
          <span className="font-admin-serif text-base font-semibold tracking-wide truncate">
            Order Details
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {canEditOrderBill && (
            <button
              type="button"
              onClick={() => onOpenEditManualModal(order)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C8A96B] hover:bg-[#d7b97d] text-[#183D32] text-[11px] font-bold cursor-pointer"
              title="Modify Bill, Remove or Replace Items"
            >
              <Edit3 className="w-3 h-3" aria-hidden="true" />
              <span>Edit Bill</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onOpenPdfPreview(
                `Invoice #${order.orderNumber}`,
                cust.email || cust.name || '',
                `/api/admin/orders/${encodeURIComponent(order.orderNumber)}/invoice.pdf`
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold cursor-pointer"
            title="View PDF Invoice"
          >
            <FileText className="w-3 h-3 text-[#C8A96B]" aria-hidden="true" />
            <span>Invoice</span>
          </button>
          <a
            href={`/api/admin/orders/${encodeURIComponent(order.orderNumber)}/invoice.pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
            title="Download PDF Invoice"
            aria-label="Download PDF Invoice"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            title="Print Order Details"
            aria-label="Print Order Details"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            title="Close Order Details"
            aria-label="Close Order Details"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4 text-xs max-h-[calc(100vh-8rem)] overflow-y-auto">
        {/* Order Identity & Source Header */}
        <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#EFE9DC]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-mono text-base font-bold text-[#183D32]">
                #{order.orderNumber}
              </h3>
              <StatusBadge
                status={order.fulfillmentSource === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                tone={order.fulfillmentSource === 'NON_SURAT' ? 'gold' : 'emerald'}
              />
              {isSelectedManual && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#183D32] text-[#F2DC9F]">
                  {order.orderSource === 'whatsapp' ? (
                    <MessageCircle className="w-2.5 h-2.5 text-[#25D366]" aria-hidden="true" />
                  ) : (
                    <Phone className="w-2.5 h-2.5 text-[#C8A96B]" aria-hidden="true" />
                  )}
                  <span className="uppercase">{order.orderSource}</span>
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#7B7E76] mt-0.5">
              Placed on {new Date(order.createdAt).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="text-right space-y-1">
            <StatusBadge status={displayStatus} />
            <div className="text-[10px] text-[#7B7E76]">
              {order.customerType === 'existing'
                ? `Existing Customer (${order.customerTotalOrders || 2} orders)`
                : 'First-Time Customer'}
            </div>
          </div>
        </div>

        {/* Customer Information */}
        <div className="p-3 rounded-xl bg-[#FAF7EF] border border-[#EAE2D0] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[#183D32]">
              <User className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
              <span>{addr.fullName || cust.name || 'Patron'}</span>
            </div>
            <span className="text-[10px] font-semibold text-[#5C6058]">
              {addr.city || order.shippingCity || '—'}
              {addr.state ? `, ${addr.state}` : ''}
            </span>
          </div>
          <div className="text-[11px] text-[#4A4E47] flex flex-wrap gap-x-3 gap-y-0.5">
            <span>{addr.mobileNumber || cust.phone || '—'}</span>
            {(addr.email || cust.email) && <span>{addr.email || cust.email}</span>}
          </div>
          <div className="text-[11px] text-[#6B6F66] flex items-start gap-1 pt-0.5">
            <MapPin className="w-3 h-3 shrink-0 mt-0.5 text-[#8F6C2B]" aria-hidden="true" />
            <span>
              {addr.deliveryAddress || '—'}
              {addr.city ? `, ${addr.city}` : ''}
              {addr.state ? `, ${addr.state}` : ''}
              {addr.pincode ? ` - ${addr.pincode}` : ''}
            </span>
          </div>
        </div>

        {/* Surat On-Demand Procurement & Stock Allocation */}
        {(() => {
          const pendingItems = (order.items || []).filter(
            (it: any) => it.allocationStatus === 'PENDING_PROCUREMENT'
          );
          const procStatus = order.procurementAllocationStatus || 'NONE';
          const showProcurementCard =
            pendingItems.length > 0 ||
            procStatus === 'AWAITING_PO' ||
            procStatus === 'PO_CREATED' ||
            procStatus === 'ALLOCATED';
          if (!showProcurementCard) return null;

          // Group required stockQuantity per productId to verify if full allocation can succeed
          const requiredByProduct = new Map<string, number>();
          for (const pi of pendingItems) {
            const pid = String(pi.productId);
            const wt = Number((pi as any).stockQuantity ?? pi.quantity ?? 1);
            requiredByProduct.set(pid, Number(((requiredByProduct.get(pid) || 0) + wt).toFixed(3)));
          }
          const allPendingReadyInStock =
            pendingItems.length > 0 &&
            pendingItems.every((pi: any) => {
              const totalReq = requiredByProduct.get(String(pi.productId)) || 0;
              const liveStock = Number(pi.currentSuratStock ?? 0);
              return liveStock >= totalReq;
            });
          const canOperateProcurement =
            pendingItems.length > 0 && !['cancelled', 'delivered', 'returned'].includes(order.status);

          return (
            <div className="p-3 rounded-xl bg-[#FDFBF5] border border-[#DFC996] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#183D32] text-xs">
                  <ShoppingBag className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
                  <span>Surat On-Demand Procurement</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    procStatus === 'ALLOCATED'
                      ? 'bg-[#E7F3EE] text-[#187A4B]'
                      : allPendingReadyInStock
                      ? 'bg-[#E7F3EE] text-[#183D32]'
                      : procStatus === 'PO_CREATED'
                      ? 'bg-[#FAF3E3] text-[#8F6C2B]'
                      : 'bg-[#FBEAEA] text-[#9E3D33]'
                  }`}
                >
                  {procStatus === 'ALLOCATED'
                    ? 'Allocated'
                    : allPendingReadyInStock
                    ? 'Ready to Allocate'
                    : procStatus === 'PO_CREATED'
                    ? 'PO Created'
                    : 'Awaiting PO'}
                </span>
              </div>

              {pendingItems.length > 0 ? (
                <div className="space-y-1.5">
                  {pendingItems.map((pi: any) => {
                    const reqWt = Number(pi.stockQuantity ?? pi.quantity ?? 1);
                    const totalReq = requiredByProduct.get(String(pi.productId)) || reqWt;
                    const liveStock = Number(pi.currentSuratStock ?? 0);
                    const isReady = liveStock >= totalReq;
                    return (
                      <div
                        key={pi.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white border border-[#EFE9DC] text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#183D32] truncate">{pi.productName}</div>
                          <div className="text-[10px] text-[#6B6F66]">
                            Ordered: {reqWt} {pi.unit} · In Surat Inventory: {liveStock} {pi.unit}
                          </div>
                        </div>
                        {isReady ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#187A4B] shrink-0">
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            <span>In Stock</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#9E3D33] shrink-0">
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                            <span>Need {Math.max(0, Number((totalReq - liveStock).toFixed(3)))} {pi.unit}</span>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-[11px] text-[#187A4B] flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>All Surat On-Demand items on this order are allocated from inventory.</span>
                </div>
              )}

              {Array.isArray(order.linkedPurchases) && order.linkedPurchases.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-[#EFE9DC]">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
                    Linked Purchase Orders
                  </div>
                  {order.linkedPurchases.map((po: any) => (
                    <div
                      key={po.id}
                      className="flex items-center justify-between text-[11px] text-[#252923] bg-white/80 px-2 py-1 rounded border border-[#EFE9DC]"
                    >
                      <span className="font-semibold text-[#183D32]">#{po.purchaseNumber}</span>
                      <span className="text-[10px] text-[#5C6058]">
                        {po.status === 'received' ? 'Received in Inventory' : `Status: ${po.status}`} · {formatINR(po.totalAmount || 0)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {canOperateProcurement && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenCreatePoModal(order)}
                    className={`flex-1 py-1.5 px-3 rounded-lg text-[11px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                      allPendingReadyInStock
                        ? 'bg-white border border-[#183D32] text-[#183D32] hover:bg-[#F3F8F5]'
                        : 'bg-[#8F6C2B] hover:bg-[#735520] text-white'
                    }`}
                  >
                    <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Create Purchase Request (PO)</span>
                  </button>

                  {allPendingReadyInStock && (
                    <button
                      type="button"
                      disabled={allocatingOrderNumber === order.orderNumber}
                      onClick={() => void onAllocateOrderStock(order.orderNumber)}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white text-[11px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
                      <span>
                        {allocatingOrderNumber === order.orderNumber
                          ? 'Allocating...'
                          : 'Allocate Product Quantity to Order'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Product Information */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            Ordered Items ({order.items?.length || 0})
          </div>
          <div className="space-y-2">
            {(order.items || []).map(it => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-2.5 p-2 rounded-xl bg-[#FAF7EF]/60 border border-[#EFE9DC]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={it.productImage || FALLBACK_PRODUCT_IMAGE}
                    alt={it.productName}
                    referrerPolicy="no-referrer"
                    onError={e => {
                      e.currentTarget.src = FALLBACK_PRODUCT_IMAGE;
                    }}
                    className="w-10 h-10 rounded-lg object-cover border border-[#E5DEC9] shrink-0 bg-white"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-[#183D32] truncate">{it.productName}</span>
                      {(it as any).allocationStatus === 'PENDING_PROCUREMENT' && (
                        <span className="px-1.5 py-0.2 rounded bg-[#FAF3E3] border border-[#DFC996] text-[#8F6C2B] text-[9px] font-semibold shrink-0">
                          Awaiting Allocation
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#6B6F66]">
                      {it.weightLabel
                        ? `${it.weightLabel} × ${it.quantity}`
                        : `${it.quantity} ${
                            it.unit === 'gram' ? 'g' : it.unit === 'ml' ? 'ml' : it.unit === 'piece' ? 'pc' : 'kg'
                          }`}{' '}
                      · {formatINR(it.unitPrice)} each
                    </div>
                  </div>
                </div>
                <div className="font-bold text-[#183D32] tabular-nums shrink-0">
                  {formatINR(it.subtotal)}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Financial Summary & Payment Controls */}
        <div className="p-3 rounded-xl bg-[#FAF7EF] border border-[#EAE2D0] space-y-2">
          <div className="space-y-1 text-[11px]">
            <div className="flex justify-between text-[#5C6058]">
              <span>Subtotal</span>
              <span className="tabular-nums font-medium text-[#252923]">{formatINR(order.subtotal)}</span>
            </div>
            <div className="flex justify-between text-[#5C6058]">
              <span>Shipping Charges</span>
              <span className="tabular-nums font-medium text-[#252923]">+{formatINR(order.shippingCharge)}</span>
            </div>
            {Number(order.taxAmount || 0) > 0 && (
              <div className="flex justify-between text-[#5C6058]">
                <span>Tax</span>
                <span className="tabular-nums font-medium text-[#252923]">+{formatINR(order.taxAmount)}</span>
              </div>
            )}
            {Number(order.discountAmount || 0) > 0 && (
              <div className="flex justify-between text-[#187A4B]">
                <span>Discount {order.couponCode ? `(${order.couponCode})` : ''}</span>
                <span className="tabular-nums font-medium">-{formatINR(order.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold text-[#183D32] pt-1.5 border-t border-[#E5DEC9]">
              <span>Total Payable</span>
              <span className="tabular-nums">{formatINR(order.totalAmount)}</span>
            </div>
            {Number(order.pnlLossAmount || 0) > 0 && (
              <div className="pt-1.5 mt-1 border-t border-dashed border-[#E5B8B3] text-[11px] space-y-0.5">
                <div className="flex justify-between font-semibold text-[#9E3D33]">
                  <span>Manual Order Loss (P&amp;L Only)</span>
                  <span className="tabular-nums">-{formatINR(Number(order.pnlLossAmount))}</span>
                </div>
                {order.pnlLossNotes && (
                  <div className="text-[10px] text-[#6B6F66]">
                    Note: {order.pnlLossNotes}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[#E5DEC9] flex items-center justify-between gap-2">
            <span className="font-medium text-[#4A4E47]">
              Payment ({order.paymentMethod})
            </span>
            <select
              aria-label="Update payment status"
              value={order.paymentStatus}
              onChange={e => onPaymentStatusUpdate(order.orderNumber, e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-white border border-[#E5DEC9] font-semibold text-[#183D32] text-[11px]"
            >
              <option value="pending">Pending</option>
              <option value="cod">COD</option>
              <option value="paid">Paid</option>
              <option value="refund_pending">Refund Pending</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>

          {order.paymentReference && (
            <div className="text-[11px] text-[#5C6058] flex items-center justify-between">
              <span className="font-semibold text-[#183D32]">UTR / Ref:</span>
              <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-[#E5DEC9]">
                {order.paymentReference}
              </span>
            </div>
          )}

          {/* Payment Proof Upload / Replace */}
          <div className="pt-2 border-t border-[#E5DEC9]/80 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#183D32] flex items-center gap-1">
                <CreditCard className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
                <span>Payment Receipt / Proof</span>
              </span>
              {order.paymentScreenshotUrl && (
                <a
                  href={order.paymentScreenshotUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-[#183D32] font-semibold underline"
                >
                  <span>View</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 p-2 bg-white rounded-lg border border-[#E5DEC9]">
              <span className="text-[11px] text-[#5C6058]">
                {order.paymentScreenshotUrl ? 'Payment screenshot on file' : 'No screenshot uploaded'}
              </span>
              <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#183D32] hover:bg-[#245746] text-white text-[10px] font-semibold cursor-pointer">
                <UploadCloud className="w-3 h-3 text-[#C8A96B]" aria-hidden="true" />
                <span>
                  {uploadingProof ? 'Uploading...' : order.paymentScreenshotUrl ? 'Replace' : 'Upload'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  disabled={uploadingProof}
                  onChange={onUploadProof}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {order.paymentStatus !== 'paid' &&
            order.paymentStatus !== 'refunded' &&
            !['cancelled', 'returned'].includes(order.status) && (
              <div className="pt-2 border-t border-[#E5DEC9]/80 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSendReminder(order.orderNumber)}
                  disabled={sendingReminders}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-[#8F6C2B] hover:bg-[#735520] text-white text-[11px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3 h-3" aria-hidden="true" />
                  <span>{sendingReminders ? 'Sending...' : 'Send Payment Reminder'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewReminder(order.orderNumber)}
                  disabled={reminderPreviewLoading}
                  className="py-1.5 px-2.5 rounded-lg bg-white border border-[#C8A96B] text-[#183D32] text-[11px] font-semibold cursor-pointer"
                >
                  Preview
                </button>
              </div>
            )}
        </div>

        {/* Courier Information & Chronological Tracking Events */}
        <div className="p-3 rounded-xl bg-[#FAF7EF] border border-[#EAE2D0] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[#183D32]">
              <Truck className="w-4 h-4 text-[#8F6C2B]" aria-hidden="true" />
              <span>Courier &amp; Tracking</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={refreshingTracking}
                onClick={() => onRefreshTracking(order.orderNumber)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E5DEC9] hover:border-[#183D32] text-[10px] font-semibold text-[#183D32] cursor-pointer disabled:opacity-60"
                title="Refresh stored shipment & status history"
              >
                <RefreshCw
                  className={`w-3 h-3 ${refreshingTracking ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
              {order.shipment ? (
                <button
                  type="button"
                  onClick={() => onOpenDispatchModal(order, true)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#E7F3EE] text-[#183D32] text-[10px] font-semibold cursor-pointer"
                >
                  <Edit3 className="w-3 h-3" aria-hidden="true" />
                  <span>Edit Courier</span>
                </button>
              ) : (
                ['placed', 'pending', 'confirmed', 'processing', 'packed'].includes(order.status) && (
                  <button
                    type="button"
                    onClick={() => onOpenDispatchModal(order, false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C8A96B] text-[#183D32] text-[10px] font-semibold cursor-pointer"
                  >
                    <Truck className="w-3 h-3" aria-hidden="true" />
                    <span>Assign Courier</span>
                  </button>
                )
              )}
            </div>
          </div>

          {order.shipment ? (
            <div className="p-2.5 rounded-lg bg-white border border-[#E5DEC9] space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#183D32]">
                  {order.shipment.courierPartner}
                </span>
                <StatusBadge status={displayStatus} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#7B7E76]">AWB:</span>
                  <span className="font-mono font-semibold text-[#252923]">
                    {order.shipment.trackingNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyAwb(order.shipment!.trackingNumber)}
                    className="p-0.5 rounded bg-[#FAF7EF] border border-[#E5DEC9] cursor-pointer"
                    aria-label="Copy AWB number"
                  >
                    {copiedAwb ? (
                      <Check className="w-3 h-3 text-[#187A4B]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3 text-[#5C6058]" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {resolvedTrackingUrl && (
                  <a
                    href={resolvedTrackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#183D32] font-semibold underline"
                  >
                    <span>View Tracking</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
              </div>
              <div className="flex flex-wrap justify-between gap-2 text-[10px] text-[#7B7E76]">
                <span>Dispatched: {order.shipment.dispatchDate?.slice(0, 10) || '—'}</span>
                {order.shipment.estimatedDeliveryDate && (
                  <span>ETA: {order.shipment.estimatedDeliveryDate.slice(0, 10)}</span>
                )}
                <span>Last sync: {new Date(order.shipment.updatedAt).toLocaleString('en-IN')}</span>
              </div>
              {order.shipment.shipmentNotes && (
                <div className="text-[10px] text-[#5C6058] italic">{order.shipment.shipmentNotes}</div>
              )}
              {!resolvedTrackingUrl && (
                <div className="text-[10px] text-[#8F6C2B]">
                  Live external carrier API tracking link is unavailable for this courier.
                </div>
              )}
            </div>
          ) : (
            <div className="p-2.5 rounded-lg bg-white border border-dashed border-[#DFD6C2] text-[11px] text-[#7B7E76]">
              Shipment tracking information is currently unavailable (no courier assigned yet).
            </div>
          )}

          {/* Chronological Tracking & Status Events */}
          {Array.isArray(order.statusHistory) && order.statusHistory.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-[10px] uppercase tracking-wide font-semibold text-[#7B7E76]">
                Status &amp; Tracking Timeline ({order.statusHistory.length})
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                {[...order.statusHistory]
                  .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
                  .map(ev => (
                    <div
                      key={ev.id}
                      className="flex items-start justify-between gap-2 bg-white border border-[#EFE9DC] rounded-lg px-2.5 py-1.5 text-[10px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-[#183D32] capitalize">
                          {ev.newStatus.replace(/_/g, ' ')}
                        </span>
                        {ev.notes && <span className="text-[#5C6058]"> · {ev.notes}</span>}
                        <div className="text-[#888B83]">by {ev.updatedBy}</div>
                      </div>
                      <span className="text-[#7B7E76] whitespace-nowrap shrink-0">
                        {new Date(ev.timestamp).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Status Transition Actions */}
        <div className="space-y-2 pt-1">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            Update Fulfillment Status
          </div>
          {isSelectedManual ? (
            <div className="flex flex-wrap gap-2">
              {!['delivered', 'completed', 'cancelled', 'returned'].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => onOpenEditManualModal(order)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white hover:bg-[#245746] cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Edit3 className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
                  <span>Edit Manual Order</span>
                </button>
              )}
              {!['dispatched', 'shipped', 'delivered', 'cancelled', 'returned'].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => onOpenDispatchModal(order, false)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#C8A96B] text-[#183D32] cursor-pointer inline-flex items-center gap-1"
                >
                  <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Dispatch Courier</span>
                </button>
              )}
              {['dispatched', 'shipped', 'out_for_delivery'].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => onStatusUpdate(order.orderNumber, 'delivered', 'Delivered')}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white cursor-pointer"
                >
                  Mark Delivered
                </button>
              )}
              {!['cancelled', 'returned'].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => onStatusUpdate(order.orderNumber, 'cancelled', 'Cancelled by admin')}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FCECEB] text-[#C65B50] cursor-pointer inline-flex items-center gap-1"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}
              {order.refundStatus !== 'refunded' && (
                <button
                  type="button"
                  onClick={() => onOpenRefundModal(order)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FAF7EF] border border-[#E5DEC9] text-[#252923] cursor-pointer inline-flex items-center gap-1"
                >
                  <IndianRupee className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
                  <span>Refund</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canEditOrderBill && (
                <button
                  type="button"
                  onClick={() => onOpenEditManualModal(order)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white hover:bg-[#245746] cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Edit3 className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
                  <span>Modify Bill / Items</span>
                </button>
              )}
              {(String(order.status) === 'placed' || String(order.status) === 'pending') && (
                <button
                  type="button"
                  onClick={() => onConfirmOrder(order.orderNumber)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white cursor-pointer"
                >
                  Confirm Order
                </button>
              )}
              {order.status === 'confirmed' && (
                <button
                  type="button"
                  onClick={() => onStatusUpdate(order.orderNumber, 'processing', 'Preparing batch')}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FAF7EF] border border-[#E5DEC9] text-[#183D32] cursor-pointer"
                >
                  Processing
                </button>
              )}
              {['confirmed', 'processing'].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => onStatusUpdate(order.orderNumber, 'packed', 'Vacuum packed')}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FAF7EF] border border-[#E5DEC9] text-[#183D32] cursor-pointer"
                >
                  Mark Packed
                </button>
              )}
              {['placed', 'pending', 'confirmed', 'processing', 'packed'].includes(String(order.status)) && (
                <button
                  type="button"
                  onClick={() => onOpenDispatchModal(order, false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#C8A96B] text-[#183D32] cursor-pointer inline-flex items-center gap-1"
                >
                  <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mark as Dispatched</span>
                </button>
              )}
              {(String(order.status) === 'dispatched' || String(order.status) === 'shipped') && (
                <button
                  type="button"
                  onClick={() =>
                    onStatusUpdate(order.orderNumber, 'out_for_delivery', 'Out for delivery')
                  }
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#245746] text-white cursor-pointer"
                >
                  Out for Delivery
                </button>
              )}
              {['dispatched', 'shipped', 'out_for_delivery'].includes(String(order.status)) && (
                <button
                  type="button"
                  onClick={() => onStatusUpdate(order.orderNumber, 'delivered', 'Delivered')}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white cursor-pointer"
                >
                  Mark Delivered
                </button>
              )}
              {order.status === 'delivered' && (
                <button
                  type="button"
                  onClick={() => onOpenReturnModal(order)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FCECEB] text-[#C65B50] cursor-pointer inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Process Return</span>
                </button>
              )}
              {!['delivered', 'cancelled', 'returned'].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => onStatusUpdate(order.orderNumber, 'cancelled', 'Cancelled by admin')}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FCECEB] text-[#C65B50] cursor-pointer"
                >
                  Cancel
                </button>
              )}
              {order.refundStatus !== 'refunded' && (
                <button
                  type="button"
                  onClick={() => onOpenRefundModal(order)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#FAF7EF] border border-[#E5DEC9] text-[#252923] cursor-pointer inline-flex items-center gap-1"
                >
                  <IndianRupee className="w-3 h-3" aria-hidden="true" />
                  <span>Refund</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Internal Admin Notes */}
        <div className="space-y-1.5 pt-2 border-t border-[#EFE9DC]">
          <label
            htmlFor="inspector-internal-notes"
            className="font-semibold text-[#183D32] flex items-center gap-1"
          >
            <FileText className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
            <span>Internal Admin Notes</span>
          </label>
          <div className="flex gap-2">
            <input
              id="inspector-internal-notes"
              type="text"
              value={internalNotesDraft}
              onChange={e => onInternalNotesChange(e.target.value)}
              placeholder="Private staff notes..."
              className="flex-1 px-3 py-1.5 rounded-lg bg-[#FAF7EF] border border-[#E5DEC9]"
            />
            <button
              type="button"
              onClick={onSaveNotes}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#183D32] text-white font-semibold cursor-pointer"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              <span>Save</span>
            </button>
          </div>
        </div>

        {/* Automated Email Logs */}
        <div className="space-y-1.5 pt-2 border-t border-[#EFE9DC]">
          <div className="font-semibold text-[#183D32] flex items-center gap-1">
            <Mail className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
            <span>Automated Emails ({order.emailLogs?.length || 0})</span>
          </div>
          <div className="max-h-32 overflow-y-auto space-y-1.5">
            {(order.emailLogs || []).map((log: any) => (
              <div
                key={log.id}
                className="p-2 rounded-lg bg-[#FAF7EF] border border-[#EFE9DC] flex items-center justify-between gap-2"
              >
                <span className="capitalize font-medium">{log.emailType.replace(/_/g, ' ')}</span>
                <div className="flex items-center gap-2">
                  <StatusBadge status={log.status} />
                  {log.previewUrl && (
                    <a
                      href={log.previewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#245746]"
                      aria-label="Open sent email preview"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
