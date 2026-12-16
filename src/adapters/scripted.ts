/** Deterministic adapters for tests: a mind that reads from a script and a store in memory. */
import { MindError, type StreamMindPort, type FactOverride, type GapEvent, type MindPort, type MindRequest, type Overlay, type StorePort, type Viewing, type WorkOrder } from "../core/index";

export class ScriptedMind implements MindPort {
  readonly calls: MindRequest[] = [];
  private readonly script: Array<string | Error>;

  constructor(script: ReadonlyArray<string | Error>) {
    this.script = [...script];
  }

  async complete(request: MindRequest): Promise<string> {
    this.calls.push(request);
    const next = this.script.shift();
    if (next === undefined) throw new MindError("The script has no more lines.", "exhausted", false);
    if (next instanceof Error) throw next;
    return next;
  }
}

/**
 * A streaming mind for tests. Each script entry is the whole reply, delivered in
 * small chunks so tests exercise lines that arrive in pieces. `onChunk` lets a
 * test act mid-stream, for example to interrupt.
 */
export class ScriptedStreamMind implements StreamMindPort {
  readonly calls: MindRequest[] = [];
  aborted = 0;
  private readonly script: Array<string | Error>;

  constructor(
    script: ReadonlyArray<string | Error>,
    private readonly chunkSize = 7,
    private readonly onChunk?: (chunkIndex: number) => void,
  ) {
    this.script = [...script];
  }

  async *stream(request: MindRequest, signal: AbortSignal): AsyncIterable<string> {
    this.calls.push(request);
    const next = this.script.shift();
    if (next === undefined) throw new MindError("The script has no more lines.", "exhausted", false);
    if (next instanceof Error) throw next;
    let finished = false;
    try {
      for (let i = 0, n = 0; i < next.length; i += this.chunkSize, n += 1) {
        if (signal.aborted) return;
        this.onChunk?.(n);
        await Promise.resolve();
        yield next.slice(i, i + this.chunkSize);
      }
      finished = true;
    } finally {
      // Counts streams that were stopped before the reply was fully written.
      if (!finished) this.aborted += 1;
    }
  }
}

/** Writes a live reply in the line contract: header first, then one segment per line. */
export function liveLines(segments: ReadonlyArray<Record<string, unknown>>, gap: { kind: string; ask: string } | null = null): string {
  return [JSON.stringify({ gap }), ...segments.map((s) => JSON.stringify(s))].join("\n");
}

export class MemoryStore implements StorePort {
  readonly gaps: GapEvent[] = [];
  private overlay: Record<string, FactOverride> = {};
  readonly viewings: Viewing[] = [];
  readonly work: WorkOrder[] = [];
  /** Set to make writes fail, to test that he only says what was saved. */
  failGapWrites = false;
  failViewingWrites = false;
  failWorkWrites = false;

  async appendGap(event: GapEvent): Promise<void> {
    if (this.failGapWrites) throw new Error("The store is not reachable.");
    this.gaps.push(event);
  }

  async listGaps(): Promise<GapEvent[]> {
    return [...this.gaps];
  }

  async saveViewing(viewing: Viewing): Promise<void> {
    if (this.failViewingWrites) throw new Error("The store is not reachable.");
    const at = this.viewings.findIndex((v) => v.gapId === viewing.gapId);
    if (at === -1) this.viewings.push(viewing);
    else this.viewings[at] = viewing;
  }

  async listViewings(): Promise<Viewing[]> {
    return [...this.viewings];
  }

  async saveWork(order: WorkOrder): Promise<void> {
    if (this.failWorkWrites) throw new Error("The store is not reachable.");
    const at = this.work.findIndex((o) => o.gapId === order.gapId);
    if (at === -1) this.work.push(order);
    else this.work[at] = order;
  }

  async listWork(): Promise<WorkOrder[]> {
    return [...this.work];
  }

  async loadOverlay(): Promise<Overlay> {
    return { ...this.overlay };
  }

  async saveOverride(factId: string, override: FactOverride): Promise<void> {
    this.overlay = { ...this.overlay, [factId]: { ...this.overlay[factId], ...override } };
  }
}
