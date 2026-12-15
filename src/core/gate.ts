/**
 * The truth gate (ADR-003). The only module that can make a GatedReply, and so
 * the only path by which anything from the mind reaches a visitor.
 *
 * Hard checks always reject. Soft flags are questions of phrasing that rules
 * cannot settle: they go to the second reader, and reject when there is none.
 */
import type { Ledger } from "./ledger";
import type { DoorRules, Draft, Evidence, GapKind, GapNote, Grade, Rulebook } from "./types";

export type ViolationCode =
  | "unknown-fact"
  | "fact-not-speakable"
  | "number-not-in-fact"
  | "unbacked-number"
  | "trust-word"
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
  | { readonly kind: "promise"; readonly text: string; readonly gapKind: GapKind; readonly logged: boolean }
  | { readonly kind: "fallback"; readonly text: string };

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

export function checkDraft(input: GateInput): GateOutcome {
  const { draft, ledger, door, rulebook } = input;
  const violations: Violation[] = [];
  const softFlags: Violation[] = [];
  const lines: SpokenLine[] = [];
  const cited: string[] = [];
  const sayTexts: string[] = [];
  const visitorNumbers = new Set(numbersIn(input.visitorText));

  for (const [segment, part] of draft.segments.entries()) {
    const contact = contactProblem(part.text);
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
        continue;
      }
      if (!ledger.isSpeakable(fact, door)) {
        violations.push({ code: "fact-not-speakable", segment, detail: `Fact "${fact.id}" may not be spoken on this door. Leave it out.` });
        continue;
      }
      const allowed = new Set(numbersIn(`${fact.statement} ${fact.limits ?? ""}`));
      const strayed = numbersIn(part.text).filter((n) => !allowed.has(n));
      if (strayed.length > 0) {
        violations.push({ code: "number-not-in-fact", segment, detail: `Segment ${segment} uses ${strayed.join(", ")}, which fact "${fact.id}" does not contain. Use the fact's numbers exactly.` });
        continue;
      }
      if (contact && door.mayShareContact && !contactProblem(fact.statement)) {
        violations.push({ code: "contact-info", segment, detail: `Segment ${segment} contains ${contact} that fact "${fact.id}" does not hold. Remove it.` });
        continue;
      }
      const needsNote = fact.grade === "prototype" && !/prototype/i.test(part.text);
      lines.push({
        kind: "claim",
        text: needsNote ? `${part.text} ${rulebook.lines.prototypeNote}` : part.text,
        factId: fact.id,
        grade: fact.grade,
        draft: fact.status === "draft",
        evidence: fact.evidence,
        limits: fact.limits ?? null,
      });
      if (!cited.includes(fact.id)) cited.push(fact.id);
      continue;
    }

    // A "say": conversation only. Nothing here may carry a fact about Tim.
    const stray = numbersIn(part.text).filter((n) => !visitorNumbers.has(n));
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
    if (draft.gap === null && SAYS_NO.test(part.text)) {
      violations.push({ code: "cant-without-gap", segment, detail: `Segment ${segment} tells the visitor Tim can't or hasn't, but "gap" is null. Classify it as not_yet, not_now or not_his_line.` });
    }
    if (ABOUT_TIM.test(part.text) || FIRST_PERSON_RECORD.test(part.text)) {
      softFlags.push({ code: "assertion-about-tim", segment, detail: `Segment ${segment} states something about Tim or his record outside a claim. Cite a ledger fact or rephrase it as a question or an opinion about the visitor's problem.` });
    }
    sayTexts.push(part.text);
    lines.push({ kind: "say", text: part.text });
  }

  if (violations.length > 0) return { ok: false, violations };
  const approved = Object.freeze({ lines, gap: draft.gap, citedFactIds: cited, sayTexts, softFlags });
  APPROVED.add(approved);
  return { ok: true, approved: approved as unknown as Approved };
}

// ── Sealing: fixed lines are added here, never by the model (ADR-004) ────

export interface SealOptions {
  readonly rulebook: Rulebook;
  /** First reply of a session: the disclosure line goes first. */
  readonly opening: boolean;
  /** Did the gap reach the outbox? Decides which promise is true. */
  readonly gapLogged: boolean;
}

export function sealReply(approved: Approved, options: SealOptions): GatedReply {
  if (!APPROVED.has(approved)) throw new Error("Only a draft approved by checkDraft can be sealed.");
  const { rulebook, opening, gapLogged } = options;
  const lines: SpokenLine[] = [];
  if (opening) lines.push({ kind: "disclosure", text: rulebook.lines.disclosure });
  lines.push(...approved.lines);
  if (approved.gap) {
    lines.push({
      kind: "promise",
      gapKind: approved.gap.kind,
      logged: gapLogged,
      text: gapLogged ? rulebook.lines.checkBack[approved.gap.kind] : rulebook.lines.gapNotLogged,
    });
  }
  return mint(lines);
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
