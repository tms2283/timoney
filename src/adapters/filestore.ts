/**
 * A store on the server's disk, for the voice server. One JSON file, rewritten
 * atomically on each change. Enough for one server; swap for a database behind
 * the same port when there is more than one.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FactOverride, GapEvent, Overlay, StorePort, Viewing, WorkOrder } from "../core/index";

interface Saved {
  gaps: GapEvent[];
  viewings: Viewing[];
  work: WorkOrder[];
  overlay: Record<string, FactOverride>;
}

export class FileStore implements StorePort {
  private data: Saved;

  constructor(private readonly path: string) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Saved>;
      this.data = { gaps: parsed.gaps ?? [], viewings: parsed.viewings ?? [], work: parsed.work ?? [], overlay: parsed.overlay ?? {} };
    } catch {
      this.data = { gaps: [], viewings: [], work: [], overlay: {} };
    }
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const temp = `${this.path}.tmp`;
    writeFileSync(temp, JSON.stringify(this.data, null, 2));
    renameSync(temp, this.path);
  }

  async appendGap(event: GapEvent): Promise<void> {
    this.data.gaps.push(event);
    this.save();
  }
  async listGaps(): Promise<GapEvent[]> {
    return [...this.data.gaps];
  }
  async saveViewing(viewing: Viewing): Promise<void> {
    this.data.viewings.push(viewing);
    this.save();
  }
  async listViewings(): Promise<Viewing[]> {
    return [...this.data.viewings];
  }
  async saveWork(order: WorkOrder): Promise<void> {
    this.data.work = [...this.data.work.filter((w) => w.gapId !== order.gapId), order];
    this.save();
  }
  async listWork(): Promise<WorkOrder[]> {
    return [...this.data.work];
  }
  async loadOverlay(): Promise<Overlay> {
    return { ...this.data.overlay };
  }
  async saveOverride(factId: string, override: FactOverride): Promise<void> {
    this.data.overlay[factId] = override;
    this.save();
  }
}
