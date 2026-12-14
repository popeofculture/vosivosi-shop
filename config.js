const VOSI_CONFIG = {
  currency: "K",
  currencyCode: "ZMW",
  merchantWhatsApp: "",
  country: "ZM",
  countryName: "Zambia",
  checkoutEnabled: false,
  supabaseUrl: "https://akbjwzkbxluaiedgfdqe.supabase.co",
  supabasePublishableKey: "sb_publishable_XCN7V8YDFRuVGQdu7Xy0Qg_j9Fe6Gt-"
};

window.VOSI_CONFIG = VOSI_CONFIG;

// Runtime fail-closed guard: even if a static preview deployment skips `npm run build`,
// non-production preview hosts (*.vercel.app, *.pages.dev, *staging*) will NEVER connect
// to the Production Supabase project (`akbjwzkbxluaiedgfdqe`).
(() => {
  if (typeof window === "undefined" || !window.location) return;
  const host = window.location.hostname.toLowerCase();
  const isProdOrLocalHost =
    host === "vosivosi.shop" ||
    host === "www.vosivosi.shop" ||
    host === "localhost" ||
    host === "127.0.0.1";
  const isPreviewHost =
    !isProdOrLocalHost &&
    (host.endsWith(".vercel.app") ||
      host.endsWith(".pages.dev") ||
      host.includes("staging"));
  if (
    isPreviewHost &&
    window.VOSI_CONFIG.supabaseUrl.includes("akbjwzkbxluaiedgfdqe")
  ) {
    console.error(
      "VOSIVOSI SAFETY BLOCK: Preview host attempted to fall back to Production Supabase. Connection blocked until vosivosi-staging env vars are configured."
    );
    window.VOSI_CONFIG = {
      ...window.VOSI_CONFIG,
      checkoutEnabled: false,
      supabaseUrl: "",
      supabasePublishableKey: "",
      blockedReason: "preview_pointing_to_production"
    };
  }
})();
