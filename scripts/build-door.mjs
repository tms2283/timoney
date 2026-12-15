// Bundles the company-site door into one self-contained HTML file (ADR-006).
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const result = await build({
  entryPoints: [`${root}src/doors/site/main.ts`],
  bundle: true,
  format: "iife",
  target: "es2020",
  write: false,
  legalComments: "none",
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const css = readFileSync(`${root}src/doors/site/page.css`, "utf8");
const html = readFileSync(`${root}src/doors/site/page.html`, "utf8")
  .replace("/*__CSS__*/", () => css)
  .replace("/*__JS__*/", () => js);
mkdirSync(`${root}dist`, { recursive: true });
writeFileSync(`${root}dist/index.html`, html);
console.log(`dist/index.html ${(html.length / 1024).toFixed(1)} KB`);
