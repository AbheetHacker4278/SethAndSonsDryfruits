import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import Navbar from '../src/components/Navbar';
import { AuthProvider } from '../src/context/AuthContext';
import { ThemeProvider } from '../src/context/ThemeContext';
import {
  DEFAULT_NAVBAR_ITEMS,
  isSafeNavPath,
  normalizeNavbarItems,
} from '../shared/navbarDefaults';

describe('Admin Website Settings — User Storefront Navbar Controls', () => {
  it('validates safe navigation paths and sanitizes navbar items cleanly', () => {
    expect(isSafeNavPath('/')).toBe(true);
    expect(isSafeNavPath('/catalog?category=mix')).toBe(true);
    expect(isSafeNavPath('/#story')).toBe(true);
    expect(isSafeNavPath('https://sethandsonsdryfruits.vercel.app')).toBe(true);
    expect(isSafeNavPath('javascript:alert(1)')).toBe(false);
    expect(isSafeNavPath('data:text/html,xss')).toBe(false);
    expect(isSafeNavPath('')).toBe(false);

    // Fallback when field is missing in legacy DB documents
    expect(normalizeNavbarItems(undefined)).toEqual(DEFAULT_NAVBAR_ITEMS);

    // Add, Edit, Hide, Remove & unsafe URL filtering
    const updated = normalizeNavbarItems([
      { id: 'home', label: 'Maison', path: '/', visible: true, icon: 'home' },
      { id: 'catalog', label: 'Catalog', path: '/catalog', visible: false, icon: 'catalog' },
      { id: 'xss', label: 'Bad', path: 'javascript:alert(1)', visible: true, icon: 'link' },
      { id: 'custom-gifting', label: 'Festival Hampers', path: '/custom-order', visible: true, openInNewTab: false, icon: 'gift' },
    ]);

    expect(updated).toHaveLength(3);
    expect(updated[0]).toMatchObject({ id: 'home', label: 'Maison', visible: true });
    expect(updated[1]).toMatchObject({ id: 'catalog', label: 'Catalog', visible: false });
    expect(updated[2]).toMatchObject({ id: 'custom-gifting', label: 'Festival Hampers', visible: true });
  });

  it('wires navbarItems across backend schema, AdminWebsiteSettings UI, and dynamic Navbar renderer', () => {
    const adminSettingsSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/admin/AdminWebsiteSettings.tsx'),
      'utf8'
    );
    const mongoSrc = readFileSync(resolve(process.cwd(), 'server/db/mongo.ts'), 'utf8');
    const adminErpSrc = readFileSync(resolve(process.cwd(), 'server/routes/adminErp.ts'), 'utf8');
    const navbarSrc = readFileSync(resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');

    expect(mongoSrc).toContain('navbarItems: DEFAULT_NAVBAR_ITEMS');
    expect(mongoSrc).toContain('normalizeNavbarItems(src.navbarItems)');
    expect(adminErpSrc).toContain('navbarItems:');
    expect(adminErpSrc).toContain('normalizeNavbarItems(input.navbarItems)');

    // Admin Website Settings supports Add, Hide/Show, Remove, Edit, Update & Restore Defaults
    expect(adminSettingsSrc).toContain('User Navbar Navigation Links');
    expect(adminSettingsSrc).toContain('Add New Navbar Option');
    expect(adminSettingsSrc).toContain('handleAddNavbarItem');
    expect(adminSettingsSrc).toContain('handleUpdateNavbarItem');
    expect(adminSettingsSrc).toContain('handleRemoveNavbarItem');
    expect(adminSettingsSrc).toContain('Update Navbar');
    expect(adminSettingsSrc).toContain('Restore Defaults');

    // Storefront Navbar reads publicSettings.website.navbarItems and filters visible items
    expect(navbarSrc).toContain('publicSettings?.website?.navbarItems');
    expect(navbarSrc).toContain('item.visible !== false');
  });

  it('renders default storefront navbar items dynamically', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            AuthProvider,
            null,
            React.createElement(Navbar, { selectedCount: 2 })
          )
        )
      )
    );

    const decodedHtml = html.replace(/&amp;/g, '&');
    for (const item of DEFAULT_NAVBAR_ITEMS) {
      expect(decodedHtml).toContain(item.label);
    }
  });
});
