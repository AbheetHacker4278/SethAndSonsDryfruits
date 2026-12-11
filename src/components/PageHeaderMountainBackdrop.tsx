/**
 * Shared full-bleed Kashmiri Himalayan mountain backdrop for page header banners
 * (Catalog, Orders & Shipment History), with directional Light/Dark contrast veils.
 */
export function PageHeaderMountainBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      <img
        src="/assets/auth-kashmir-mountains.jpg"
        alt=""
        loading="eager"
        decoding="async"
        className="w-full h-full object-cover object-[center_32%] opacity-95 dark:opacity-50 contrast-[1.03] saturate-[1.05] dark:brightness-[0.68] transition-opacity duration-500"
      />
      {/* Light Mode directional clarity veil keeping headline, copy & buttons crisp */}
      <div
        className="absolute inset-0 dark:hidden"
        style={{
          background:
            'linear-gradient(90deg, rgba(250, 248, 243, 0.78) 0%, rgba(250, 248, 243, 0.42) 48%, rgba(250, 248, 243, 0.24) 100%), linear-gradient(180deg, rgba(250, 248, 243, 0.56) 0%, rgba(250, 248, 243, 0.08) 45%, rgba(250, 248, 243, 0.66) 100%)',
        }}
      />
      {/* Dark Mode atmospheric contrast veil */}
      <div
        className="hidden dark:block absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(13, 8, 5, 0.82) 0%, rgba(13, 8, 5, 0.48) 52%, rgba(13, 8, 5, 0.34) 100%), linear-gradient(180deg, rgba(13, 8, 5, 0.62) 0%, rgba(13, 8, 5, 0.24) 45%, rgba(13, 8, 5, 0.85) 100%)',
        }}
      />
    </div>
  );
}

export default PageHeaderMountainBackdrop;
