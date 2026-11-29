# SethAndSonsDryfruits

> **Seth And Sons DryFruits** — Artisanal Kashmiri Saffron, Himalayan Dry Fruits & Gourmet Reserves paired with an Enterprise ERP & Luxury Concierge Storefront.

---

## Visual Showcase

| Desktop View — Ivory Light Mode Hero & Live Variety Selector | Mobile View — Symmetrical Editorial Hero & Responsive Navbar |
| :---: | :---: |
| ![Desktop Hero Showcase in Light Mode with Sculpted Hindi Slogan, Flagship Category Pills, and Live Pista Varieties](docs/images/hero-desktop-showcase.jpg)<br><sub>*Desktop Light Mode Hero showcasing the sculpted satin-gold Devanagari slogan ("कुदरत का अनमोल उपहार, आपके अपनों के नाम।"), symmetrical lotus crest flourish, flagship category pills, highest-value Pista reserve preview, and interactive variety switcher.*</sub> | ![Mobile Hero Showcase with Centered Symmetrical Typography and Compact Framed Navbar](docs/images/hero-mobile-showcase.jpg)<br><sub>*Mobile responsive layout featuring crisp, centered slogan symmetry, touch-friendly dry-fruit category pills, CTAs, trust indicators, and a compact navbar with animated Light/Dark theme switch, cart badge, and framed menu toggle.*</sub> |

---

## Overview

**Seth And Sons DryFruits (Royal Harvest)** combines a refined luxury storefront with an operational Admin ERP backend:

- **Adaptive Luxury Theme System (Light & Dark Mode)**:
  - Warm Ivory Light Mode (`#FAF8F3`) paired with Obsidian Gold Dark Mode (`#10100F`), pre-paint initialized via `public/theme-init.js` to prevent flash-of-unstyled-content (FOUC).
  - Animated Sun/Moon `ThemeToggle` pill in the navbar with smooth GPU-composited radial Fade Flow transitions (`prefers-reduced-motion` compliant), scoped strictly to the storefront so the Admin portal preserves its dedicated workspace theme.
- **Redesigned Homepage Hero**:
  - Calligraphic Hindi display slogan (`Rozha One` / `Noto Serif Devanagari`) paired with a symmetrical lotus crest flourish.
  - Real flagship catalog showcase selecting the highest-value edible products across **Pista, Anjeer, Almonds, Cashew, Walnuts, Kishmish, and Kesar**, with all available category varieties browsable right below the showcase frame.
- **Inventory-First Storefront Catalog (`/catalog`)**:
  - Prioritizes in-stock harvests first, displays live inventory quantities, enforces pack-stock limits cleanly across catalog cards and cart drawer, and automatically selects available pack sizes (e.g., `500g` / `250g`) when default `1kg` packs are depleted.
  - Responsive grid/list cards, smooth scroll-to-top navigation across routes, and auto-closing mobile filter drawers that scroll smoothly to matching harvests.
- **Continuous Artisanal Video & Story Sections**:
  - Continuously looping, permanently muted harvest craft showcase alongside heritage sourcing narratives and custom hamper concierge workflows.
- **Admin ERP Suite**:
  - Role-based Admin & Staff workflows, catalog & pack variant pricing, supplier purchase orders, live stock auditing, customer insights, invoice generation, and PDF/CSV/Excel reporting.

---

## Tech Stack

- **Frontend**: React, TypeScript, Vite, Tailwind CSS
- **Backend & Persistence**: Node.js, Express, MongoDB / Mongoose
- **Testing**: Vitest (`tests/`), TypeScript Compiler (`tsc --noEmit`)

---

## Local Development & Verification

### 1. Prerequisites
- **Node.js** (v20 or v22 recommended)
- **MongoDB** (local or hosted cluster)

### 2. Install & Run
```bash
# Clone the repository
git clone https://github.com/AbheetHacker4278/SethAndSonsDryfruits.git
cd SethAndSonsDryfruits

# Install dependencies
npm install

# Start development servers
npm run dev
```

- **Storefront**: `http://localhost:3000`
- **Admin ERP Portal**: `http://localhost:8000`

### 3. Build & Tests
```bash
# TypeScript verification
npx tsc --noEmit

# Production build
npm run build

# Run test suites
npm test
```

---

## Deployment

This application is configured for **Vercel** (`vercel.json`) with unified routing for the **Customer Storefront** (`/`) and **Admin ERP Portal** (`/admin`):
- **Framework Preset**: `Vite`
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **Install Command**: `npm install`

Configure required runtime settings directly inside your hosting provider's secure dashboard before deploying.

---

## License
Private & Proprietary — Seth And Sons DryFruits. All rights reserved.
