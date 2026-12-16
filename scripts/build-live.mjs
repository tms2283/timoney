// Bundles the live door into one HTML file and the voice server into one module (ADR-011).
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
mkdirSync(`${root}dist`, { recursive: true });

const page = await build({
  entryPoints: [`${root}src/doors/live/main.ts`],
  bundle: true,
  format: "iife",
  target: "es2022",
  minify: true,
  write: false,
  legalComments: "none",
});
const js = page.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const css = readFileSync(`${root}src/doors/live/page.css`, "utf8");
const html = readFileSync(`${root}src/doors/live/page.html`, "utf8")
  .replace("/*__CSS__*/", () => css)
  .replace("/*__JS__*/", () => js);
writeFileSync(`${root}dist/live.html`, html);
console.log(`dist/live.html ${(html.length / 1024).toFixed(1)} KB`);

await build({
  entryPoints: [`${root}src/server/main.ts`],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  outfile: `${root}dist/server.mjs`,
  legalComments: "none",
});
console.log("dist/server.mjs");
