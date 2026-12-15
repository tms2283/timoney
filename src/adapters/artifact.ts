/**
 * Adapters for a Claude artifact page (ADR-006). Each capability may be absent:
 * `capability()` resolves null and the door carries on without it.
 */
import { makeTicket, MindError, type FactOverride, type GapEvent, type GapSize, type MindPort, type MindRequest, type Overlay, type Sizing, type StorePort, type Viewing, type WorkOrder, type WorkStage } from "../core/index";

type SampleFn = (input: string, options?: { modelTier?: string; cache?: boolean }) => Promise<{ text: string; truncated: boolean }>;

interface DocSnapshot {
  readonly exists: boolean;
  data(): Record<string, unknown> | undefined;
}
interface Db {
  doc(path: string): { set(data: Record<string, unknown>): Promise<unknown> };
  collection(path: string): { get(): Promise<{ docs: DocSnapshot[] }> };
}

export interface Tts {
  speak(lines: Array<{ text: string; voice?: string }>): Promise<unknown>;
  stop(): void;
  onState(listener: (event: { state: string }) => void): void;
}
export interface Dictation {
  start(): Promise<unknown>;
  stop(): Promise<unknown>;
  onPartial(listener: (event: { text: string }) => void): void;
  onFinal(listener: (event: { text: string }) => void): void;
  onState(listener: (event: { state: string }) => void): void;
}

/** Resolves a runtime capability, or null when this view does not offer it. Never rejects. */
export async function capability<T>(name: "sample" | "db" | "tts" | "dictation"): Promise<T | null> {
  const runtime = (globalThis as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
  if (!runtime || typeof runtime.use !== "function") return null;
  try {
    return ((await runtime.use(name)) as T | null) ?? null;
  } catch {
    return null;
  }
}

const FINAL_CODES = new Set(["not_granted", "rate_limited"]);

export class ArtifactMind implements MindPort {
  constructor(private readonly sample: SampleFn) {}

  async complete(request: MindRequest): Promise<string> {
    try {
      // The runtime is memoryless and has no system slot: instructions and data travel together.
      const answer = await this.sample(`${request.system}\n\n-----\n\n${request.user}`, { modelTier: request.tier, cache: false });
      return answer.text;
    } catch (error) {
      const e = error as { code?: unknown; message?: unknown } | null;
      const code = typeof e?.code === "string" ? e.code : "unknown";
      const message = typeof e?.message === "string" ? e.message : "The model could not be reached.";
      throw new MindError(message, code, !FINAL_CODES.has(code));
    }
  }
}

const LOAD_LIMIT_MS = 10_000;

function withLimit<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Storage took too long to answer.")), LOAD_LIMIT_MS);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("Storage failed."));
      },
    );
  });
}

const GAP_KINDS = ["not_yet", "not_now", "not_his_line"];
const DOORS = ["company-site", "upwork-safe", "agent"];
const STATUSES = ["draft", "approved", "retired"];
const GRADES = ["prototype", "built-and-tested", "delivered-for-client"];

const SIZES = ["small", "medium", "large"];
const STAGES = ["queued", "building", "awaiting-tim", "ready", "declined"];

const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

function asSizing(value: unknown): Sizing | null {
  const v = value as { size?: unknown; demo?: unknown } | null;
  if (!v || typeof v.size !== "string" || !SIZES.includes(v.size) || typeof v.demo !== "string") return null;
  return { size: v.size as GapSize, demo: v.demo };
}

function asGap(data: Record<string, unknown> | undefined): GapEvent | null {
  if (!data) return null;
  const { id, kind, ask, door, at } = data;
  if (typeof id !== "string" || typeof ask !== "string" || typeof at !== "string") return null;
  if (typeof kind !== "string" || !GAP_KINDS.includes(kind) || typeof door !== "string" || !DOORS.includes(door)) return null;
  const sizing = asSizing(data.sizing);
  return {
    id,
    ask,
    at,
    kind: kind as GapEvent["kind"],
    door: door as GapEvent["door"],
    // Asks saved before tickets existed get theirs now: the code is made from the id.
    ticket: text(data.ticket) ?? makeTicket(id),
    sizing,
    readyAt: sizing ? text(data.readyAt) : null,
  };
}

function asViewing(data: Record<string, unknown> | undefined): Viewing | null {
  const gapId = text(data?.gapId);
  const ticket = text(data?.ticket);
  const at = text(data?.at);
  const bookedAt = text(data?.bookedAt);
  return gapId && ticket && at && bookedAt ? { gapId, ticket, at, bookedAt } : null;
}

