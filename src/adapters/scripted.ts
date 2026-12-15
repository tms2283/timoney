/** Deterministic adapters for tests: a mind that reads from a script and a store in memory. */
import { MindError, type FactOverride, type GapEvent, type MindPort, type MindRequest, type Overlay, type StorePort, type Viewing, type WorkOrder } from "../core/index";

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
