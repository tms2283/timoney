import {
  EVIDENCE_KINDS,
  FACT_STATUSES,
  GRADES,
  type DoorRules,
  type Evidence,
  type Fact,
  type Grade,
  type FactStatus,
  type Overlay,
} from "./types";

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

/** What an AI agent is given: the same facts a person hears, with nothing hidden (rule 4). */
export interface MachineView {
  readonly door: string;
  readonly generatedFrom: "ledger";
  readonly facts: ReadonlyArray<{
    readonly id: string;
    readonly topic: string;
    readonly statement: string;
    readonly grade: Grade | null;
    readonly status: FactStatus;
    readonly limits: string | null;
    readonly evidence: readonly Evidence[];
  }>;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function validateFact(fact: Fact, seen: Set<string>): void {
  const where = `fact "${fact.id}"`;
  if (!ID_PATTERN.test(fact.id)) throw new LedgerError(`${where}: id must be lower-case letters, digits and hyphens`);
  if (seen.has(fact.id)) throw new LedgerError(`${where}: duplicate id`);
  if (fact.statement.trim().length === 0) throw new LedgerError(`${where}: empty statement`);
  if (!FACT_STATUSES.includes(fact.status)) throw new LedgerError(`${where}: unknown status`);
  if (fact.grade !== null && !GRADES.includes(fact.grade)) throw new LedgerError(`${where}: unknown grade`);
  // Integrity rule 2 as structure: a fact without evidence cannot exist in a ledger.
  if (fact.evidence.length === 0) throw new LedgerError(`${where}: no evidence`);
  for (const e of fact.evidence) {
    if (!EVIDENCE_KINDS.includes(e.kind)) throw new LedgerError(`${where}: unknown evidence kind`);
    if (e.ref.trim().length === 0) throw new LedgerError(`${where}: evidence has no reference`);
    if (!DATE_PATTERN.test(e.checkedOn)) throw new LedgerError(`${where}: evidence date must be YYYY-MM-DD`);
  }
}

export class Ledger {
  private constructor(private readonly byId: ReadonlyMap<string, Fact>) {}

  /** Builds a ledger from seed facts plus Tim's decisions. Throws LedgerError on any invalid fact. */
  static from(facts: readonly Fact[], overlay: Overlay = {}): Ledger {
    const seen = new Set<string>();
    const byId = new Map<string, Fact>();
    for (const seed of facts) {
      validateFact(seed, seen);
      seen.add(seed.id);
      const decided = overlay[seed.id];
      const fact: Fact = decided
        ? {
            ...seed,
            status: decided.status ?? seed.status,
            grade: decided.grade === undefined ? seed.grade : decided.grade,
          }
        : seed;
      validateFact(fact, new Set());
      byId.set(fact.id, fact);
    }
    return new Ledger(byId);
  }

  get(id: string): Fact | undefined {
    return this.byId.get(id);
  }

  all(): Fact[] {
    return [...this.byId.values()];
  }

  /** May this fact be spoken on this door right now? */
  isSpeakable(fact: Fact, door: DoorRules): boolean {
    if (fact.status === "retired") return false;
    if (fact.status === "draft" && !door.allowDraftFacts) return false;
    return fact.doors === "all" || fact.doors.includes(door.id);
  }

  speakable(door: DoorRules): Fact[] {
    return this.all().filter((fact) => this.isSpeakable(fact, door));
  }

  machineView(door: DoorRules): MachineView {
    return {
      door: door.id,
      generatedFrom: "ledger",
      facts: this.speakable(door).map((f) => ({
        id: f.id,
        topic: f.topic,
        statement: f.statement,
        grade: f.grade,
        status: f.status,
        limits: f.limits ?? null,
        evidence: f.evidence,
      })),
    };
  }
}
