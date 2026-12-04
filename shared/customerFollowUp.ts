export function computeDaysSinceCreated(createdAt?: string | null, nowMs: number = Date.now()): number {
  if (!createdAt) return 0;
  const parsed = Date.parse(String(createdAt));
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 86400_000));
}

export function formatAccountAgeLabel(days: number): string {
  const safeDays = Math.max(0, Math.floor(Number(days) || 0));
  if (safeDays === 0) return 'Today (0 days)';
  if (safeDays === 1) return '1 day passed';
  return `${safeDays} days passed`;
}

export interface AutoWrittenFollowUpEmail {
  subject: string;
  previewText: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
}

export function buildNoOrderFollowUpCopy(params: {
  name?: string | null;
  daysSinceCreated: number;
}): AutoWrittenFollowUpEmail {
  const fullName = String(params.name || 'Valued Patron').trim() || 'Valued Patron';
  const firstName = fullName.split(/\s+/)[0] || fullName;
  const days = Math.max(0, Math.floor(Number(params.daysSinceCreated) || 0));

  const timeLine =
    days === 0
      ? 'since you created your Seth And Sons DryFruits account earlier today'
      : days === 1
        ? '1 day has passed since you created your Seth And Sons DryFruits account'
        : `${days} days have passed since you created your Seth And Sons DryFruits account`;

  const preheaderTime =
    days === 0 ? 'earlier today' : days === 1 ? '1 day ago' : `${days} days ago`;

  return {
    subject: `We'd love to help with your first order, ${firstName}`,
    previewText: `You created your Seth And Sons account ${preheaderTime} — let us know what held you back or how we can help.`,
    message:
      `Dear ${fullName},\n\n` +
      `We noticed that ${timeLine}, and you haven't placed your first order with us yet.\n\n` +
      `We would sincerely love to understand if anything held you back or if we can assist you with anything:\n` +
      `• Choosing specific dry fruit grades, origins, or pack sizes (250g, 500g, 1kg, or custom weights)\n` +
      `• Questions about pricing, bulk orders, or festive/corporate gifting\n` +
      `• Delivery timelines or payment support\n\n` +
      `You can simply reply to this email with your feedback or preferences—our concierge team will be glad to assist you right away.`,
    ctaText: 'Explore Fresh Harvest',
    ctaUrl: '/catalog',
  };
}
