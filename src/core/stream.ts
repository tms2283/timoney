/**
 * The live reply contract (ADR-011). For voice the mind writes one JSON object
 * per line instead of one object for the whole reply, so each segment can be
 * checked and spoken the moment its line is complete:
 *
 *   {"gap":null}                                  <- header, always first
 *   {"t":"say","text":"..."}                      <- segments, one per line
 *   {"t":"claim","fact":"<id>","text":"..."}
 *
 * The header comes first because the gate needs to know whether a "no" was
 * written down before it can pass a segment that says no.
 */
import { MAX_SEGMENTS, parseGap, parseSegment } from "./reply";
import type { GapNote, Result, Segment } from "./types";

export type LiveItem = { readonly kind: "header"; readonly gap: GapNote | null } | { readonly kind: "segment"; readonly index: number; readonly segment: Segment };

const MAX_LINE = 1200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Turns streamed text into header and segment items as each line completes.
 * Feed it text deltas; call `end()` when the stream finishes. Any error is final.
 */
export class LiveReader {
  private buffer = "";
  private headerSeen = false;
  private segments = 0;
  private failed: string | null = null;

  /** Returns the items completed by this chunk, or an error that ends the reply. */
  push(chunk: string): Result<LiveItem[], string> {
    if (this.failed) return { ok: false, error: this.failed };
    this.buffer += chunk;
    const items: LiveItem[] = [];
    let newline = this.buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      const item = this.line(line);
      if (!item.ok) return this.fail(item.error);
      if (item.value) items.push(item.value);
      newline = this.buffer.indexOf("\n");
    }
    if (this.buffer.length > MAX_LINE) return this.fail(`a line is longer than ${MAX_LINE} characters`);
    return { ok: true, value: items };
  }

  /** Flushes the last line. A reply with no header or no segment is an error. */
  end(): Result<LiveItem[], string> {
    if (this.failed) return { ok: false, error: this.failed };
    const rest = this.buffer;
    this.buffer = "";
    const item = this.line(rest);
    if (!item.ok) return this.fail(item.error);
    if (!this.headerSeen) return this.fail("no header line");
    if (this.segments === 0 && !item.value) return this.fail("no segments");
    return { ok: true, value: item.value ? [item.value] : [] };
  }

  private fail(error: string): Result<never, string> {
    this.failed = error;
    return { ok: false, error };
  }

  private line(raw: string): Result<LiveItem | null, string> {
    // Models sometimes add a code fence or a blank line. Neither carries content.
    const line = raw.trim();
    if (line.length === 0 || line.startsWith("```")) return { ok: true, value: null };
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return { ok: false, error: "a line was not valid JSON" };
    }
    if (!isRecord(value)) return { ok: false, error: "a line is not a JSON object" };

    if (!this.headerSeen) {
      if (!("gap" in value) || "t" in value) return { ok: false, error: 'the first line must be the header {"gap":...}' };
      const gap = parseGap(value.gap);
      if (!gap.ok) return gap;
      this.headerSeen = true;
      return { ok: true, value: { kind: "header", gap: gap.value } };
    }
    if (this.segments >= MAX_SEGMENTS) return { ok: false, error: `more than ${MAX_SEGMENTS} segments` };
    const segment = parseSegment(value, this.segments);
    if (!segment.ok) return segment;
    const index = this.segments;
    this.segments += 1;
    return { ok: true, value: { kind: "segment", index, segment: segment.value } };
  }
}
