import { describe, expect, it } from "vitest";
import {
  bookViewing,
  buildQueue,
  dayPhrase,
  etaPhrase,
  isGated,
  isViewingTime,
  makeGapEvent,
  makeTicket,
  makeWorkOrder,
  parseSizing,
  pipelineVerdict,
  sanitiseAsk,
  whenPhrase,
  type BookingDeps,
  type GapEvent,
  type GapSize,
  type Viewing,
  type WorkOrder,
} from "../src/core/index";
import { MemoryStore } from "../src/adapters/scripted";
import { rulebook } from "./helpers";

const NOW = new Date("2026-12-15T12:00:00Z");
const policy = rulebook.bench;

function gapOf(size: GapSize | null, kind: GapEvent["kind"] = "not_yet", id = "gap-1"): GapEvent {
  const gap = makeGapEvent({ kind, ask: "A Salesforce integration." }, "company-site", NOW, id);
  if (!gap) throw new Error("expected a gap");
  if (!size) return gap;
  const readyAt = new Date(NOW.getTime() + policy.etaDays[size] * 86_400_000).toISOString();
  return { ...gap, sizing: { size, demo: "A sample account synced into a test table." }, readyAt };
}
const viewingFor = (gap: GapEvent): Viewing => ({ gapId: gap.id, ticket: gap.ticket, at: gap.readyAt ?? NOW.toISOString(), bookedAt: NOW.toISOString() });

function booking(): { deps: BookingDeps; store: MemoryStore } {
  const store = new MemoryStore();
  return { store, deps: { store, rulebook, now: () => NOW, timeZone: "America/New_York" } };
}

describe("tickets and phrases", () => {
  it("makes the same readable ticket for the same ask, every time", () => {
    expect(makeTicket("gap-1")).toBe(makeTicket("gap-1"));
    expect(makeTicket("gap-1")).not.toBe(makeTicket("gap-2"));
    expect(makeTicket("a8f3c1e0-0000-4000-8000-000000000000")).toMatch(/^TM-[A-HJKMNP-TV-Z2-9]{5}$/);
  });
  it("says durations and dates the way a person would, in the visitor's zone", () => {
    expect([1, 3, 7, 10].map(etaPhrase)).toEqual(["a day", "three days", "a week", "10 days"]);
    expect(dayPhrase("2026-12-18T03:00:00Z", "America/New_York")).toBe("Thursday, December 17");
    expect(whenPhrase("2026-12-18T19:00:00Z", "America/New_York")).toBe("Friday, December 18 at 2:00 PM");
  });
});

describe("the evaluator's answer", () => {
  it("reads a size and a demo sentence, and cleans the sentence", () => {
    const parsed = parseSizing('Sure: {"fit":true,"size":"medium","demo":"A sync you can watch, mail jo@acme.com."}', sanitiseAsk);
    expect(parsed).toMatchObject({ ok: true, value: { size: "medium" } });
    expect(parsed.ok && parsed.value?.demo).not.toContain("@");
  });
  it("treats not-a-fit as a real answer and anything unreadable as no answer", () => {
    expect(parseSizing('{"fit":false}', sanitiseAsk)).toEqual({ ok: true, value: null });
    for (const raw of ["nope", '{"fit":true}', '{"fit":true,"size":"huge","demo":"A big thing."}', '{"fit":true,"size":"small","demo":""}', '{"size":"small"}']) {
      expect(parseSizing(raw, sanitiseAsk).ok, raw).toBe(false);
    }
  });
});

