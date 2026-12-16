/** Architecture checks (blueprint, phase 3). If one fails, the design has drifted: write an ADR before changing the test. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : [];
  });
}
const all = files(SRC).map((path) => ({ rel: relative(SRC, path), text: readFileSync(path, "utf8") }));
const where = (pattern: RegExp) => all.filter((f) => pattern.test(f.text)).map((f) => f.rel);

describe("architecture", () => {
  it("the core imports nothing outside itself", () => {
    const core = all.filter((f) => f.rel.startsWith("core/"));
    expect(core.length).toBeGreaterThan(5);
    for (const file of core) {
      const imports = [...file.text.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1] ?? "");
      expect(imports.filter((spec) => !/^\.\/[a-z]+$/.test(spec)), file.rel).toEqual([]);
    }
  });
  it("only the turn engine calls the mind", () => {
    expect(where(/\.complete\(/)).toEqual(["core/session.ts"]);
  });
  it("only the live turn engine streams from the mind", () => {
    expect(where(/\bstreamMind\.stream\(/)).toEqual(["core/live.ts"]);
  });
  it("only the gate can make a gated reply", () => {
    expect(where(/as (?:unknown as )?(?:GatedReply|Approved)\b/)).toEqual(["core/gate.ts"]);
    expect(where(/\b(?:GATED|APPROVED)\.add\(/)).toEqual(["core/gate.ts"]);
  });
  it("no door writes model text as markup", () => {
    expect(where(/\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/)).toEqual([]);
  });
});
