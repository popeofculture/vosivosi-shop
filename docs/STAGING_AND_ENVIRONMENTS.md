# Staging Environment & Preview Isolation Runbook

## 1. Non-Fallback Guarantees Implemented in Code

Three independent layers now guarantee that **Vercel Preview (and Cloudflare Pages branch previews) can NEVER fall back to Production Supabase (`akbjwzkbxluaiedgfdqe.supabase.co`)**:

1. **Build-Time Missing-Env Abort (`scripts/build-config.mjs`):**
   - Whenever `VERCEL_ENV=preview`, `VOSI_ENVIRONMENT=staging`, or a non-`main` `CF_PAGES_BRANCH` runs `npm run build`, the build **terminates immediately with exit code 1** if `VOSI_SUPABASE_URL` or `VOSI_SUPABASE_PUBLISHABLE_KEY` is missing.
2. **Build-Time Production-Ref & Secret-Key Abort (`scripts/build-config.mjs`):**
   - If someone accidentally pastes `akbjwzkbxluaiedgfdqe.supabase.co` into a Preview/Staging environment variable—or accidentally pastes an `sb_secret_` / `service_role` key—the build **aborts immediately**.
   - Setting `VOSI_CHECKOUT_ENABLED=true` on a Production build also aborts (`LAUNCH GATE ABORT`).
3. **Runtime Browser Host Guard (`config.js`):**
   - Even if a static deployment ever bypassed `npm run build` and served the committed `config.js` on `*.vercel.app`, `*.pages.dev`, or `*staging*`, the inline runtime guard in `config.js` detects the non-production hostname + Production project ref and **wipes `window.VOSI_CONFIG.supabaseUrl` and `supabasePublishableKey` before any script executes**.

Both layers are continuously verified in `tests/unit/build-config-isolation.test.js`.

---

## 2. Exact Dashboard Checklist (What We Need You to Do)

Keep **Production (`akbjwzkbxluaiedgfdqe`)** and **`main`** untouched. Only perform the steps below on the new **`vosivosi-staging`** project and **Vercel Preview** settings.

### Part A — Supabase Dashboard: Create & Bootstrap `vosivosi-staging`

1. **Create the Staging Project:**
   - Open your Supabase Organization Dashboard → click **New project**.
   - **Name:** `vosivosi-staging`
   - **Region:** Choose the same region as Production (or closest to Zambia, e.g. `af-south-1` Cape Town / `eu-west-1`).
   - **Database Password:** Generate a strong password and save it in your password manager.
2. **Copy ONLY the Staging Public Client Values** (from **Project Settings → API**):
   - **Project URL:** `https://<STAGING_PROJECT_REF>.supabase.co`
   - **Publishable Key:** `sb_publishable_...` _(never copy `sb_secret_...` or `service_role` into Vercel frontend variables)_.
3. **Apply the Guarded Pre-Migration Bootstrap (`00_staging_pre_migration_bootstrap.sql`):**
   - In **`vosivosi-staging` → SQL Editor**, paste and run [`supabase/staging/00_staging_pre_migration_bootstrap.sql`](../supabase/staging/00_staging_pre_migration_bootstrap.sql).
   - _(Safety note: This script begins with a `SAFETY ABORT` check that aborts immediately if `public.seller_orders` or `private.vosivosi_feature_flags` already exist, so it cannot harm an already-migrated project.)_
4. **Apply the 23 Repository Migrations to `vosivosi-staging`:**
   - From a local terminal checked out to `arena/752e5d05-vosivosi-shop`:
     ```bash
     supabase link --project-ref <STAGING_PROJECT_REF>
     supabase db push --dry-run
     supabase db push
     ```
5. **Run the Read-Only Staging Post-Push Verification (`01_staging_post_push_verify.sql`):**
   - In **`vosivosi-staging` → SQL Editor**, paste and run [`supabase/staging/01_staging_post_push_verify.sql`](../supabase/staging/01_staging_post_push_verify.sql).
   - Confirm the single returned row shows:
     - `checkout_flag_enabled`: `false`
     - `active_category_count`: `8`
     - `public_tables_missing_rls`: `0`
     - `security_definers_missing_search_path`: `0`
     - `product_images_bucket`: `{"public": true, "file_size_limit": 5242880, "allowed_mime_types": ["image/jpeg", "image/png", "image/webp"]}`
6. **Configure `vosivosi-staging` Auth Security & Redirects:**
   - Under **Authentication → Attack Protection** (or **Providers → Email**): enable **Prevent use of leaked passwords (HIBP)**.
   - Under **Authentication → Multi-Factor**: ensure **TOTP (App Authenticator)** is enabled.
   - Under **Authentication → URL Configuration**:
     - **Site URL:** Your Vercel Preview URL (or `http://localhost:4173` while testing locally).
     - **Redirect URLs:** Add:
       - `https://*-<your-vercel-team-slug>.vercel.app/**`
       - `http://localhost:4173/**`
       - `http://127.0.0.1:4173/**`
7. **(Optional) Seed a Test Super-Admin on `vosivosi-staging` ONLY:**
   - Sign up a dedicated staging test email on `vosivosi-staging`, then run in **`vosivosi-staging` SQL Editor**:
     ```sql
     insert into private.vosivosi_admins (user_id, admin_role)
     select id, 'super_admin'
     from auth.users
     where email = 'your-staging-admin@example.com';
     ```

---

### Part B — Vercel Dashboard: Bind Preview Exclusively to `vosivosi-staging`

_(Do **not** click "Redeploy" while the Vercel daily deployment quota is exhausted; saving settings in the dashboard does not consume deployment quota.)_

1. Open **Vercel Dashboard → `vosivosi-shop` → Settings → Build and Deployment**:
   - Confirm **Build Command** is `npm run build` (also codified in `vercel.json`).
   - Confirm **Output Directory** is `.` (root).
2. Open **Settings → Environment Variables** and add these **Preview-only** variables (check **Preview** ONLY — leave **Production** unchecked so Production is untouched):

| Key                             | Value                                       | Environment Scope |
| :------------------------------ | :------------------------------------------ | :---------------- |
| `VOSI_SUPABASE_URL`             | `https://<STAGING_PROJECT_REF>.supabase.co` | **Preview only**  |
| `VOSI_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_<STAGING_KEY>`              | **Preview only**  |
| `VOSI_CHECKOUT_ENABLED`         | `false`                                     | **Preview only**  |

_(If Cloudflare Pages is also connected to the GitHub repo, either add the exact same Preview environment variables + `npm run build` command in Cloudflare Pages or pause duplicate preview builds on one provider so you don't burn deployment quotas twice.)_

---

## 3. Running Browser E2E Tests Locally or Against Staging

Once `vosivosi-staging` and Preview are live (or locally anytime):

```bash
# Install Chromium once on your machine (CI installs this automatically in GitHub Actions)
npx playwright install chromium

# Run real Desktop Chrome + Mobile Pixel 7 browser E2E suite against local static server (mocked network)
npm run test:e2e

# Or point Playwright at your live Vercel Preview URL once deployed:
E2E_BASE_URL="https://<your-preview-url>.vercel.app" npm run test:e2e
```
