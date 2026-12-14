import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { describe, it, expect } from "vitest";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function createPortalDom(htmlFile, supabaseStub) {
  const html = await readFile(path.join(rootDir, htmlFile), "utf8");
  const dom = new JSDOM(html, {
    url: `https://vosivosi.shop/${htmlFile}`,
    runScripts: "outside-only"
  });
  const { window } = dom;
  window.scrollTo = () => {};
  window.VOSI_CONFIG = {
    currency: "K",
    currencyCode: "ZMW",
    country: "ZM",
    countryName: "Zambia",
    checkoutEnabled: false,
    supabaseUrl: "https://akbjwzkbxluaiedgfdqe.supabase.co",
    supabasePublishableKey: "sb_publishable_test"
  };
  window.__SUPABASE_STUB__ = supabaseStub;
  return dom;
}

async function evalWithSupabaseStub(window, entryFile) {
  const bundled = await build({
    entryPoints: [path.join(rootDir, entryFile)],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    plugins: [
      {
        name: "stub-vendor-supabase",
        setup(b) {
          b.onResolve({ filter: /vendor\/supabase\.js$/ }, () => ({
            path: "supabase-stub",
            namespace: "stub"
          }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents: `export const createClient = () => window.__SUPABASE_STUB__;`,
            loader: "js"
          }));
        }
      }
    ]
  });
  window.eval(bundled.outputFiles[0].text);
}

