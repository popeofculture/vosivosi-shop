import { describe, it, expect } from "vitest";
import {
  formatZmw,
  isValidProductImageUrl,
  sanitizeProductImageUrls,
  extractProductImageStoragePath,
  slugifyBase,
  sanitizeSavedCart,
  filterCatalogueProducts,
  getActiveModerationFeedback
} from "../../lib/vosivosi-shared.js";

const SUPABASE_URL = "https://akbjwzkbxluaiedgfdqe.supabase.co";

describe("vosivosi-shared pure helpers", () => {
  it("formats ZMW prices consistently with two decimal places (F-05b)", () => {
    expect(formatZmw(0)).toBe("K0.00");
    expect(formatZmw(49.5)).toBe("K49.50");
    expect(formatZmw("1250")).toBe("K1,250.00");
    expect(formatZmw(null)).toBe("K0.00");
    expect(formatZmw("not-a-number")).toBe("K0.00");
  });

  it("strictly validates Supabase Storage product image URLs and rejects unsafe schemes/origins (F-03)", () => {
    const valid =
      "https://akbjwzkbxluaiedgfdqe.supabase.co/storage/v1/object/public/product-images/platform/fan-1.jpg";
    expect(isValidProductImageUrl(valid, SUPABASE_URL)).toBe(true);
    expect(isValidProductImageUrl("", SUPABASE_URL)).toBe(false);
    expect(isValidProductImageUrl("javascript:alert(1)", SUPABASE_URL)).toBe(false);
    expect(
      isValidProductImageUrl(
        "http://akbjwzkbxluaiedgfdqe.supabase.co/storage/v1/object/public/product-images/a.jpg",
        SUPABASE_URL
      )
    ).toBe(false);
    expect(
      isValidProductImageUrl(
        "https://evil.example.com/storage/v1/object/public/product-images/a.jpg",
        SUPABASE_URL
      )
    ).toBe(false);
    expect(
      isValidProductImageUrl(
        "https://akbjwzkbxluaiedgfdqe.supabase.co/storage/v1/object/public/other-bucket/a.jpg",
        SUPABASE_URL
      )
    ).toBe(false);
    expect(
      isValidProductImageUrl(
        "https://akbjwzkbxluaiedgfdqe.supabase.co/storage/v1/object/public/product-images/../secret",
        SUPABASE_URL
      )
    ).toBe(false);

    const mixed = ["https://evil.tracker.example/pixel.png", valid, ""];
    expect(sanitizeProductImageUrls(mixed, SUPABASE_URL)).toEqual([valid]);
    expect(extractProductImageStoragePath(valid, SUPABASE_URL)).toBe(
      "platform/fan-1.jpg"
    );
    expect(extractProductImageStoragePath(mixed[0], SUPABASE_URL)).toBeNull();
  });

  it("generates safe URL slugs and falls back cleanly", () => {
    expect(slugifyBase("Lusaka Solar & Power!")).toBe("lusaka-solar-power");
    expect(slugifyBase("   !!!   ", 55, "seller")).toBe("seller");
  });

  it("sanitizes saved cart entries against negative/non-integer/prototype pollution", () => {
    const dirty = JSON.parse(
      '{"prod-1": 3, "prod-2": 500, "prod-3": -2, "prod-4": 1.5, "__proto__": 2}'
    );
    expect(sanitizeSavedCart(dirty, 99)).toEqual({
      "prod-1": 3,
      "prod-2": 99
    });
  });

  it("searches across product title, seller, category AND description (F-05b)", () => {
    const items = [
      {
        t: "Portable Solar Fan",
        v: "Lusaka Solar Hub",
        c: "Solar & Power",
        d: "Built-in 20000mAh lithium battery for load-shedding"
      },
      {
        t: "Cotton Chitenge Dress",
        v: "Ndola Tailors",
        c: "Fashion",
        d: "Handmade in Copperbelt"
      }
    ];
    expect(filterCatalogueProducts(items, "All", "20000mah")).toHaveLength(1);
    expect(filterCatalogueProducts(items, "Fashion", "20000mah")).toHaveLength(0);
    expect(filterCatalogueProducts(items, "Fashion", "copperbelt")).toHaveLength(1);
  });

  it("displays admin moderation feedback only when product status requires attention (F-06)", () => {
    const events = [
      {
        product_id: "p1",
        event_type: "changes_requested",
        notes: "Upload clearer front photo",
        created_at: "2026-12-12T10:00:00Z"
      }
    ];
    expect(
      getActiveModerationFeedback("changes_requested", events, "p1")?.notes
    ).toBe("Upload clearer front photo");
    // Once approved or resubmitted, stale rejection banner is hidden
    expect(getActiveModerationFeedback("active", events, "p1")).toBeNull();
    expect(getActiveModerationFeedback("pending_review", events, "p1")).toBeNull();
  });
});
