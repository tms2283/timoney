import { describe, expect, it } from "vitest";
import { assertGated, checkDraft, isGated, numbersIn, openingReply, sealReply, spokenText, type Approved, type Draft, type DoorRules, type Segment } from "../src/core/index";
import { agent, ledgerWith, rulebook, site, upwork } from "./helpers";

function check(segments: Segment[], options: { gap?: Draft["gap"]; door?: DoorRules; visitorText?: string; overlay?: Parameters<typeof ledgerWith>[0] } = {}) {
  return checkDraft({ draft: { segments, gap: options.gap ?? null }, ledger: ledgerWith(options.overlay), door: options.door ?? site, rulebook, visitorText: options.visitorText ?? "hello" });
}
const codes = (o: ReturnType<typeof check>) => (o.ok ? [] : o.violations.map((v) => v.code));
const say = (text: string): Segment => ({ t: "say", text });
const claim = (fact: string, text: string): Segment => ({ t: "claim", fact, text });

describe("numbers", () => {
  it("reads numbers the way people write them", () => {
    expect(numbersIn("1,000 tests, 94%, Qwen2.5-7B, 755.")).toEqual(["1000", "94", "2.5", "7", "755"]);
  });
});

describe("claims", () => {
  it("passes a claim that keeps the fact's numbers", () => {
    const out = check([claim("project-audit-platform", "He built an audit platform run by 14 agents, with 755 automated tests.")]);
    expect(out.ok).toBe(true);
  });
  it("rejects a changed number", () => {
    expect(codes(check([claim("project-audit-platform", "It has 7,550 automated tests.")]))).toEqual(["number-not-in-fact"]);
  });
  it("rejects an id that is not in the ledger", () => {
    expect(codes(check([claim("project-netflix", "He built the recommender.")]))).toEqual(["unknown-fact"]);
  });
  it("rejects a retired fact, and a draft on a door that forbids drafts", () => {
    expect(codes(check([claim("role", "Tim is an AI engineer.")], { overlay: { role: { status: "retired" } } }))).toEqual(["fact-not-speakable"]);
    expect(codes(check([claim("role", "Tim is an AI engineer.")], { door: agent }))).toEqual(["fact-not-speakable"]);
  });
  it("marks drafts, carries evidence, and calls a prototype a prototype", () => {
    const out = check([claim("timoney-gate", "Every factual line I say is checked by code first.")]);
    if (!out.ok) throw new Error("expected a pass");
    const line = out.approved.lines[0];
    expect(line).toMatchObject({ kind: "claim", draft: true, grade: "prototype" });
    expect(line?.text.endsWith(rulebook.lines.prototypeNote)).toBe(true);
    expect(line?.kind === "claim" && line.evidence.length).toBeGreaterThan(0);
  });
});

describe("free text", () => {
  it("rejects numbers and prices, but lets him repeat a number the visitor said", () => {
    expect(codes(check([say("He has done this for 40 clients.")]))).toContain("unbacked-number");
    expect(codes(check([say("That would be about $5k.")]))).toContain("unbacked-number");
    expect(check([say("Twelve locations is where scheduling starts to hurt, and you said 12.")], { visitorText: "We have 12 locations" }).ok).toBe(true);
  });
  it("rejects credential and guarantee wording", () => {
    expect(codes(check([say("Don't worry, we guarantee results.")]))).toContain("trust-word");
    expect(codes(check([say("An award-winning approach, honestly.")]))).toContain("trust-word");
  });
  it("rejects a no that has not been classified, and accepts one that has", () => {
    expect(codes(check([say("Tim hasn't built a Salesforce integration.")]))).toEqual(["cant-without-gap"]);
    expect(codes(check([say("Sorry, Tim can't do that.")]))).toEqual(["cant-without-gap"]);
    expect(check([say("A Salesforce integration isn't in my ledger.")], { gap: { kind: "not_yet", ask: "A Salesforce integration." } }).ok).toBe(true);
  });
  it("rejects a promise or an announced action in his own words", () => {
    expect(codes(check([say("I've logged that for you.")]))).toContain("promise-in-say");
    expect(codes(check([say("Tim will call you tomorrow.")]))).toContain("promise-in-say");
    expect(codes(check([say("I'll have Tim email you.")]))).toContain("promise-in-say");
  });
  it("leaves phrasing it cannot judge to the second reader", () => {
    const joke = check([say("Tim is going to hate that I told you that.")]);
    if (!joke.ok) throw new Error("expected a pass with a soft flag");
    expect(joke.approved.softFlags.map((v) => v.code)).toEqual(["assertion-about-tim"]);
    const clean = check([say("What breaks first when your support queue doubles?")]);
    expect(clean.ok && clean.approved.softFlags.length).toBe(0);
  });
});

