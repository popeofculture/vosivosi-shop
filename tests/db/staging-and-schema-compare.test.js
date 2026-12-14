import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  buildExpectedSchemaCatalog,
  diffSchemaCatalogs
} from "../../scripts/compare-schema-catalog.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("Staging Bootstrap Guard & Read-Only Schema Comparison Tooling", () => {
  it("verifies 00_staging_pre_migration_bootstrap.sql + all 23 migrations + 01_staging_post_push_verify.sql pass cleanly on a fresh Supabase-like DB", async () => {
    const db = new PGlite();
    try {
      // Simulate only native Supabase platform schemas (auth, storage, cron), NOT app tables
      await db.exec(`
        CREATE ROLE anon NOLOGIN NOINHERIT;
        CREATE ROLE authenticated NOLOGIN NOINHERIT;
        CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
        CREATE ROLE supabase_storage_admin NOLOGIN NOINHERIT;
        GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, supabase_storage_admin;

        CREATE SCHEMA auth;
        GRANT USAGE ON SCHEMA auth TO public, anon, authenticated, service_role;
        CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
        CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
        GRANT EXECUTE ON FUNCTION auth.jwt(), auth.uid(), auth.role() TO public, anon, authenticated, service_role;

        CREATE SCHEMA storage;
        GRANT USAGE ON SCHEMA storage TO public, anon, authenticated, service_role;
        CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
        CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL REFERENCES storage.buckets(id), name text NOT NULL, owner uuid);
        ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
        CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(trim(leading '/' from coalesce(name, '')), '/') $$;
        GRANT EXECUTE ON FUNCTION storage.foldername(text) TO public, anon, authenticated, service_role;

        CREATE SCHEMA cron;
        CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text NOT NULL, command text NOT NULL);
        CREATE FUNCTION cron.schedule(p_name text, p_sched text, p_cmd text) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
      `);

      const bootstrapSql = await readFile(
        path.join(
          rootDir,
          "supabase",
          "staging",
          "00_staging_pre_migration_bootstrap.sql"
        ),
        "utf8"
      );
      await db.exec(bootstrapSql);

      const migDir = path.join(rootDir, "supabase", "migrations");
      const files = (await readdir(migDir)).filter(f => f.endsWith(".sql")).sort();
      for (const file of files) {
        const raw = await readFile(path.join(migDir, file), "utf8");
        await db.exec(
          raw.replace(
            /create\s+extension\s+if\s+not\s+exists\s+pg_cron[^;]*;/gi,
            "-- pg_cron simulated;"
          )
        );
      }

      // Verify Staging smoke-check assertions
      const verifySql = await readFile(
        path.join(rootDir, "supabase", "staging", "01_staging_post_push_verify.sql"),
        "utf8"
      );
      const checkRes = await db.query(verifySql);
      const row = checkRes.rows[0];
      expect(row.checkout_flag_enabled).toBe(false);
      expect(Number(row.active_category_count)).toBeGreaterThanOrEqual(8);
      expect(Number(row.public_tables_missing_rls)).toBe(0);
      expect(Number(row.security_definers_missing_search_path)).toBe(0);
      expect(row.product_images_bucket).toEqual({
        public: true,
        file_size_limit: 5242880,
        allowed_mime_types: ["image/jpeg", "image/png", "image/webp"]
      });

      // Verify SAFETY ABORT prevents running bootstrap on an already-migrated database (e.g. Production)
      await expect(db.exec(bootstrapSql)).rejects.toThrow(/SAFETY ABORT/i);
    } finally {
      await db.close();
    }
  }, 30000);

  it("extracts a read-only schema catalog containing zero user data and detects schema drift accurately", async () => {
    const baselineCatalog = await buildExpectedSchemaCatalog();
    expect(baselineCatalog.snapshot_kind).toBe("vosivosi_readonly_catalog_v1");
    expect(baselineCatalog.tables.length).toBeGreaterThanOrEqual(15);

    // Identical comparison yields 0 issues
    const cleanDiff = diffSchemaCatalogs(
      baselineCatalog,
      structuredClone(baselineCatalog)
    );
    expect(cleanDiff.identical).toBe(true);
    expect(cleanDiff.issues).toEqual([]);

    // Simulated drift (disabled RLS + missing column) is flagged immediately
    const drifted = structuredClone(baselineCatalog);
    const ordersTable = drifted.tables.find(
      t => t.schema_name === "public" && t.table_name === "orders"
    );
    ordersTable.rls_forced = false;
    drifted.columns = drifted.columns.filter(
      c => !(c.table_name === "sellers" && c.column_name === "phone")
    );

    const driftReport = diffSchemaCatalogs(baselineCatalog, drifted);
    expect(driftReport.identical).toBe(false);
    expect(driftReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "rls_forced_mismatch",
          object: "public.orders"
        }),
        expect.objectContaining({
          kind: "missing_in_actual_column",
          object: "public.sellers.phone"
        })
      ])
    );
    // Verify full forward migration catalog (all 23 migrations) matches staging bootstrap + all 23 migrations 100%
    const fullExpected = await buildExpectedSchemaCatalog({
      throughMigration: null
    });
    expect(fullExpected.functions.length).toBeGreaterThan(
      baselineCatalog.functions.length
    );

    const stagingDb = new PGlite();
    try {
      await stagingDb.exec(`
        CREATE ROLE anon NOLOGIN NOINHERIT;
        CREATE ROLE authenticated NOLOGIN NOINHERIT;
        CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
        CREATE ROLE supabase_storage_admin NOLOGIN NOINHERIT;
        GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, supabase_storage_admin;
        CREATE SCHEMA auth;
        GRANT USAGE ON SCHEMA auth TO public, anon, authenticated, service_role;
        CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
        CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
        GRANT EXECUTE ON FUNCTION auth.jwt(), auth.uid(), auth.role() TO public, anon, authenticated, service_role;
        CREATE SCHEMA storage;
        GRANT USAGE ON SCHEMA storage TO public, anon, authenticated, service_role;
        CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
        CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL REFERENCES storage.buckets(id), name text NOT NULL, owner uuid);
        ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
        CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(trim(leading '/' from coalesce(name, '')), '/') $$;
        GRANT EXECUTE ON FUNCTION storage.foldername(text) TO public, anon, authenticated, service_role;
        CREATE SCHEMA cron;
        CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text NOT NULL, command text NOT NULL);
        CREATE FUNCTION cron.schedule(p_name text, p_sched text, p_cmd text) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
      `);
      await stagingDb.exec(
        await readFile(
          path.join(
            rootDir,
            "supabase",
            "staging",
            "00_staging_pre_migration_bootstrap.sql"
          ),
          "utf8"
        )
      );
      const migDir = path.join(rootDir, "supabase", "migrations");
      for (const file of (await readdir(migDir))
        .filter(f => f.endsWith(".sql"))
        .sort()) {
        const raw = await readFile(path.join(migDir, file), "utf8");
        await stagingDb.exec(
          raw.replace(
            /create\s+extension\s+if\s+not\s+exists\s+pg_cron[^;]*;/gi,
            "-- pg_cron simulated;"
          )
        );
      }
      const catalogQuery = await readFile(
        path.join(rootDir, "scripts", "readonly-schema-catalog-query.sql"),
        "utf8"
      );
      const stagingCatalog = JSON.parse(
        (await stagingDb.query(catalogQuery)).rows[0].schema_catalog_json
      );
      expect(diffSchemaCatalogs(fullExpected, stagingCatalog)).toEqual({
        identical: true,
        issueCount: 0,
        issues: []
      });
    } finally {
      await stagingDb.close();
    }
  }, 30000);
});
