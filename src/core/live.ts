/**
 * The live turn engine (ADR-011): the voice path. Same rules as takeTurn, but the
 * mind's reply is checked and released one segment at a time, so he starts
 * talking as soon as his first line passes instead of after the whole reply.
 *
 * What changes compared with a whole reply:
 * - A failed segment before anything was spoken: the draft is thrown away and
 *   redrafted with the reasons, exactly like takeTurn.
 * - A failed segment after something was spoken: he stops there. Nothing that
 *   failed is ever voiced; the receipt records the cut.
 * - The second reader runs only on segments the rules could not settle, so the
 *   wait is paid on risky lines, not on every line.
 * - The visitor can interrupt. The engine stops drafting, and history keeps
 *   only what was heard.
 */
import { checkLiveSegment, fallbackReply, joinLive, releaseLive, sealLiveTail, type GatedReply, type Violation } from "./gate";
import { buildDraftPrompt } from "./prompt";
import { logGap, readLiveSegment, type AttemptRecord, type EngineDeps, type Receipt, type SessionState, type Turn } from "./session";
import { LiveReader, type LiveItem } from "./stream";
import { MindError, type Fact, type GapNote, type MindRequest } from "./types";

/** A mind that streams its reply as text deltas. Aborting the signal must end the stream. */
export interface StreamMindPort {
  stream(request: MindRequest, signal: AbortSignal): AsyncIterable<string>;
}

export interface LiveDeps extends EngineDeps {
  readonly streamMind: StreamMindPort;
}

export interface LiveReceipt extends Receipt {
  /** From the visitor's words to the first released segment. Null if nothing was released. */
  readonly firstSpeechMs: number | null;
  /** Why he stopped early after he had started talking, or null. */
  readonly cut: readonly Violation[] | null;
  /** The visitor spoke over him and the rest of the reply was dropped. */
  readonly interrupted: boolean;
  /** How many parts were released, and how many the visitor heard. */
  readonly partsReleased: number;
  readonly partsHeard: number;
}

export interface LiveTurn extends Turn {
  readonly receipt: LiveReceipt;
}

export interface LiveOptions {
  /** Called with each speakable part, in order, as soon as it passes. */
  readonly onSpeak: (reply: GatedReply, index: number) => void;
  /** Aborted when the visitor interrupts. */
  readonly signal?: AbortSignal;
  /** How many released parts the visitor actually heard, asked at the end. Defaults to all. */
  readonly heard?: () => number;
}

const MAX_ATTEMPTS = 2;
const MAX_VISITOR_TEXT = 2000;

type Failure = { readonly kind: "gate" | "mind"; readonly violations: readonly Violation[]; readonly parseError: string | null; readonly mindError: string | null; readonly retryable: boolean };

