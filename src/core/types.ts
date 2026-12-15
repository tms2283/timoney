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

/** Lines that carry a commitment. The model never writes these (ADR-004). */
export interface FixedLines {
  readonly disclosure: string;
  readonly checkBack: Readonly<Record<GapKind, string>>;
  readonly gapNotLogged: string;
  /** Added to a prototype-grade claim that does not already say so. */
  readonly prototypeNote: string;
  /** Spoken once after a reply that used draft facts. */
  readonly draftNote: string;
  readonly fallback: string;
  readonly mindDown: string;
}

export interface Rulebook {
  readonly doors: Readonly<Record<DoorId, DoorRules>>;
  readonly lines: FixedLines;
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

export interface GapEvent {
  readonly id: string;
  readonly kind: GapKind;
  readonly ask: string;
  readonly door: DoorId;
  /** ISO timestamp. */
  readonly at: string;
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
  loadOverlay(): Promise<Overlay>;
  saveOverride(factId: string, override: FactOverride): Promise<void>;
}
