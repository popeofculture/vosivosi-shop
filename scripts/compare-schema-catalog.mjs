import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = path.join(
  rootDir,
  "tests",
  "sql",
  "00_supabase_test_harness_baseline.sql"
);
const migrationsDir = path.join(rootDir, "supabase", "migrations");
const catalogQueryPath = path.join(
  rootDir,
  "scripts",
  "readonly-schema-catalog-query.sql"
);

/**
 * Boots an ephemeral PGlite instance, applies the baseline + migrations up to an
 * optional cutoff filename, and returns the parsed catalog snapshot JSON.
 */
export async function buildExpectedSchemaCatalog({
  throughMigration = "20261212182000_keep_checkout_disabled_until_launch.sql"
} = {}) {
  const db = new PGlite();
  try {
    const baselineSql = await readFile(baselinePath, "utf8");
    await db.exec(baselineSql);

    const files = (await readdir(migrationsDir))
      .filter(
        f => f.endsWith(".sql") && (!throughMigration || f <= throughMigration)
      )
      .sort();

    for (const file of files) {
      const raw = await readFile(path.join(migrationsDir, file), "utf8");
      const sql = raw.replace(
        /create\s+extension\s+if\s+not\s+exists\s+pg_cron[^;]*;/gi,
        "-- pg_cron simulated by harness;"
      );
      await db.exec(sql);
    }

    const querySql = await readFile(catalogQueryPath, "utf8");
    const res = await db.query(querySql);
    return JSON.parse(res.rows[0].schema_catalog_json);
  } finally {
    await db.close();
  }
}

/**
 * Compares two `vosivosi_readonly_catalog_v1` snapshots (e.g. expected rebuilt
 * schema vs read-only Production snapshot) and returns a structured diff report.
 */
export function diffSchemaCatalogs(expected, actual) {
  const issues = [];

  const keyBy = (arr, fn) => new Map((arr || []).map(item => [fn(item), item]));

  // 1. Compare tables & RLS flags
  const expTables = keyBy(expected.tables, t => `${t.schema_name}.${t.table_name}`);
  const actTables = keyBy(actual.tables, t => `${t.schema_name}.${t.table_name}`);

  for (const [k, exp] of expTables) {
    const act = actTables.get(k);
    if (!act) {
      issues.push({ kind: "missing_in_actual_table", object: k });
      continue;
    }
    if (Boolean(exp.rls_enabled) !== Boolean(act.rls_enabled)) {
      issues.push({
        kind: "rls_enabled_mismatch",
        object: k,
        expected: exp.rls_enabled,
        actual: act.rls_enabled
      });
    }
    if (Boolean(exp.rls_forced) !== Boolean(act.rls_forced)) {
      issues.push({
        kind: "rls_forced_mismatch",
        object: k,
        expected: exp.rls_forced,
        actual: act.rls_forced
      });
    }
  }
  for (const k of actTables.keys()) {
    if (!expTables.has(k)) {
      issues.push({ kind: "extra_in_actual_table", object: k });
    }
  }

  // 2. Compare columns (type & nullability)
  const expCols = keyBy(
    expected.columns,
    c => `${c.schema_name}.${c.table_name}.${c.column_name}`
  );
  const actCols = keyBy(
    actual.columns,
    c => `${c.schema_name}.${c.table_name}.${c.column_name}`
  );

  for (const [k, exp] of expCols) {
    const act = actCols.get(k);
    if (!act) {
      issues.push({ kind: "missing_in_actual_column", object: k });
      continue;
    }
    if (exp.udt_name !== act.udt_name || exp.is_nullable !== act.is_nullable) {
      issues.push({
        kind: "column_spec_mismatch",
        object: k,
        expected: `${exp.udt_name} (nullable=${exp.is_nullable})`,
        actual: `${act.udt_name} (nullable=${act.is_nullable})`
      });
    }
  }
  for (const k of actCols.keys()) {
    if (!expCols.has(k)) {
      issues.push({ kind: "extra_in_actual_column", object: k });
    }
  }

  // 3. Compare RLS policies
  const expPolicies = keyBy(
    expected.policies,
    p => `${p.schema_name}.${p.table_name}.${p.policy_name}`
  );
  const actPolicies = keyBy(
    actual.policies,
    p => `${p.schema_name}.${p.table_name}.${p.policy_name}`
  );

  for (const k of expPolicies.keys()) {
    if (!actPolicies.has(k)) {
      issues.push({ kind: "missing_in_actual_policy", object: k });
    }
  }
  for (const k of actPolicies.keys()) {
    if (!expPolicies.has(k)) {
      issues.push({ kind: "extra_in_actual_policy", object: k });
    }
  }

  // 4. Compare functions & SECURITY DEFINER flags
  const expFns = keyBy(
    expected.functions,
    f => `${f.schema_name}.${f.function_name}(${f.identity_args})`
  );
  const actFns = keyBy(
    actual.functions,
    f => `${f.schema_name}.${f.function_name}(${f.identity_args})`
  );

  for (const [k, exp] of expFns) {
    const act = actFns.get(k);
    if (!act) {
      issues.push({ kind: "missing_in_actual_function", object: k });
      continue;
    }
    if (Boolean(exp.security_definer) !== Boolean(act.security_definer)) {
      issues.push({
        kind: "function_secdef_mismatch",
        object: k,
        expected: exp.security_definer,
        actual: act.security_definer
      });
    }
  }
  for (const k of actFns.keys()) {
    if (!expFns.has(k)) {
      issues.push({ kind: "extra_in_actual_function", object: k });
    }
  }

  return {
    identical: issues.length === 0,
    issueCount: issues.length,
    issues
  };
}

// CLI entrypoint: `node scripts/compare-schema-catalog.mjs [/path/to/prod-catalog.json] [--all-migrations]`
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const includeForward = args.includes("--all-migrations");
  const snapshotPath = args.find(a => !a.startsWith("--"));

  const expected = await buildExpectedSchemaCatalog({
    throughMigration: includeForward
      ? null
      : "20261212182000_keep_checkout_disabled_until_launch.sql"
  });

  if (!snapshotPath) {
    console.log(
      JSON.stringify(
        {
          mode: "self-check",
          comparedThrough: includeForward
            ? "all repository migrations"
            : "20261212182000 (Production cutoff)",
          tableCount: expected.tables.length,
          columnCount: expected.columns.length,
          policyCount: expected.policies.length,
          functionCount: expected.functions.length,
          triggerCount: expected.triggers.length
        },
        null,
        2
      )
    );
    process.exit(0);
  }

  const rawText = await readFile(path.resolve(snapshotPath), "utf8");
  const parsed = JSON.parse(rawText);
  // Unwrap if exported directly from Supabase SQL Editor [{ schema_catalog_json: "..." }]
  const actual = Array.isArray(parsed)
    ? typeof parsed[0]?.schema_catalog_json === "string"
      ? JSON.parse(parsed[0].schema_catalog_json)
      : parsed[0]?.schema_catalog_json || parsed[0]
    : parsed;

  const report = diffSchemaCatalogs(expected, actual);
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.identical ? 0 : 2);
}
