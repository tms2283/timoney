/**
 * Domain types and ports. This file is the machine-readable contract for the
 * whole system (blueprint, phase 4). The core imports nothing outside itself.
 */

export const GRADES = ["prototype", "built-and-tested", "delivered-for-client"] as const;
export type Grade = (typeof GRADES)[number];

export const FACT_STATUSES = ["draft", "approved", "retired"] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export const DOOR_IDS = ["company-site", "upwork-safe", "agent"] as const;
export type DoorId = (typeof DOOR_IDS)[number];

export const REGISTERS = ["house", "boardroom", "late-night", "machine"] as const;
export type Register = (typeof REGISTERS)[number];

export const GAP_KINDS = ["not_yet", "not_now", "not_his_line"] as const;
export type GapKind = (typeof GAP_KINDS)[number];

export const GAP_SIZES = ["small", "medium", "large"] as const;
export type GapSize = (typeof GAP_SIZES)[number];

/** Where a work order is on the bench. Only "ready" is ever shown to a visitor as a demo. */
export const WORK_STAGES = ["queued", "building", "awaiting-tim", "ready", "declined"] as const;
export type WorkStage = (typeof WORK_STAGES)[number];

export const EVIDENCE_KINDS = ["public-profile", "repository", "test-run", "live-check", "document"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** Where a fact can be checked. A fact with no evidence cannot enter the ledger. */
export interface Evidence {
  readonly kind: EvidenceKind;
  readonly ref: string;
  /** ISO date (YYYY-MM-DD) the evidence was last looked at. */
  readonly checkedOn: string;
}

export interface Fact {
  readonly id: string;
  readonly topic: string;
  /** The claim, complete in one or two sentences. Numbers here are the only numbers he may say. */
  readonly statement: string;
  /** How far the work has been taken. Null means not graded: nothing about grade is spoken. */
  readonly grade: Grade | null;
  readonly status: FactStatus;
  readonly evidence: readonly Evidence[];
  readonly doors: readonly DoorId[] | "all";
  /** What the fact does not show. Shown with the claim. */
  readonly limits?: string;
}

/** Tim's decision about a fact, stored apart from the seed (ADR-007). */
export interface FactOverride {
  readonly status?: FactStatus;
  readonly grade?: Grade | null;
}
export type Overlay = Readonly<Record<string, FactOverride>>;

export interface DoorRules {
  readonly id: DoorId;
  readonly label: string;
  /** May any contact detail or link appear in his words on this door? */
  readonly mayShareContact: boolean;
  readonly mayQuotePrices: boolean;
  /** Preview doors may speak draft facts, each one marked. Public doors may not. */
  readonly allowDraftFacts: boolean;
  /** One plain sentence the model is given about this door. */
  readonly brief: string;
}

/**
 * Lines that carry a commitment. The model never writes these (ADR-004).
 * Words in {braces} are filled in by code: {eta}, {date}, {ticket}, {when}.
 */
export interface FixedLines {
  readonly disclosure: string;
  readonly gap: {
    /** Not built yet, sized, and the pipeline is on: gives the estimate and offers a time to come back. */
    readonly notYetOffer: string;
    /** Not built yet, with no estimate to give. The ask is still written down. */
    readonly notYetTracked: string;
    readonly notNow: string;
    readonly notHisLine: string;
  };
  readonly gapNotLogged: string;
  /** Spoken after a visitor picks a time to come back (ADR-010). */
  readonly viewing: {
    readonly booked: string;
    readonly bookedHeld: string;
    readonly notSaved: string;
  };
  /** Added to a prototype-grade claim that does not already say so. */
  readonly prototypeNote: string;
  /** Spoken once after a reply that used draft facts. */
  readonly draftNote: string;
  readonly fallback: string;
  readonly mindDown: string;
}

/** Tim's settings for the prototyping bench (ADR-010). */
export interface BenchPolicy {
  /** Off: asks are still written down, but no estimate is given and nothing is offered. */
  readonly pipelineOn: boolean;
  /** Days from the ask to a demo prototype, by size. */
  readonly etaDays: Readonly<Record<GapSize, number>>;
  /** Sizes that wait for Tim's go-ahead even after a visitor books. */
  readonly holdForTim: readonly GapSize[];
  /** The most prototypes the pipeline may start in one day. */
  readonly maxBuildsPerDay: number;
  /** How long after the estimate a visitor may book a viewing. */
  readonly viewingWindowDays: number;
}

export interface Rulebook {
  readonly doors: Readonly<Record<DoorId, DoorRules>>;
  readonly lines: FixedLines;
  readonly bench: BenchPolicy;
}

export interface RegisterSpec {
  readonly label: string;
  readonly forWhom: string;
  readonly soundsLike: string;
}

export interface Character {
  readonly name: string;
  readonly saidAs: string;
  readonly principal: string;
  readonly premise: string;
  readonly voiceRules: readonly string[];
  readonly registers: Readonly<Record<Register, RegisterSpec>>;
}

/** What the mind hands over (ADR-002). */
export type Segment =
  | { readonly t: "say"; readonly text: string }
  | { readonly t: "claim"; readonly fact: string; readonly text: string };

export interface GapNote {
  readonly kind: GapKind;
  /** One sentence, in Timoney's own words, with no personal details. */
  readonly ask: string;
}

export interface Draft {
  readonly segments: readonly Segment[];
  readonly gap: GapNote | null;
}

/** The bench evaluator's read of an ask. Its text is for the bench and is never spoken. */
export interface Sizing {
  readonly size: GapSize;
  /** One sentence: the smallest demo that would show the ask working. */
  readonly demo: string;
}

/** Every ask he could not answer from the ledger. All of them are kept. */
export interface GapEvent {
  readonly id: string;
  readonly kind: GapKind;
  readonly ask: string;
  readonly door: DoorId;
  /** ISO timestamp. */
  readonly at: string;
  /** Short code the visitor quotes when they come back. */
  readonly ticket: string;
  /** Null when there is no estimate: the ask is tracked and nothing is offered. */
  readonly sizing: Sizing | null;
  /** ISO timestamp a demo is estimated to be ready, or null. */
  readonly readyAt: string | null;
}

/** A visitor's commitment to come back and look. The only thing that can open the pipeline. */
export interface Viewing {
  readonly gapId: string;
  readonly ticket: string;
  /** ISO timestamp of the viewing. */
  readonly at: string;
  readonly bookedAt: string;
}

/** What the pipeline worker receives. Asks that were never booked never become one. */
export interface WorkOrder {
  readonly gapId: string;
  readonly ticket: string;
  readonly ask: string;
  readonly demo: string;
  readonly size: GapSize;
  readonly door: DoorId;
  readonly readyAt: string;
  readonly viewingAt: string;
  readonly stage: WorkStage;
  /** "filter": passed every rule. "tim": Tim sent it through himself. */
  readonly admittedBy: "filter" | "tim";
  readonly queuedAt: string;
  /** Set by the pipeline when a build starts. Used for the daily cap. */
  readonly startedAt: string | null;
  readonly updatedAt: string;
  readonly demoUrl: string | null;
  readonly note: string | null;
}

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

// ── Ports ────────────────────────────────────────────────────────────────

export type ModelTier = "quick" | "default" | "complex";

export interface MindRequest {
  readonly system: string;
  readonly user: string;
  readonly tier: ModelTier;
}

/** Thrown by a mind adapter. `retryable: false` tells the engine not to try again. */
export class MindError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "MindError";
  }
}

export interface MindPort {
  /** Returns the model's raw text. Rejects with MindError. */
  complete(request: MindRequest): Promise<string>;
}

export interface StorePort {
  appendGap(event: GapEvent): Promise<void>;
  listGaps(): Promise<GapEvent[]>;
  saveViewing(viewing: Viewing): Promise<void>;
  listViewings(): Promise<Viewing[]>;
  /** Creates or replaces a work order. The pipeline's inbox holds nothing else. */
  saveWork(order: WorkOrder): Promise<void>;
  listWork(): Promise<WorkOrder[]>;
  loadOverlay(): Promise<Overlay>;
  saveOverride(factId: string, override: FactOverride): Promise<void>;
}
