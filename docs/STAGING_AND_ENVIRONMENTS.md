# Staging Environment & Preview Isolation Runbook

## 1. Objective & Current Risk

Currently, `config.js` in the repository points directly to the Production Supabase project (`akbjwzkbxluaiedgfdqe.supabase.co`). Without environment-scoped build configuration:

- Any Vercel Preview or Cloudflare Pages preview deployment talks directly to **Production Auth, Production Storage, and Production PostgreSQL**.
- Testing checkout, delivery quotes, seller moderation, or new SQL migrations on a feature branch risks creating test data or schema drift in Production.

This runbook establishes a **100% isolated Supabase Staging project** connected exclusively to **Vercel Preview** (and local feature development), leaving `main` and Production completely untouched.

---

## 2. Architecture Prepared in This Repository

1. **`scripts/build-config.mjs` (`npm run build:config`):**
   - If `VOSI_SUPABASE_URL` and `VOSI_SUPABASE_PUBLISHABLE_KEY` are present in the build environment, generates `config.js` for that target environment.
   - Enforces fail-closed safety: if `VERCEL_ENV=preview` and `VOSI_SUPABASE_URL` is missing, the build **exits with code 1** rather than silently falling back to the Production URL!
   - Keeps `checkoutEnabled: false` unless `VOSI_CHECKOUT_ENABLED === "true"` is explicitly set (e.g., on Staging only when testing end-to-end order flows).
2. **`vercel.json` CSP Report-Only Compatibility:**
   - Allows `https://*.supabase.co` and `wss://*.supabase.co` in `connect-src` and `img-src`, so both Production (`akbjwzkbxluaiedgfdqe.supabase.co`) and the new Staging project work seamlessly under the same security policy.

---

## 3. Step-by-Step Staging Provisioning Plan (Requires User Approval / Dashboard Access)

### Step A — Create the Separate Supabase Staging Project

1. Sign in to the Supabase Dashboard under the VOSIVOSI organization.
2. Click **New project** and name it **`vosivosi-staging`** (choose the closest AWS region matching Production, e.g., `eu-west-1` or `af-south-1`).
3. Generate a high-entropy database password and store it in your password manager (never commit it to Git).
4. Once provisioned, record ONLY the public client identifiers for Vercel Preview:
   - `Project URL`: `https://<STAGING_PROJECT_REF>.supabase.co`
   - `Publishable key`: `sb_publishable_...`
   - Keep `service_role` / `sb_secret_...` strictly server-side (Supabase Edge Function secrets / GitHub Environment secrets for Staging only).

### Step B — Export Exact Production Schema Baseline (Read-Only) & Reconcile `F-01`

Before applying migrations to `vosivosi-staging`, capture a read-only DDL dump of Production so the 8 pre-migration baseline tables match column-for-column:

```bash
# Read-only schema inspection against Production (does NOT modify Production):
supabase db dump --db-url "$PROD_READONLY_OR_DIRECT_DB_URL" \
  --schema public,private \
  --file /tmp/prod_schema_inspection.sql
```

1. Diff `/tmp/prod_schema_inspection.sql` against `tests/sql/00_supabase_test_harness_baseline.sql` + `supabase/migrations/`.
2. Author a verified baseline migration (or run the reconciled baseline bootstrap on `vosivosi-staging`), then apply all repository migrations cleanly:
   ```bash
   supabase link --project-ref <STAGING_PROJECT_REF>
   supabase db push
   ```
3. Verify on `vosivosi-staging`:
   - `private.vosivosi_feature_flags` has `customer_checkout = false` initially.
   - Storage bucket `product-images` exists (`public = true`, 5 MB limit, `image/jpeg`, `image/png`, `image/webp`).
   - Enable **Leaked Password Protection (HIBP)** and **TOTP MFA** under **Authentication → Attack Protection / Multi-Factor** in the `vosivosi-staging` dashboard first, then enable on Production once approved.

### Step C — Configure Vercel Environment Variables (Preview vs Production)

Wait until the Vercel daily deployment quota resets before triggering builds. In **Vercel Project Settings → Environment Variables**:

| Variable Name                   | Scope: **Preview**                                                    | Scope: **Production**                      |
| :------------------------------ | :-------------------------------------------------------------------- | :----------------------------------------- |
| `VOSI_SUPABASE_URL`             | `https://<STAGING_PROJECT_REF>.supabase.co`                           | `https://akbjwzkbxluaiedgfdqe.supabase.co` |
| `VOSI_SUPABASE_PUBLISHABLE_KEY` | `<STAGING_PUBLISHABLE_KEY>`                                           | `<PROD_PUBLISHABLE_KEY>`                   |
| `VOSI_CHECKOUT_ENABLED`         | `false` _(set to `true` on Preview ONLY during approved checkout QA)_ | `false`                                    |

And in **Vercel Project Settings → General → Build & Development Settings**:

- **Build Command:** `npm run build`
- **Output Directory:** `.` (static root)
- **Ignored Build Step (Recommended to prevent quota exhaustion):**
  Configure Vercel to skip redundant preview deployments on documentation-only commits, or disable one of the duplicate preview providers (Vercel vs Cloudflare Pages — see `F-20`).

### Step D — Configure Supabase Auth Redirect Allowlist on Staging

In **`vosivosi-staging` → Authentication → URL Configuration**:

- **Site URL:** `https://vosivosi-shop-git-<staging-branch>-<team>.vercel.app` (or custom staging subdomain `https://staging.vosivosi.shop`)
- **Redirect URLs:**
  - `https://*-<team>.vercel.app/`
  - `https://*-<team>.vercel.app/seller.html`
  - `https://*-<team>.vercel.app/admin.html`
  - `http://localhost:3000/*`

---

## 4. Actions Requiring Explicit User Approval

- Creating the `vosivosi-staging` Supabase project (incurs free-tier slot or paid compute depending on org plan).
- Setting Vercel Project Build Command (`npm run build`) and Preview/Production environment variables.
- Choosing either **Vercel** or **Cloudflare Pages** as the single canonical hosting pipeline so deployments are not duplicated or rate-limited (`F-20`).
- Enabling **HIBP Leaked Password Protection** and **Point-in-Time Recovery (PITR) / automated backups** in the Supabase Dashboard.
