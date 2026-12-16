/**
 * The turn engine. The only code that calls the mind, and the only route from
 * a visitor's words to a GatedReply.
 */
import { estimateReady, parseSizing } from "./bench";
import { makeGapEvent, sanitiseAsk } from "./gaps";
import { checkDraft, fallbackReply, sealReply, spokenText, type Approved, type GatedReply, type Violation } from "./gate";
import type { Ledger } from "./ledger";
import { buildDraftPrompt, buildSecondReaderPrompt, buildSizingPrompt, parseSecondReader } from "./prompt";
import { parseDraft } from "./reply";
import { MindError, type Character, type DoorId, type Fact, type GapEvent, type MindPort, type Register, type Rulebook, type Sizing, type StorePort } from "./types";

/** "rules" is strict and needs one model call. "rules+reader" adds a second model that reads the free text. */
export type CheckMode = "rules" | "rules+reader";

export interface AttemptRecord {
  readonly ms: number;
  readonly mindError: string | null;
  readonly parseError: string | null;
  readonly violations: readonly Violation[];
}

/** What happened on one turn. This is act 2, "how I did that", as data. */
export interface Receipt {
  readonly outcome: "passed" | "passed-after-retry" | "fallback";
  readonly attempts: readonly AttemptRecord[];
  readonly secondReader: "off" | "passed" | "flagged-then-fixed" | "unavailable" | "not-reached";
  readonly citedFactIds: readonly string[];
  readonly gap: GapEvent | null;
  readonly gapLogged: boolean;
  readonly msTotal: number;
  readonly door: DoorId;
  readonly register: Register;
  readonly check: CheckMode;
}

export interface Turn {
  readonly visitor: string;
  readonly reply: GatedReply;
  readonly receipt: Receipt;
}

export interface SessionState {
  readonly door: DoorId;
  readonly register: Register;
  readonly check: CheckMode;
  /** True when the door has already shown the opening line. */
  readonly opened: boolean;
  readonly turns: readonly Turn[];
}

/** Where a turn is, for doors that show the work as it happens. */
export type TurnStage = "drafting" | "redrafting" | "checking" | "second-reader" | "sizing" | "saving-gap";

export interface EngineDeps {
  readonly mind: MindPort;
  readonly store: StorePort;
  readonly ledger: Ledger;
  readonly rulebook: Rulebook;
  readonly character: Character;
  readonly now: () => Date;
  readonly newId: () => string;
  /** IANA zone the visitor reads dates in. UTC when the door does not know. */
  readonly timeZone?: string;
  /** Called as the turn moves on. Has no effect on the result. */
  readonly onStage?: (stage: TurnStage) => void;
}

const MAX_ATTEMPTS = 2;
const MAX_VISITOR_TEXT = 2000;

export function newSession(options: { door: DoorId; register: Register; check: CheckMode; opened: boolean }): SessionState {
  return { ...options, turns: [] };
}

export type ReaderVerdict = { readonly state: "passed" } | { readonly state: "flagged"; readonly violation: Violation } | { readonly state: "unavailable" };

async function secondRead(deps: EngineDeps, approved: Approved): Promise<ReaderVerdict> {
  if (approved.sayTexts.length === 0) return { state: "passed" };
  const cited = approved.citedFactIds.map((id) => deps.ledger.get(id)).filter((f): f is Fact => f !== undefined);
  const prompt = buildSecondReaderPrompt(approved.sayTexts, cited);
  try {
    const parsed = parseSecondReader(await deps.mind.complete({ ...prompt, tier: "quick" }));
    if (!parsed.ok) return { state: "unavailable" };
    if (parsed.value.length === 0) return { state: "passed" };
    const quoted = parsed.value.map((s) => `"${s}"`).join("; ");
    return { state: "flagged", violation: { code: "second-reader", detail: `A second reader found statements the ledger does not back: ${quoted}. Remove them or cite a ledger fact.` } };
  } catch {
    return { state: "unavailable" };
  }
}

/** The second reader for one live segment: latency is paid only on the lines the rules could not settle. */
export async function readLiveSegment(deps: Pick<EngineDeps, "mind" | "ledger">, text: string, citedIds: readonly string[]): Promise<ReaderVerdict> {
  const cited = citedIds.map((id) => deps.ledger.get(id)).filter((f): f is Fact => f !== undefined);
  const prompt = buildSecondReaderPrompt([text], cited);
  try {
    const parsed = parseSecondReader(await deps.mind.complete({ ...prompt, tier: "quick" }));
    if (!parsed.ok) return { state: "unavailable" };
    if (parsed.value.length === 0) return { state: "passed" };
    const quoted = parsed.value.map((x) => `"${x}"`).join("; ");
    return { state: "flagged", violation: { code: "second-reader", detail: `A second reader found statements the ledger does not back: ${quoted}. Remove them or cite a ledger fact.` } };
  } catch {
    return { state: "unavailable" };
  }
}

