/** Deterministic adapters for tests: a mind that reads from a script and a store in memory. */
import { MindError, type FactOverride, type GapEvent, type MindPort, type MindRequest, type Overlay, type StorePort } from "../core/index";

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
  /** Set to make gap writes fail, to test the promise line. */
  failGapWrites = false;

  async appendGap(event: GapEvent): Promise<void> {
    if (this.failGapWrites) throw new Error("The store is not reachable.");
    this.gaps.push(event);
  }

  async listGaps(): Promise<GapEvent[]> {
    return [...this.gaps];
  }

  async loadOverlay(): Promise<Overlay> {
    return { ...this.overlay };
  }

  async saveOverride(factId: string, override: FactOverride): Promise<void> {
    this.overlay = { ...this.overlay, [factId]: { ...this.overlay[factId], ...override } };
  }
}
