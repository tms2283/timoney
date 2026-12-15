/**
 * The bench (ADR-005, ADR-010). Every ask is written down. Very few become work.
 *
 * Tim's rule: nothing is built just because somebody asked. An ask reaches the
 * prototyping pipeline only when the visitor has booked a time to come back and
 * look, and it passes every other rule here. The pipeline's inbox holds work
 * orders and nothing else, so the worker never sees an ask that was not admitted.
 */
import { noticeReply, type GatedReply } from "./gate";
import { whenPhrase } from "./phrases";
import type { BenchPolicy, GapEvent, GapSize, Result, Rulebook, Sizing, StorePort, Viewing, WorkOrder } from "./types";
import { GAP_SIZES } from "./types";

const DAY_MS = 86_400_000;
const TICKET_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

/** A short code a person can read out. Made from the gap id, so the same ask always gets the same ticket. */
export function makeTicket(id: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  let code = "";
  for (let i = 0; i < 5; i += 1) {
    code += TICKET_ALPHABET[hash % TICKET_ALPHABET.length];
    hash = Math.floor(hash / TICKET_ALPHABET.length);
  }
  return `TM-${code}`;
}

export function estimateReady(now: Date, size: GapSize, policy: BenchPolicy): string {
  return new Date(now.getTime() + policy.etaDays[size] * DAY_MS).toISOString();
}

/**
 * Reads the evaluator's answer. `null` is a real answer: the ask is too vague,
 * not software, or not something to build, so no estimate is offered.
 */
export function parseSizing(raw: string, clean: (text: string) => string): Result<Sizing | null, string> {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return { ok: false, error: "no JSON object" };
  let value: unknown;
  try {
    value = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return { ok: false, error: "not valid JSON" };
  }
  const v = value as { fit?: unknown; size?: unknown; demo?: unknown } | null;
  if (typeof v?.fit !== "boolean") return { ok: false, error: "no fit verdict" };
  if (!v.fit) return { ok: true, value: null };
  if (typeof v.size !== "string" || !(GAP_SIZES as readonly string[]).includes(v.size)) return { ok: false, error: "no size" };
  const demo = typeof v.demo === "string" ? clean(v.demo) : "";
  if (demo.length < 8) return { ok: false, error: "no demo sentence" };
  return { ok: true, value: { size: v.size as GapSize, demo } };
}

// ── The filter ───────────────────────────────────────────────────────────

export type PipelineReason = "admitted" | "pipeline-off" | "wrong-kind" | "not-sized" | "not-booked" | "held-for-tim";

export interface PipelineVerdict {
  readonly admit: boolean;
  readonly reason: PipelineReason;
}

const REASON_LABEL: Record<PipelineReason, string> = {
  admitted: "Booked and within the rules: sent to the pipeline",
  "pipeline-off": "The pipeline is switched off: tracked only",
  "wrong-kind": "Not something to build: tracked only",
  "not-sized": "No estimate could be made: tracked only",
  "not-booked": "Nobody has booked a time to come back: tracked only",
  "held-for-tim": "Booked, but large: waiting for Tim's go-ahead",
};

export function pipelineReasonLabel(reason: PipelineReason): string {
  return REASON_LABEL[reason];
}

/** Strict by design: every rule must pass, and the booking is the one no setting can waive. */
export function pipelineVerdict(gap: GapEvent, viewing: Viewing | null, policy: BenchPolicy): PipelineVerdict {
  const no = (reason: PipelineReason): PipelineVerdict => ({ admit: false, reason });
  if (!policy.pipelineOn) return no("pipeline-off");
  if (gap.kind !== "not_yet") return no("wrong-kind");
  if (!gap.sizing || !gap.readyAt) return no("not-sized");
  if (!viewing || viewing.gapId !== gap.id) return no("not-booked");
  if (policy.holdForTim.includes(gap.sizing.size)) return no("held-for-tim");
  return { admit: true, reason: "admitted" };
}

