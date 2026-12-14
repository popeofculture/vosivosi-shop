# VOSIVOSI — Zambia Marketplace & Storefront

VOSIVOSI (`vosivosi.shop`) is a Zambia-first online marketplace and direct storefront operating in Zambian Kwacha (`ZMW`). It supports three isolated portals backed by PostgreSQL Row-Level Security (RLS) and `SECURITY DEFINER` RPCs on Supabase:

- **Public Storefront & Buyer Account** (`index.html`, `app.js`, `account.js`, `products.js`) — product catalogue, category filtering, search, saved cart, buyer authentication, address book, and order tracking.
- **Seller Centre** (`seller.html`, `seller.js`) — seller onboarding application, moderated product submission, stock adjustments, fulfilment status updates, and payout requests.
- **Administration** (`admin.html`, `admin.js`) — restricted to `private.vosivosi_admins` (`super_admin`), covering seller review, product catalogue moderation, Vosivosi-owned stock (`cost_price` isolated from public/sellers), delivery quoting, and payout review.

> **Launch Safety Status:** Customer checkout remains **disabled** (`private.vosivosi_feature_flags.customer_checkout = false` in PostgreSQL and `VOSI_CONFIG.checkoutEnabled = false` in `config.js`) until Staging verification, commercial rules approval, and verified Just Tap webhook integration are completed.

---

## Architecture & Security Model

1. **Zero external runtime script CDNs:** `@supabase/supabase-js` is pinned in `package.json` and bundled locally to `vendor/supabase.js` (`npm run build:vendor`) so storefront/admin/seller portals never execute unpinned third-party JavaScript.
2. **Database-enforced authorization:** Browser code uses only the public Supabase publishable key (`sb_publishable_...`). Every table enforces Row-Level Security (`FORCE ROW LEVEL SECURITY` on order/profile/product/address tables), column-level `GRANT` restrictions (hiding `products.cost_price` and unapproved seller PII), and server-owned `SECURITY DEFINER` RPCs with `set search_path = ''`.
3. **Environment isolation (`scripts/build-config.mjs`):** Production and Preview/Staging deployments inject environment-specific `VOSI_SUPABASE_URL` and `VOSI_SUPABASE_PUBLISHABLE_KEY` values at build time so preview branches never mutate Production data.

---

## Local Development & Verification

### Prerequisites

- Node.js `>= 22` and `npm >= 10`

### Commands

```bash
# Install locked dependencies
npm ci

# Rebuild pinned local Supabase ESM client (vendor/supabase.js)
npm run build:vendor

# Generate config.js from environment variables (no-op if VOSI_SUPABASE_URL is unset)
npm run build:config

# Run ESLint across all portals, helpers, scripts, and tests
npm run lint

# Check code formatting
npm run format:check

# Run full test suite (PostgreSQL PGlite migrations/RLS + JSDOM + unit tests)
npm test
```

### What `npm test` Verifies

- **`tests/db/migrations-and-rls.test.js`** — Boots a real in-process PostgreSQL engine (`@electric-sql/pglite`), proves raw migration behaviour on an empty DB (`F-01`), applies the baseline harness + all 23 SQL migrations, verifies `search_path` hardening on every `SECURITY DEFINER` function, tests anon/buyer/seller/admin/service_role RLS boundaries, storage bucket path isolation, `customer_checkout` launch-flag blocking, idempotent stock reservations, delivery quoting, buyer unpaid order cancellation, parent order completion rollups, and server-side financial summaries.
- **`tests/dom/portals-and-storefront.test.js`** — Verifies zero inline styles/scripts for strict CSP readiness, ARIA tab/label wiring, password recovery controls across all 3 portals, image URL origin allowlisting, and storefront checkout gating.
- **`tests/unit/shared-helpers.test.js`** — Unit-tests currency formatting (`ZMW`), Supabase Storage URL sanitization, slug generation, cart sanitization, description search, and moderation note visibility.

---

## Operational Runbooks

- **[Staging & Environment Separation Plan](docs/STAGING_AND_ENVIRONMENTS.md)** — Step-by-step runbook (`supabase/staging/*`) to provision a separate `vosivosi-staging` project without touching Production.
- **[Database Rebuild, Reconciliation & Recovery](docs/DATABASE_RECOVERY_AND_REBUILD.md)** — How to run the zero-data read-only Production catalog comparison (`scripts/readonly-schema-catalog-query.sql` + `scripts/compare-schema-catalog.mjs`), run clean rebuilds, and roll back safely.
- **[Commercial & Marketplace Policy Decision Guide](docs/COMMERCIAL_DECISIONS_GUIDE.md)** — Plain-language options, trade-offs, and consequences for commissions, mixed-order delivery, payout escrow timing, and refunds.
- **[Production-Readiness Audit & Remediation Tracker (F-01–F-20)](docs/AUDIT_REMEDIATION.md)** — Severity, root cause, affected files/DB objects, verification status, and business decisions awaiting approval.
