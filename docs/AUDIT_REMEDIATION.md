# Production-Readiness Audit & Remediation Tracker (`F-01` – `F-20`)

> **Branch:** `arena/752e5d05-vosivosi-shop` (based on `vosivosi-checkout-orders` `d1213e2`)
> **Production / `main` Impact:** Zero (`main`, Production Supabase, and `customer_checkout = false` untouched).

---

## Summary Status Matrix

| ID        | Severity | Area                                                                                                                                      | Status on Branch                                                                                                                                                                       | Approval Needed?                                                                                               |
| :-------- | :------- | :---------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| **F-01**  | Critical | Missing pre-migration SQL baseline & `supabase/config.toml`                                                                               | **Mitigated in repo** (`supabase/config.toml` + `tests/sql/00_supabase_test_harness_baseline.sql` + runbook); awaiting Prod read-only `pg_dump` diff                                   | **Yes** — DB read-only dump to verify 1:1 parity before committing `0000` baseline                             |
| **F-02**  | High     | Unpinned runtime `esm.sh` CDN & Seller blank loading state                                                                                | **Resolved** (pinned local `vendor/supabase.js` + visible Seller loading state)                                                                                                        | No                                                                                                             |
| **F-03**  | Medium   | Unvalidated `image_urls` in `app.js` & empty `img.src = ""`                                                                               | **Resolved** (`sanitizeProductImageUrls` HTTPS Supabase bucket allowlist across all 3 portals)                                                                                         | No                                                                                                             |
| **F-04**  | Medium   | No photo reorder/remove UI, orphaned Storage uploads, missing admin `DELETE` policy                                                       | **Resolved** (photo manager UI + rollback cleanup in `seller.js`/`admin.js` + `platform_product_images_admin_delete` policy in forward migration)                                      | Staging/Prod migration push approval                                                                           |
| **F-05a** | Medium   | Public seller directory visibility                                                                                                        | **Already resolved** on `vosivosi-checkout-orders` (`20261212122039`)                                                                                                                  | No                                                                                                             |
| **F-05b** | Low      | `K()` price decimals & description search omission                                                                                        | **Resolved** (`formatZmw` 2dp + description search in `filterCatalogueProducts`)                                                                                                       | No                                                                                                             |
| **F-06**  | Medium   | Blank seller contact edits, `pending_review` audit gap, stale moderation note on `active`, ignored `p_reference_type`                     | **Resolved** (`seller.html`/`seller.js` validation, `getActiveModerationFeedback`, and forward migration `20261214180000`)                                                             | Staging/Prod migration push approval                                                                           |
| **F-07**  | Medium   | Hand-minified `admin.*`/`seller.*`, 6 duplicate root `.webp`, duplicate `.acct` CSS, missing `.gitignore`                                 | **Resolved** (formatted readable code, ESLint/Prettier, root `.webp` removed, `.gitignore` added)                                                                                      | No                                                                                                             |
| **F-08**  | High     | Zero automated tests & no GitHub Actions CI                                                                                               | **Resolved** (`vitest` + `@electric-sql/pglite` + `jsdom` — 15 passing tests + `.github/workflows/ci.yml`)                                                                             | No _(live browser Playwright E2E recommended on Staging next)_                                                 |
| **F-09**  | Medium   | Shared Prod `config.js` on Previews & missing runbooks                                                                                    | **Resolved in repo** (`scripts/build-config.mjs` + `README.md` + `docs/*`)                                                                                                             | **Yes** — Create `vosivosi-staging` & set Vercel Preview env vars                                              |
| **F-10**  | Critical | `vosivosi_record_verified_payment` never credits `seller_ledger_entries` / commission; stock movements mislogged as `'seller_adjustment'` | **Partially resolved** (inventory movement reasons `'order_reservation'`/`'order_cancellation'` + platform movement logging fixed; ledger/commission intentionally held pending rules) | **Yes — Commercial Decision Required** (commission %, delivery pass-through, escrow release trigger)           |
| **F-11**  | High     | Mixed platform+seller order assigns 100% of `delivery_fee` to last seller                                                                 | **Safeguarded** (`platform_order_fulfilments.delivery_fee` added + mixed-order non-zero quote guard prevents misallocation)                                                            | **Yes — Commercial Decision Required** (how delivery fees split on mixed orders)                               |
| **F-12**  | High     | 30-min reservation expires during manual admin quoting; no buyer unpaid cancellation / quote rejection                                    | **Resolved** (2h window + 2h extension on quote + `vosivosi_buyer_cancel_unpaid_order` RPC & UI button)                                                                                | Staging/Prod migration push approval                                                                           |
| **F-13**  | Medium   | Non-atomic two-step `is_default` address update in `account.js`                                                                           | **Resolved** (`vosivosi_buyer_set_default_address` atomic RPC + `account.js` integration)                                                                                              | Staging/Prod migration push approval                                                                           |
| **F-14**  | Medium   | Parent `orders.status` never rolls up to `completed`; missing composite/partial indexes                                                   | **Resolved** (`vosivosi_sync_parent_order_completion` trigger + 4 composite/partial indexes in `20261214180000`)                                                                       | Staging/Prod migration push approval                                                                           |
| **F-15**  | High     | HIBP disabled, no password reset UI, no Admin MFA (`aal2`) UI, Admin PII left in DOM on sign-out                                          | **Resolved in repo** (password reset UI in all 3 portals, TOTP MFA challenge UI + `onAuthStateChange` + DOM clearing in `admin.js`)                                                    | **Yes** — Enable HIBP & Admin TOTP MFA enrollment in Supabase Dashboard; approve `aal2` DB check once enrolled |
| **F-16**  | Medium   | Missing `Content-Security-Policy`, `Permissions-Policy`, `Cache-Control: no-store`, inline `<style>` blocks                               | **Resolved** (zero inline styles/scripts across all HTML/JS + `Content-Security-Policy-Report-Only`, `Permissions-Policy`, `Cache-Control: no-store` in `vercel.json`)                 | Promote CSP from `Report-Only` to enforced after Staging check                                                 |
| **F-17**  | Medium   | Client-side `renderFinance()` sum truncation risk & unpaginated storefront grid                                                           | **Resolved** (`vosivosi_seller_financial_summary` server RPC + `Load more` storefront pagination + query limits)                                                                       | Staging/Prod migration push approval                                                                           |
| **F-18**  | Low/Med  | ARIA tabs/labels, 8px hero dots, `window.prompt()` tracking input, missing `favicon.svg` / `robots.txt` / Legal & Returns info            | **Resolved** (ARIA tabs + arrow keys, Escape cart drawer, 24×24px `.hero-dot`, inline tracking inputs, `favicon.svg`, `robots.txt`, Support/Returns/Terms/Privacy dialogs)             | **Yes** — Review legal/returns copy & support contact email/phone before launch                                |
| **F-19**  | Critical | Storefront checkout UI exposed while DB `customer_checkout = false`; Just Tap Edge Function/refunds/payout ref incomplete                 | **Storefront gated** (`checkoutEnabled: false` disables submission cleanly); payment gateway & refund RPC await Just Tap specs & commercial rules                                      | **Yes** — Just Tap API credentials/webhook spec + refund/payout rules                                          |
| **F-20**  | High     | Unprotected `main`, duplicate Vercel + Cloudflare Pages deploys (Vercel quota hit), no monitoring/backup runbook                          | **Runbooks & CI added** (`docs/*`, `.github/workflows/ci.yml`)                                                                                                                         | **Yes** — Enable GitHub branch protection on `main`, pick single host, enable Supabase PITR/backups            |

