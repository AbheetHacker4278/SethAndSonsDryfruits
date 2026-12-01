import { emitClarityEvent } from './clarity';

/**
 * Privacy-safe application analytics layer.
 * Deliberately accepts zero parameters on all event trackers so PII, prices, IDs,
 * coupon codes, margins, inventory counts, or addresses can never be transmitted.
 */
export function trackProductView(): boolean {
  return emitClarityEvent('product_view');
}

export function trackAddToCart(): boolean {
  return emitClarityEvent('add_to_cart');
}

export function trackRemoveFromCart(): boolean {
  return emitClarityEvent('remove_from_cart');
}

export function trackSearchUsed(): boolean {
  return emitClarityEvent('search_used');
}

export function trackCategoryView(): boolean {
  return emitClarityEvent('category_view');
}

export function trackCheckoutStarted(): boolean {
  return emitClarityEvent('checkout_started');
}

export function trackCouponApplied(): boolean {
  return emitClarityEvent('coupon_applied');
}

export function trackOrderPlaced(): boolean {
  return emitClarityEvent('order_placed');
}
