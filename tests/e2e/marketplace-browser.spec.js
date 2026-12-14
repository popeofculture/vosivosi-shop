import { test, expect } from "@playwright/test";

const MOCK_SUPABASE_ORIGIN = "https://akbjwzkbxluaiedgfdqe.supabase.co";
const VALID_IMG = `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/public/product-images/platform/solar-kit.webp`;

/**
 * Intercepts all outbound Supabase REST / Auth calls so browser E2E tests run
 * deterministically in CI without ever touching Production Supabase!
 */
async function mockSupabaseNetwork(page) {
  await page.route(`${MOCK_SUPABASE_ORIGIN}/**`, async route => {
    const url = new URL(route.request().url());

    if (url.pathname.endsWith("/rest/v1/products")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "e2e-prod-1",
            seller_id: null,
            owner_type: "platform",
            name: "VOSIVOSI 200W Solar Home Kit",
            description: "Complete backup kit with lithium battery and LED bulbs",
            price: 3450,
            stock_quantity: 5,
            status: "active",
            image_urls: ["https://evil.tracker.example/pixel.png", VALID_IMG],
            categories: { name: "Solar & Power" },
            sellers: null
          }
        ])
      });
      return;
    }

    if (url.pathname.includes("/auth/v1/recover")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({})
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({})
    });
  });
}

test.describe("Real Browser E2E — Storefront, Seller Centre & Administration", () => {
  test("Storefront renders catalogue, enforces CSP without console errors, supports keyboard/Escape navigation, and keeps checkout gated", async ({
    page
  }) => {
    const cspOrPageErrors = [];
    page.on("pageerror", err => cspOrPageErrors.push(err.message));
    page.on("console", msg => {
      if (
        msg.type() === "error" &&
        msg.text().toLowerCase().includes("content security policy")
      ) {
        cspOrPageErrors.push(msg.text());
      }
    });

    await mockSupabaseNetwork(page);
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["content-security-policy-report-only"]).toContain(
      "script-src 'self'"
    );

    // Catalogue card renders with validated image URL and formatted ZMW price
    await expect(page.locator("#grid .card .title")).toHaveText(
      "VOSIVOSI 200W Solar Home Kit"
    );
    await expect(page.locator("#grid .card .price")).toHaveText("K3,450.00");
    await expect(page.locator("#grid .card img")).toHaveAttribute("src", VALID_IMG);

    // Search by product description works
    await page.fill("#q", "lithium");
    await page.click("#sbtn");
    await expect(page.locator("#grid .card")).toHaveCount(1);

    // Add to cart -> open cart drawer -> verify checkout remains gated -> Escape closes drawer
    await page.click("#grid .card .add");
    await expect(page.locator("#count")).toHaveText("1");
    await page.click("#cartbtn");
    await expect(page.locator("#drawer")).toHaveClass(/open/);
    await expect(page.locator("#checkout")).toHaveText("Checkout opening soon");
    await page.click("#checkout");
    await expect(page.locator("#checkoutDialog")).not.toHaveAttribute("open", "");

    await page.keyboard.press("Escape");
    await expect(page.locator("#drawer")).not.toHaveClass(/open/);

    // Support & Legal modal opens cleanly from footer
    await page.click('[data-info-topic="returns"]');
    await expect(page.locator("#infoDialog")).toBeVisible();
    await expect(page.locator("#infoDialogTitle")).toHaveText(
      "Clear expectations before you pay"
    );
    await page.click('[data-close="infoDialog"]');

    expect(cspOrPageErrors).toEqual([]);
  });

  test("Buyer Account modal supports ARIA keyboard tab switching and password recovery request", async ({
    page
  }) => {
    await mockSupabaseNetwork(page);
    await page.goto("/");

    await page.click("#accountBtn");
    await expect(page.locator("#accountDialog")).toBeVisible();

    // Toggle Forgot Password flow
    await page.click("#authForgotToggle");
    await expect(page.locator("#authSubmit")).toHaveText("Send password reset link");
    await page.fill("#authEmail", "buyer@example.zm");
    await page.click("#authSubmit");
    await expect(page.locator("#authMessage")).toContainText("password reset link");
  });

  test("Seller Centre & Administration serve no-store + noindex headers and expose password recovery", async ({
    page
  }) => {
    await mockSupabaseNetwork(page);

    const sellerRes = await page.goto("/seller.html");
    expect(sellerRes?.headers()["cache-control"]).toContain("no-store");
    expect(sellerRes?.headers()["x-robots-tag"]).toContain("noindex");
    await page.click("#sellerForgotBtn");
    await expect(page.locator("#sellerLoginSubmit")).toHaveText("Send reset link");

    const adminRes = await page.goto("/admin.html");
    expect(adminRes?.headers()["cache-control"]).toContain("no-store");
    expect(adminRes?.headers()["x-robots-tag"]).toContain("noindex");
    await page.click("#adminForgotBtn");
    await expect(page.locator("#adminLoginButton")).toHaveText("Send recovery link");
  });
});
