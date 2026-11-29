export type NavbarIconKey =
  | 'home'
  | 'catalog'
  | 'gift'
  | 'shield'
  | 'clock'
  | 'headphones'
  | 'link';

export interface NavbarItemConfig {
  id: string;
  label: string;
  path: string;
  visible: boolean;
  openInNewTab?: boolean;
  icon?: NavbarIconKey;
}

const VALID_ICON_KEYS: ReadonlySet<NavbarIconKey> = new Set([
  'home',
  'catalog',
  'gift',
  'shield',
  'clock',
  'headphones',
  'link',
]);

export const DEFAULT_NAVBAR_ITEMS: NavbarItemConfig[] = [
  {
    id: 'home',
    label: 'Home',
    path: '/',
    visible: true,
    openInNewTab: false,
    icon: 'home',
  },
  {
    id: 'catalog',
    label: 'Catalog',
    path: '/catalog',
    visible: true,
    openInNewTab: false,
    icon: 'catalog',
  },
  {
    id: 'custom-order',
    label: 'Custom Demand',
    path: '/custom-order',
    visible: true,
    openInNewTab: false,
    icon: 'gift',
  },
  {
    id: 'story',
    label: 'Ownership & Legal Declaration',
    path: '/#story',
    visible: true,
    openInNewTab: false,
    icon: 'shield',
  },
  {
    id: 'orders',
    label: 'Orders',
    path: '/orders',
    visible: true,
    openInNewTab: false,
    icon: 'clock',
  },
  {
    id: 'customer-service',
    label: 'Customer Service',
    path: '/customer-service',
    visible: true,
    openInNewTab: false,
    icon: 'headphones',
  },
];

export function isSafeNavPath(value: string): boolean {
  const clean = value.trim();
  if (!clean) return false;
  return (
    clean.startsWith('/') ||
    clean.startsWith('#') ||
    clean.startsWith('https://') ||
    clean.startsWith('http://')
  );
}

export function normalizeNavbarItems(raw: unknown): NavbarItemConfig[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_NAVBAR_ITEMS.map(item => ({ ...item }));
  }

  const normalized: NavbarItemConfig[] = [];
  const seenIds = new Set<string>();

  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const item = entry as Record<string, unknown>;
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 60) : '';
    const path = typeof item.path === 'string' ? item.path.trim().slice(0, 300) : '';
    if (!label || !isSafeNavPath(path)) return;

    let id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 60)
        : `nav_${idx + 1}`;
    if (seenIds.has(id)) {
      id = `${id}_${idx + 1}`;
    }
    seenIds.add(id);

    const rawIcon = typeof item.icon === 'string' ? (item.icon as NavbarIconKey) : 'link';
    const icon: NavbarIconKey = VALID_ICON_KEYS.has(rawIcon) ? rawIcon : 'link';

    normalized.push({
      id,
      label,
      path,
      visible: item.visible !== false,
      openInNewTab: Boolean(item.openInNewTab),
      icon,
    });
  });

  return normalized;
}