---

## Detailed Findings (`F-01` – `F-20`)

### `F-01` — Missing Pre-Migration Baseline DDL & CLI Config (Critical)

- **Root cause:** 8 core tables/schemas (`private.vosivosi_admins`, `profiles`, `categories`, `sellers`, `seller_application_events`, `products`, `orders`, `order_events`) were created before `20261212091327_secure_admin_seller_review.sql` and never committed.
- **Files & DB objects:** `supabase/config.toml`, `tests/sql/00_supabase_test_harness_baseline.sql`, `docs/DATABASE_RECOVERY_AND_REBUILD.md`.
- **Verification:** `tests/db/migrations-and-rls.test.js` Test 1 proves the failure on an empty DB and Test 2 verifies all 23 migrations succeed cleanly on top of the baseline harness.
- **Approval needed:** Run read-only `pg_dump --schema-only` against Production to confirm 1:1 parity before committing a `20261212000000` baseline into `supabase/migrations/`.

### `F-02` — Unpinned Runtime `esm.sh` Dependency & Seller Blank State (High)

- **Root cause:** `account.js`, `seller.js`, and `admin.js` imported `https://esm.sh/@supabase/supabase-js@2` at runtime without version pinning or SRI; `seller.html` hid `#sellerPending`, `#sellerApplySection`, and `#sellerApproved` simultaneously during initial session load.
- **Files affected:** `package.json`, `scripts/build-vendor.mjs`, `vendor/supabase.js`, `account.js`, `seller.html`, `seller.js`, `admin.js`.
- **Verification:** `npm run build:vendor` + CI drift check + `tests/dom/portals-and-storefront.test.js`.

