import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, it, expect } from "vitest";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("HTML Static Security, CSP Compliance & Accessibility Structure", () => {
  it("contains zero inline <style> blocks, inline style attributes, or external CDN scripts across index.html, seller.html, and admin.html (F-02, F-16)", async () => {
    for (const file of ["index.html", "seller.html", "admin.html"]) {
      const html = await readFile(path.join(rootDir, file), "utf8");
      const dom = new JSDOM(html);
      const doc = dom.window.document;

      expect(doc.querySelectorAll("style").length, `${file} inline <style>`).toBe(0);
      expect(
        doc.querySelectorAll("[style]").length,
        `${file} inline style="..." attribute`
      ).toBe(0);

      const scripts = [...doc.querySelectorAll("script")];
      for (const s of scripts) {
        const src = s.getAttribute("src") || "";
        expect(src.length > 0, `${file} must not contain inline <script>`).toBe(
          true
        );
        expect(src.startsWith("http"), `${file} external script ${src}`).toBe(false);
      }
    }
  });

  it("wires valid ARIA tab/tabpanel roles, search labels, and non-blank fallback states (F-02, F-18)", async () => {
    const indexHtml = await readFile(path.join(rootDir, "index.html"), "utf8");
    const indexDoc = new JSDOM(indexHtml).window.document;

    // Search inputs have accessible labels
    expect(indexDoc.querySelector('label[for="q"]')).not.toBeNull();
    expect(indexDoc.querySelector('label[for="scat"]')).not.toBeNull();

    // ARIA tabs match tabpanels
    const tabs = [...indexDoc.querySelectorAll('[role="tab"]')];
    expect(tabs.length).toBe(3);
    for (const tab of tabs) {
      const panelId = tab.getAttribute("aria-controls");
      const panel = indexDoc.getElementById(panelId);
      expect(panel, `tabpanel #${panelId}`).not.toBeNull();
      expect(panel.getAttribute("role")).toBe("tabpanel");
    }

    // Password reset controls exist across all 3 portals (F-15)
    expect(indexDoc.getElementById("authForgotToggle")).not.toBeNull();

    const sellerDoc = new JSDOM(
      await readFile(path.join(rootDir, "seller.html"), "utf8")
    ).window.document;
    expect(sellerDoc.getElementById("sellerForgotBtn")).not.toBeNull();
    // Seller Centre renders visible loading state instead of 3 hidden sections (F-02)
    expect(sellerDoc.getElementById("sellerPending").hasAttribute("hidden")).toBe(
      false
    );
    // Seller profile contact fields are required (F-06)
    expect(
      sellerDoc.getElementById("profileEditEmail").hasAttribute("required")
    ).toBe(true);
    expect(
      sellerDoc.getElementById("profileEditPhone").hasAttribute("required")
    ).toBe(true);
    expect(
      sellerDoc.getElementById("profileEditCity").hasAttribute("required")
    ).toBe(true);

    const adminDoc = new JSDOM(
      await readFile(path.join(rootDir, "admin.html"), "utf8")
    ).window.document;
    expect(adminDoc.getElementById("adminForgotBtn")).not.toBeNull();
    expect(adminDoc.getElementById("adminMfaCode")).not.toBeNull();
    expect(adminDoc.querySelector('label[for="adminEmail"]')).not.toBeNull();
    expect(adminDoc.querySelector('label[for="adminPassword"]')).not.toBeNull();
  });

  it("renders storefront catalogue cards with validated thumbnail URLs and blocks checkout submission when checkoutEnabled is false (F-03, F-19)", async () => {
    const indexHtml = await readFile(path.join(rootDir, "index.html"), "utf8");
    const dom = new JSDOM(indexHtml, {
      url: "https://vosivosi.shop/",
      runScripts: "outside-only"
    });
    const { window } = dom;

    // Polyfill HTMLDialogElement methods missing in JSDOM
    window.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    window.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    window.HTMLElement.prototype.scrollIntoView = function () {};
    window.matchMedia = () => ({ matches: true });

    window.VOSI_CONFIG = {
      currency: "K",
      currencyCode: "ZMW",
      country: "ZM",
      countryName: "Zambia",
      checkoutEnabled: false,
      supabaseUrl: "https://akbjwzkbxluaiedgfdqe.supabase.co",
      supabasePublishableKey: "sb_publishable_test"
    };
    window.VOSI_CATEGORIES = [{ n: "Solar & Power", i: "☀️" }];
    window.VOSI_PRODUCTS = [];

    // Mock fetch returning 1 product whose FIRST image_url is an untrusted external URL
    // and SECOND image_url is a valid Supabase Storage URL
    let rpcCalled = false;
    window.VOSI_SUPABASE = {
      rpc: async () => {
        rpcCalled = true;
        return { data: null, error: new Error("Should not be called") };
      }
    };

    const validImg =
      "https://akbjwzkbxluaiedgfdqe.supabase.co/storage/v1/object/public/product-images/seller-1/fan.jpg";
    window.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => [
        {
          id: "prod-1",
          seller_id: "seller-1",
          name: "Solar Desk Fan",
          description: "Silent brushless motor",
          price: 650,
          image_urls: ["https://untrusted.example.com/beacon.jpg", validImg],
          stock_quantity: 4,
          status: "active",
          owner_type: "seller",
          categories: { name: "Solar & Power" },
          sellers: { business_name: "Lusaka Solar Hub" }
        }
      ]
    });

    // Execute shared helpers + app.js inside JSDOM via bundled evaluation
    const { build } = await import("esbuild");
    const bundled = await build({
      entryPoints: [path.join(rootDir, "app.js")],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser"
    });
    window.eval(bundled.outputFiles[0].text);

    // Wait a tick for async loadLiveProducts()
    await new Promise(resolve => setTimeout(resolve, 30));

    const cardImg = window.document.querySelector("#grid .card img");
    expect(cardImg).not.toBeNull();
    // F-03: Untrusted first URL was rejected; valid second URL became card thumbnail!
    expect(cardImg.getAttribute("src")).toBe(validImg);
    expect(window.document.querySelector("#grid .vendor").textContent).toBe(
      "Seller: Lusaka Solar Hub"
    );
    expect(window.document.querySelector("#grid .price").textContent).toBe(
      "K650.00"
    );

    // Add to cart and click checkout while checkoutEnabled = false (F-19)
    window.document.querySelector("#grid .add").click();
    expect(window.document.getElementById("count").textContent).toBe("1");
    expect(window.document.getElementById("checkout").textContent).toBe(
      "Checkout opening soon"
    );

    await window.document.getElementById("checkout").click();
    expect(window.document.getElementById("checkoutDialog").open).toBeFalsy();
    expect(rpcCalled).toBe(false);
  });

  it("supports storefront Load more pagination (48 per page) and Escape-key cart drawer dismissal (F-17, F-18)", async () => {
    const indexHtml = await readFile(path.join(rootDir, "index.html"), "utf8");
    const dom = new JSDOM(indexHtml, {
      url: "https://vosivosi.shop/",
      runScripts: "outside-only"
    });
    const { window } = dom;

    window.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    window.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    window.HTMLElement.prototype.scrollIntoView = function () {};
    window.matchMedia = () => ({ matches: true });

    window.VOSI_CONFIG = {
      currency: "K",
      currencyCode: "ZMW",
      country: "ZM",
      countryName: "Zambia",
      checkoutEnabled: false,
      supabaseUrl: "https://akbjwzkbxluaiedgfdqe.supabase.co",
      supabasePublishableKey: "sb_publishable_test"
    };
    window.VOSI_CATEGORIES = [{ n: "Solar & Power", i: "☀️" }];
    window.VOSI_PRODUCTS = [];

    let fetchCount = 0;
    window.fetch = async url => {
      fetchCount += 1;
      const offsetMatch = String(url).match(/offset=(\d+)/);
      const offset = offsetMatch ? Number(offsetMatch[1]) : 0;
      const count = offset === 0 ? 49 : 3; // 49 signals hasMoreProducts = true on page 1 (CATALOGUE_PAGE_SIZE = 48)
      const rows = Array.from({ length: count }, (_, idx) => ({
        id: `prod-${offset + idx + 1}`,
        seller_id: null,
        owner_type: "platform",
        name: `Solar Item ${offset + idx + 1}`,
        description: "Reliable backup power",
        price: 100 + idx,
        image_urls: [],
        stock_quantity: 5,
        status: "active",
        categories: { name: "Solar & Power" },
        sellers: null
      }));
      return { ok: true, status: 200, json: async () => rows };
    };

    const { build } = await import("esbuild");
    const bundled = await build({
      entryPoints: [path.join(rootDir, "app.js")],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser"
    });
    window.eval(bundled.outputFiles[0].text);
    await new Promise(resolve => setTimeout(resolve, 30));

    // Page 1 renders 48 cards and shows #loadMoreWrap
    expect(window.document.querySelectorAll("#grid .card").length).toBe(48);
    expect(window.document.getElementById("loadMoreWrap").hidden).toBe(false);

    // Click Load more -> fetches offset=48, appends 3 cards -> 51 total, hides Load more
    window.document.getElementById("loadMoreBtn").click();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(fetchCount).toBe(2);
    expect(window.document.querySelectorAll("#grid .card").length).toBe(51);
    expect(window.document.getElementById("loadMoreWrap").hidden).toBe(true);

    // Open cart drawer and press Escape -> drawer closes
    window.document.getElementById("cartbtn").click();
    expect(window.document.getElementById("drawer").classList.contains("open")).toBe(
      true
    );
    window.document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    expect(window.document.getElementById("drawer").classList.contains("open")).toBe(
      false
    );
  });
});
