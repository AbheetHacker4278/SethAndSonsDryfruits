import React from 'react';

/**
 * Full-bleed panoramic Kashmiri Himalayan mountain backdrop for Sign In and Sign Up.
 * Displays the complete high-resolution mountain vista cleanly behind frosted-glass auth forms
 * across desktop and mobile viewports in both Light and Dark themes.
 */
export function AuthMountainBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      {/* Theme canvas fallback behind the mountain */}
      <div className="absolute inset-0 bg-[#FAF6EE] dark:bg-[#0c0704]" />

      {/* Complete full-bleed crisp Kashmiri Himalayan mountain landscape */}
      <img
        src="/assets/auth-kashmir-mountains.jpg"
        alt=""
        loading="eager"
        decoding="async"
        className="w-full h-full object-cover object-center sm:object-[center_42%] opacity-100 dark:opacity-50 contrast-[1.03] saturate-[1.04] dark:brightness-[0.68] transition-opacity duration-500"
      />

      {/* Light mode subtle top/bottom edge blend */}
      <div
        className="absolute inset-0 dark:hidden"
        style={{
          background:
            'linear-gradient(180deg, rgba(250, 248, 243, 0.34) 0%, rgba(250, 248, 243, 0.06) 22%, rgba(250, 248, 243, 0.04) 78%, rgba(250, 248, 243, 0.28) 100%)',
        }}
      />

      {/* Dark mode subtle alpine vignette */}
      <div
        className="hidden dark:block absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(12, 7, 4, 0.16) 0%, rgba(12, 7, 4, 0.58) 84%, rgba(12, 7, 4, 0.84) 100%)',
        }}
      />
    </div>
  );
}

export default AuthMountainBackdrop;
