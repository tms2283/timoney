import { describe, expect, it } from "vitest";
import { liveLines, MemoryStore, ScriptedMind, ScriptedStreamMind } from "../src/adapters/scripted";
import { isGated, LiveReader, liveTurn, newSession, type CheckMode, type GatedReply, type LiveDeps, type SessionState } from "../src/core/index";
import { character, ledgerWith, READER_OK, rulebook, SIZED_SMALL } from "./helpers";

const start = (check: CheckMode = "rules"): SessionState => newSession({ door: "company-site", register: "house", check, opened: true });

function liveDeps(stream: ScriptedStreamMind, quick: Array<string | Error> = []): { deps: LiveDeps; store: MemoryStore; mind: ScriptedMind } {
  const store = new MemoryStore();
  const mind = new ScriptedMind(quick);
  let tick = 0;
  let id = 0;
  return {
    store,
    mind,
    deps: {
      mind,
      streamMind: stream,
      store,
      ledger: ledgerWith(),
      rulebook,
      character,
      now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, 0) + (tick += 10)),
      newId: () => `gap-${(id += 1)}`,
      timeZone: "America/New_York",
    },
  };
}

const GOOD = liveLines([
  { t: "say", text: "Ha, straight to it." },
  { t: "claim", fact: "project-audit-platform", text: "He built an audit platform run by 14 agents, with 755 automated tests." },
  { t: "say", text: "What would you want an agent to check for you?" },
]);

describe("live reader", () => {
  it("emits the header and each segment as its line completes, across chunk borders", () => {
    const reader = new LiveReader();
    const first = reader.push('{"gap":nu');
    expect(first).toEqual({ ok: true, value: [] });
    const second = reader.push('ll}\n{"t":"say","text":"Hi."}\n{"t":"say"');
    expect(second.ok && second.value.map((i) => i.kind)).toEqual(["header", "segment"]);
    const last = reader.push(',"text":"Bye."}');
    expect(last).toEqual({ ok: true, value: [] });
    const end = reader.end();
    expect(end.ok && end.value[0]).toMatchObject({ kind: "segment", index: 1, segment: { t: "say", text: "Bye." } });
  });

  it("requires the header first", () => {
    const reader = new LiveReader();
    expect(reader.push('{"t":"say","text":"Hi."}\n').ok).toBe(false);
  });

  it("ignores code fences and blank lines", () => {
    const reader = new LiveReader();
    const out = reader.push('```json\n\n{"gap":null}\n{"t":"say","text":"Hi."}\n```\n');
    expect(out.ok && out.value.length).toBe(2);
    expect(reader.end().ok).toBe(true);
  });
});