/** Throws unless the ask is sized and booked: there is no other way to make a work order. */
export function makeWorkOrder(gap: GapEvent, viewing: Viewing, admittedBy: WorkOrder["admittedBy"], now: Date): WorkOrder {
  if (gap.kind !== "not_yet" || !gap.sizing || !gap.readyAt) throw new Error("Only a sized, not-yet ask can become a work order.");
  if (viewing.gapId !== gap.id) throw new Error("The viewing belongs to a different ask.");
  const at = now.toISOString();
  return {
    gapId: gap.id,
    ticket: gap.ticket,
    ask: gap.ask,
    demo: gap.sizing.demo,
    size: gap.sizing.size,
    door: gap.door,
    readyAt: gap.readyAt,
    viewingAt: viewing.at,
    stage: "queued",
    admittedBy,
    queuedAt: at,
    startedAt: null,
    updatedAt: at,
    demoUrl: null,
    note: null,
  };
}

/** The work orders the pipeline may start now: oldest viewing first, capped per day. */
export function buildQueue(orders: readonly WorkOrder[], policy: BenchPolicy, now: Date): WorkOrder[] {
  const today = now.toISOString().slice(0, 10);
  const startedToday = orders.filter((o) => o.startedAt?.slice(0, 10) === today).length;
  const room = Math.max(0, policy.maxBuildsPerDay - startedToday);
  return orders
    .filter((o) => o.stage === "queued")
    .sort((a, b) => a.viewingAt.localeCompare(b.viewingAt))
    .slice(0, room);
}

// ── Booking a time to come back ──────────────────────────────────────────

export interface BookingDeps {
  readonly store: StorePort;
  readonly rulebook: Rulebook;
  readonly now: () => Date;
  readonly timeZone: string;
}

export interface Booking {
  readonly reply: GatedReply;
  readonly viewing: Viewing | null;
  readonly order: WorkOrder | null;
  readonly verdict: PipelineVerdict;
}

/** Is this a time the visitor may pick for this ask? */
export function isViewingTime(gap: GapEvent, at: Date, policy: BenchPolicy): boolean {
  if (!gap.readyAt) return false;
  const ready = new Date(gap.readyAt).getTime();
  const t = at.getTime();
  return Number.isFinite(t) && t >= ready && t <= ready + policy.viewingWindowDays * DAY_MS;
}

/**
 * The visitor picked a time. Save the booking, run the filter, and only then
 * say what is true: on the bench, waiting for Tim, or not saved.
 */
export async function bookViewing(deps: BookingDeps, gap: GapEvent, at: Date): Promise<Booking> {
  const policy = deps.rulebook.bench;
  if (!policy.pipelineOn) throw new RangeError("The pipeline is off, so no time was offered.");
  if (gap.kind !== "not_yet" || !gap.sizing || !gap.readyAt) throw new RangeError("This ask has no estimate, so there is nothing to come back to.");
  if (!isViewingTime(gap, at, policy)) throw new RangeError("That time is before the estimate or too far after it.");

  const now = deps.now();
  const viewing: Viewing = { gapId: gap.id, ticket: gap.ticket, at: at.toISOString(), bookedAt: now.toISOString() };
  const vars = { ticket: gap.ticket, when: whenPhrase(viewing.at, deps.timeZone) };
  const failed = (verdict: PipelineVerdict): Booking => ({ reply: noticeReply(deps.rulebook, "notSaved"), viewing: null, order: null, verdict });

  try {
    await deps.store.saveViewing(viewing);
  } catch {
    return failed(pipelineVerdict(gap, null, policy));
  }
  const verdict = pipelineVerdict(gap, viewing, policy);
  if (!verdict.admit) return { reply: noticeReply(deps.rulebook, "bookedHeld", vars), viewing, order: null, verdict };

  const order = makeWorkOrder(gap, viewing, "filter", now);
  try {
    await deps.store.saveWork(order);
  } catch {
    // The booking is saved but the bench did not get it. Say so, and let them pick again: both writes are safe to repeat.
    return failed(verdict);
  }
  return { reply: noticeReply(deps.rulebook, "booked", vars), viewing, order, verdict };
}