### `F-03` — Unvalidated Product Image URLs & Empty `img.src` (Medium)

- **Root cause:** `app.js` rendered `row.image_urls[0]` directly into `<img src>`, allowing external tracking pixels or non-HTTPS URLs; `admin.js` and `seller.js` assigned `img.src = ""` when `image_urls` was empty.
- **Files affected:** `lib/vosivosi-shared.js`, `app.js`, `seller.js`, `admin.js`.
- **Verification:** `tests/unit/shared-helpers.test.js` + `tests/dom/portals-and-storefront.test.js`.

### `F-04` — Product Photo Management, Orphaned Uploads & Admin Storage Delete Policy (Medium)

- **Root cause:** Uploading photos on an edit appended or overwrote all photos with no reorder/delete UI; DB RPC failures left uploaded Storage objects orphaned; `storage.objects` lacked an admin `DELETE`/`UPDATE` policy on `platform/*`.
- **Files & DB objects:** `seller.html`, `seller.js`, `admin.html`, `admin.js`, `storage.objects` policies `platform_product_images_admin_delete` and `platform_product_images_admin_update` in `20261214180000_audit_remediation_safe_foundations.sql`.
- **Verification:** `tests/db/migrations-and-rls.test.js` Test 4 verifies admin insert + delete on `storage.objects` (`platform/*`) and seller path isolation.

### `F-05a` / `F-05b` — Public Seller Names, `ZMW` Formatting & Description Search (Low)

- **Root cause:** `K()` omitted decimals on whole numbers (`K650` vs `K650.00`), and storefront search ignored `product.description`.
- **Files affected:** `lib/vosivosi-shared.js`, `app.js`, `seller.js`, `admin.js`.
- **Verification:** `tests/unit/shared-helpers.test.js` & `tests/dom/portals-and-storefront.test.js`.

### `F-06` — Seller Contact Validation, `pending_review` Edit Audit, Stale Moderation Banner & Ledger `p_reference_type` (Medium)

- **Root cause:** `sellers` allowed whitespace-only contact updates; `record_product_submission_event` only fired on `UPDATE OF status`, missing price/photo edits made while already `pending_review`; `seller.js` displayed old rejection notes even after approval (`active`); `vosivosi_record_seller_ledger_entry` hardcoded `'order'` instead of `p_reference_type`.
- **Files & DB objects:** `seller.html`, `seller.js`, `lib/vosivosi-shared.js`, `public.sellers` constraint `sellers_contact_fields_nonblank`, `private.record_product_submission_event()`, `public.vosivosi_record_seller_ledger_entry()` in `20261214180000`.
- **Verification:** `tests/db/migrations-and-rls.test.js` Tests 3, 4, 6 & `tests/unit/shared-helpers.test.js`.

### `F-07` — Minified Source Files, Duplicate Root `.webp` Assets & Missing `.gitignore` (Medium)

- **Files affected:** `admin.html`, `admin.js`, `seller.html`, `seller.js`, `styles.css`, `.gitignore`, `eslint.config.mjs`, `.prettierrc.json`, removed 6 duplicate root `.webp` files.
- **Verification:** `npm run lint` & `npm run format:check`.

### `F-08` — Automated Database, Unit & DOM Test Suite + GitHub Actions CI (High)

- **Files affected:** `tests/db/migrations-and-rls.test.js`, `tests/dom/portals-and-storefront.test.js`, `tests/unit/shared-helpers.test.js`, `.github/workflows/ci.yml`.
- **Verification:** `npm test` executes 15 automated tests (real PGlite Postgres + JSDOM + unit). _Note: Browser-level Playwright E2E against live Supabase Auth/Storage is not claimed here and should be run against `vosivosi-staging` once created._

### `F-09` — Staging Config Generator & Operational Runbooks (Medium)

- **Files affected:** `scripts/build-config.mjs`, `README.md`, `docs/STAGING_AND_ENVIRONMENTS.md`, `docs/DATABASE_RECOVERY_AND_REBUILD.md`.

### `F-10` — Seller Ledger Credits, Commission Rules & Stock Movement Audit Reasons (Critical)

