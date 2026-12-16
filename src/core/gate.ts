/**
 * The truth gate (ADR-003). The only module that can make a GatedReply, and so
 * the only path by which anything from the mind reaches a visitor.
 *
 * Hard checks always reject. Soft flags are questions of phrasing that rules
 * cannot settle: they go to the second reader, and reject when there is none.
 */
import type { Ledger } from "./ledger";
import { dayPhrase, etaPhrase } from "./phrases";
import type { DoorRules, Draft, Evidence, FixedLines, GapEvent, GapKind, GapNote, Grade, Rulebook, Segment } from "./types";

export type ViolationCode =
  | "unknown-fact"
  | "fact-not-speakable"
  | "number-not-in-fact"
  | "unbacked-number"
  | "trust-word"
  | "implies-cant"
  | "cant-without-gap"
  | "contact-info"
  | "price-not-allowed"
  | "promise-in-say"
  | "assertion-about-tim"
  | "second-reader";

export interface Violation {
  readonly code: ViolationCode;
  /** Written so it can be handed back to the model as a correction. */
  readonly detail: string;
  readonly segment?: number;
}

export type SpokenLine =
  | { readonly kind: "disclosure"; readonly text: string }
  | { readonly kind: "say"; readonly text: string }
  | {
      readonly kind: "claim";
      readonly text: string;
      readonly factId: string;
      readonly grade: Grade | null;
      readonly draft: boolean;
      readonly evidence: readonly Evidence[];
      readonly limits: string | null;
    }
  | { readonly kind: "promise"; readonly text: string; readonly gapKind: GapKind; readonly logged: boolean; readonly offer: Offer | null }
  | { readonly kind: "notice"; readonly text: string }
  | { readonly kind: "fallback"; readonly text: string };

/** An estimate the visitor may act on. Doors show times to come back only when a reply carries one. */
export interface Offer {
  readonly gapId: string;
  readonly ticket: string;
  readonly etaDays: number;
  readonly readyAt: string;
}

declare const gatedBrand: unique symbol;
/** Text that has passed the gate. Cannot be constructed outside this module. */
export interface GatedReply {
  readonly [gatedBrand]: true;
  readonly lines: readonly SpokenLine[];
}

declare const approvedBrand: unique symbol;
/** A draft that passed every rule, waiting to be sealed with its fixed lines. */
export interface Approved {
  readonly [approvedBrand]: true;
  readonly lines: readonly SpokenLine[];
  readonly gap: GapNote | null;
  readonly citedFactIds: readonly string[];
  /** Free text, for the second reader. */
  readonly sayTexts: readonly string[];
  /** Phrasing the rules could not settle. */
  readonly softFlags: readonly Violation[];
}

const GATED = new WeakSet<object>();
const APPROVED = new WeakSet<object>();

function mint(lines: readonly SpokenLine[]): GatedReply {
  const reply = Object.freeze({ lines: Object.freeze(lines.map((line) => Object.freeze({ ...line }))) });
  GATED.add(reply);
  return reply as unknown as GatedReply;
}

export function isGated(value: unknown): value is GatedReply {
  return typeof value === "object" && value !== null && GATED.has(value);
}

/** Doors call this before rendering. A forged object fails here at run time. */
export function assertGated(value: unknown): asserts value is GatedReply {
  if (!isGated(value)) throw new Error("Refusing to show text that has not passed the gate.");
}

// ── Patterns ─────────────────────────────────────────────────────────────

const NUMBER = /\d+(?:[.,]\d+)*/g;
const CURRENCY = /[$€£¥]/;
const PRICE_WORDS = /\b(?:usd|dollars?|per hour|an hour|hourly rate|day rate)\b|\/\s?hr\b/i;

const TRUST_WORDS =
  /\b(?:certified|certifications?|certificates?|awards?|award-winning|guaranteed|testimonials?|case stud(?:y|ies)|track record|years of experience|trusted by|top[- ]rated|five[- ]star)\b|\bclients? (?:include|like|such as)\b|\b(?:we|tim|i|he) (?:can |will )?guarantees?\b/i;