/** Asks the bench evaluator how big a demo would be. Null means no estimate, for any reason. */
async function sizeAsk(deps: EngineDeps, ask: string): Promise<Sizing | null> {
  try {
    const parsed = parseSizing(await deps.mind.complete({ ...buildSizingPrompt(ask), tier: "quick" }), sanitiseAsk);
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

/** Every ask is written down, sized or not. Only the write decides whether he may say so. */
export async function logGap(deps: EngineDeps, approved: Pick<Approved, "gap">, door: DoorId): Promise<{ gap: GapEvent | null; logged: boolean }> {
  if (!approved.gap) return { gap: null, logged: false };
  const noted = makeGapEvent(approved.gap, door, deps.now(), deps.newId());
  if (!noted) return { gap: null, logged: false };
  let gap = noted;
  if (noted.kind === "not_yet" && deps.rulebook.bench.pipelineOn) {
    deps.onStage?.("sizing");
    const sizing = await sizeAsk(deps, noted.ask);
    if (sizing) gap = { ...noted, sizing, readyAt: estimateReady(deps.now(), sizing.size, deps.rulebook.bench) };
  }
  deps.onStage?.("saving-gap");
  try {
    await deps.store.appendGap(gap);
    return { gap, logged: true };
  } catch {
    return { gap, logged: false };
  }
}

export async function takeTurn(deps: EngineDeps, state: SessionState, visitorInput: string): Promise<{ state: SessionState; turn: Turn }> {
  const visitorText = visitorInput.trim().slice(0, MAX_VISITOR_TEXT);
  if (visitorText.length === 0) throw new RangeError("The visitor said nothing.");

  const started = deps.now().getTime();
  const door = deps.rulebook.doors[state.door];
  const opening = !state.opened && state.turns.length === 0;
  const facts = deps.ledger.speakable(door);
  const history = state.turns.map((t) => ({ visitor: t.visitor, timoney: spokenText(t.reply, deps.rulebook).join(" ") }));

  const attempts: AttemptRecord[] = [];
  let corrections: string[] = [];
  let secondReader: Receipt["secondReader"] = state.check === "rules" ? "off" : "not-reached";
  let readerFlagged = false;
  let sealed: { reply: GatedReply; cited: readonly string[]; gap: GapEvent | null; gapLogged: boolean } | null = null;
  let failure: "gate" | "mind" = "gate";

  for (let attempt = 0; attempt < MAX_ATTEMPTS && sealed === null; attempt += 1) {
    const t0 = deps.now().getTime();
    const record = (extra: Partial<AttemptRecord>): void => {
      attempts.push({ ms: deps.now().getTime() - t0, mindError: null, parseError: null, violations: [], ...extra });
    };

    let raw: string;
    deps.onStage?.(attempt === 0 ? "drafting" : "redrafting");
    try {
      const prompt = buildDraftPrompt({ character: deps.character, rulebook: deps.rulebook, door, register: state.register, facts, history, visitorText, corrections });
      raw = await deps.mind.complete({ ...prompt, tier: "default" });
    } catch (error) {
      const retryable = error instanceof MindError ? error.retryable : true;
      record({ mindError: error instanceof Error ? error.message : "The mind failed." });
      failure = "mind";
      if (!retryable) break;
      continue;
    }

    deps.onStage?.("checking");
    const draft = parseDraft(raw);
    if (!draft.ok) {
      record({ parseError: draft.error });
      corrections = [`Your reply could not be read: ${draft.error}. Reply with the JSON object only.`];
      failure = "gate";
      continue;
    }

    const outcome = checkDraft({ draft: draft.value, ledger: deps.ledger, door, rulebook: deps.rulebook, visitorText });
    let violations: readonly Violation[] = outcome.ok ? [] : outcome.violations;
    if (outcome.ok && state.check === "rules") violations = outcome.approved.softFlags;
    if (!outcome.ok || violations.length > 0) {
      record({ violations });
      corrections = violations.map((v) => v.detail);
      failure = "gate";
      continue;
    }

    if (state.check === "rules+reader") {
      deps.onStage?.("second-reader");
      const verdict = await secondRead(deps, outcome.approved);
      if (verdict.state === "unavailable") {
        // Fail closed: with no second reader, text the rules could not settle is not shown.
        secondReader = "unavailable";
        record({});
        failure = "mind";
        break;
      }
      if (verdict.state === "flagged") {
        readerFlagged = true;
        record({ violations: [verdict.violation] });
        corrections = [verdict.violation.detail];
        failure = "gate";
        continue;
      }
      secondReader = readerFlagged ? "flagged-then-fixed" : "passed";
    }

    // The line that follows depends on whether the note was really saved (ADR-004).
    const { gap, logged } = await logGap(deps, outcome.approved, state.door);
    record({});
    sealed = {
      reply: sealReply(outcome.approved, { rulebook: deps.rulebook, opening, gap, gapLogged: logged, timeZone: deps.timeZone ?? "UTC" }),
      cited: outcome.approved.citedFactIds,
      gap,
      gapLogged: logged,
    };
  }

  const reply = sealed?.reply ?? fallbackReply(deps.rulebook, { opening, reason: failure });
  const receipt: Receipt = {
    outcome: sealed === null ? "fallback" : attempts.length > 1 ? "passed-after-retry" : "passed",
    attempts,
    secondReader,
    citedFactIds: sealed?.cited ?? [],
    gap: sealed?.gap ?? null,
    gapLogged: sealed?.gapLogged ?? false,
    msTotal: deps.now().getTime() - started,
    door: state.door,
    register: state.register,
    check: state.check,
  };
  const turn: Turn = { visitor: visitorText, reply, receipt };
  return { state: { ...state, turns: [...state.turns, turn] }, turn };
}
