import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, it, expect } from "vitest";
import {
  resolveBuildConfig,
  PRODUCTION_SUPABASE_HOSTNAME
} from "../../scripts/build-config.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("Vercel Preview / Staging Non-Fallback Guarantees", () => {
  const sampleExisting = `const VOSI_CONFIG = { supabaseUrl: "https://${PRODUCTION_SUPABASE_HOSTNAME}" }; window.VOSI_CONFIG = VOSI_CONFIG;`;

  it("aborts Vercel Preview builds when Staging env vars are missing (never falls back to Production)", () => {
    expect(() =>
      resolveBuildConfig({ VERCEL_ENV: "preview" }, sampleExisting)
    ).toThrow(/ENVIRONMENT ISOLATION ABORT \(preview\)/i);

    expect(() =>
      resolveBuildConfig(
        { CF_PAGES: "1", CF_PAGES_BRANCH: "arena/752e5d05-vosivosi-shop" },
        sampleExisting
      )
    ).toThrow(/ENVIRONMENT ISOLATION ABORT/i);
  });

  it("aborts Vercel Preview or Staging builds if someone accidentally supplies the Production Supabase URL", () => {
    expect(() =>
      resolveBuildConfig(
        {
          VERCEL_ENV: "preview",
          VOSI_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_HOSTNAME}`,
          VOSI_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_staging_test"
        },
        sampleExisting
      )
    ).toThrow(/forbidden from targeting Production Supabase/i);
  });

  it("aborts immediately if a secret / service_role key is accidentally supplied for config.js", () => {
    expect(() =>
      resolveBuildConfig(
        {
          VERCEL_ENV: "preview",
          VOSI_SUPABASE_URL: "https://stagingprojref.supabase.co",
          VOSI_SUPABASE_PUBLISHABLE_KEY: "sb_secret_NEVER_IN_BROWSER"
        },
        sampleExisting
      )
    ).toThrow(/SECURITY ABORT/i);
  });

  it("blocks enabling checkout on Production builds while allowing controlled Staging/Preview testing", () => {
    expect(() =>
      resolveBuildConfig(
        {
          VERCEL_ENV: "production",
          VOSI_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_HOSTNAME}`,
          VOSI_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_prod",
          VOSI_CHECKOUT_ENABLED: "true"
        },
        sampleExisting
      )
    ).toThrow(/LAUNCH GATE ABORT/i);

    const previewResult = resolveBuildConfig(
      {
        VERCEL_ENV: "preview",
        VOSI_SUPABASE_URL: "https://stagingprojref.supabase.co/",
        VOSI_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_staging",
        VOSI_CHECKOUT_ENABLED: "false"
      },
      sampleExisting
    );
    expect(previewResult.mode).toBe("generated");
    expect(previewResult.environment).toBe("preview");
    expect(previewResult.checkoutEnabled).toBe(false);
    expect(previewResult.content).toContain("https://stagingprojref.supabase.co");
    expect(previewResult.content).not.toContain(
      '"akbjwzkbxluaiedgfdqe.supabase.co"'
    );
  });

  it("enforces the runtime browser guard in config.js if a *.vercel.app or *.pages.dev host ever serves Production config", async () => {
    const rawConfig = await readFile(path.join(rootDir, "config.js"), "utf8");

    // 1. On a Vercel Preview domain (*.vercel.app), Production Supabase URL is wiped fail-closed
    const previewDom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "https://vosivosi-shop-git-feature-team.vercel.app/",
      runScripts: "outside-only"
    });
    previewDom.window.eval(rawConfig);
    expect(previewDom.window.VOSI_CONFIG.supabaseUrl).toBe("");
    expect(previewDom.window.VOSI_CONFIG.supabasePublishableKey).toBe("");
    expect(previewDom.window.VOSI_CONFIG.blockedReason).toBe(
      "preview_pointing_to_production"
    );

    // 2. On canonical Production domain (vosivosi.shop), config remains intact with checkoutEnabled: false
    const prodDom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "https://vosivosi.shop/",
      runScripts: "outside-only"
    });
    prodDom.window.eval(rawConfig);
    expect(prodDom.window.VOSI_CONFIG.supabaseUrl).toBe(
      `https://${PRODUCTION_SUPABASE_HOSTNAME}`
    );
    expect(prodDom.window.VOSI_CONFIG.checkoutEnabled).toBe(false);
  });
});
