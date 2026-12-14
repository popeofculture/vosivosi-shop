import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outFile = path.join(rootDir, "vendor", "supabase.js");

await mkdir(path.dirname(outFile), { recursive: true });

await build({
  entryPoints: ["@supabase/supabase-js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "eof",
  outfile: outFile
});

console.log(
  "Built pinned Supabase browser bundle:",
  path.relative(rootDir, outFile)
);
