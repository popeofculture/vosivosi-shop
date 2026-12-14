/* Shared pure helpers for VOSIVOSI storefront, Seller Centre, and Administration */

const PUBLIC_PRODUCT_BUCKET_PREFIX = "/storage/v1/object/public/product-images/";

/**
 * Formats a ZMW currency value consistently across all workspaces (e.g. K1,250.00).
 * @param {number|string|null|undefined} amount
 * @param {string} symbol
 * @returns {string}
 */
export function formatZmw(amount, symbol = "K") {
  const numeric = Number(amount);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return (
    symbol +
    safe.toLocaleString("en-ZM", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  );
}

/**
 * Validates that a product image URL uses HTTPS (or localhost in local dev)
 * and belongs strictly to the configured Supabase project's public product-images bucket.
 * @param {unknown} candidateUrl
 * @param {string} supabaseUrl
 * @returns {boolean}
 */
export function isValidProductImageUrl(candidateUrl, supabaseUrl) {
  if (typeof candidateUrl !== "string" || !candidateUrl.trim() || !supabaseUrl) {
    return false;
  }
  try {
    const imageUrl = new URL(candidateUrl);
    const storageUrl = new URL(supabaseUrl);
    const isAllowedProtocol =
      imageUrl.protocol === "https:" ||
      (imageUrl.protocol === "http:" &&
        (imageUrl.hostname === "127.0.0.1" || imageUrl.hostname === "localhost") &&
        imageUrl.origin === storageUrl.origin);

    if (!isAllowedProtocol || imageUrl.origin !== storageUrl.origin) {
      return false;
    }
    if (!imageUrl.pathname.startsWith(PUBLIC_PRODUCT_BUCKET_PREFIX)) {
      return false;
    }
    const objectKey = decodeURIComponent(
      imageUrl.pathname.slice(PUBLIC_PRODUCT_BUCKET_PREFIX.length)
    );
    if (!objectKey || objectKey.includes("..") || objectKey.startsWith("/")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Filters and caps a product's image URL array to at most `maxCount` validated URLs.
 * @param {unknown} urls
 * @param {string} supabaseUrl
 * @param {number} maxCount
 * @returns {string[]}
 */
export function sanitizeProductImageUrls(urls, supabaseUrl, maxCount = 8) {
  if (!Array.isArray(urls)) return [];
  return urls
    .filter(url => isValidProductImageUrl(url, supabaseUrl))
    .slice(0, maxCount);
}

/**
 * Extracts the storage object path inside `product-images` from a validated public URL,
 * or returns null if the URL does not belong to this project's bucket.
 * @param {string} publicUrl
 * @param {string} supabaseUrl
 * @returns {string|null}
 */
export function extractProductImageStoragePath(publicUrl, supabaseUrl) {
  if (!isValidProductImageUrl(publicUrl, supabaseUrl)) return null;
  const parsed = new URL(publicUrl);
  return decodeURIComponent(
    parsed.pathname.slice(PUBLIC_PRODUCT_BUCKET_PREFIX.length)
  );
}

/**
 * Normalizes a human title/shop name into a URL-safe slug base.
 * @param {string} value
 * @param {number} maxLength
 * @param {string} fallback
 * @returns {string}
 */
export function slugifyBase(value, maxLength = 145, fallback = "product") {
  const normalized = String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLength)
    .replace(/-$/g, "");
  return normalized || fallback;
}

/**
 * Sanitizes a raw cart object loaded from localStorage.
 * @param {unknown} raw
 * @param {number} maxPerItem
 * @returns {Record<string, number>}
 */
export function sanitizeSavedCart(raw, maxPerItem = 99) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const [id, quantity] of Object.entries(raw)) {
    if (!id || id === "__proto__" || id === "constructor" || id === "prototype")
      continue;
    const qty = Number(quantity);
    if (Number.isInteger(qty) && qty > 0) {
      clean[id] = Math.min(qty, maxPerItem);
    }
  }
  return clean;
}

/**
 * Filters catalogue products by category and case-insensitive search query
 * across title, seller name, category, and description.
 * @param {Array<{t: string, v: string, c: string, d?: string}>} products
 * @param {string} selectedCategory
 * @param {string} rawQuery
 * @returns {Array}
 */
export function filterCatalogueProducts(
  products,
  selectedCategory = "All",
  rawQuery = ""
) {
  const q = String(rawQuery || "")
    .trim()
    .toLowerCase();
  return products.filter(product => {
    const matchesCategory =
      selectedCategory === "All" || product.c === selectedCategory;
    if (!matchesCategory) return false;
    if (!q) return true;
    const searchable = [product.t, product.v, product.c, product.d || ""]
      .join(" ")
      .toLowerCase();
    return searchable.includes(q);
  });
}

/**
 * Determines whether administrator moderation feedback should be displayed
 * on a seller's product card (only when the product is currently in an actionable/blocked state).
 * @param {string} currentStatus
 * @param {Array<{product_id: string, event_type: string, notes?: string, created_at: string}>} events
 * @param {string} productId
 */
export function getActiveModerationFeedback(currentStatus, events, productId) {
  if (!["rejected", "changes_requested", "suspended"].includes(currentStatus)) {
    return null;
  }
  if (!Array.isArray(events)) return null;
  return (
    events.find(
      e =>
        e.product_id === productId &&
        ["rejected", "changes_requested", "suspended"].includes(e.event_type)
    ) || null
  );
}

if (typeof globalThis !== "undefined") {
  globalThis.VOSI_SHARED = {
    formatZmw,
    isValidProductImageUrl,
    sanitizeProductImageUrls,
    extractProductImageStoragePath,
    slugifyBase,
    sanitizeSavedCart,
    filterCatalogueProducts,
    getActiveModerationFeedback
  };
}