- **Root cause:** `private.vosivosi_record_verified_payment` marks `orders` and `seller_orders` `paid` without inserting `sale_credit` or `commission_fee` rows into `seller_ledger_entries`. Additionally, `private.vosivosi_log_product_stock_change` logged checkout reservations and expiries as `'seller_adjustment'` and skipped `platform_inventory_movements`.
- **What was fixed safely now:** `20261214180000` fixes stock movement logging (`'order_reservation'` and `'order_cancellation'`) for **both** seller and platform products.
- **What awaits user business approval:** Commission rate(s), whether seller delivery fees are credited to the seller or retained by VOSIVOSI, and whether seller earnings unlock on `paid` or `delivered` (+ return window).

### `F-11` — Mixed Platform + Seller Delivery Fee Allocation (High)

- **Root cause:** `vosivosi_admin_set_delivery_quote` looped only over `seller_orders` and assigned `p_delivery_fee - v_allocated` to the last seller, giving a marketplace seller 100% of VOSIVOSI's platform delivery fee on mixed orders.
- **What was fixed safely now:** Added `platform_order_fulfilments.delivery_fee`, wired platform-only orders cleanly, and added an explicit guard blocking non-zero delivery fees on mixed platform+seller orders until you approve the split policy.

### `F-12` — Reservation Expiry Window & Buyer Unpaid Order Cancellation / Quote Rejection (High)

- **Files & DB objects:** `20261214180000` (2-hour initial reservation window, 2-hour extension upon admin quote issuance, `vosivosi_buyer_cancel_unpaid_order` RPC), `account.js` ("Decline quote & cancel" / "Cancel unpaid order" button).
- **Verification:** `tests/db/migrations-and-rls.test.js` Test 6.

### `F-13` — Atomic Default Buyer Address Switching (Medium)

- **Files & DB objects:** `public.vosivosi_buyer_set_default_address(uuid)` in `20261214180000`, `account.js`.
- **Verification:** `tests/db/migrations-and-rls.test.js` Test 5.

### `F-14` — Parent Order Completion Rollup & Performance Indexes (Medium)

- **Files & DB objects:** `private.vosivosi_sync_parent_order_completion` trigger on `seller_orders` and `platform_order_fulfilments`, plus 4 composite/partial indexes in `20261214180000`.
- **Verification:** `tests/db/migrations-and-rls.test.js` Test 6 proves parent order remains `confirmed` when only seller delivers, and transitions to `completed` once platform fulfilment also delivers.

### `F-15` — Password Recovery, Admin MFA (`aal2`) Support & Session Sign-Out Hardening (High)

- **Files affected:** `index.html`, `account.js`, `seller.html`, `seller.js`, `admin.html`, `admin.js` (recovery flows, TOTP `aal2` challenge screen when enrolled, `onAuthStateChange`, `clearSensitiveDom()`).
- **Approval needed:** Enable HIBP Leaked Password Protection in Supabase Auth settings, enroll the super-admin account in TOTP MFA, and then approve adding `(auth.jwt() ->> 'aal') = 'aal2'` inside `private.vosivosi_is_admin()`.

### `F-16` — CSP (`Report-Only`), `Permissions-Policy` & `Cache-Control: no-store` (Medium)

- **Files affected:** `vercel.json`, `styles.css`, `index.html`, `seller.html`, `admin.html`, `app.js`, `account.js`, `seller.js`, `admin.js`.
- **Verification:** `tests/dom/portals-and-storefront.test.js` confirms zero inline `<style>`, zero `[style]` attributes, and zero inline/external `<script>` tags.

### `F-17` — Server-Side Seller Financial Summary & Storefront Pagination (Medium)

- **Files & DB objects:** `public.vosivosi_seller_financial_summary()` in `20261214180000`, `seller.js`, `index.html`, `app.js` (`PAGE_SIZE = 24` with `Load more products`).
- **Verification:** `tests/db/migrations-and-rls.test.js` Test 6.

### `F-18` — Accessibility, Keyboard Navigation, Touch Targets, SEO & Legal/Support Modals (Low/Medium)

- **Files affected:** `index.html`, `app.js`, `account.js`, `seller.js`, `admin.js`, `styles.css`, `favicon.svg`, `robots.txt`.

### `F-19` — Checkout Feature Flag Gating & Payment Integration Readiness (Critical)

- **Files affected:** `index.html`, `app.js`, `config.js` (`checkoutEnabled: false`). Storefront cart clearly displays _"Checkout opening soon"_ without opening a dead-end checkout modal while `customer_checkout = false`.

### `F-20` — Release Governance, Hosting Consolidation & Backups (High)

- **Files affected:** `.github/workflows/ci.yml`, `docs/STAGING_AND_ENVIRONMENTS.md`, `docs/DATABASE_RECOVERY_AND_REBUILD.md`.