/** He may not announce an action or a follow-up in his own words: fixed lines do that, after the action happened. */
const PROMISE =
  /\bi(?:'ve| have|'ll| will)\s+(?:just\s+)?(?:log|logged|send|sent|email|emailed|book|booked|schedule|scheduled|forward|forwarded|pass|passed|tell|told|notify|notified|note|noted|add|added|put|flag|flagged)\b|\b(?:tim|he)(?:'ll| will)\s+(?:call|email|contact|reach|get back|reply|respond|follow up|be in touch)\b|\bhave (?:tim|him) (?:call|email|contact|reach|get back|reply|follow up)\b/i;

const NO_SUBJECT = "(?:tim|he|we)";
const NO_WORD = "(?:hasn't|has not|haven't|have not|can't|cannot|can not|doesn't|does not|don't|won't|will not|unable|never)";
const NO_VERB =
  "(?:built|build|done|do|shipped|ship|offer|offers|offered|worked|work|take|taken|handle|handled|support|supported|made|make|deliver|delivered|used|use|tried)";
const SAYS_NO = new RegExp(
  `\\b${NO_SUBJECT}\\b[^.?!]{0,40}?\\b${NO_WORD}\\b[^.?!]{0,40}?\\b${NO_VERB}\\b` +
    `|\\bnot (?:something|a thing|an area|a service)\\b[^.?!]{0,30}\\b${NO_SUBJECT}\\b` +
    `|\\bout of scope\\b|\\boutside (?:of )?(?:what )?(?:tim|his|our)\\b`,
  "i",
);

/**
 * Tim's rule: "not built yet" is fine, "can't" is not. Nothing he says may state or imply
 * that Tim is unable to do something, with or without a gap. Always a hard rejection.
 */
const CANT_WORDS =
  "(?:can't|cannot|can not|couldn't|could not|unable|not able|isn't able|won't be able|will not be able|wouldn't be able|would not be able|not capable|incapable|not equipped|not qualified|unqualified|not skilled enough)";
const LACKS = "(?:skills?|experience|expertise|ability|capacity|know-how|knowledge|background|training)";
const IMPLIES_CANT = new RegExp(
  `\\b(?:tim|schmoyer|he|we)\\b[^.?!]{0,40}?${CANT_WORDS}` +
    `|\\b(?:beyond|too (?:hard|big|much|complex|advanced|difficult|ambitious) for|over the head of) (?:tim|him|his)\\b` +
    `|\\bout of (?:tim's|his) (?:depth|league|reach|wheelhouse)\\b|\\bover his head\\b` +
    `|\\b(?:tim|he) (?:lacks|doesn't have|does not have|has no|hasn't got|has little|has limited)\\b[^.?!]{0,20}?\\b${LACKS}\\b` +
    `|\\bnot (?:possible|feasible|doable|realistic) for (?:tim|him)\\b` +
    `|\\b(?:tim|he) (?:would|might|may|will|could) struggle\\b`,
  "i",
);

/** Models often write curly apostrophes. The patterns are written with straight ones. */
function plain(text: string): string {
  return text.replace(/[\u2018\u2019\u02bc]/g, "'");
}

export function impliesCant(text: string): boolean {
  return IMPLIES_CANT.test(plain(text));
}

const ABOUT_TIM =
  /\b(?:tim(?:'s)?|schmoyer|he)\s+(?:has|is|was|can|does|did|built|builds|shipped|ships|delivered|delivers|worked|works|won|holds|knows|offers|charges|will|uses|led|ran|designed|trained|deployed|specialis\w+|specializ\w+)\b/i;
const FIRST_PERSON_RECORD =
  /\b(?:we|i)(?:'ve| have)\s+(?:built|shipped|worked|delivered|helped|deployed|trained)\b|\bour (?:clients?|team|work|projects?|customers?)\b/i;

const CONTACT_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i, "an email address"],
  [/\b(?:https?:\/\/|www\.)\S+/i, "a link"],
  [/\b[a-z0-9-]+\.(?:com|net|org|io|ai|dev|co|app|me)\b/i, "a web address"],
  [/(?:\+?\d[\s().-]?){7,}/, "a phone number"],
  [/(?:^|\s)@[a-z0-9_]{2,}/i, "a handle"],
  [/\b(?:whatsapp|telegram|skype|zoom|calendly|linkedin|discord|gmail|google meet|facetime)\b/i, "an outside contact channel"],
];

export function numbersIn(text: string): string[] {
  return (text.match(NUMBER) ?? []).map((n) => n.replace(/,/g, ""));
}

function contactProblem(text: string): string | null {
  for (const [pattern, name] of CONTACT_PATTERNS) if (pattern.test(text)) return name;
  return null;
}

// ── The check ────────────────────────────────────────────────────────────

export interface GateInput {
  readonly draft: Draft;
  readonly ledger: Ledger;
  readonly door: DoorRules;
  readonly rulebook: Rulebook;
  /** What the visitor just said. Numbers they used may be repeated back. */
  readonly visitorText: string;
}

export type GateOutcome =
  | { readonly ok: true; readonly approved: Approved }
  | { readonly ok: false; readonly violations: readonly Violation[] };

interface PartContext {
  readonly ledger: Ledger;
  readonly door: DoorRules;
  readonly rulebook: Rulebook;
  readonly visitorNumbers: ReadonlySet<string>;
  /** Was a gap declared? A "no" without one is rejected. */
  readonly hasGap: boolean;
}

interface PartResult {
  readonly violations: Violation[];
  readonly softFlags: Violation[];
  /** Set when the segment passed the hard checks. */
  readonly line: SpokenLine | null;
  readonly factId: string | null;
}

/** Every check that applies to one segment. Shared by whole replies and live replies, so both obey the same rules. */
function checkPart(part: Segment, segment: number, ctx: PartContext): PartResult {
  const { ledger, door, rulebook } = ctx;
  const violations: Violation[] = [];
  const softFlags: Violation[] = [];
  const contact = contactProblem(part.text);
  if (impliesCant(part.text)) {
    violations.push({ code: "implies-cant", segment, detail: `Segment ${segment} says or implies that Tim cannot do something. Never do that, in any wording. If he has not built it, say with confidence that he has not built that exact thing yet, and set "gap" to not_yet.` });
  }
  if (contact && !door.mayShareContact) {
    violations.push({ code: "contact-info", segment, detail: `This door allows no contact details or links, and segment ${segment} contains ${contact}. Remove it.` });
  }
  if (!door.mayQuotePrices && (CURRENCY.test(part.text) || PRICE_WORDS.test(part.text))) {
    violations.push({ code: "price-not-allowed", segment, detail: `This door does not quote prices. Remove the price from segment ${segment}.` });
  }

  if (part.t === "claim") {
    const fact = ledger.get(part.fact);
    if (!fact) {
      violations.push({ code: "unknown-fact", segment, detail: `There is no ledger fact with id "${part.fact}". Use only ids from the ledger list.` });
      return { violations, softFlags, line: null, factId: null };
    }
    if (!ledger.isSpeakable(fact, door)) {
      violations.push({ code: "fact-not-speakable", segment, detail: `Fact "${fact.id}" may not be spoken on this door. Leave it out.` });
      return { violations, softFlags, line: null, factId: null };
    }
    const allowed = new Set(numbersIn(`${fact.statement} ${fact.limits ?? ""}`));
    const strayed = numbersIn(part.text).filter((n) => !allowed.has(n));
    if (strayed.length > 0) {
      violations.push({ code: "number-not-in-fact", segment, detail: `Segment ${segment} uses ${strayed.join(", ")}, which fact "${fact.id}" does not contain. Use the fact's numbers exactly.` });
      return { violations, softFlags, line: null, factId: null };
    }
    if (contact && door.mayShareContact && !contactProblem(fact.statement)) {
      violations.push({ code: "contact-info", segment, detail: `Segment ${segment} contains ${contact} that fact "${fact.id}" does not hold. Remove it.` });
      return { violations, softFlags, line: null, factId: null };
    }
    const needsNote = fact.grade === "prototype" && !/prototype/i.test(part.text);
    const line: SpokenLine = {
      kind: "claim",
      text: needsNote ? `${part.text} ${rulebook.lines.prototypeNote}` : part.text,
      factId: fact.id,
      grade: fact.grade,
      draft: fact.status === "draft",
      evidence: fact.evidence,
      limits: fact.limits ?? null,
    };
    return { violations, softFlags, line: violations.length > 0 ? null : line, factId: fact.id };
  }

  // A "say": conversation only. Nothing here may carry a fact about Tim.
  const stray = numbersIn(part.text).filter((n) => !ctx.visitorNumbers.has(n));
  if (stray.length > 0 || CURRENCY.test(part.text)) {
    violations.push({ code: "unbacked-number", segment, detail: `Segment ${segment} is a "say" with a number or price in it. Numbers belong in a "claim" tied to a ledger fact, or nowhere.` });
  }
  if (contact && door.mayShareContact) {
    violations.push({ code: "contact-info", segment, detail: `Segment ${segment} is a "say" containing ${contact}. Contact details may only come from a ledger fact.` });
  }
  if (PROMISE.test(part.text)) {
    violations.push({ code: "promise-in-say", segment, detail: `Segment ${segment} announces an action or a follow-up. Do not say you logged, sent or booked anything, or that Tim will contact anyone. Set "gap" if needed and the right line is added for you.` });
  }
  if (TRUST_WORDS.test(part.text)) {
    violations.push({ code: "trust-word", segment, detail: `Segment ${segment} uses credential or guarantee wording outside a claim. Cite a ledger fact or drop it.` });
  }
  if (!ctx.hasGap && SAYS_NO.test(plain(part.text))) {
    violations.push({ code: "cant-without-gap", segment, detail: `Segment ${segment} tells the visitor Tim has not built or does not do something, but "gap" is null. Set "gap" so the ask is written down: not_yet for anything he could build, not_his_line only for work that is not software or AI.` });
  }
  if (ABOUT_TIM.test(part.text) || FIRST_PERSON_RECORD.test(part.text)) {
    softFlags.push({ code: "assertion-about-tim", segment, detail: `Segment ${segment} states something about Tim or his record outside a claim. Cite a ledger fact or rephrase it as a question or an opinion about the visitor's problem.` });
  }
  return { violations, softFlags, line: violations.length > 0 ? null : { kind: "say", text: part.text }, factId: null };
}

export function checkDraft(input: GateInput): GateOutcome {
  const { draft } = input;
  const violations: Violation[] = [];
  const softFlags: Violation[] = [];
  const lines: SpokenLine[] = [];
  const cited: string[] = [];
  const sayTexts: string[] = [];
  const ctx: PartContext = { ledger: input.ledger, door: input.door, rulebook: input.rulebook, visitorNumbers: new Set(numbersIn(input.visitorText)), hasGap: draft.gap !== null };

  for (const [segment, part] of draft.segments.entries()) {
    const result = checkPart(part, segment, ctx);
    violations.push(...result.violations);
    softFlags.push(...result.softFlags);
    if (!result.line) continue;
    lines.push(result.line);
    if (result.factId && !cited.includes(result.factId)) cited.push(result.factId);
    if (part.t === "say") sayTexts.push(part.text);
  }

  if (violations.length > 0) return { ok: false, violations };
  const approved = Object.freeze({ lines, gap: draft.gap, citedFactIds: cited, sayTexts, softFlags });
  APPROVED.add(approved);
  return { ok: true, approved: approved as unknown as Approved };
}

// ── Live replies: one segment at a time (ADR-011) ────────────────────────

declare const pendingBrand: unique symbol;
/** One live segment that passed the hard checks. Only `releaseLive` can turn it into something a door may voice. */
export interface PendingLine {
  readonly [pendingBrand]: true;
  readonly line: SpokenLine;
  readonly factId: string | null;
  /** Phrasing the rules could not settle: a second reader must clear it, or it is not spoken. */
  readonly softFlags: readonly Violation[];
}
const PENDING = new WeakSet<object>();

export interface LiveContext {
  readonly ledger: Ledger;
  readonly door: DoorRules;
  readonly rulebook: Rulebook;
  readonly visitorText: string;
  readonly gap: GapNote | null;
}

export type LiveOutcome = { readonly ok: true; readonly pending: PendingLine } | { readonly ok: false; readonly violations: readonly Violation[] };

/** Checks one live segment with exactly the rules a whole reply gets. */
export function checkLiveSegment(ctx: LiveContext, part: Segment, index: number): LiveOutcome {
  const result = checkPart(part, index, { ledger: ctx.ledger, door: ctx.door, rulebook: ctx.rulebook, visitorNumbers: new Set(numbersIn(ctx.visitorText)), hasGap: ctx.gap !== null });
  if (result.violations.length > 0 || !result.line) return { ok: false, violations: result.violations };
  const pending = Object.freeze({ line: result.line, factId: result.factId, softFlags: result.softFlags });
  PENDING.add(pending);
  return { ok: true, pending: pending as unknown as PendingLine };
}

/**
 * Makes a checked segment speakable. A segment with soft flags is released only
 * when the caller says a second reader cleared it: with no reader, rules are strict.
 */
export function releaseLive(pending: PendingLine, options: { readerCleared: boolean }): GatedReply {
  if (!PENDING.has(pending)) throw new Error("Only a segment checked by checkLiveSegment can be released.");
  if (pending.softFlags.length > 0 && !options.readerCleared) throw new Error("This segment needs a second reader before it can be spoken.");
  return mint([pending.line]);
}

/** The fixed lines that close a live reply: the promise for a gap, and the draft note. Words come only from the rulebook. */
export function sealLiveTail(spoken: readonly GatedReply[], options: SealOptions & { readonly declared: GapNote | null }): GatedReply | null {
  for (const part of spoken) assertGated(part);
  const lines: SpokenLine[] = [];
  if (options.declared) lines.push(promiseLine(options, options.declared.kind));
  if (spoken.some((part) => part.lines.some((line) => line.kind === "claim" && line.draft))) lines.push({ kind: "notice", text: options.rulebook.lines.draftNote });
  return lines.length > 0 ? mint(lines) : null;
}

/** Joins the parts of a live reply that were actually voiced into one reply, for transcripts and history. */
export function joinLive(parts: readonly GatedReply[]): GatedReply {
  for (const part of parts) assertGated(part);
  return mint(parts.flatMap((part) => part.lines));
}

// ── Sealing: fixed lines are added here, never by the model (ADR-004) ────

export interface SealOptions {
  readonly rulebook: Rulebook;
  /** First reply of a session: the disclosure line goes first. */
  readonly opening: boolean;
  /** The ask as written down, or null when there was nothing worth writing. */
  readonly gap: GapEvent | null;
  /** Did the gap reach the outbox? Decides which line is true. */
  readonly gapLogged: boolean;
  /** IANA zone the visitor reads dates in. */
  readonly timeZone: string;
}

/** Fills {name} slots with values made by code. An unknown slot is a bug in the rulebook, so it throws. */
export function fill(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`The fixed line needs {${name}} and was not given it.`);
    if (value.length > 60) throw new Error(`The value for {${name}} is too long to be a date, a time or a ticket.`);
    return value;
  });
}

