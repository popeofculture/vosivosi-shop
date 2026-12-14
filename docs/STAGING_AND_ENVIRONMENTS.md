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

### Step B — Read-Only Production Schema Comparison & Staging Bootstrap (`F-01`)

Before applying migrations to `vosivosi-staging`, verify 1:1 structural parity with Production **without exporting any customer data, table rows, or secrets**:

1. Run the strictly read-only catalog query in [`scripts/readonly-schema-catalog-query.sql`](../scripts/readonly-schema-catalog-query.sql) inside the Production Supabase SQL Editor (it queries only `pg_catalog` / `information_schema` and returns a single JSON object).
2. Save that JSON output to a temporary file outside Git (e.g. `/tmp/prod-catalog.json`) and run:
   ```bash
   node scripts/compare-schema-catalog.mjs /tmp/prod-catalog.json
   ```
   This compares every `public` and `private` table, column type, nullability, RLS flag, RLS policy, and `SECURITY DEFINER` signature against our expected baseline (`0` customer records or secrets touched).
3. On the brand-new **`vosivosi-staging`** project ONLY:
   - Run [`supabase/staging/00_staging_pre_migration_bootstrap.sql`](../supabase/staging/00_staging_pre_migration_bootstrap.sql) in the `vosivosi-staging` SQL Editor (it has a built-in `SAFETY ABORT` guard that refuses to execute if marketplace tables already exist).
   - Push all repository migrations cleanly to `vosivosi-staging`:
     ```bash
     supabase link --project-ref <STAGING_PROJECT_REF>
     supabase db push
     ```
   - Run the read-only verification query [`supabase/staging/01_staging_post_push_verify.sql`](../supabase/staging/01_staging_post_push_verify.sql) in `vosivosi-staging` and confirm `checkout_flag_enabled = false`, `public_tables_missing_rls = 0`, and `security_definers_missing_search_path = 0`.
4. Enable **Leaked Password Protection (HIBP)** and **TOTP MFA** under **Authentication → Attack Protection / Multi-Factor** in `vosivosi-staging` first.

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