describe("the filter: every ask is tracked, almost none are built", () => {
  it("admits only a sized, not-yet ask that somebody booked a time to come back for", () => {
    const gap = gapOf("small");
    expect(pipelineVerdict(gap, viewingFor(gap), policy)).toEqual({ admit: true, reason: "admitted" });
  });
  it("refuses an ask nobody booked, whatever else is true", () => {
    expect(pipelineVerdict(gapOf("small"), null, policy)).toEqual({ admit: false, reason: "not-booked" });
    const other = gapOf("small", "not_yet", "gap-2");
    expect(pipelineVerdict(gapOf("small"), viewingFor(other), policy).reason).toBe("not-booked");
  });
  it("refuses each of the other cases by name", () => {
    const sized = gapOf("small");
    expect(pipelineVerdict(gapOf(null), viewingFor(sized), policy).reason).toBe("not-sized");
    expect(pipelineVerdict({ ...sized, kind: "not_his_line" }, viewingFor(sized), policy).reason).toBe("wrong-kind");
    expect(pipelineVerdict(sized, viewingFor(sized), { ...policy, pipelineOn: false }).reason).toBe("pipeline-off");
    const large = gapOf("large");
    expect(pipelineVerdict(large, viewingFor(large), policy)).toEqual({ admit: false, reason: "held-for-tim" });
  });
  it("cannot make a work order from an ask that is not sized or not booked for it", () => {
    const sized = gapOf("small");
    expect(() => makeWorkOrder(gapOf(null), viewingFor(sized), "filter", NOW)).toThrow();
    expect(() => makeWorkOrder(sized, viewingFor(gapOf("small", "not_yet", "gap-2")), "tim", NOW)).toThrow();
    expect(makeWorkOrder(sized, viewingFor(sized), "filter", NOW)).toMatchObject({ stage: "queued", size: "small", demoUrl: null, startedAt: null });
  });
  it("starts no more builds in a day than Tim allows, soonest viewing first", () => {
    const order = (id: string, viewingAt: string, extra: Partial<WorkOrder> = {}): WorkOrder => {
      const gap = gapOf("small", "not_yet", id);
      return { ...makeWorkOrder(gap, { ...viewingFor(gap), at: viewingAt }, "filter", NOW), ...extra };
    };
    const orders = [order("a", "2026-12-19T15:00:00Z"), order("b", "2026-12-17T15:00:00Z"), order("c", "2026-12-18T15:00:00Z")];
    expect(buildQueue(orders, policy, NOW).map((o) => o.gapId)).toEqual(["b", "c"]);
    const oneStarted = [...orders, order("d", "2026-12-16T15:00:00Z", { stage: "building", startedAt: "2026-12-15T09:00:00.000Z" })];
    expect(buildQueue(oneStarted, policy, NOW).map((o) => o.gapId)).toEqual(["b"]);
    expect(buildQueue(orders, { ...policy, maxBuildsPerDay: 0 }, NOW)).toEqual([]);
  });
});

describe("booking a time to come back", () => {
  it("is what sends an ask to the pipeline, and he says so only after both writes", async () => {
    const { deps, store } = booking();
    const gap = gapOf("small");
    const result = await bookViewing(deps, gap, new Date("2026-12-16T19:00:00Z"));
    expect(store.viewings).toHaveLength(1);
    expect(store.work).toMatchObject([{ gapId: gap.id, stage: "queued", admittedBy: "filter", viewingAt: "2026-12-16T19:00:00.000Z" }]);
    expect(isGated(result.reply)).toBe(true);
    const text = result.reply.lines[0]?.text ?? "";
    expect(text).toContain(gap.ticket);
    expect(text).toContain("Wednesday, December 16 at 2:00 PM");
    expect(text).toContain("on Tim's bench now");
  });
  it("holds a large ask for Tim: booked, tracked, not on the bench, and he does not say it is", async () => {
    const { deps, store } = booking();
    const gap = gapOf("large");
    const result = await bookViewing(deps, gap, new Date("2026-12-22T19:00:00Z"));
    expect(store.viewings).toHaveLength(1);
    expect(store.work).toHaveLength(0);
    expect(result.verdict.reason).toBe("held-for-tim");
    expect(result.reply.lines[0]?.text).toContain("no demo is promised yet");
  });
  it("says the booking did not save when either write fails", async () => {
    for (const fail of ["failViewingWrites", "failWorkWrites"] as const) {
      const { deps, store } = booking();
      store[fail] = true;
      const result = await bookViewing(deps, gapOf("small"), new Date("2026-12-16T19:00:00Z"));
      expect(result.reply.lines[0]?.text).toBe(rulebook.lines.viewing.notSaved);
      expect(result.order).toBeNull();
      expect(store.work).toHaveLength(0);
    }
  });
  it("refuses a time before the estimate, long after it, or for an ask with no estimate", async () => {
    const { deps } = booking();
    const gap = gapOf("small");
    expect(isViewingTime(gap, new Date("2026-12-16T11:00:00Z"), policy)).toBe(false);
    await expect(bookViewing(deps, gap, new Date("2026-12-16T11:00:00Z"))).rejects.toThrow(RangeError);
    await expect(bookViewing(deps, gap, new Date("2027-02-01T12:00:00Z"))).rejects.toThrow(RangeError);
    await expect(bookViewing(deps, gapOf(null), new Date("2026-12-16T19:00:00Z"))).rejects.toThrow(RangeError);
    await expect(bookViewing({ ...deps, rulebook: { ...rulebook, bench: { ...policy, pipelineOn: false } } }, gap, new Date("2026-12-16T19:00:00Z"))).rejects.toThrow(RangeError);
  });
});
