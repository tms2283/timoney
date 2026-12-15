import { describe, expect, it } from "vitest";
import { Ledger, LedgerError, type Fact } from "../src/core/index";
import { agent, ledgerWith, seedFacts, site } from "./helpers";

const base: Fact = { id: "a-fact", topic: "t", statement: "Something true.", grade: null, status: "approved", doors: "all", evidence: [{ kind: "document", ref: "doc", checkedOn: "2026-12-15" }] };

describe("ledger", () => {
  it("loads the seed, and every seed fact is a draft with evidence", () => {
    const ledger = ledgerWith();
    expect(ledger.all().length).toBe(seedFacts.length);
    expect(ledger.all().every((f) => f.status === "draft" && f.evidence.length > 0)).toBe(true);
  });

  it("refuses a fact with no evidence", () => {
    expect(() => Ledger.from([{ ...base, evidence: [] }])).toThrow(LedgerError);
  });

  it("refuses duplicate ids, bad ids and bad evidence dates", () => {
    expect(() => Ledger.from([base, base])).toThrow(/duplicate/);
    expect(() => Ledger.from([{ ...base, id: "Bad Id" }])).toThrow(LedgerError);
    expect(() => Ledger.from([{ ...base, evidence: [{ kind: "document", ref: "doc", checkedOn: "yesterday" }] }])).toThrow(/date/);
  });

  it("applies Tim's decisions as an overlay and ignores unknown ids", () => {
    const ledger = ledgerWith({ role: { status: "approved" }, "project-stem-app": { grade: "prototype" }, nope: { status: "approved" } });
    expect(ledger.get("role")?.status).toBe("approved");
    expect(ledger.get("project-stem-app")?.grade).toBe("prototype");
    expect(ledger.get("nope")).toBeUndefined();
  });

  it("speaks drafts only on doors that allow them, and never a retired fact", () => {
    const ledger = ledgerWith({ role: { status: "approved" }, education: { status: "retired" } });
    expect(ledger.speakable(agent).map((f) => f.id)).toEqual(["role"]);
    expect(ledger.speakable(site).some((f) => f.id === "education")).toBe(false);
    expect(ledger.speakable(site).length).toBe(seedFacts.length - 1);
  });

  it("gives machines the same facts a person can hear", () => {
    const ledger = ledgerWith({ role: { status: "approved" } });
    const view = ledger.machineView(agent);
    expect(view.facts.map((f) => f.id)).toEqual(ledger.speakable(agent).map((f) => f.id));
    expect(view.facts[0]?.evidence.length).toBeGreaterThan(0);
  });
});
