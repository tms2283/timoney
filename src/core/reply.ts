import { GAP_KINDS, type Draft, type GapNote, type Result, type Segment } from "./types";

export const MAX_SEGMENTS = 8;
const MAX_TEXT = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Models often wrap JSON in prose or a code fence. Take the outermost object. */
function extractJson(raw: string): Result<unknown, string> {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return { ok: false, error: "no JSON object in the reply" };
  try {
    return { ok: true, value: JSON.parse(raw.slice(start, end + 1)) as unknown };
  } catch {
    return { ok: false, error: "the reply was not valid JSON" };
  }
}

export function parseSegment(value: unknown, index: number): Result<Segment, string> {
  if (!isRecord(value)) return { ok: false, error: `segment ${index} is not an object` };
  const text = typeof value.text === "string" ? value.text.trim() : "";
  if (text.length === 0) return { ok: false, error: `segment ${index} has no text` };
  if (text.length > MAX_TEXT) return { ok: false, error: `segment ${index} is longer than ${MAX_TEXT} characters` };
  if (value.t === "say") return { ok: true, value: { t: "say", text } };
  if (value.t === "claim") {
    if (typeof value.fact !== "string" || value.fact.trim().length === 0) {
      return { ok: false, error: `segment ${index} is a claim with no fact id` };
    }
    return { ok: true, value: { t: "claim", fact: value.fact.trim(), text } };
  }
  return { ok: false, error: `segment ${index} has an unknown type` };
}

export function parseGap(value: unknown): Result<GapNote | null, string> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (!isRecord(value)) return { ok: false, error: "gap is not an object" };
  const kind = GAP_KINDS.find((k) => k === value.kind);
  if (!kind) return { ok: false, error: "gap has an unknown kind" };
  const ask = typeof value.ask === "string" ? value.ask.trim() : "";
  if (ask.length === 0) return { ok: false, error: "gap has no ask" };
  return { ok: true, value: { kind, ask } };
}

/** Turns the mind's raw text into a Draft, or says exactly why it could not. */
export function parseDraft(raw: string): Result<Draft, string> {
  const json = extractJson(raw);
  if (!json.ok) return json;
  if (!isRecord(json.value)) return { ok: false, error: "the reply is not a JSON object" };
  const rawSegments = json.value.segments;
  if (!Array.isArray(rawSegments) || rawSegments.length === 0) return { ok: false, error: "no segments" };
  if (rawSegments.length > MAX_SEGMENTS) return { ok: false, error: `more than ${MAX_SEGMENTS} segments` };

  const segments: Segment[] = [];
  for (const [index, rawSegment] of rawSegments.entries()) {
    const segment = parseSegment(rawSegment, index);
    if (!segment.ok) return segment;
    segments.push(segment.value);
  }
  const gap = parseGap(json.value.gap);
  if (!gap.ok) return gap;
  return { ok: true, value: { segments, gap: gap.value } };
}
