import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  MapPin,
  Package,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { AdminCard, AdminModal, EmptyState, StatusBadge } from '../AdminUI';
import { formatINR } from '../../../utils/priceCalculator';

export interface DailyProductSaleRow {
  key: string;
  productId: string;
  productName: string;
  productImage: string;
  category: string;
  variant: string;
  isCustomGram: boolean;
  unitsSold: number;
  totalWeightGrams: number;
  totalWeightDisplay: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  costMissing: boolean;
  ordersCount: number;
  regions: string[];
  contributingOrders: Array<{
    orderNumber: string;
    customerName: string;
    region: string;
    city: string;
    fulfillmentSource: string;
    quantity: number;
    weightDisplay: string;
    revenue: number;
    createdAt: string;
  }>;
}

export interface DailyCustomerOrderRow {
  orderId: string;
  orderNumber: string;
  createdAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  city: string;
  state: string;
  region: string;
  fulfillmentSource: string;
  paymentStatus: string;
  orderStatus: string;
  orderAmount: number;
  pnlLossAmount?: number;
  pnlLossNotes?: string;
  refundAmount: number;
  items: Array<{
    productId: string;
    productName: string;
    variant: string;
    quantity: number;
    weightDisplay: string;
    subtotal: number;
  }>;
}

export interface DailyRegionalSaleRow {
  region: string;
  state: string;
  citiesCount: number;
  customersCount: number;
  ordersCount: number;
  unitsSold: number;
  totalRevenue: number;
  averageOrderValue: number;
}

interface DailyBreakdownsSectionProps {
  selectedDate: string;
  productSales: DailyProductSaleRow[];
  customerOrders: DailyCustomerOrderRow[];
  regionalSales: DailyRegionalSaleRow[];
  onExportCsv: (exportType: 'daily_products' | 'daily_customers' | 'daily_regions') => void;
}