describe("door rules", () => {
  it("keeps every contact detail off the Upwork-safe door", () => {
    for (const text of ["Write to hello@example.com.", "Call +1 (540) 555-0100.", "See https://example.com/demo.", "Find him on LinkedIn.", "It's at example.io."]) {
      expect(codes(check([say(text)], { door: upwork }))).toContain("contact-info");
    }
  });
  it("lets contact details through only inside a fact that holds them", () => {
    expect(codes(check([say("Reach him at tim@example.com.")]))).toContain("contact-info");
    expect(codes(check([claim("role", "Tim is an AI engineer, see example.com.")]))).toEqual(["contact-info"]);
  });
  it("the fixed lines themselves break no door rule", () => {
    const lines = [rulebook.lines.disclosure, ...Object.values(rulebook.lines.checkBack), rulebook.lines.gapNotLogged, rulebook.lines.fallback, rulebook.lines.mindDown, rulebook.lines.prototypeNote, rulebook.lines.draftNote];
    for (const text of lines) expect(codes(check([{ t: "claim", fact: "role", text }], { door: upwork })).includes("contact-info")).toBe(false);
    expect(/\bAI\b/.test(rulebook.lines.disclosure.split(".")[0] ?? "")).toBe(true);
  });
});

describe("sealing", () => {
  const approvedWithGap = () => {
    const out = check([say("That isn't in my ledger.")], { gap: { kind: "not_yet", ask: "A Kubernetes deployment." } });
    if (!out.ok) throw new Error("expected a pass");
    return out.approved;
  };
  it("adds the disclosure first and the true promise last", () => {
    const reply = sealReply(approvedWithGap(), { rulebook, opening: true, gapLogged: true });
    expect(reply.lines[0]).toEqual({ kind: "disclosure", text: rulebook.lines.disclosure });
    expect(reply.lines.at(-1)?.text).toBe(rulebook.lines.checkBack.not_yet);
  });
  it("does not promise an answer when the note was not saved", () => {
    const reply = sealReply(approvedWithGap(), { rulebook, opening: false, gapLogged: false });
    expect(reply.lines.at(-1)?.text).toBe(rulebook.lines.gapNotLogged);
  });
  it("cannot be forged", () => {
    const forged = { lines: [{ kind: "say", text: "Tim has 500 clients." }] };
    expect(isGated(forged)).toBe(false);
    expect(() => assertGated(forged)).toThrow();
    expect(() => sealReply({ lines: forged.lines, gap: null, citedFactIds: [], sayTexts: [], softFlags: [] } as unknown as Approved, { rulebook, opening: false, gapLogged: false })).toThrow();
    expect(isGated(openingReply(rulebook))).toBe(true);
    expect(Object.isFrozen(openingReply(rulebook).lines)).toBe(true);
  });
  it("says aloud that draft facts are drafts", () => {
    const out = check([claim("role", "Tim is an independent AI engineer.")]);
    if (!out.ok) throw new Error("expected a pass");
    const reply = sealReply(out.approved, { rulebook, opening: false, gapLogged: false });
    expect(spokenText(reply, rulebook).at(-1)).toBe(rulebook.lines.draftNote);
  });
});