describe("Admin & Seller Portal Interactive Security & Workflow Tests", () => {
  it("enforces Admin TOTP MFA (aal2) step-up when enrolled and clears all sensitive PII from DOM on sign-out (F-15)", async () => {
    let authStateListener = null;
    let currentAal = "aal1";
    let nextAal = "aal2";

    const stub = {
      auth: {
        getSession: async () => ({
          data: {
            session: { user: { id: "admin-1", email: "admin@vosivosi.shop" } }
          }
        }),
        onAuthStateChange: cb => {
          authStateListener = cb;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        signOut: async () => {
          if (authStateListener) authStateListener("SIGNED_OUT", null);
          return { error: null };
        },
        mfa: {
          getAuthenticatorAssuranceLevel: async () => ({
            data: { currentLevel: currentAal, nextLevel: nextAal },
            error: null
          }),
          listFactors: async () => ({
            data: { totp: [{ id: "totp-factor-1" }] },
            error: null
          }),
          challengeAndVerify: async ({ factorId, code }) => {
            if (factorId === "totp-factor-1" && code === "123456") {
              currentAal = "aal2";
              return { data: {}, error: null };
            }
            return { data: null, error: new Error("Invalid code") };
          }
        }
      },
      rpc: async fn => {
        if (fn === "vosivosi_admin_list_sellers") {
          return {
            data: [
              {
                id: "seller-1",
                business_name: "Sensitive Seller Ltd",
                seller_type: "business",
                city: "Lusaka",
                contact_email: "pii@example.zm",
                phone: "+260977000999",
                description: "Confidential application"
              }
            ],
            error: null
          };
        }
        return { data: [], error: null };
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({ order: async () => ({ data: [], error: null }) })
          }),
          order: () => ({ limit: async () => ({ data: [], error: null }) })
        })
      })
    };

    const dom = await createPortalDom("admin.html", stub);
    const { window } = dom;
    await evalWithSupabaseStub(window, "admin.js");
    await new Promise(r => setTimeout(r, 40));

    // Workspace remains locked behind MFA challenge while currentLevel === 'aal1'
    expect(window.document.getElementById("adminWorkspace").hidden).toBe(true);
    expect(window.document.getElementById("adminMfaWrap").hidden).toBe(false);
    expect(window.document.getElementById("adminSellerList").textContent).toBe("");

    // Submit valid 6-digit MFA code -> unlocks workspace & loads seller review queue
    window.document.getElementById("adminMfaCode").value = "123456";
    window.document
      .getElementById("adminAuthForm")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true })
      );
    await new Promise(r => setTimeout(r, 50));

    expect(window.document.getElementById("adminWorkspace").hidden).toBe(false);
    expect(window.document.getElementById("adminSellerList").textContent).toContain(
      "pii@example.zm"
    );

    // Click Sign Out -> workspace hides AND sensitive PII is scrubbed from the DOM!
    window.document.getElementById("adminSignOut").click();
    await new Promise(r => setTimeout(r, 30));

    expect(window.document.getElementById("adminWorkspace").hidden).toBe(true);
    expect(window.document.getElementById("adminSellerList").textContent).toBe("");
  });

  it("uses server-side vosivosi_seller_financial_summary in Seller Centre and requires inline tracking reference before dispatch (F-17, F-18)", async () => {
    let statusUpdateArgs = null;

    const stub = {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: "u-seller", email: "seller@example.zm" } } }
        }),
        onAuthStateChange: () => ({
          data: { subscription: { unsubscribe: () => {} } }
        })
      },
      rpc: async (fn, args) => {
        if (fn === "vosivosi_seller_financial_summary") {
          return {
            data: {
              ledger_net: 4250.5,
              reserved_payouts: 250.5,
              paid_payouts: 1000,
              available_balance: 3000
            },
            error: null
          };
        }
        if (fn === "vosivosi_seller_update_order_status") {
          statusUpdateArgs = args;
          return { data: { status: args.p_new_status }, error: null };
        }
        return { data: null, error: null };
      },
      from: table => {
        if (table === "sellers") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "s-1",
                    business_name: "Ndola Crafts",
                    slug: "ndola-crafts",
                    seller_type: "business",
                    contact_email: "seller@example.zm",
                    phone: "+260966111222",
                    city: "Ndola",
                    status: "approved",
                    description: "Handmade goods"
                  },
                  error: null
                })
              })
            })
          };
        }
        if (table === "categories") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({ order: async () => ({ data: [], error: null }) })
              })
            })
          };
        }
        if (table === "seller_orders") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: "so-1",
                        order_number: "VV-ZM-TEST-01",
                        customer_name: "Mutale Banda",
                        customer_phone: "+260977555444",
                        subtotal: 500,
                        total: 500,
                        currency: "ZMW",
                        status: "processing",
                        payment_status: "paid",
                        created_at: "2026-12-14T10:00:00Z",
                        seller_order_items: [
                          { product_name: "Copper Tray", quantity: 1 }
                        ]
                      }
                    ],
                    error: null
                  })
                })
              })
            })
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => ({ limit: async () => ({ data: [], error: null }) })
            }),
            order: () => ({ limit: async () => ({ data: [], error: null }) })
          })
        };
      }
    };

    const dom = await createPortalDom("seller.html", stub);
    const { window } = dom;
    await evalWithSupabaseStub(window, "seller.js");
    await new Promise(r => setTimeout(r, 60));

    // F-17: Server-side financial summary renders K3,000.00 even when local ledger array is empty
    expect(window.document.getElementById("earningAvailable").textContent).toBe(
      "K3,000.00"
    );
    expect(window.document.getElementById("statBalance").textContent).toBe(
      "K3,000.00"
    );

    // F-18: Inline tracking input replaces window.prompt() and blocks empty submission
    const dispatchBtn = [
      ...window.document.querySelectorAll("#orderList button")
    ].find(b => b.textContent.includes("Mark as dispatched"));
    expect(dispatchBtn).toBeDefined();
    dispatchBtn.click();
    expect(statusUpdateArgs).toBeNull();
    expect(window.document.getElementById("orderMessage").textContent).toMatch(
      /tracking reference before marking dispatched/i
    );

    const trackInput = window.document.querySelector(
      "#orderList .inline-tracking-form input"
    );
    trackInput.value = "ZAMPOST-88412";
    dispatchBtn.click();
    await new Promise(r => setTimeout(r, 30));

    expect(statusUpdateArgs).toEqual({
      p_order_id: "so-1",
      p_new_status: "shipped",
      p_tracking_reference: "ZAMPOST-88412",
      p_note: null
    });
  });
});
