# Database Rebuild, Baseline Reconciliation & Disaster Recovery Runbook

## 1. Root Cause of `F-01` (Missing Pre-Migration Baseline)

The repository's migration history starts at `20261212091327_secure_admin_seller_review.sql`. However, 8 foundational objects were created directly in the Supabase SQL Editor prior to that timestamp and never committed to `supabase/migrations/`:

1. `private.vosivosi_admins`
2. `public.profiles`
3. `public.categories`
4. `public.sellers` (plus `private.vosivosi_owns_seller` & `private.vosivosi_seller_is_approved`)
5. `public.seller_application_events`
6. `public.products`
7. `public.orders`
8. `public.order_events`

### Why We Did NOT Falsify Migration History

- Inserting a `20261212000000_baseline.sql` file into `supabase/migrations/` and running `supabase migration repair --status applied` **without** first diffing against a live `pg_dump --schema-only` of Production risks silent column, constraint, or RLS drift between Production and new environments.
- Wrapping everything in blind `CREATE TABLE IF NOT EXISTS` hides type/constraint mismatches rather than proving parity.

---

## 2. Safe Two-Step Baseline Reconciliation Procedure

### Step 1 — Already Completed in Repository (Zero Production Impact)

- `supabase/config.toml` has been added for local CLI tooling.
- `tests/sql/00_supabase_test_harness_baseline.sql` reconstructs the exact pre-migration schema inferred from all 22 migrations and frontend queries, verified automatically on every `npm test` run via `@electric-sql/pglite`.

### Step 2 — Reconcile Against Production Read-Only Schema Dump (Requires DB Read Access)

1. Dump Production's schema DDL **read-only** (no data, no locks on writes):
   ```bash
   pg_dump --schema-only --no-owner --no-privileges \
     --schema=public --schema=private \
     "$PROD_DB_URL" > /tmp/prod_ddl.sql
   ```
2. Boot a disposable local Supabase instance (`supabase start`) or Staging DB, apply the baseline + all migrations, and dump its schema:
   ```bash
   pg_dump --schema-only --no-owner --no-privileges \
     --schema=public --schema=private \
     "postgresql://postgres:postgres@127.0.0.1:54322/postgres" > /tmp/rebuilt_ddl.sql
   ```
3. Run `diff -u /tmp/prod_ddl.sql /tmp/rebuilt_ddl.sql` (or `supabase db diff`).
4. Once `diff` confirms zero structural differences on those 8 baseline tables:
   - Commit the verified baseline as `supabase/migrations/20261212000000_initial_marketplace_baseline.sql`.
   - Record that exact version in `supabase_migrations.schema_migrations` on Production **only after** the schema diff is proven 100% identical.

---

## 3. Applying Forward Migrations Safely (Staging → Production)

1. **Automated Test Gate (`npm test`):** Every new migration in `supabase/migrations/` is automatically executed in CI against PGlite (`tests/db/migrations-and-rls.test.js`).
2. **Staging Verification:**
   ```bash
   supabase link --project-ref <STAGING_PROJECT_REF>
   supabase db push --dry-run
   supabase db push
   ```
   Run smoke checks on Staging across Storefront, Seller Centre, and Admin portals.
3. **Pre-Migration Production Snapshot:**
   Before pushing any migration to Production:
   ```bash
   # Logical schema + data backup (store encrypted off-repo)
   pg_dump --format=custom --file="vosivosi-prod-$(date -u +%Y%m%dT%H%M%SZ).dump" "$PROD_DB_URL"
   ```
4. **Production Push (After User Approval):**
   ```bash
   supabase link --project-ref akbjwzkbxluaiedgfdqe
   supabase db push --dry-run
   supabase db push
   ```

---

## 4. Rollback & Emergency Incident Procedures

### A. Emergency Checkout Kill-Switch

If any order, quote, or payment anomaly is detected after launch, disable order creation immediately in PostgreSQL without redeploying frontend assets:

```sql
update private.vosivosi_feature_flags
set enabled = false, updated_at = now()
where flag_key = 'customer_checkout';
```

Because `orders_require_checkout_launch_flag` is a `BEFORE INSERT` trigger on `public.orders`, order creation stops instantaneously across all clients.

### B. Frontend Rollback

- Revert the offending commit on a hotfix branch or promote the previous known-good deployment in Vercel / Cloudflare Pages.
- Because `vercel.json` sets `Cache-Control: no-store` on `/admin.html`, `/seller.html`, and `/config.js`, administrative and configuration rollbacks take effect immediately without stale browser cache retention.

### C. Database Migration Rollback

- **Never delete or edit an already-applied migration file.** Always write a new forward compensating migration (`supabase migration new revert_<feature>`).
- For `20261214180000_audit_remediation_safe_foundations.sql`, all changes are strictly additive/non-destructive (`ADD COLUMN IF NOT EXISTS delivery_fee`, `CREATE OR REPLACE FUNCTION`, `CREATE INDEX IF NOT EXISTS`, `CREATE POLICY`). Restoring prior function bodies or dropping new policies can be executed cleanly via a forward migration with zero data loss.