export default function DailyBreakdownsSection({
  selectedDate,
  productSales,
  customerOrders,
  regionalSales,
  onExportCsv,
}: DailyBreakdownsSectionProps) {
  const [expandedProductKey, setExpandedProductKey] = useState<string | null>(null);
  const [inspectedOrder, setInspectedOrder] = useState<DailyCustomerOrderRow | null>(null);

  const maxRegionRevenue = Math.max(1, ...regionalSales.map(r => r.totalRevenue));

  return (
    <div className="space-y-6">
      {/* A.3 Product-Wise Daily Sales */}
      <AdminCard>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
              Product-Wise Daily Sales · {selectedDate}
            </h3>
            <p className="text-xs text-[#6F746C]">
              Every variant sold on {selectedDate}. Click any product row to expand contributing customer orders.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/admin/product-performance"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FAF7EF] border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#EFECE4]"
            >
              <span>Full Product Analytics</span>
              <ExternalLink className="w-3 h-3 text-[#C8A96B]" />
            </Link>
            <button
              type="button"
              onClick={() => onExportCsv('daily_products')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {productSales.length === 0 ? (
          <EmptyState
            icon={Package}
            title="No product sales recorded on this date"
            description="Orders placed for the selected date and filters will automatically populate product-wise unit and weight totals here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E4D9] text-[#6F746C] uppercase text-[11px]">
                  <th className="py-2.5 pr-3">Product</th>
                  <th className="py-2.5 pr-3">Variant</th>
                  <th className="py-2.5 pr-3 text-right">Units Sold</th>
                  <th className="py-2.5 pr-3 text-right">Total Weight</th>
                  <th className="py-2.5 pr-3 text-right">Revenue</th>
                  <th className="py-2.5 pr-3 text-right">COGS</th>
                  <th className="py-2.5 pr-3 text-right">Gross Profit</th>
                  <th className="py-2.5 pr-3 text-right">Orders</th>
                  <th className="py-2.5 text-right">Regions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {productSales.map(row => {
                  const isExpanded = expandedProductKey === row.key;
                  return (
                    <Fragment key={row.key}>
                      <tr
                        onClick={() => setExpandedProductKey(isExpanded ? null : row.key)}
                        className={`cursor-pointer transition-colors duration-200 ${
                          isExpanded ? 'bg-[#FAF7EF]' : 'hover:bg-[#F8F6F0]'
                        }`}
                      >
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2.5">
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-[#183D32] shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-[#888B83] shrink-0" />
                            )}
                            {row.productImage ? (
                              <img
                                src={row.productImage}
                                alt={row.productName}
                                className="w-8 h-8 rounded-lg object-cover border border-[#E9E4D9] shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] flex items-center justify-center shrink-0">
                                <Package className="w-3.5 h-3.5 text-[#C8A96B]" />
                              </div>
                            )}
                            <div>
                              <div className="font-semibold text-[#183D32]">{row.productName}</div>
                              <div className="text-[11px] text-[#888B83]">{row.category}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FAF3E3] border border-[#E9E4D9] text-[#6B4F1D] font-semibold">
                            {row.variant}
                          </span>
                          {row.isCustomGram && (
                            <span className="ml-1 text-[10px] text-[#888B83]">(Custom)</span>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                          {row.unitsSold}
                        </td>
                        <td className="py-3 pr-3 text-right font-medium text-[#252923] tabular-nums">
                          {row.totalWeightDisplay}
                        </td>
                        <td className="py-3 pr-3 text-right font-bold text-[#183D32] tabular-nums">
                          {formatINR(row.revenue)}
                        </td>
                        <td className="py-3 pr-3 text-right text-[#6F746C] tabular-nums">
                          {row.costMissing ? (
                            <span className="text-[#8F6C2B] font-medium">Incomplete</span>
                          ) : (
                            formatINR(row.cogs)
                          )}
                        </td>
                        <td
                          className={`py-3 pr-3 text-right font-semibold tabular-nums ${
                            row.costMissing
                              ? 'text-[#8F6C2B]'
                              : row.grossProfit >= 0
                                ? 'text-[#183D32]'
                                : 'text-[#9E3D33]'
                          }`}
                        >
                          {row.costMissing ? 'Partial cost' : formatINR(row.grossProfit)}
                        </td>
                        <td className="py-3 pr-3 text-right font-semibold text-[#183D32] tabular-nums">
                          {row.ordersCount}
                        </td>
                        <td className="py-3 text-right text-[#5C6058]">
                          {row.regions.join(', ')}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr key={`${row.key}-orders`} className="bg-[#FAF7EF]">
                          <td colSpan={9} className="px-6 py-3">
                            <div className="rounded-xl bg-white border border-[#E9E4D9] p-3 space-y-2">
                              <div className="text-[11px] font-semibold text-[#183D32]">
                                Contributing Orders for {row.productName} ({row.variant})
                              </div>
                              <div className="divide-y divide-[#EFECE4]">
                                {row.contributingOrders.map((ord, idx) => (
                                  <div
                                    key={`${ord.orderNumber}-${idx}`}
                                    className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="font-bold text-[#183D32]">#{ord.orderNumber}</span>
                                      <span className="text-[#252923] font-medium">{ord.customerName}</span>
                                      <span className="text-[#888B83]">
                                        · {ord.city}, {ord.region}
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                          ord.fulfillmentSource === 'NON_SURAT'
                                            ? 'bg-[#FAF3E3] text-[#8F6C2B] border-[#E5DEC9]'
                                            : 'bg-[#E7F3EE] text-[#183D32] border-[#B7DEC9]'
                                        }`}
                                      >
                                        {ord.fulfillmentSource === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-4 tabular-nums">
                                      <span className="text-[#5C6058]">
                                        {ord.quantity} unit{ord.quantity === 1 ? '' : 's'} ({ord.weightDisplay})
                                      </span>
                                      <span className="font-semibold text-[#183D32]">
                                        {formatINR(ord.revenue)}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {/* A.4 Customers & Orders + A.5 Geographical Sales */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* A.4 Customer-Wise Daily Sales */}
        <AdminCard className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                Customers &amp; Orders for Selected Day
              </h3>
              <p className="text-xs text-[#6F746C]">
                Order-level customer breakdown on {selectedDate} without double-counting multi-item totals.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onExportCsv('daily_customers')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Export CSV</span>
            </button>
          </div>

          {customerOrders.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No customer orders on this date"
              description="Customer purchases matching your filters for this day will appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E4D9] text-[#6F746C] uppercase text-[11px]">
                    <th className="py-2 pr-3">Customer / Order</th>
                    <th className="py-2 pr-3">Products Purchased</th>
                    <th className="py-2 pr-3">Location &amp; Source</th>
                    <th className="py-2 pr-3">Payment / Status</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE4]">
                  {customerOrders.map(ord => (
                    <tr
                      key={ord.orderId}
                      onClick={() => setInspectedOrder(ord)}
                      className="cursor-pointer hover:bg-[#F8F6F0] transition-colors"
                    >
                      <td className="py-3 pr-3 align-top">
                        <div className="font-semibold text-[#183D32]">{ord.customerName}</div>
                        <div className="text-[11px] font-mono text-[#5C6058]">#{ord.orderNumber}</div>
                        <div className="text-[10px] text-[#888B83]">
                          {new Date(ord.createdAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>

                      <td className="py-3 pr-3 align-top max-w-[240px]">
                        <div className="space-y-1">
                          {ord.items.map((it, idx) => (
                            <div key={`${it.productId}-${idx}`} className="text-[11px] text-[#252923]">
                              <span className="font-medium">{it.productName}</span>{' '}
                              <span className="text-[#8F6C2B] font-semibold">({it.variant})</span> ×{' '}
                              <span className="font-semibold">{it.quantity}</span>
                            </div>
                          ))}
                        </div>
                      </td>

                      <td className="py-3 pr-3 align-top">
                        <div className="font-medium text-[#252923]">
                          {ord.city}, {ord.state}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1">
                          <span className="text-[11px] text-[#6F746C]">{ord.region}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                              ord.fulfillmentSource === 'NON_SURAT'
                                ? 'bg-[#FAF3E3] text-[#8F6C2B] border-[#E5DEC9]'
                                : 'bg-[#E7F3EE] text-[#183D32] border-[#B7DEC9]'
                            }`}
                          >
                            {ord.fulfillmentSource === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 pr-3 align-top space-y-1">
                        <div>
                          <StatusBadge status={ord.paymentStatus} />
                        </div>
                        <div>
                          <StatusBadge status={ord.orderStatus === 'placed' ? 'pending' : ord.orderStatus} />
                        </div>
                      </td>

                      <td className="py-3 align-top text-right font-bold text-[#183D32] tabular-nums">
                        {formatINR(ord.orderAmount)}
                        {Number(ord.pnlLossAmount || 0) > 0 && (
                          <div className="text-[10px] font-semibold text-[#9E3D33]" title={ord.pnlLossNotes || ''}>
                            Loss: -{formatINR(Number(ord.pnlLossAmount))}
                          </div>
                        )}
                        {ord.refundAmount > 0 && (
                          <div className="text-[10px] font-medium text-[#9E3D33]">
                            Refund -{formatINR(ord.refundAmount)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>

        {/* A.5 Geographical Region Analysis */}
        <AdminCard className="lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                Daily Sales by Region
              </h3>
              <p className="text-xs text-[#6F746C]">
                Dynamically derived from customer shipping addresses
              </p>
            </div>
            <button
              type="button"
              onClick={() => onExportCsv('daily_regions')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Export CSV</span>
            </button>
          </div>

          {regionalSales.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No regional data for this date"
              description="Active orders on the selected day will plot regional revenue bars and average order values here."
            />
          ) : (
            <div className="space-y-4">
              {/* Compact Horizontal Bars */}
              <div className="space-y-2.5">
                {regionalSales.map(reg => {
                  const pct = Math.max(4, Math.round((reg.totalRevenue / maxRegionRevenue) * 100));
                  return (
                    <div key={reg.region} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#183D32]">{reg.region}</span>
                        <span className="font-bold text-[#183D32] tabular-nums">
                          {formatINR(reg.totalRevenue)}
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-[#EFECE4] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#183D32] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-[#888B83]">
                        <span>
                          {reg.customersCount} customer{reg.customersCount === 1 ? '' : 's'} · {reg.ordersCount} order{reg.ordersCount === 1 ? '' : 's'} · {reg.unitsSold} units
                        </span>
                        <span>AOV {formatINR(reg.averageOrderValue)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="overflow-x-auto pt-2 border-t border-[#E9E4D9]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E4D9] text-[#6F746C] text-[11px]">
                      <th className="py-2 pr-2">Region</th>
                      <th className="py-2 pr-2 text-right">Customers</th>
                      <th className="py-2 pr-2 text-right">Orders</th>
                      <th className="py-2 pr-2 text-right">Revenue</th>
                      <th className="py-2 text-right">AOV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFECE4]">
                    {regionalSales.map(r => (
                      <tr key={r.region}>
                        <td className="py-2 pr-2 font-medium text-[#252923]">{r.region}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{r.customersCount}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{r.ordersCount}</td>
                        <td className="py-2 pr-2 text-right font-semibold text-[#183D32] tabular-nums">
                          {formatINR(r.totalRevenue)}
                        </td>
                        <td className="py-2 text-right text-[#6F746C] tabular-nums">
                          {formatINR(r.averageOrderValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </AdminCard>
      </div>

      {/* Customer Order Quick Inspect Modal */}
      <AdminModal
        open={Boolean(inspectedOrder)}
        onClose={() => setInspectedOrder(null)}
        title={inspectedOrder ? `Order #${inspectedOrder.orderNumber}` : ''}
        subtitle={
          inspectedOrder
            ? `${inspectedOrder.customerName} · ${inspectedOrder.city}, ${inspectedOrder.state}`
            : ''
        }
        maxWidth="max-w-lg"
      >
        {inspectedOrder && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div>
                <div className="font-semibold text-[#183D32]">{inspectedOrder.customerName}</div>
                <div className="text-[#6F746C]">
                  {inspectedOrder.region} · {inspectedOrder.fulfillmentSource}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={inspectedOrder.paymentStatus} />
                <StatusBadge status={inspectedOrder.orderStatus} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-[#183D32]">Items in Order</div>
              <div className="rounded-xl border border-[#E9E4D9] divide-y divide-[#EFECE4]">
                {inspectedOrder.items.map((it, idx) => (
                  <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-[#252923]">{it.productName}</span>
                      <span className="ml-2 text-[#8F6C2B] font-semibold">({it.variant})</span>
                      <span className="ml-2 text-[#888B83]">
                        × {it.quantity} ({it.weightDisplay})
                      </span>
                    </div>
                    <span className="font-semibold text-[#183D32] tabular-nums">
                      {formatINR(it.subtotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#E9E4D9]">
              <span className="font-bold text-sm text-[#183D32]">
                Order Total: {formatINR(inspectedOrder.orderAmount)}
              </span>
              <Link
                to="/admin/orders"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#183D32] text-white font-semibold hover:bg-[#245746]"
              >
                <ShoppingBag className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Manage in Orders</span>
              </Link>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  );
}