export async function liveTurn(deps: LiveDeps, state: SessionState, visitorInput: string, options: LiveOptions): Promise<{ state: SessionState; turn: LiveTurn }> {
  const visitorText = visitorInput.trim().slice(0, MAX_VISITOR_TEXT);
  if (visitorText.length === 0) throw new RangeError("The visitor said nothing.");

  const started = deps.now().getTime();
  const door = deps.rulebook.doors[state.door];
  const facts = deps.ledger.speakable(door);
  // History is what the visitor heard, line by line, so an interrupted reply is remembered as cut short.
  const history = state.turns.map((t) => ({ visitor: t.visitor, timoney: t.reply.lines.map((line) => line.text).join(" ") }));
  const outer = options.signal;
  const interrupted = (): boolean => outer?.aborted === true;

  const released: GatedReply[] = [];
  const cited: string[] = [];
  const attempts: AttemptRecord[] = [];
  let corrections: string[] = [];
  let declared: GapNote | null = null;
  let firstSpeechMs: number | null = null;
  let cut: readonly Violation[] | null = null;
  let lastFailure: Failure | null = null;
  let readerUsed = false;
  let readerFlagged = false;
  let readerUnavailable = false;

  const speak = (reply: GatedReply): void => {
    if (firstSpeechMs === null) firstSpeechMs = deps.now().getTime() - started;
    released.push(reply);
    options.onSpeak(reply, released.length - 1);
  };

  for (let attempt = 0; attempt < MAX_ATTEMPTS && !interrupted(); attempt += 1) {
    const t0 = deps.now().getTime();
    const controller = new AbortController();
    const stopOnInterrupt = (): void => controller.abort();
    outer?.addEventListener("abort", stopOnInterrupt, { once: true });
    const reader = new LiveReader();
    const before = released.length;
    let failure: Failure | null = null;
    declared = null;
    deps.onStage?.(attempt === 0 ? "drafting" : "redrafting");

    const handle = async (item: LiveItem): Promise<Failure | null> => {
      if (item.kind === "header") {
        declared = item.gap;
        return null;
      }
      const outcome = checkLiveSegment({ ledger: deps.ledger, door, rulebook: deps.rulebook, visitorText, gap: declared }, item.segment, item.index);
      if (!outcome.ok) return { kind: "gate", violations: outcome.violations, parseError: null, mindError: null, retryable: true };
      const pending = outcome.pending;
      let readerCleared = false;
      if (pending.softFlags.length > 0) {
        if (state.check === "rules") return { kind: "gate", violations: pending.softFlags, parseError: null, mindError: null, retryable: true };
        deps.onStage?.("second-reader");
        readerUsed = true;
        const verdict = await readLiveSegment(deps, pending.line.text, cited);
        if (verdict.state === "unavailable") {
          readerUnavailable = true;
          return { kind: "mind", violations: [], parseError: null, mindError: "The second reader was unavailable.", retryable: false };
        }
        if (verdict.state === "flagged") {
          readerFlagged = true;
          return { kind: "gate", violations: [verdict.violation], parseError: null, mindError: null, retryable: true };
        }
        readerCleared = true;
      }
      if (interrupted()) return null;
      if (pending.factId && !cited.includes(pending.factId)) cited.push(pending.factId);
      speak(releaseLive(pending, { readerCleared }));
      return null;
    };

    try {
      outer: for await (const chunk of deps.streamMind.stream({ ...buildDraftPrompt({ character: deps.character, rulebook: deps.rulebook, door, register: state.register, facts, history, visitorText, corrections, medium: "voice" }), tier: "default" }, controller.signal)) {
        if (interrupted()) break;
        const items = reader.push(chunk);
        if (!items.ok) {
          failure = { kind: "gate", violations: [], parseError: items.error, mindError: null, retryable: true };
          break;
        }
        for (const item of items.value) {
          failure = await handle(item);
          if (failure || interrupted()) break outer;
        }
      }
      if (!failure && !interrupted()) {
        const rest = reader.end();
        if (!rest.ok) failure = { kind: "gate", violations: [], parseError: rest.error, mindError: null, retryable: true };
        else for (const item of rest.value) if (!failure) failure = await handle(item);
      }
    } catch (error) {
      if (!interrupted()) {
        const retryable = error instanceof MindError ? error.retryable : true;
        failure = { kind: "mind", violations: [], parseError: null, mindError: error instanceof Error ? error.message : "The mind failed.", retryable };
      }
    } finally {
      controller.abort();
      outer?.removeEventListener("abort", stopOnInterrupt);
    }

    attempts.push({ ms: deps.now().getTime() - t0, mindError: failure?.mindError ?? null, parseError: failure?.parseError ?? null, violations: failure?.violations ?? [] });
    if (!failure) break;
    lastFailure = failure;
    if (released.length > before) {
      // He has started talking. Nothing that failed is voiced: he stops here.
      cut = failure.violations.length > 0 ? failure.violations : [{ code: "second-reader", detail: failure.parseError ?? failure.mindError ?? "The reply could not be finished." }];
      break;
    }
    if (!failure.retryable) break;
    corrections = failure.parseError ? [`Your reply could not be read: ${failure.parseError}. Follow the line contract exactly.`] : failure.violations.map((v) => v.detail);
  }

  let gapEvent: Receipt["gap"] = null;
  let gapLogged = false;
  let fellBack = false;
  if (released.length === 0 && !interrupted()) {
    fellBack = true;
    speak(fallbackReply(deps.rulebook, { opening: false, reason: lastFailure?.kind ?? "gate" }));
  } else if (released.length > 0 && declared !== null && cut === null) {
    // Every ask is written down, even when he was interrupted. The promise is spoken only if he wasn't (ADR-004).
    const logged = await logGap(deps, { gap: declared }, state.door);
    gapEvent = logged.gap;
    gapLogged = logged.logged;
  }
  if (!fellBack && released.length > 0 && cut === null && !interrupted()) {
    const tail = sealLiveTail(released, { rulebook: deps.rulebook, opening: false, gap: gapEvent, gapLogged, timeZone: deps.timeZone ?? "UTC", declared });
    if (tail) speak(tail);
  }

  const heardCount = Math.max(0, Math.min(released.length, options.heard ? options.heard() : released.length));
  const reply = joinLive(released.slice(0, heardCount));
  const secondReader: Receipt["secondReader"] =
    state.check === "rules" ? "off" : readerUnavailable ? "unavailable" : readerFlagged ? (released.length > 0 ? "flagged-then-fixed" : "not-reached") : readerUsed ? "passed" : "not-reached";
  const receipt: LiveReceipt = {
    outcome: fellBack ? "fallback" : attempts.length > 1 ? "passed-after-retry" : "passed",
    attempts,
    secondReader,
    citedFactIds: cited,
    gap: gapEvent,
    gapLogged,
    msTotal: deps.now().getTime() - started,
    door: state.door,
    register: state.register,
    check: state.check,
    firstSpeechMs,
    cut,
    interrupted: interrupted(),
    partsReleased: released.length,
    partsHeard: heardCount,
  };
  const turn: LiveTurn = { visitor: visitorText, reply, receipt };
  return { state: { ...state, opened: true, turns: [...state.turns, turn] }, turn };
}

/** Facts cited in a live turn, for doors that show a receipt as each claim is spoken. */
export function citedFacts(deps: Pick<EngineDeps, "ledger">, turn: LiveTurn): Fact[] {
  return turn.receipt.citedFactIds.map((id) => deps.ledger.get(id)).filter((f): f is Fact => f !== undefined);
}