describe("live turn engine", () => {
  it("releases each segment as a gated part, in order, before the stream ends", async () => {
    const order: string[] = [];
    const stream = new ScriptedStreamMind([GOOD], 9, (n) => order.push(`chunk${n}`));
    const { deps } = liveDeps(stream);
    const parts: GatedReply[] = [];
    const { turn } = await liveTurn(deps, start(), "What has Tim built?", {
      onSpeak: (reply) => {
        parts.push(reply);
        order.push("speak");
      },
    });
    expect(parts.every(isGated)).toBe(true);
    expect(parts.map((p) => p.lines[0]?.kind)).toEqual(["say", "claim", "say", "notice"]);
    // The first part was voiced while the mind was still writing.
    const lastChunk = order.reduce((at, x, i) => (x.startsWith("chunk") ? i : at), -1);
    expect(order.indexOf("speak")).toBeLessThan(lastChunk);
    expect(turn.receipt).toMatchObject({ outcome: "passed", citedFactIds: ["project-audit-platform"], partsReleased: 4, partsHeard: 4, interrupted: false, cut: null });
    expect(turn.receipt.firstSpeechMs).not.toBeNull();
  });

  it("asks for the voice contract and spoken style", async () => {
    const stream = new ScriptedStreamMind([GOOD]);
    const { deps } = liveDeps(stream);
    await liveTurn(deps, start(), "Hi", { onSpeak: () => {} });
    expect(stream.calls[0]?.system).toContain("one JSON object per line");
    expect(stream.calls[0]?.system).toContain("live voice conversation");
  });

  it("redrafts when the first segment fails, and never voices it", async () => {
    const bad = liveLines([{ t: "say", text: "He has shipped 40 production systems." }]);
    const stream = new ScriptedStreamMind([bad, GOOD]);
    const { deps } = liveDeps(stream);
    const spoken: string[] = [];
    const { turn } = await liveTurn(deps, start(), "Impress me", { onSpeak: (r) => spoken.push(...r.lines.map((l) => l.text)) });
    expect(spoken.join(" ")).not.toContain("40");
    expect(turn.receipt.outcome).toBe("passed-after-retry");
    expect(turn.receipt.attempts[0]?.violations.map((v) => v.code)).toContain("unbacked-number");
    expect(stream.calls[1]?.user).toContain("before anything was spoken");
  });

  it("stops talking at a failed segment once it has started, and drops the rest", async () => {
    const reply = liveLines([
      { t: "say", text: "Good question." },
      { t: "claim", fact: "project-audit-platform", text: "He built it with 900 tests." },
      { t: "say", text: "Anyway." },
    ]);
    const stream = new ScriptedStreamMind([reply]);
    const { deps } = liveDeps(stream);
    const spoken: string[] = [];
    const { turn } = await liveTurn(deps, start(), "Tests?", { onSpeak: (r) => spoken.push(...r.lines.map((l) => l.text)) });
    expect(spoken).toEqual(["Good question."]);
    expect(turn.receipt.cut?.map((v) => v.code)).toEqual(["number-not-in-fact"]);
    expect(stream.calls.length).toBe(1);
  });

  it("holds only soft-flagged segments for the second reader", async () => {
    const reply = liveLines([
      { t: "say", text: "Okay." },
      { t: "say", text: "He knows agent systems well." },
    ]);
    const stream = new ScriptedStreamMind([reply]);
    const { deps, mind } = liveDeps(stream, [READER_OK]);
    const { turn } = await liveTurn(deps, start("rules+reader"), "Is he good?", { onSpeak: () => {} });
    expect(mind.calls.length).toBe(1);
    expect(mind.calls[0]?.user).toContain("He knows agent systems well.");
    expect(mind.calls[0]?.user).not.toContain("Okay.");
    expect(turn.receipt.secondReader).toBe("passed");
  });

  it("in strict rules mode a soft flag is rejected without a reader", async () => {
    const reply = liveLines([{ t: "say", text: "He knows agent systems well." }]);
    const stream = new ScriptedStreamMind([reply, reply]);
    const { deps } = liveDeps(stream);
    const spoken: string[] = [];
    const { turn } = await liveTurn(deps, start("rules"), "Is he good?", { onSpeak: (r) => spoken.push(...r.lines.map((l) => l.text)) });
    expect(turn.receipt.outcome).toBe("fallback");
    expect(spoken).toEqual([rulebook.lines.fallback]);
  });

  it("needs the header's gap before a segment may say no", async () => {
    const noGap = liveLines([{ t: "say", text: "Tim hasn't built a Salesforce sync yet." }]);
    const withGap = liveLines([{ t: "say", text: "Tim hasn't built a Salesforce sync yet." }], { kind: "not_yet", ask: "A two-way Salesforce sync." });
    const stream = new ScriptedStreamMind([noGap, withGap]);
    const { deps, store } = liveDeps(stream, [SIZED_SMALL]);
    const parts: GatedReply[] = [];
    const { turn } = await liveTurn(deps, start(), "Salesforce?", { onSpeak: (r) => parts.push(r) });
    expect(turn.receipt.attempts[0]?.violations.map((v) => v.code)).toContain("cant-without-gap");
    expect(store.gaps.length).toBe(1);
    expect(turn.receipt.gapLogged).toBe(true);
    const last = parts.at(-1)?.lines[0];
    expect(last?.kind).toBe("promise");
  });

  it("stops at once when interrupted, logs the ask, skips the promise, and remembers only what was heard", async () => {
    const controller = new AbortController();
    const reply = liveLines(
      [
        { t: "say", text: "Not built yet, honestly." },
        { t: "say", text: "Here's what I'd ask first." },
        { t: "say", text: "What system holds your customer records today?" },
      ],
      { kind: "not_yet", ask: "A two-way Salesforce sync." },
    );
    let spokenCount = 0;
    const stream = new ScriptedStreamMind([reply], 5);
    const { deps, store } = liveDeps(stream, [SIZED_SMALL]);
    const { turn, state } = await liveTurn(deps, start(), "Salesforce?", {
      signal: controller.signal,
      onSpeak: () => {
        spokenCount += 1;
        if (spokenCount === 2) controller.abort();
      },
      heard: () => 1,
    });
    expect(turn.receipt.interrupted).toBe(true);
    expect(turn.receipt.partsReleased).toBe(2);
    expect(turn.receipt.partsHeard).toBe(1);
    expect(turn.reply.lines.map((l) => l.text)).toEqual(["Not built yet, honestly."]);
    expect(store.gaps.length).toBe(1);
    expect(state.turns.at(-1)?.reply.lines.some((l) => l.kind === "promise")).toBe(false);
    expect(stream.aborted).toBe(1);
  });

  it("says the fallback line when the mind is down", async () => {
    const stream = new ScriptedStreamMind([new Error("network"), new Error("network")]);
    const { deps } = liveDeps(stream);
    const spoken: string[] = [];
    const { turn } = await liveTurn(deps, start(), "Hello?", { onSpeak: (r) => spoken.push(...r.lines.map((l) => l.text)) });
    expect(turn.receipt.outcome).toBe("fallback");
    expect(spoken).toEqual([rulebook.lines.mindDown]);
  });
});