/** A demo link is only kept when it is a claude.ai page. Anything else the worker wrote is dropped. */
function asDemoUrl(value: unknown): string | null {
  return typeof value === "string" && /^https:\/\/claude\.ai\/[\w\-./]+$/.test(value) ? value : null;
}

function asWork(data: Record<string, unknown> | undefined): WorkOrder | null {
  if (!data) return null;
  const gapId = text(data.gapId);
  const ticket = text(data.ticket);
  const ask = text(data.ask);
  const readyAt = text(data.readyAt);
  const viewingAt = text(data.viewingAt);
  const queuedAt = text(data.queuedAt);
  const { size, stage, door } = data;
  if (!gapId || !ticket || !ask || !readyAt || !viewingAt || !queuedAt) return null;
  if (typeof size !== "string" || !SIZES.includes(size) || typeof stage !== "string" || !STAGES.includes(stage)) return null;
  if (typeof door !== "string" || !DOORS.includes(door)) return null;
  return {
    gapId,
    ticket,
    ask,
    readyAt,
    viewingAt,
    queuedAt,
    demo: text(data.demo) ?? "",
    size: size as GapSize,
    stage: stage as WorkStage,
    door: door as WorkOrder["door"],
    admittedBy: data.admittedBy === "tim" ? "tim" : "filter",
    startedAt: text(data.startedAt),
    updatedAt: text(data.updatedAt) ?? queuedAt,
    demoUrl: asDemoUrl(data.demoUrl),
    note: text(data.note),
  };
}

/** The pipeline worker's last check-in, kept beside the work orders. */
export const WORKER_DOC = "_worker";

/** Approvals and the gap outbox, kept in the artifact's database so Claude can read them later. */
export class ArtifactStore implements StorePort {
  private overlay: Record<string, FactOverride> = {};
  /** When the pipeline worker last checked in, as of the last listWork(). Null means never. */
  workerSeen: string | null = null;

  constructor(private readonly db: Db) {}

  async appendGap(event: GapEvent): Promise<void> {
    await withLimit(this.db.doc(`gaps/${event.id}`).set({ ...event }));
  }

  async listGaps(): Promise<GapEvent[]> {
    const snapshot = await withLimit(this.db.collection("gaps").get());
    return snapshot.docs.map((doc) => asGap(doc.data())).filter((gap): gap is GapEvent => gap !== null);
  }

  async saveViewing(viewing: Viewing): Promise<void> {
    await withLimit(this.db.doc(`viewings/${viewing.gapId}`).set({ ...viewing }));
  }

  async listViewings(): Promise<Viewing[]> {
    const snapshot = await withLimit(this.db.collection("viewings").get());
    return snapshot.docs.map((doc) => asViewing(doc.data())).filter((v): v is Viewing => v !== null);
  }

  async saveWork(order: WorkOrder): Promise<void> {
    await withLimit(this.db.doc(`pipeline/${order.gapId}`).set({ ...order }));
  }

  async listWork(): Promise<WorkOrder[]> {
    const snapshot = await withLimit(this.db.collection("pipeline").get());
    this.workerSeen = null;
    const orders: WorkOrder[] = [];
    for (const doc of snapshot.docs) {
      const data = doc.data();
      if (data && data.id === WORKER_DOC) this.workerSeen = text(data.lastRunAt);
      const order = asWork(data);
      if (order) orders.push(order);
    }
    return orders;
  }

  async loadOverlay(): Promise<Overlay> {
    const snapshot = await withLimit(this.db.collection("approvals").get());
    const overlay: Record<string, FactOverride> = {};
    for (const doc of snapshot.docs) {
      const data = doc.data();
      if (!data || typeof data.factId !== "string") continue;
      const status = typeof data.status === "string" && STATUSES.includes(data.status) ? (data.status as FactOverride["status"]) : undefined;
      const grade = data.grade === null ? null : typeof data.grade === "string" && GRADES.includes(data.grade) ? (data.grade as FactOverride["grade"]) : undefined;
      overlay[data.factId] = { ...(status ? { status } : {}), ...(grade !== undefined ? { grade } : {}) };
    }
    this.overlay = overlay;
    return { ...overlay };
  }

  async saveOverride(factId: string, override: FactOverride): Promise<void> {
    const merged = { ...this.overlay[factId], ...override };
    await withLimit(this.db.doc(`approvals/${factId}`).set({ factId, ...merged, at: new Date().toISOString() }));
    this.overlay = { ...this.overlay, [factId]: merged };
  }
}
