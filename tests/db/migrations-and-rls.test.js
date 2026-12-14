import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationsDir = path.join(rootDir, "supabase", "migrations");
const baselinePath = path.join(
  rootDir,
  "tests",
  "sql",
  "00_supabase_test_harness_baseline.sql"
);

/**
 * Loads all repository SQL migrations in strict lexicographical order.
 */
async function loadRepositoryMigrations() {
  const entries = (await readdir(migrationsDir))
    .filter(name => name.endsWith(".sql"))
    .sort();
  const list = [];
  for (const name of entries) {
    const raw = await readFile(path.join(migrationsDir, name), "utf8");
    const sql = raw.replace(
      /create\s+extension\s+if\s+not\s+exists\s+pg_cron[^;]*;/gi,
      "-- pg_cron simulated by harness;"
    );
    list.push({ name, raw, sql });
  }
  return list;
}

/**
 * Executes a callback inside a transaction impersonating a specific Supabase role & JWT user.
 */
async function asSession(db, { role = "anon", userId = "", aal = "aal1" }, fn) {
  await db.exec("BEGIN;");
  try {
    await db.query("SELECT set_config('role', $1, true);", [role]);
    await db.query("SELECT set_config('request.jwt.claim.role', $1, true);", [role]);
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true);", [
      userId || ""
    ]);
    await db.query("SELECT set_config('request.jwt.claim.aal', $1, true);", [aal]);
    await db.query("SELECT set_config('request.jwt.claims', $1, true);", [
      JSON.stringify({ role, sub: userId || null, aal })
    ]);
    await db.exec(`SET LOCAL ROLE ${role};`);
    const result = await fn(db);
    await db.exec("COMMIT;");
    return result;
  } catch (err) {
    await db.exec("ROLLBACK;");
    throw err;
  }
}

