import characterJson from "../seed/character.json";
import ledgerJson from "../seed/ledger.draft.json";
import rulebookJson from "../seed/rulebook.json";
import { MemoryStore, ScriptedMind } from "../src/adapters/scripted";
import { Ledger, type Character, type EngineDeps, type Fact, type Overlay, type Rulebook, type Segment } from "../src/core/index";

export const rulebook = rulebookJson as unknown as Rulebook;
export const character = characterJson as unknown as Character;
/** The seed as shipped. */
export const realSeed = ledgerJson.facts as unknown as Fact[];
/** The same facts, all open on every door and all still drafts, so tests do not depend on which facts have been approved. */
export const seedFacts: Fact[] = realSeed.map((fact) => ({ ...fact, status: "draft", doors: "all" }));
export const site = rulebook.doors["company-site"];
export const upwork = rulebook.doors["upwork-safe"];
export const agent = rulebook.doors.agent;

export function ledgerWith(overlay: Overlay = {}): Ledger {
  return Ledger.from(seedFacts, overlay);
}

export function draftJson(segments: Segment[], gap: { kind: string; ask: string } | null = null): string {
  return JSON.stringify({ segments, gap });
}

export const READER_OK = '{"unsupported":[]}';
export const SIZED_SMALL = '{"fit":true,"size":"small","demo":"A sample account synced one way into a test table."}';
export const SIZED_LARGE = '{"fit":true,"size":"large","demo":"A two-way sync against a real sandbox org."}';
export const NOT_FIT = '{"fit":false}';

export function makeDeps(script: Array<string | Error>, overlay: Overlay = {}): { deps: EngineDeps; mind: ScriptedMind; store: MemoryStore } {
  const mind = new ScriptedMind(script);
  const store = new MemoryStore();
  let tick = 0;
  let id = 0;
  const deps: EngineDeps = {
    mind,
    store,
    ledger: ledgerWith(overlay),
    rulebook,
    character,
    now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, 0) + (tick += 10)),
    newId: () => `gap-${(id += 1)}`,
    timeZone: "America/New_York",
  };
  return { deps, mind, store };
}