function promiseLine(options: SealOptions, kind: GapKind): SpokenLine {
  const { rulebook, gap, gapLogged, timeZone } = options;
  const lines = rulebook.lines;
  if (!gap || !gapLogged) return { kind: "promise", gapKind: kind, logged: false, offer: null, text: lines.gapNotLogged };
  if (kind === "not_his_line") return { kind: "promise", gapKind: kind, logged: true, offer: null, text: lines.gap.notHisLine };
  if (kind === "not_now") return { kind: "promise", gapKind: kind, logged: true, offer: null, text: lines.gap.notNow };
  if (!rulebook.bench.pipelineOn || !gap.sizing || !gap.readyAt) {
    return { kind: "promise", gapKind: kind, logged: true, offer: null, text: lines.gap.notYetTracked };
  }
  const etaDays = rulebook.bench.etaDays[gap.sizing.size];
  return {
    kind: "promise",
    gapKind: kind,
    logged: true,
    offer: { gapId: gap.id, ticket: gap.ticket, etaDays, readyAt: gap.readyAt },
    text: fill(lines.gap.notYetOffer, { eta: etaPhrase(etaDays), date: dayPhrase(gap.readyAt, timeZone), ticket: gap.ticket }),
  };
}

export function sealReply(approved: Approved, options: SealOptions): GatedReply {
  if (!APPROVED.has(approved)) throw new Error("Only a draft approved by checkDraft can be sealed.");
  const lines: SpokenLine[] = [];
  if (options.opening) lines.push({ kind: "disclosure", text: options.rulebook.lines.disclosure });
  lines.push(...approved.lines);
  if (approved.gap) lines.push(promiseLine(options, approved.gap.kind));
  return mint(lines);
}