describe("Database Migrations, RLS, Launch Flag, Stock Reservations & Order Integrity", () => {
  let db;
  let migrations = [];

  const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
  const SELLER_A_USER_ID = "22222222-2222-4222-8222-222222222222";
  const SELLER_B_USER_ID = "33333333-3333-4333-8333-333333333333";
  const BUYER_A_USER_ID = "44444444-4444-4444-8444-444444444444";
  const BUYER_B_USER_ID = "55555555-5555-4555-8555-555555555555";

  let sellerAId;
  let sellerBId;
  let solarCategoryId;
  let sellerProductId;
  let platformProductId;
  let buyerAAddressId;

  beforeAll(async () => {
    migrations = await loadRepositoryMigrations();
    db = new PGlite();
    const baselineSql = await readFile(baselinePath, "utf8");
    await db.exec(baselineSql);
    for (const m of migrations) {
      await db.exec(m.sql);
    }

    await db.query(
      `INSERT INTO auth.users (id, email) VALUES
        ($1, 'admin@vosivosi.shop'),
        ($2, 'seller-a@example.zm'),
        ($3, 'seller-b@example.zm'),
        ($4, 'buyer-a@example.zm'),
        ($5, 'buyer-b@example.zm');`,
      [
        ADMIN_ID,
        SELLER_A_USER_ID,
        SELLER_B_USER_ID,
        BUYER_A_USER_ID,
        BUYER_B_USER_ID
      ]
    );
    await db.query(
      `INSERT INTO private.vosivosi_admins (user_id, admin_role) VALUES ($1, 'super_admin');`,
      [ADMIN_ID]
    );

    const catRes = await db.query(
      `SELECT id FROM public.categories WHERE slug = 'solar-power' LIMIT 1;`
    );
    solarCategoryId = catRes.rows[0].id;
  }, 30000);

  afterAll(async () => {
    if (db) await db.close();
  });

  it("proves F-01: raw repository migrations fail on an empty Supabase-like database without the baseline application tables", async () => {
    const emptyDb = new PGlite();
    try {
      await emptyDb.exec(`
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
        CREATE SCHEMA auth;
        CREATE SCHEMA private;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
      `);
      await emptyDb.exec(migrations[0].sql);
      await expect(emptyDb.exec(migrations[1].sql)).rejects.toThrow(
        /relation "public\.sellers" does not exist/i
      );
    } finally {
      await emptyDb.close();
    }
  });

  it("applies all 23 repository migrations cleanly on top of the baseline and hardens SECURITY DEFINER search_path", async () => {
    expect(migrations.length).toBe(23);

    const insecureDefiners = await db.query(`
      SELECT n.nspname AS schema_name, p.proname AS function_name, p.proconfig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.prosecdef = true
        AND n.nspname IN ('public', 'private')
        AND (
          p.proconfig IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'
          )
        );
    `);
    expect(insecureDefiners.rows).toEqual([]);
  });

  it("enforces seller onboarding, non-blank contact constraints (F-06), admin approval, and PII column protection", async () => {
    await asSession(
      db,
      { role: "authenticated", userId: SELLER_A_USER_ID },
      async tx => {
        await tx.query(
          `INSERT INTO public.sellers (user_id, business_name, slug, seller_type, contact_email, phone, city, description)
         VALUES ($1, 'Lusaka Solar Hub', 'lusaka-solar-hub', 'business', 'private-a@example.zm', '+260971000111', 'Lusaka', 'Genuine solar gear');`,
          [SELLER_A_USER_ID]
        );
      }
    );

    // F-06: Seller cannot blank out contact_email or phone on profile update
    await expect(
      asSession(db, { role: "authenticated", userId: SELLER_A_USER_ID }, tx =>
        tx.query(`UPDATE public.sellers SET phone = '   ' WHERE user_id = $1;`, [
          SELLER_A_USER_ID
        ])
      )
    ).rejects.toThrow(/sellers_contact_fields_nonblank|sellers_phone_check/i);

    await asSession(
      db,
      { role: "authenticated", userId: SELLER_B_USER_ID },
      async tx => {
        await tx.query(
          `INSERT INTO public.sellers (user_id, business_name, slug, seller_type, contact_email, phone, city)
         VALUES ($1, 'Kitwe Gadgets', 'kitwe-gadgets', 'individual', 'private-b@example.zm', '+260962000222', 'Kitwe');`,
          [SELLER_B_USER_ID]
        );
      }
    );

    await expect(
      asSession(db, { role: "authenticated", userId: BUYER_A_USER_ID }, tx =>
        tx.query(`SELECT * FROM public.vosivosi_admin_list_sellers('pending');`)
      )
    ).rejects.toThrow(/Administrator access required/i);

    const pendingList = await asSession(
      db,
      { role: "authenticated", userId: ADMIN_ID },
      tx => tx.query(`SELECT * FROM public.vosivosi_admin_list_sellers('pending');`)
    );
    expect(pendingList.rows.length).toBe(2);
    sellerAId = pendingList.rows.find(r => r.slug === "lusaka-solar-hub").id;
    sellerBId = pendingList.rows.find(r => r.slug === "kitwe-gadgets").id;

    await asSession(db, { role: "authenticated", userId: ADMIN_ID }, tx =>
      tx.query(
        `SELECT public.vosivosi_admin_review_seller($1, 'approved', 'Verified PACRA docs');`,
        [sellerAId]
      )
    );

    const anonDir = await asSession(db, { role: "anon" }, tx =>
      tx.query(`SELECT id, business_name, slug FROM public.sellers;`)
    );
    expect(anonDir.rows).toEqual([
      { id: sellerAId, business_name: "Lusaka Solar Hub", slug: "lusaka-solar-hub" }
    ]);

    await expect(
      asSession(db, { role: "anon" }, tx =>
        tx.query(`SELECT phone, contact_email FROM public.sellers;`)
      )
    ).rejects.toThrow(/permission denied/i);
  });

  it("enforces product moderation, pending_review edit auditing (F-06), cost_price secrecy, and admin storage delete policy (F-04)", async () => {
    await expect(
      asSession(db, { role: "authenticated", userId: SELLER_B_USER_ID }, tx =>
        tx.query(
          `INSERT INTO public.products (seller_id, category_id, name, slug, price, currency, stock_quantity, status)
           VALUES ($1, $2, 'Blocked Item', 'blocked-item', 100, 'ZMW', 5, 'pending_review');`,
          [sellerBId, solarCategoryId]
        )
      )
    ).rejects.toThrow(/row-level security/i);

    const inserted = await asSession(
      db,
      { role: "authenticated", userId: SELLER_A_USER_ID },
      tx =>
        tx.query(
          `INSERT INTO public.products (seller_id, category_id, name, slug, description, price, currency, stock_quantity, status)
           VALUES ($1, $2, 'Solar Lantern 20W', 'solar-lantern-20w', 'Bright lithium lantern', 350.00, 'ZMW', 10, 'pending_review')
           RETURNING id;`,
          [sellerAId, solarCategoryId]
        )
    );
    sellerProductId = inserted.rows[0].id;

    // F-06: Editing price while still `pending_review` records a second `submitted` audit event
    await asSession(db, { role: "authenticated", userId: SELLER_A_USER_ID }, tx =>
      tx.query(
        `UPDATE public.products SET price = 350.00, description = 'Updated lithium lantern spec' WHERE id = $1;`,
        [sellerProductId]
      )
    );
    const auditEvents = await asSession(
      db,
      { role: "authenticated", userId: ADMIN_ID },
      tx =>
        tx.query(
          `SELECT event_type, notes FROM public.product_review_events WHERE product_id = $1 ORDER BY created_at;`,
          [sellerProductId]
        )
    );
    expect(auditEvents.rows.length).toBe(2);
    expect(auditEvents.rows[1].notes).toBe("Listing updated while awaiting review");

    await expect(
      asSession(db, { role: "authenticated", userId: SELLER_A_USER_ID }, tx =>
        tx.query(`UPDATE public.products SET status = 'active' WHERE id = $1;`, [
          sellerProductId
        ])
      )
    ).rejects.toThrow(/row-level security/i);

    // Storage RLS + F-04 admin delete policy on platform/*
    await asSession(db, { role: "authenticated", userId: SELLER_A_USER_ID }, tx =>
      tx.query(
        `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('product-images', $1, $2);`,
        [`${sellerAId}/lantern.jpg`, SELLER_A_USER_ID]
      )
    );
    await expect(
      asSession(db, { role: "authenticated", userId: SELLER_A_USER_ID }, tx =>
        tx.query(
          `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('product-images', 'platform/spoof.jpg', $1);`,
          [SELLER_A_USER_ID]
        )
      )
    ).rejects.toThrow(/row-level security/i);

    await asSession(db, { role: "authenticated", userId: ADMIN_ID }, async tx => {
      await tx.query(
        `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('product-images', 'platform/temp.jpg', $1);`,
        [ADMIN_ID]
      );
      const del = await tx.query(
        `DELETE FROM storage.objects WHERE bucket_id = 'product-images' AND name = 'platform/temp.jpg' RETURNING name;`
      );
      expect(del.rows.length).toBe(1);
    });

    await asSession(db, { role: "authenticated", userId: ADMIN_ID }, async tx => {
      await tx.query(
        `SELECT public.vosivosi_admin_review_product($1, 'approved', 'Genuine photos verified');`,
        [sellerProductId]
      );
      const platRes = await tx.query(
        `SELECT public.vosivosi_admin_save_platform_product(
           null, 'Vosivosi 100Ah Gel Battery', 'vosivosi-100ah-battery',
           'Deep-cycle solar battery', $1, 2800.00, 1950.00, 6,
           ARRAY[]::text[], 'VV-BAT-100', 'active', 'initial_stock', 'Opening warehouse stock'
         ) AS id;`,
        [solarCategoryId]
      );
      platformProductId = platRes.rows[0].id;
    });

    await expect(
      asSession(db, { role: "anon" }, tx =>
        tx.query(`SELECT id, cost_price FROM public.products;`)
      )
    ).rejects.toThrow(/permission denied/i);
  });

  it("enforces buyer_addresses owner isolation, atomic default switching (F-13), and blocks checkout while customer_checkout = false", async () => {
    const addr1 = await asSession(
      db,
      { role: "authenticated", userId: BUYER_A_USER_ID },
      tx =>
        tx.query(
          `INSERT INTO public.buyer_addresses
             (user_id, label, recipient_name, phone, address_line1, city, province, is_default)
           VALUES ($1, 'Home', 'Chanda Mwale', '+260977123456', 'Plot 44 Independence Ave', 'Lusaka', 'Lusaka', true)
           RETURNING id;`,
          [BUYER_A_USER_ID]
        )
    );
    const addr2 = await asSession(
      db,
      { role: "authenticated", userId: BUYER_A_USER_ID },
      tx =>
        tx.query(
          `INSERT INTO public.buyer_addresses
             (user_id, label, recipient_name, phone, address_line1, city, province, is_default)
           VALUES ($1, 'Office', 'Chanda Mwale', '+260977123456', 'Cairo Road House 12', 'Lusaka', 'Lusaka', false)
           RETURNING id;`,
          [BUYER_A_USER_ID]
        )
    );
    buyerAAddressId = addr2.rows[0].id;

    // F-13: Atomic default switch in a single RPC call
    await asSession(db, { role: "authenticated", userId: BUYER_A_USER_ID }, tx =>
      tx.query(`SELECT public.vosivosi_buyer_set_default_address($1);`, [
        buyerAAddressId
      ])
    );
    const defaults = await asSession(
      db,
      { role: "authenticated", userId: BUYER_A_USER_ID },
      tx =>
        tx.query(
          `SELECT id, is_default FROM public.buyer_addresses ORDER BY is_default DESC;`
        )
    );
    expect(defaults.rows).toEqual([
      { id: buyerAAddressId, is_default: true },
      { id: addr1.rows[0].id, is_default: false }
    ]);

    const leaked = await asSession(
      db,
      { role: "authenticated", userId: BUYER_B_USER_ID },
      tx => tx.query(`SELECT * FROM public.buyer_addresses;`)
    );
    expect(leaked.rows).toEqual([]);

    await expect(
      asSession(db, { role: "authenticated", userId: BUYER_A_USER_ID }, tx =>
        tx.query(
          `SELECT public.vosivosi_create_checkout_order($1::jsonb, $2, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid);`,
          [
            JSON.stringify([{ product_id: sellerProductId, quantity: 2 }]),
            buyerAAddressId
          ]
        )
      )
    ).rejects.toThrow(/Customer checkout is not open yet/i);
  });

  it("verifies stock movement audit reasons (F-10), mixed-order delivery guard (F-11), buyer unpaid cancellation (F-12), parent order completion rollup (F-14) & server financial summary (F-17)", async () => {
    await db.query(
      `UPDATE private.vosivosi_feature_flags SET enabled = true WHERE flag_key = 'customer_checkout';`
    );

    try {
      // 1. Mixed platform + seller order tests F-11 safety guard and F-14 multi-fulfilment completion rollup
      const mixedKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      const mixedRes = await asSession(
        db,
        { role: "authenticated", userId: BUYER_A_USER_ID },
        tx =>
          tx.query(
            `SELECT public.vosivosi_create_checkout_order($1::jsonb, $2, $3::uuid) AS payload;`,
            [
              JSON.stringify([
                { product_id: sellerProductId, quantity: 2 }, // 700
                { product_id: platformProductId, quantity: 1 } // 2800 -> 3500
              ]),
              buyerAAddressId,
              mixedKey
            ]
          )
      );
      const mixedOrder = mixedRes.rows[0].payload;

      // F-10: Verify both seller_inventory_movements and platform_inventory_movements logged 'order_reservation'
      const sellerMoves = await asSession(
        db,
        { role: "authenticated", userId: SELLER_A_USER_ID },
        tx =>
          tx.query(
            `SELECT reason, quantity_change FROM public.seller_inventory_movements WHERE product_id = $1 ORDER BY created_at DESC LIMIT 1;`,
            [sellerProductId]
          )
      );
      expect(sellerMoves.rows[0]).toEqual({
        reason: "order_reservation",
        quantity_change: -2
      });

      const platMoves = await asSession(
        db,
        { role: "authenticated", userId: ADMIN_ID },
        tx =>
          tx.query(
            `SELECT reason, quantity_change FROM public.platform_inventory_movements WHERE product_id = $1 ORDER BY created_at DESC LIMIT 1;`,
            [platformProductId]
          )
      );
      expect(platMoves.rows[0]).toEqual({
        reason: "order_reservation",
        quantity_change: -1
      });

      // F-11: Non-zero delivery fee on mixed platform+seller order is blocked cleanly rather than misallocated
      await expect(
        asSession(db, { role: "authenticated", userId: ADMIN_ID }, tx =>
          tx.query(
            `SELECT public.vosivosi_admin_set_delivery_quote($1, 100.00, 'Mixed courier');`,
            [mixedOrder.order_id]
          )
        )
      ).rejects.toThrow(
        /Mixed platform and seller delivery fee allocation policy is pending business approval/i
      );

      // K0 collection/free-delivery quote succeeds cleanly on mixed order and extends reservation expiry (F-12)
      await asSession(db, { role: "authenticated", userId: ADMIN_ID }, tx =>
        tx.query(
          `SELECT public.vosivosi_admin_set_delivery_quote($1, 0.00, 'Free Lusaka launch promo');`,
          [mixedOrder.order_id]
        )
      );
      await asSession(db, { role: "authenticated", userId: BUYER_A_USER_ID }, tx =>
        tx.query(`SELECT public.vosivosi_buyer_accept_delivery_quote($1);`, [
          mixedOrder.order_id
        ])
      );

      await asSession(db, { role: "service_role" }, tx =>
        tx.query(
          `SELECT public.vosivosi_record_verified_payment($1, 'just_tap', 'JT-MIX-1', 'EVT-MIX-1', 'sha256', 3500.00, 'ZMW');`,
          [mixedOrder.order_id]
        )
      );

      // Progress Seller A fulfilment to 'delivered' — parent order stays 'confirmed' until platform fulfilment also delivers!
      const soRow = await db.query(
        `SELECT id FROM public.seller_orders WHERE buyer_order_id = $1;`,
        [mixedOrder.order_id]
      );
      const pfRow = await db.query(
        `SELECT id FROM public.platform_order_fulfilments WHERE order_id = $1;`,
        [mixedOrder.order_id]
      );

      await asSession(
        db,
        { role: "authenticated", userId: SELLER_A_USER_ID },
        async tx => {
          await tx.query(
            `SELECT public.vosivosi_seller_update_order_status($1, 'processing', null, null);`,
            [soRow.rows[0].id]
          );
          await tx.query(
            `SELECT public.vosivosi_seller_update_order_status($1, 'shipped', 'TRK-SELLER-1', null);`,
            [soRow.rows[0].id]
          );
          await tx.query(
            `SELECT public.vosivosi_seller_update_order_status($1, 'delivered', null, null);`,
            [soRow.rows[0].id]
          );
        }
      );

      const midParent = await db.query(
        `SELECT status FROM public.orders WHERE id = $1;`,
        [mixedOrder.order_id]
      );
      expect(midParent.rows[0].status).toBe("confirmed");

      // Progress Platform fulfilment to 'delivered' -> F-14 rolls parent order up to 'completed'!
      await asSession(db, { role: "authenticated", userId: ADMIN_ID }, async tx => {
        await tx.query(
          `SELECT public.vosivosi_admin_update_platform_fulfilment($1, 'processing', null, null);`,
          [pfRow.rows[0].id]
        );
        await tx.query(
          `SELECT public.vosivosi_admin_update_platform_fulfilment($1, 'shipped', 'TRK-PLAT-1', null);`,
          [pfRow.rows[0].id]
        );
        await tx.query(
          `SELECT public.vosivosi_admin_update_platform_fulfilment($1, 'delivered', null, null);`,
          [pfRow.rows[0].id]
        );
      });

      const finalParent = await db.query(
        `SELECT status FROM public.orders WHERE id = $1;`,
        [mixedOrder.order_id]
      );
      expect(finalParent.rows[0].status).toBe("completed");

      // 2. Seller-only order with K85 quote -> Buyer declines quote & cancels unpaid order (F-12) -> stock restored immediately
      const cancelOrderRes = await asSession(
        db,
        { role: "authenticated", userId: BUYER_A_USER_ID },
        tx =>
          tx.query(
            `SELECT public.vosivosi_create_checkout_order($1::jsonb, $2, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid) AS payload;`,
            [
              JSON.stringify([{ product_id: sellerProductId, quantity: 3 }]), // 8 -> 5
              buyerAAddressId
            ]
          )
      );
      const cancelOrderId = cancelOrderRes.rows[0].payload.order_id;
      await asSession(db, { role: "authenticated", userId: ADMIN_ID }, tx =>
        tx.query(
          `SELECT public.vosivosi_admin_set_delivery_quote($1, 85.00, 'Out-of-town courier');`,
          [cancelOrderId]
        )
      );

      const cancelled = await asSession(
        db,
        { role: "authenticated", userId: BUYER_A_USER_ID },
        tx =>
          tx.query(
            `SELECT public.vosivosi_buyer_cancel_unpaid_order($1, 'Delivery quote too high') AS res;`,
            [cancelOrderId]
          )
      );
      expect(cancelled.rows[0].res).toEqual({
        order_id: cancelOrderId,
        status: "cancelled",
        delivery_quote_status: "rejected"
      });

      const stockAfterCancel = await db.query(
        `SELECT stock_quantity FROM public.products WHERE id = $1;`,
        [sellerProductId]
      );
      expect(stockAfterCancel.rows[0].stock_quantity).toBe(8);

      // 3. F-06 & F-17: Server-side ledger recording respects p_reference_type and vosivosi_seller_financial_summary computes exact balance
      await asSession(db, { role: "service_role" }, tx =>
        tx.query(
          `SELECT public.vosivosi_record_seller_ledger_entry($1, 'sale_credit', 700.00, 'seller_order', $2, 'ledger-key-1', 'Test sale credit');`,
          [sellerAId, soRow.rows[0].id]
        )
      );
      const ledgerRow = await db.query(
        `SELECT reference_type, amount FROM public.seller_ledger_entries WHERE idempotency_key = 'ledger-key-1';`
      );
      expect(ledgerRow.rows[0].reference_type).toBe("seller_order");

      const summaryRes = await asSession(
        db,
        { role: "authenticated", userId: SELLER_A_USER_ID },
        tx =>
          tx.query(`SELECT public.vosivosi_seller_financial_summary() AS summary;`)
      );
      expect(Number(summaryRes.rows[0].summary.available_balance)).toBe(700);
    } finally {
      await db.query(
        `UPDATE private.vosivosi_feature_flags SET enabled = false WHERE flag_key = 'customer_checkout';`
      );
    }

    const flagState = await db.query(
      `SELECT enabled FROM private.vosivosi_feature_flags WHERE flag_key = 'customer_checkout';`
    );
    expect(flagState.rows[0].enabled).toBe(false);
  });
});
