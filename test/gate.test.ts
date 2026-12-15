import { describe, expect, it } from "vitest";
import { assertGated, checkDraft, fill, impliesCant, isGated, makeGapEvent, noticeReply, numbersIn, openingReply, sealReply, spokenText, type Approved, type Draft, type DoorRules, type GapEvent, type Segment } from "../src/core/index";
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
    expect(codes(check([say("Tim does not offer hardware repair.")]))).toEqual(["cant-without-gap"]);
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

describe("Tim's rule: not built yet is fine, can't is not", () => {
  const gap = { kind: "not_yet" as const, ask: "A Salesforce integration." };
  const CANTS = [
    "Sorry, Tim can't do that.",
    "Tim cannot build a Salesforce integration.",
    "He hasn\u2019t built it, though that doesn\u2019t mean he can\u2019t.",
    "He wouldn't be able to take that on.",
    "Honestly that is beyond him.",
    "That one is out of his depth.",
    "Tim has no Salesforce experience.",
    "He lacks the background for mobile work.",
    "Tim might struggle with something that size.",
    "That is too complex for Tim.",
    "We are unable to help with that.",
  ];
  it("rejects every wording that says or implies he cannot, even with a gap set", () => {
    for (const text of CANTS) {
      expect(impliesCant(text), text).toBe(true);
      expect(codes(check([say(text)], { gap })), text).toContain("implies-cant");
    }
  });
  it("rejects it inside a claim too", () => {
    expect(codes(check([claim("role", "Tim is an AI engineer, so he can't do mobile apps.")], { gap }))).toContain("implies-cant");
  });
  it("lets a confident not-yet through, and his own limits as an AI", () => {
    for (const text of ["He hasn't built that exact thing yet.", "I can't share a link on this page.", "You can't fix that with a bigger prompt.", "What can't your current tool do?"]) {
      expect(impliesCant(text), text).toBe(false);
    }
    expect(check([say("A Salesforce integration is new ground for my ledger.")], { gap }).ok).toBe(true);
  });
  it("no fixed line says or implies it either", () => {
    const strings = (value: unknown): string[] => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []);
    const lines = strings(rulebook.lines);
    expect(lines.length).toBeGreaterThan(10);
    for (const text of lines) {
      expect(impliesCant(text), text).toBe(false);
      expect(/\bcan(?:'t|not)\b/i.test(text), text).toBe(false);
    }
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
    const strings = (value: unknown): string[] => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []);
    const lines = strings(rulebook.lines);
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
  const noted = (sized: boolean): GapEvent => {
    const gap = makeGapEvent({ kind: "not_yet", ask: "A Kubernetes deployment." }, "company-site", new Date("2026-12-15T12:00:00Z"), "gap-1");
    if (!gap) throw new Error("expected a gap");
    return sized ? { ...gap, sizing: { size: "medium", demo: "A sample service deployed to a local cluster." }, readyAt: "2026-12-18T12:00:00.000Z" } : gap;
  };
  const seal = (gap: GapEvent | null, gapLogged: boolean, opening = false) => sealReply(approvedWithGap(), { rulebook, opening, gap, gapLogged, timeZone: "America/New_York" });

  it("adds the disclosure first and the estimate last, with the date worked out by code", () => {
    const reply = seal(noted(true), true, true);
    expect(reply.lines[0]).toEqual({ kind: "disclosure", text: rulebook.lines.disclosure });
    const last = reply.lines.at(-1);
    expect(last).toMatchObject({ kind: "promise", logged: true, offer: { gapId: "gap-1", etaDays: 3, readyAt: "2026-12-18T12:00:00.000Z" } });
    expect(last?.text).toContain("about three days");
    expect(last?.text).toContain("Friday, December 18");
    expect(last?.text).not.toMatch(/[{}]/);
  });
  it("offers no estimate and no booking for an ask that was not sized", () => {
    const last = seal(noted(false), true).lines.at(-1);
    expect(last).toMatchObject({ kind: "promise", offer: null, text: rulebook.lines.gap.notYetTracked });
  });
  it("offers nothing when the pipeline is switched off", () => {
    const off = { ...rulebook, bench: { ...rulebook.bench, pipelineOn: false } };
    const last = sealReply(approvedWithGap(), { rulebook: off, opening: false, gap: noted(true), gapLogged: true, timeZone: "UTC" }).lines.at(-1);
    expect(last).toMatchObject({ offer: null, text: rulebook.lines.gap.notYetTracked });
  });
  it("makes no promise when the note was not saved", () => {
    expect(seal(noted(true), false).lines.at(-1)).toMatchObject({ offer: null, text: rulebook.lines.gapNotLogged });
  });
  it("fills fixed lines only with short values made by code", () => {
    expect(fill("Ticket {ticket}.", { ticket: "TM-ABCDE" })).toBe("Ticket TM-ABCDE.");
    expect(() => fill("Ticket {ticket}.", {})).toThrow();
    expect(() => fill("Ticket {ticket}.", { ticket: "x".repeat(61) })).toThrow();
    expect(isGated(noticeReply(rulebook, "notSaved"))).toBe(true);
  });
  it("cannot be forged", () => {
    const forged = { lines: [{ kind: "say", text: "Tim has 500 clients." }] };
    expect(isGated(forged)).toBe(false);
    expect(() => assertGated(forged)).toThrow();
    expect(() => sealReply({ lines: forged.lines, gap: null, citedFactIds: [], sayTexts: [], softFlags: [] } as unknown as Approved, { rulebook, opening: false, gap: null, gapLogged: false, timeZone: "UTC" })).toThrow();
    expect(isGated(openingReply(rulebook))).toBe(true);
    expect(Object.isFrozen(openingReply(rulebook).lines)).toBe(true);
  });
  it("says aloud that draft facts are drafts", () => {
    const out = check([claim("role", "Tim is an independent AI engineer.")]);
    if (!out.ok) throw new Error("expected a pass");
    const reply = sealReply(out.approved, { rulebook, opening: false, gap: null, gapLogged: false, timeZone: "UTC" });
    expect(spokenText(reply, rulebook).at(-1)).toBe(rulebook.lines.draftNote);
  });
});