/** A fixed line spoken after something a visitor did, such as booking a time. The words come only from the rulebook. */
export function noticeReply(rulebook: Rulebook, key: keyof FixedLines["viewing"], vars: Readonly<Record<string, string>> = {}): GatedReply {
  return mint([{ kind: "notice", text: fill(rulebook.lines.viewing[key], vars) }]);
}

/** What he says before anyone has spoken to him. */
export function openingReply(rulebook: Rulebook): GatedReply {
  return mint([{ kind: "disclosure", text: rulebook.lines.disclosure }]);
}

export function fallbackReply(rulebook: Rulebook, options: { opening: boolean; reason: "gate" | "mind" }): GatedReply {
  const lines: SpokenLine[] = [];
  if (options.opening) lines.push({ kind: "disclosure", text: rulebook.lines.disclosure });
  lines.push({ kind: "fallback", text: options.reason === "mind" ? rulebook.lines.mindDown : rulebook.lines.fallback });
  return mint(lines);
}

/** The reply as plain text, one entry per line. Used for transcripts and for voice. */
export function spokenText(reply: GatedReply, rulebook: Rulebook): string[] {
  const texts = reply.lines.map((line) => line.text);
  if (reply.lines.some((line) => line.kind === "claim" && line.draft)) texts.push(rulebook.lines.draftNote);
  return texts;
}
