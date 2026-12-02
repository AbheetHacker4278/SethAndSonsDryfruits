import { useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  CreditCard,
  Filter,
  Layers,
  MapPin,
  RotateCcw,
  Search,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import type { OrderSourceTab } from './AdminOrdersAnalyticsStrip';

export interface AdminOrdersFilterState {
  fulfillmentSource: OrderSourceTab;
  status: string;
  paymentStatus: string;
  datePreset: string;
  dateFrom: string;
  dateTo: string;
  courier: string;
  locationType: string;
  locationQuery: string;
  customerType: string;
  sortBy: string;
  q: string;
}

export const DEFAULT_ORDERS_FILTERS: AdminOrdersFilterState = {
  fulfillmentSource: 'all',
  status: 'all',
  paymentStatus: 'all',
  datePreset: 'all',
  dateFrom: '',
  dateTo: '',
  courier: 'all',
  locationType: 'all',
  locationQuery: '',
  customerType: 'all',
  sortBy: 'newest',
  q: '',
};

interface AdminOrdersFiltersBarProps {
  draft: AdminOrdersFilterState;
  applied: AdminOrdersFilterState;
  courierOptions: string[];
  onDraftChange: (patch: Partial<AdminOrdersFilterState>) => void;
  onApply: () => void;
  onClearAll: () => void;
  onRemoveAppliedKey: (key: keyof AdminOrdersFilterState) => void;
}

export default function AdminOrdersFiltersBar({
  draft,
  applied,
  courierOptions,
  onDraftChange,
  onApply,
  onClearAll,
  onRemoveAppliedKey,
}: AdminOrdersFiltersBarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeChips: Array<{ key: keyof AdminOrdersFilterState; label: string }> = [];
  if (applied.fulfillmentSource !== 'all') {
    activeChips.push({
      key: 'fulfillmentSource',
      label: `Source: ${applied.fulfillmentSource === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}`,
    });
  }
  if (applied.datePreset !== 'all') {
    activeChips.push({
      key: 'datePreset',
      label:
        applied.datePreset === 'custom'
          ? `Dates: ${applied.dateFrom || '…'} → ${applied.dateTo || '…'}`
          : `Date: ${applied.datePreset.replace(/_/g, ' ')}`,
    });
  }
  if (applied.paymentStatus !== 'all') {
    activeChips.push({ key: 'paymentStatus', label: `Payment: ${applied.paymentStatus}` });
  }
  if (applied.status !== 'all') {
    activeChips.push({
      key: 'status',
      label: `Status: ${applied.status === 'placed' ? 'Pending' : applied.status === 'dispatched' ? 'Shipped' : applied.status.replace(/_/g, ' ')}`,
    });
  }
  if (applied.courier !== 'all') {
    activeChips.push({ key: 'courier', label: `Courier: ${applied.courier}` });
  }
  if (applied.locationType !== 'all') {
    activeChips.push({
      key: 'locationType',
      label: `Location: ${applied.locationType.replace(/_/g, ' ')}`,
    });
  }
  if (applied.locationQuery.trim()) {
    activeChips.push({ key: 'locationQuery', label: `City/State: ${applied.locationQuery}` });
  }
  if (applied.customerType !== 'all') {
    activeChips.push({
      key: 'customerType',
      label: `Customer: ${applied.customerType === 'first_time' ? 'First-Time' : 'Existing'}`,
    });
  }
  if (applied.q.trim()) {
    activeChips.push({ key: 'q', label: `Search: "${applied.q}"` });
  }

  return (
    <div className="rounded-2xl bg-white border border-[#E9E4D9] p-4 shadow-xs space-y-3">
      {/* Top Row: Search + Mobile Drawer Toggle + Clear / Apply */}
      <div className="flex flex-col md:flex-row md:items-center gap-2.5 justify-between">
        <div className="relative flex-1 min-w-0">
          <label htmlFor="orders-search-input" className="sr-only">
            Search orders by Order ID, Customer Name, Phone, Product, or AWB
          </label>
          <Search
            className="w-4 h-4 text-[#7B7E76] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="orders-search-input"
            type="search"
            value={draft.q}
            onChange={e => onDraftChange({ q: e.target.value })}
            placeholder="Search Order ID, Customer Name, Phone, Product Name, or AWB Number..."
            className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-[#FAF7EF] border border-[#E5DEC9] text-xs text-[#252923] placeholder-[#888B83] focus:outline-none focus:border-[#183D32]"
          />
          {draft.q && (
            <button
              type="button"
              onClick={() => onDraftChange({ q: '' })}
              aria-label="Clear search text"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7B7E76] hover:text-[#183D32] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileOpen(prev => !prev)}
            className="md:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E5DEC9] bg-[#FAF7EF] text-xs font-semibold text-[#183D32] cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Filters{activeChips.length > 0 ? ` (${activeChips.length})` : ''}</span>
          </button>

          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E5DEC9] bg-white hover:bg-[#FAF7EF] text-xs font-semibold text-[#5C6058] cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear Filters</span>
          </button>

          <button
            type="button"
            onClick={onApply}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold cursor-pointer shadow-xs transition-colors"
          >
            <Filter className="w-3.5 h-3.5 text-[#C8A96B]" aria-hidden="true" />
            <span>Apply Filters</span>
          </button>
        </div>
      </div>

      {/* Horizontal Filter Dropdowns (Collapsible on small screens) */}
      <div className={`${mobileOpen ? 'grid' : 'hidden'} md:grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-2.5 pt-1`}>
        {/* 1. Date Range */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-date-preset" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <Calendar className="w-3 h-3 text-[#8F6C2B]" aria-hidden="true" />
            <span>Date Range</span>
          </label>
          <select
            id="f-date-preset"
            value={draft.datePreset}
            onChange={e => onDraftChange({ datePreset: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All Dates</option>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="last_7">Last 7 Days</option>
            <option value="last_30">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="prev_month">Previous Month</option>
            <option value="custom">Custom Range</option>
          </select>
        </div>

        {/* 2. Order Source */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-source" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <Layers className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Order Source</span>
          </label>
          <select
            id="f-source"
            value={draft.fulfillmentSource}
            onChange={e => onDraftChange({ fulfillmentSource: e.target.value as OrderSourceTab })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All (Surat &amp; Non-Surat)</option>
            <option value="SURAT">Surat Only</option>
            <option value="NON_SURAT">Non-Surat Only</option>
          </select>
        </div>

        {/* 3. Payment Status */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-payment" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <CreditCard className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Payment Status</span>
          </label>
          <select
            id="f-payment"
            value={draft.paymentStatus}
            onChange={e => onDraftChange({ paymentStatus: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All Payments</option>
            <option value="pending">Pending</option>
            <option value="paid">Paid</option>
            <option value="cod">COD</option>
            <option value="failed">Failed</option>
            <option value="refund_pending">Refund Pending</option>
            <option value="refunded">Refunded</option>
          </select>
        </div>

        {/* 4. Order Status */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-status" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <CheckCircle2 className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Order Status</span>
          </label>
          <select
            id="f-status"
            value={draft.status}
            onChange={e => onDraftChange({ status: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All Statuses</option>
            <option value="placed">Pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="processing">Processing</option>
            <option value="packed">Packed</option>
            <option value="dispatched">Shipped</option>
            <option value="out_for_delivery">Out for Delivery</option>
            <option value="delivered">Delivered</option>
            <option value="cancelled">Cancelled</option>
            <option value="returned">Returned</option>
          </select>
        </div>

        {/* 5. Courier Partner */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-courier" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <Truck className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Courier</span>
          </label>
          <select
            id="f-courier"
            value={draft.courier}
            onChange={e => onDraftChange({ courier: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All Couriers</option>
            {courierOptions.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="unassigned">Unassigned</option>
          </select>
        </div>

        {/* 6. Customer Location */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-location" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <MapPin className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Location</span>
          </label>
          <select
            id="f-location"
            value={draft.locationType}
            onChange={e => onDraftChange({ locationType: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All Locations</option>
            <option value="surat">Surat</option>
            <option value="gujarat_other">Gujarat (Outside Surat)</option>
            <option value="other_states">Other States</option>
          </select>
        </div>

        {/* 7. Customer Type */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-cust-type" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <UserCheck className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Customer Type</span>
          </label>
          <select
            id="f-cust-type"
            value={draft.customerType}
            onChange={e => onDraftChange({ customerType: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="all">All Customers</option>
            <option value="existing">Existing Customers</option>
            <option value="first_time">First-Time Customers</option>
          </select>
        </div>

        {/* 8. Sort By */}
        <div className="rounded-xl border border-[#E5DEC9] bg-[#FAF7EF]/70 px-2.5 py-1.5">
          <label htmlFor="f-sort" className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#7B7E76]">
            <ArrowUpDown className="w-3 h-3 text-[#183D32]" aria-hidden="true" />
            <span>Sort Orders</span>
          </label>
          <select
            id="f-sort"
            value={draft.sortBy}
            onChange={e => onDraftChange({ sortBy: e.target.value })}
            className="w-full bg-transparent text-xs font-semibold text-[#183D32] pt-0.5 focus:outline-none cursor-pointer"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="amount_desc">Highest Order Amount</option>
            <option value="amount_asc">Lowest Order Amount</option>
            <option value="updated">Recently Updated</option>
            <option value="pending_first">Pending First</option>
          </select>
        </div>
      </div>

      {/* Conditional Row: Custom Date Range & Custom Location Text Search */}
      {(draft.datePreset === 'custom' || mobileOpen) && (
        <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-[#F3EEE4] text-xs">
          {draft.datePreset === 'custom' && (
            <>
              <div className="flex items-center gap-1.5">
                <label htmlFor="f-date-from" className="text-[#5C6058] font-medium">From:</label>
                <input
                  id="f-date-from"
                  type="date"
                  value={draft.dateFrom}
                  onChange={e => onDraftChange({ dateFrom: e.target.value })}
                  className="px-2.5 py-1.5 rounded-lg bg-[#FAF7EF] border border-[#E5DEC9] text-[#183D32]"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label htmlFor="f-date-to" className="text-[#5C6058] font-medium">To:</label>
                <input
                  id="f-date-to"
                  type="date"
                  value={draft.dateTo}
                  onChange={e => onDraftChange({ dateTo: e.target.value })}
                  className="px-2.5 py-1.5 rounded-lg bg-[#FAF7EF] border border-[#E5DEC9] text-[#183D32]"
                />
              </div>
            </>
          )}

          <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
            <MapPin className="w-3.5 h-3.5 text-[#8F6C2B] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={draft.locationQuery}
              onChange={e => onDraftChange({ locationQuery: e.target.value })}
              placeholder="Filter by specific City, State, or PIN code..."
              aria-label="Filter by specific location"
              className="w-full max-w-xs px-2.5 py-1.5 rounded-lg bg-[#FAF7EF] border border-[#E5DEC9] text-xs text-[#252923]"
            />
          </div>
        </div>
      )}

      {draft.datePreset !== 'custom' && !mobileOpen && (
        <div className="flex items-center gap-2 pt-0.5 text-xs">
          <MapPin className="w-3.5 h-3.5 text-[#8F6C2B] shrink-0" aria-hidden="true" />
          <input
            type="text"
            value={draft.locationQuery}
            onChange={e => onDraftChange({ locationQuery: e.target.value })}
            placeholder="Custom location search (City, State, or PIN code)..."
            aria-label="Custom location search"
            className="w-full sm:w-72 px-2.5 py-1 rounded-lg bg-[#FAF7EF] border border-[#E5DEC9] text-[11px] text-[#252923] placeholder-[#888B83]"
          />
        </div>
      )}

      {/* Active Filter Chips */}
      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#F3EEE4]">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7B7E76] mr-1">
            Active:
          </span>
          {activeChips.map(chip => (
            <button
              key={chip.key}
              type="button"
              onClick={() => onRemoveAppliedKey(chip.key)}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E7F3EE] hover:bg-[#D4EAE0] text-[#183D32] text-[11px] font-medium cursor-pointer transition-colors"
            >
              <span>{chip.label}</span>
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
